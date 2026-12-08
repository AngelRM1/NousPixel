"use client";

import { useEffect, useRef, useState } from "react";
import Spinner from "@/components/Spinner";
import { sourceRect } from "@/lib/imageProcessor";
import { maskHasStrokes } from "@/lib/objectRemoval";
import { generatePreview, type PreviewResult } from "@/lib/preview";
import { formatBytes, savedPercent, type EditorSettings, type ImageItem } from "@/lib/types";
import type { ModelStatus } from "@/lib/backgroundRemoval";

type ViewMode = "slider" | "antes" | "despues";

/** Rectángulo de la imagen tal como se ve (object-contain) dentro del
    comparador: la máscara de borrado se pinta sobre ese rectángulo. */
interface OverlayRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

interface Props {
  items: ImageItem[];
  /** Id de la imagen seleccionada para el preview (resuelto por el padre). */
  selectedId: string | null;
  onSelect: (id: string) => void;
  settings: EditorSettings;
  /** true mientras el lote está corriendo: el preview se pausa. */
  processing: boolean;
  /** true cuando el panel llena el escenario central a pantalla completa. */
  fill?: boolean;
  /** true en el acordeón móvil: sin tarjeta, borde ni márgenes. */
  bare?: boolean;
  /** Estado del modelo de quitar fondo: al pasar a «ready» la preview se
      regenera sola, para que el fondo quitado aparezca sin tener que
      tocar ningún ajuste. Solo se observa el estado (idle/downloading/
      ready/error), no el porcentaje, para no regenerar a cada avance. */
  modelStatus?: ModelStatus;
  /** Quitar elementos: pintar la máscara sobre la imagen original. */
  eraseActive?: boolean;
  /** Máscara actual de la imagen seleccionada (negro = conservar,
      blanco = borrar). */
  eraseMask?: HTMLCanvasElement | null;
  /** Sube al limpiar la máscara o al cambiar de imagen: repinta el velo. */
  eraseMaskVersion?: number;
  /** Tamaño del pincel en píxeles de pantalla. */
  eraseBrushSize?: number;
  eraseMode?: "add" | "erase";
  /** Avisa cuando la máscara pasa a tener (o dejar de tener) trazos. */
  onMaskChange?: (hasMask: boolean) => void;
  /** Recorte libre: la zona dibujada sobre la imagen original (coords
      normalizadas 0..1) o null para quitar el recorte de esta imagen. */
  onFreeCropChange?: (rect: { x: number; y: number; w: number; h: number } | null) => void;
  /** Mover (v1.8.3): desplazamiento del recorte por proporción (fracción
      del hueco sobrante, -1..1 por eje). Se aplica al procesar. */
  onCropOffsetChange?: (offset: { x: number; y: number }) => void;
  /** Logo de la marca de agua (lienzo listo) para la vista previa. */
  watermarkLogo?: HTMLCanvasElement | HTMLImageElement | null;
  /** Pincel de desenfoque: pintar la máscara sobre la imagen original
      (velo AZUL, distinto del rojo del borrado). */
  blurActive?: boolean;
  /** Máscara actual de desenfoque de la imagen seleccionada. */
  blurMask?: HTMLCanvasElement | null;
  /** Sube al limpiar la máscara o al cambiar de imagen: repinta el velo. */
  blurMaskVersion?: number;
  /** Tamaño del pincel de desenfoque en píxeles de pantalla. */
  blurBrushSize?: number;
  blurMode?: "add" | "erase";
  /** Avisa cuando la máscara de desenfoque pasa a tener trazos. */
  onBlurMaskChange?: (hasMask: boolean) => void;
}

/** Retraso para regenerar la preview al cambiar la configuración. */
const PREVIEW_DEBOUNCE_MS = 300;

/** Velo de color sobre una máscara (v1.8.3). La máscara es negra opaca
    con trazos blancos: NO se puede tintar con «source-in» sobre la
    máscara tal cual, porque source-in conserva los píxeles no
    transparentes de lo ya dibujado y la máscara es opaca en TODA su
    superficie — el color cubría toda la imagen y los trazos no se
    veían. Aquí se convierte primero la luminancia de la máscara en
    alfa (negro = transparente, blanco = opaco) y después se aplica el
    color solo donde hay trazo. El velo es solo una guía visual del
    preview: nunca entra en el procesado. */
function paintMaskVeil(
  ctx: CanvasRenderingContext2D,
  mask: HTMLCanvasElement,
  w: number,
  h: number,
  r: number,
  g: number,
  b: number,
  alpha: number,
): void {
  ctx.clearRect(0, 0, w, h);
  const tmp = document.createElement("canvas");
  tmp.width = w;
  tmp.height = h;
  const tctx = tmp.getContext("2d");
  if (!tctx) return;
  tctx.drawImage(mask, 0, 0, w, h);
  const imageData = tctx.getImageData(0, 0, w, h);
  const px = imageData.data;
  for (let i = 0; i < px.length; i += 4) {
    // Negro = conservar (transparente), blanco = trazo (opaco).
    px[i + 3] = px[i];
  }
  tctx.putImageData(imageData, 0, 0);
  ctx.fillStyle = `rgba(${r}, ${g}, ${b}, ${alpha})`;
  ctx.fillRect(0, 0, w, h);
  ctx.globalCompositeOperation = "destination-in";
  ctx.drawImage(tmp, 0, 0);
  ctx.globalCompositeOperation = "source-over";
}

export default function PreviewPanel({ items, selectedId, onSelect, settings, processing, fill, bare, modelStatus, eraseActive, eraseMask, eraseMaskVersion, eraseBrushSize, eraseMode, onMaskChange, onFreeCropChange, onCropOffsetChange, watermarkLogo, blurActive, blurMask, blurMaskVersion, blurBrushSize, blurMode, onBlurMaskChange }: Props) {
  const selected = items.find((i) => i.id === selectedId) ?? items[0] ?? null;
  const [mode, setMode] = useState<ViewMode>("slider");
  const [pos, setPos] = useState(50);
  const [result, setResult] = useState<PreviewResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [updating, setUpdating] = useState(false);

  // Generación en curso: solo la última vale; las anteriores se descartan.
  const generationRef = useRef(0);
  const resultUrlRef = useRef<string | null>(null);

  // --- Editor de máscara de «Quitar elementos» ---
  const comparatorRef = useRef<HTMLDivElement | null>(null);
  const overlayRef = useRef<HTMLCanvasElement | null>(null);
  const [overlayRect, setOverlayRect] = useState<OverlayRect | null>(null);
  const paintingRef = useRef(false);
  const lastPointRef = useRef<{ x: number; y: number } | null>(null);
  const notifiedMaskRef = useRef(false);

  // Al pintar se trabaja sobre la imagen original: forzar el modo Antes
  // y no dejar cambiar de vista mientras el pincel está activo.
  useEffect(() => {
    if (eraseActive || blurActive) setMode("antes");
  }, [eraseActive, blurActive]);

  // --- Editor de máscara de desenfoque (velo AZUL, espeja el borrado) ---
  const blurOverlayRef = useRef<HTMLCanvasElement | null>(null);
  const blurPaintingRef = useRef(false);
  const blurLastPointRef = useRef<{ x: number; y: number } | null>(null);
  const blurNotifiedRef = useRef(false);

  // Repintar el velo azul de la máscara de desenfoque sobre la imagen.
  const drawBlurOverlay = () => {
    const overlay = blurOverlayRef.current;
    if (!overlay || !overlayRect || !blurMask) return;
    const ctx = overlay.getContext("2d");
    if (!ctx) return;
    // v1.8.3: paintMaskVeil convierte la luminancia en alfa (antes el
    // velo teñía toda la imagen de azul y los trazos no se veían).
    paintMaskVeil(ctx, blurMask, overlay.width, overlay.height, 37, 99, 235, 0.55);
  };
  useEffect(() => {
    blurNotifiedRef.current = false;
    drawBlurOverlay();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [blurActive, blurMask, blurMaskVersion, overlayRect]);

  const paintBlurStroke = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const mask = blurMask;
    const overlay = blurOverlayRef.current;
    if (!mask || !overlay || !overlayRect || overlayRect.w <= 0) return;
    const ctx = mask.getContext("2d");
    if (!ctx) return;
    const rect = overlay.getBoundingClientRect();
    const dx = e.clientX - rect.left;
    const dy = e.clientY - rect.top;
    const mx = (dx / rect.width) * mask.width;
    const my = (dy / rect.height) * mask.height;
    const brush = Math.max(
      1,
      (blurBrushSize ?? 30) * (mask.width / rect.width),
    );
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.strokeStyle = blurMode === "erase" ? "#000000" : "#ffffff";
    ctx.lineWidth = brush;
    const last = blurLastPointRef.current;
    ctx.beginPath();
    if (last) ctx.moveTo(last.x, last.y);
    else ctx.moveTo(mx, my);
    ctx.lineTo(mx, my);
    ctx.stroke();
    blurLastPointRef.current = { x: mx, y: my };
    drawBlurOverlay();
    if (!blurNotifiedRef.current) {
      blurNotifiedRef.current = true;
      onBlurMaskChange?.(true);
    }
  };

  // --- Recorte libre: arrastrar un rectángulo sobre la imagen original ---
  const [cropActive, setCropActive] = useState(false);
  const cropOverlayRef = useRef<HTMLCanvasElement | null>(null);
  const cropDragRef = useRef<{ startX: number; startY: number; curX: number; curY: number } | null>(null);
  const [cropDragVersion, setCropDragVersion] = useState(0);

  // Al recortar también se trabaja sobre la imagen original.
  useEffect(() => {
    if (cropActive) setMode("antes");
  }, [cropActive]);

  const drawCropOverlay = () => {
    const overlay = cropOverlayRef.current;
    if (!overlay || !overlayRect) return;
    const ctx = overlay.getContext("2d");
    if (!ctx) return;
    const W = overlay.width;
    const H = overlay.height;
    ctx.clearRect(0, 0, W, H);
    let rect: { x: number; y: number; w: number; h: number } | null = null;
    const drag = cropDragRef.current;
    if (drag) {
      rect = {
        x: Math.max(0, Math.min(drag.startX, drag.curX)),
        y: Math.max(0, Math.min(drag.startY, drag.curY)),
        w: Math.abs(drag.curX - drag.startX),
        h: Math.abs(drag.curY - drag.startY),
      };
    } else if (selected?.freeCrop) {
      rect = {
        x: selected.freeCrop.x * W,
        y: selected.freeCrop.y * H,
        w: selected.freeCrop.w * W,
        h: selected.freeCrop.h * H,
      };
    }
    if (!rect || rect.w <= 0 || rect.h <= 0) return;
    // Oscurecer lo que queda fuera del rectángulo.
    ctx.fillStyle = "rgba(0,0,0,0.45)";
    ctx.fillRect(0, 0, W, rect.y);
    ctx.fillRect(0, rect.y + rect.h, W, H - (rect.y + rect.h));
    ctx.fillRect(0, rect.y, rect.x, rect.h);
    ctx.fillRect(rect.x + rect.w, rect.y, W - (rect.x + rect.w), rect.h);
    // Borde discontinuo del recorte.
    ctx.strokeStyle = "#0891b2";
    ctx.lineWidth = 2;
    ctx.setLineDash([6, 4]);
    ctx.strokeRect(rect.x, rect.y, rect.w, rect.h);
    ctx.setLineDash([]);
  };
  useEffect(() => {
    drawCropOverlay();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cropActive, overlayRect, selected?.freeCrop, cropDragVersion]);

  // --- Mover: desplazar la zona del recorte por proporción (v1.8.3) ---
  // Solo tiene sentido con una proporción elegida y sin recorte libre
  // (el recorte libre tiene prioridad sobre la proporción). El
  // desplazamiento es una fracción del hueco sobrante (-1..1) y se
  // guarda en item.cropOffset, que el procesado aplica en cropSource.
  const [moveActive, setMoveActive] = useState(false);
  const moveOverlayRef = useRef<HTMLCanvasElement | null>(null);
  const moveDragRef = useRef<{ startX: number; startY: number; startOffset: { x: number; y: number } } | null>(null);
  const moveOffsetRef = useRef<{ x: number; y: number } | null>(null);
  const [moveOffset, setMoveOffset] = useState<{ x: number; y: number } | null>(null);
  const [moveDragVersion, setMoveDragVersion] = useState(0);
  const ratioCropActive = settings.crop !== "original" && !selected?.freeCrop;

  // Al mover también se trabaja sobre la imagen original.
  useEffect(() => {
    if (moveActive) setMode("antes");
  }, [moveActive]);

  const drawMoveOverlay = () => {
    const overlay = moveOverlayRef.current;
    if (!overlay || !overlayRect || !selected) return;
    const ctx = overlay.getContext("2d");
    if (!ctx) return;
    const W = overlay.width;
    const H = overlay.height;
    ctx.clearRect(0, 0, W, H);
    const offset = moveOffset ?? selected.cropOffset ?? { x: 0, y: 0 };
    const rect = sourceRect({ ...selected, cropOffset: offset }, settings);
    const x = (rect.sx / selected.width) * W;
    const y = (rect.sy / selected.height) * H;
    const w = (rect.sw / selected.width) * W;
    const h = (rect.sh / selected.height) * H;
    // Oscurecer lo que queda fuera del recorte.
    ctx.fillStyle = "rgba(0,0,0,0.45)";
    ctx.fillRect(0, 0, W, y);
    ctx.fillRect(0, y + h, W, H - (y + h));
    ctx.fillRect(0, y, x, h);
    ctx.fillRect(x + w, y, W - (x + w), h);
    // Borde discontinuo del recorte.
    ctx.strokeStyle = "#0891b2";
    ctx.lineWidth = 2;
    ctx.setLineDash([6, 4]);
    ctx.strokeRect(x, y, w, h);
    ctx.setLineDash([]);
  };
  useEffect(() => {
    drawMoveOverlay();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [moveActive, overlayRect, selected?.cropOffset, selected?.id, settings.crop, moveOffset, moveDragVersion]);

  /** Convierte un arrastre en píxeles de pantalla a desplazamiento de
      recorte (-1..1 del hueco sobrante en cada eje). */
  const moveOffsetFromPointer = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const drag = moveDragRef.current;
    const overlay = moveOverlayRef.current;
    if (!drag || !overlay || !selected) return null;
    const rect = overlay.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    const dxNorm = (e.clientX - drag.startX) / rect.width;
    const dyNorm = (e.clientY - drag.startY) / rect.height;
    // Hueco sobrante en cada eje (con desplazamiento 0, centrado).
    const zero = sourceRect({ ...selected, cropOffset: { x: 0, y: 0 } }, settings);
    const slackX = (selected.width - zero.sw) / selected.width;
    const slackY = (selected.height - zero.sh) / selected.height;
    const ox = slackX > 0 ? drag.startOffset.x + (dxNorm * 2) / slackX : drag.startOffset.x;
    const oy = slackY > 0 ? drag.startOffset.y + (dyNorm * 2) / slackY : drag.startOffset.y;
    return {
      x: Math.max(-1, Math.min(1, ox)),
      y: Math.max(-1, Math.min(1, oy)),
    };
  };

  // Rectángulo de la imagen visible (object-contain) dentro del
  // comparador: se recalcula al cambiar el tamaño o la imagen.
  useEffect(() => {
    const el = comparatorRef.current;
    if (!el || !selected) {
      setOverlayRect(null);
      return;
    }
    const update = () => {
      const cw = el.clientWidth;
      const ch = el.clientHeight;
      if (cw === 0 || ch === 0 || selected.width <= 0 || selected.height <= 0) {
        setOverlayRect(null);
        return;
      }
      const aspect = selected.width / selected.height;
      let w = cw;
      let h = w / aspect;
      if (h > ch) {
        h = ch;
        w = h * aspect;
      }
      setOverlayRect({ x: (cw - w) / 2, y: (ch - h) / 2, w, h });
    };
    update();
    const observer = new ResizeObserver(update);
    observer.observe(el);
    return () => observer.disconnect();
  }, [selected?.id, selected?.width, selected?.height, result?.url]);

  // Repintar el velo rojo de la máscara sobre la imagen.
  const drawOverlay = () => {
    const overlay = overlayRef.current;
    if (!overlay || !overlayRect || !eraseMask) return;
    const ctx = overlay.getContext("2d");
    if (!ctx) return;
    // v1.8.3: mismo defecto que el velo azul (el rojo teñía toda la
    // imagen): se convierte la luminancia en alfa antes de tintar.
    paintMaskVeil(ctx, eraseMask, overlay.width, overlay.height, 239, 68, 68, 0.55);
  };
  useEffect(() => {
    notifiedMaskRef.current = false;
    drawOverlay();
    // drawOverlay lee refs: se relanza al cambiar la máscara, su
    // versión o el rectángulo visible.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [eraseActive, eraseMask, eraseMaskVersion, overlayRect]);

  const paintStroke = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const mask = eraseMask;
    const overlay = overlayRef.current;
    if (!mask || !overlay || !overlayRect || overlayRect.w <= 0) return;
    const ctx = mask.getContext("2d");
    if (!ctx) return;
    const rect = overlay.getBoundingClientRect();
    const dx = e.clientX - rect.left;
    const dy = e.clientY - rect.top;
    const mx = (dx / rect.width) * mask.width;
    const my = (dy / rect.height) * mask.height;
    const brush = Math.max(
      1,
      (eraseBrushSize ?? 30) * (mask.width / rect.width),
    );
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.strokeStyle = eraseMode === "erase" ? "#000000" : "#ffffff";
    ctx.lineWidth = brush;
    const last = lastPointRef.current;
    ctx.beginPath();
    if (last) ctx.moveTo(last.x, last.y);
    else ctx.moveTo(mx, my);
    ctx.lineTo(mx, my);
    ctx.stroke();
    lastPointRef.current = { x: mx, y: my };
    drawOverlay();
    if (!notifiedMaskRef.current) {
      notifiedMaskRef.current = true;
      onMaskChange?.(true);
    }
  };

  // Al desmontar, liberar la URL de la preview.
  useEffect(() => {
    return () => {
      if (resultUrlRef.current) URL.revokeObjectURL(resultUrlRef.current);
    };
  }, []);

  // Regenerar la preview al cambiar la imagen o cualquier configuración,
  // con debounce. Pausada mientras el lote está corriendo.
  useEffect(() => {
    if (processing) {
      setUpdating(false);
      return;
    }
    if (!selected) {
      setResult(null);
      setError(null);
      setUpdating(false);
      return;
    }
    if (selected.width <= 0 || selected.height <= 0 || selected.status === "error") {
      setResult(null);
      setError(
        selected.error ??
          "No se puede previsualizar esta imagen: el navegador no pudo leerla.",
      );
      setUpdating(false);
      return;
    }
    setUpdating(true);
    setError(null);
    const timer = setTimeout(() => {
      const generation = ++generationRef.current;
      generatePreview(selected, settings, watermarkLogo ? { watermarkLogo } : undefined)
        .then((res) => {
          if (generation !== generationRef.current) {
            // Generación obsoleta (la configuración cambió otra vez):
            // liberar su URL sin mostrarla.
            URL.revokeObjectURL(res.url);
            return;
          }
          if (resultUrlRef.current) URL.revokeObjectURL(resultUrlRef.current);
          resultUrlRef.current = res.url;
          setResult(res);
          setUpdating(false);
        })
        .catch((err) => {
          if (generation !== generationRef.current) return;
          setResult(null);
          setError(
            err instanceof Error
              ? err.message
              : "No se pudo generar la vista previa de esta imagen.",
          );
          setUpdating(false);
        });
    }, PREVIEW_DEBOUNCE_MS);
    return () => clearTimeout(timer);
    // settings es un objeto nuevo en cada cambio: es justo lo que
    // queremos observar para regenerar la preview. modelStatus.state
    // se observa aparte: cuando el modelo de quitar fondo pasa a
    // «ready», la preview se regenera sola con el fondo ya quitado
    // (antes, la primera generación fallaba y nada la volvía a lanzar).
    // editedVersion sube en cada Quitar/Deshacer/Restablecer de
    // «Quitar elementos»: la fuente editada cambia y hay que regenerar.
    // watermarkLogo cambia al subir o quitar el logo: la marca de agua
    // de la preview debe regenerarse con (o sin) él.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selected?.id, selected?.file.name, selected?.editedVersion, settings, processing, modelStatus?.state, watermarkLogo]);

  if (items.length === 0 || !selected) return null;

  const pct =
    result !== null ? savedPercent(selected.file.size, result.size) : null;

  const setPosFromPointer = (e: React.PointerEvent<HTMLDivElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    if (rect.width === 0) return;
    setPos(Math.min(100, Math.max(0, ((e.clientX - rect.left) / rect.width) * 100)));
  };

  return (
    <section
      className={
        fill
          ? "flex h-full min-h-0 flex-col overflow-y-auto bg-slate-100 p-3 sm:p-4"
          : bare
            ? "flex flex-col px-4 py-3"
            : "mt-6 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm"
      }
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-lg font-bold text-slate-900">👁️ Vista previa en vivo</h2>
        {items.length > 1 && (
          <label className="text-xs text-slate-500">
            Imagen:{" "}
            <select
              value={selected.id}
              onChange={(e) => onSelect(e.target.value)}
              className="rounded-lg border border-slate-300 bg-white px-2 py-1 text-sm font-semibold text-slate-700"
              aria-label="Elegir imagen para la vista previa"
            >
              {items.map((item, idx) => (
                <option key={item.id} value={item.id}>
                  {idx + 1} · {item.file.name}
                </option>
              ))}
            </select>
          </label>
        )}
      </div>


      {processing && (
        <p className="mt-3 rounded-lg bg-cyan-50 px-3 py-2 text-sm font-medium text-cyan-800" role="status">
          ⏸ Preview en pausa mientras procesa el lote. Se actualizará sola al
          terminar.
        </p>
      )}

      {updating && !processing && (
        <p className="mt-3 animate-pulse text-sm font-medium text-cyan-700" role="status">
          Actualizando preview…
        </p>
      )}

      {error && !processing && (
        <p className="mt-3 rounded-lg bg-red-50 px-3 py-2 text-sm font-medium text-red-700" role="alert">
          No se pudo generar la vista previa: {error}
        </p>
      )}

      {fill && !result && !error && !processing && (
        <div className="mt-3 flex min-h-60 flex-1 items-center justify-center rounded-lg border-2 border-dashed border-slate-300 text-sm font-medium text-slate-500">
          Generando vista previa…
        </div>
      )}

      {result && !error && (
        <>
          {/* Botones de vista: Antes / Después / Comparar */}
          <div className="mt-3 flex flex-wrap gap-2" role="group" aria-label="Modo de vista previa">
            {(
              [
                ["antes", "Antes", "Ver la imagen original"],
                ["despues", "Después", "Ver la imagen procesada"],
                ["slider", "Comparar", "Comparar antes y después con el deslizador"],
              ] as [ViewMode, string, string][]
            ).map(([value, label, title]) => (
              <button
                key={value}
                type="button"
                onClick={() => setMode(value)}
                disabled={eraseActive || cropActive || blurActive || moveActive}
                title={eraseActive || cropActive || blurActive || moveActive ? "Mientras editas sobre la imagen original se muestra solo esa vista" : title}
                aria-pressed={mode === value}
                className={`rounded-lg px-3 py-1.5 text-sm font-semibold disabled:cursor-not-allowed disabled:opacity-50 ${
                  mode === value
                    ? "bg-cyan-600 text-white"
                    : "border border-slate-300 bg-white text-slate-700 hover:bg-slate-50"
                }`}
              >
                {label}
              </button>
            ))}
            <button
              type="button"
              onClick={() => setCropActive((v) => !v)}
              disabled={eraseActive || processing || blurActive || moveActive}
              title="Arrastra sobre la imagen original para recortar justo esa zona (por imagen)"
              aria-pressed={cropActive}
              className={`rounded-lg px-3 py-1.5 text-sm font-semibold disabled:cursor-not-allowed disabled:opacity-50 ${
                cropActive
                  ? "bg-cyan-600 text-white"
                  : "border border-slate-300 bg-white text-slate-700 hover:bg-slate-50"
              }`}
            >
              ✂️ Recorte libre
            </button>
            <button
              type="button"
              onClick={() => {
                moveDragRef.current = null;
                moveOffsetRef.current = null;
                setMoveOffset(null);
                setMoveActive((v) => !v);
              }}
              disabled={!ratioCropActive || eraseActive || processing || blurActive || cropActive}
              title={
                settings.crop === "original"
                  ? "Elige primero una proporción de recorte en Ajustes"
                  : selected.freeCrop
                    ? "El recorte libre tiene prioridad: quítalo para mover el recorte por proporción"
                    : "Arrastra la imagen para desplazar la zona del recorte por proporción"
              }
              aria-pressed={moveActive}
              className={`rounded-lg px-3 py-1.5 text-sm font-semibold disabled:cursor-not-allowed disabled:opacity-50 ${
                moveActive
                  ? "bg-cyan-600 text-white"
                  : "border border-slate-300 bg-white text-slate-700 hover:bg-slate-50"
              }`}
            >
              ↔️ Mover
            </button>
          </div>
          {eraseActive && (
            <p className="mt-2 rounded-lg bg-red-50 px-3 py-2 text-sm font-medium text-red-800" role="status">
              🖌️ Pinta sobre la imagen original lo que quieras quitar. El pincel marca
              en rojo la zona a borrar; después pulsa «Quitar» en Ajustes.
            </p>
          )}
          {blurActive && (
            <p className="mt-2 rounded-lg bg-blue-50 px-3 py-2 text-sm font-medium text-blue-800" role="status">
              🌀 Pinta sobre la imagen original la zona a desenfocar. El pincel marca
              en azul la zona a difuminar; después pulsa «Aplicar desenfoque» en Ajustes.
            </p>
          )}
          {moveActive && (
            <div className="mt-2 flex flex-wrap items-center gap-2 rounded-lg bg-cyan-50 px-3 py-2 text-sm font-medium text-cyan-800" role="status">
              <span>
                ↔️ Arrastra la imagen para desplazar la zona del recorte (proporción{" "}
                {settings.crop}). Al soltar, el desplazamiento se aplica también al
                procesar.
              </span>
              {(selected.cropOffset?.x || selected.cropOffset?.y) && (
                <button
                  type="button"
                  onClick={() => onCropOffsetChange?.({ x: 0, y: 0 })}
                  title="Volver a centrar el recorte por proporción"
                  className="shrink-0 rounded-lg border border-cyan-600 bg-white px-2 py-1 text-xs font-bold text-cyan-700 hover:bg-cyan-100"
                >
                  Centrar recorte
                </button>
              )}
            </div>
          )}
          {cropActive && (
            <div className="mt-2 flex flex-wrap items-center gap-2 rounded-lg bg-cyan-50 px-3 py-2 text-sm font-medium text-cyan-800" role="status">
              <span>
                ✂️ Arrastra sobre la imagen original para elegir la zona a recortar. Al
                soltar, el recorte se aplica a esta imagen (tiene prioridad sobre la
                proporción de recorte).
              </span>
              {selected.freeCrop && (
                <button
                  type="button"
                  onClick={() => onFreeCropChange?.(null)}
                  title="Quitar el recorte libre de esta imagen"
                  className="shrink-0 rounded-lg border border-cyan-600 bg-white px-2 py-1 text-xs font-bold text-cyan-700 hover:bg-cyan-100"
                >
                  Quitar recorte
                </button>
              )}
            </div>
          )}

          {/* Comparador: original a la izquierda (Antes), procesada a la
              derecha (Después), como indican las etiquetas. Antes estaban
              al revés: la procesada quedaba a la izquierda y la original
              a la derecha, así que con el fondo quitado el lado «Antes»
              mostraba la transparencia y el «Después» el fondo blanco. */}
          <div
            ref={comparatorRef}
            className={`relative mt-3 w-full cursor-ew-resize touch-none overflow-hidden rounded-lg select-none ${
              fill ? "min-h-60 flex-1 checkerboard" : "h-72 checkerboard sm:h-96"
            }`}
            onPointerDown={(e) => {
              if (mode !== "slider") return;
              setPosFromPointer(e);
            }}
            onPointerMove={(e) => {
              if (mode !== "slider" || e.buttons === 0) return;
              setPosFromPointer(e);
            }}
          >
            {mode !== "despues" && (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={selected.previewUrl}
                alt={`Original de ${selected.file.name}`}
                className="absolute inset-0 h-full w-full object-contain"
                style={
                  mode === "slider"
                    ? { clipPath: `inset(0 ${100 - pos}% 0 0)` }
                    : undefined
                }
                draggable={false}
              />
            )}
            {mode !== "antes" && (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={result.url}
                alt={`Vista previa procesada de ${selected.file.name}`}
                className="absolute inset-0 h-full w-full object-contain"
                style={
                  mode === "slider"
                    ? { clipPath: `inset(0 0 0 ${pos}%)` }
                    : undefined
                }
                draggable={false}
              />
            )}
            {mode === "slider" && (
              <div
                className="absolute top-0 bottom-0 w-0.5 bg-cyan-600"
                style={{ left: `${pos}%` }}
                aria-hidden
              />
            )}
            {/* Etiquetas de esquina: solo la del lado que se está viendo
                (en modo único la otra se ocultaba el lado, pero la
                etiqueta se quedaba). */}
            {mode !== "despues" && (
              <span className="absolute left-1 top-1 rounded bg-black/60 px-1.5 py-0.5 text-[10px] font-bold text-white">
                Antes
              </span>
            )}
            {mode !== "antes" && (
              <span className="absolute right-1 top-1 rounded bg-cyan-600 px-1.5 py-0.5 text-[10px] font-bold text-white">
                Después
              </span>
            )}
            {/* Velo sobre el lado «Después» mientras se regenera la preview
                con quitar fondo (la inferencia tarda varios segundos). */}
            {updating && !processing && settings.removeBackground && mode !== "antes" && (
              <div
                className="absolute top-0 bottom-0 right-0 z-10 flex items-center justify-center bg-white/60"
                style={mode === "slider" ? { left: `${pos}%` } : { left: "0" }}
                role="status"
              >
                <div className="flex flex-col items-center gap-2 px-2 text-center">
                  <Spinner size="lg" />
                  <span className="text-xs font-bold text-cyan-800">
                    Procesando vista previa…
                  </span>
                </div>
              </div>
            )}
            {/* Velo del pincel de «Quitar elementos»: cubre justo la imagen
                visible y captura el puntero (el deslizador queda debajo). */}
            {eraseActive && overlayRect && overlayRect.w > 0 && overlayRect.h > 0 && (
              <canvas
                ref={overlayRef}
                width={Math.max(1, Math.round(overlayRect.w))}
                height={Math.max(1, Math.round(overlayRect.h))}
                className="absolute z-20 cursor-crosshair touch-none"
                style={{
                  left: overlayRect.x,
                  top: overlayRect.y,
                  width: overlayRect.w,
                  height: overlayRect.h,
                  // v1.8.3: touch-action en línea además de la clase
                  // touch-none (por si el CSS no llegara a cubrirlo).
                  touchAction: "none",
                }}
                aria-label="Pinta sobre la imagen lo que quieras quitar"
                onPointerDown={(e) => {
                  e.stopPropagation();
                  (e.target as HTMLCanvasElement).setPointerCapture(e.pointerId);
                  paintingRef.current = true;
                  lastPointRef.current = null;
                  paintStroke(e);
                }}
                onPointerMove={(e) => {
                  if (!paintingRef.current) return;
                  e.stopPropagation();
                  paintStroke(e);
                }}
                onPointerUp={(e) => {
                  e.stopPropagation();
                  paintingRef.current = false;
                  lastPointRef.current = null;
                }}
                onPointerCancel={() => {
                  paintingRef.current = false;
                  lastPointRef.current = null;
                }}
              />
            )}
            {/* Velo del pincel de desenfoque: cubre justo la imagen
                visible y captura el puntero (velo AZUL, distinto del rojo
                del borrado; solo un pincel activo a la vez). */}
            {blurActive && overlayRect && overlayRect.w > 0 && overlayRect.h > 0 && (
              <canvas
                ref={blurOverlayRef}
                width={Math.max(1, Math.round(overlayRect.w))}
                height={Math.max(1, Math.round(overlayRect.h))}
                className="absolute z-20 cursor-crosshair touch-none"
                style={{
                  left: overlayRect.x,
                  top: overlayRect.y,
                  width: overlayRect.w,
                  height: overlayRect.h,
                  touchAction: "none",
                }}
                aria-label="Pinta sobre la imagen la zona a desenfocar"
                onPointerDown={(e) => {
                  e.stopPropagation();
                  (e.target as HTMLCanvasElement).setPointerCapture(e.pointerId);
                  blurPaintingRef.current = true;
                  blurLastPointRef.current = null;
                  paintBlurStroke(e);
                }}
                onPointerMove={(e) => {
                  if (!blurPaintingRef.current) return;
                  e.stopPropagation();
                  paintBlurStroke(e);
                }}
                onPointerUp={(e) => {
                  e.stopPropagation();
                  blurPaintingRef.current = false;
                  blurLastPointRef.current = null;
                }}
                onPointerCancel={() => {
                  blurPaintingRef.current = false;
                  blurLastPointRef.current = null;
                }}
              />
            )}
            {/* Velo del recorte libre: cubre justo la imagen visible y
                captura el puntero para arrastrar el rectángulo. */}
            {cropActive && overlayRect && overlayRect.w > 0 && overlayRect.h > 0 && (
              <canvas
                ref={cropOverlayRef}
                width={Math.max(1, Math.round(overlayRect.w))}
                height={Math.max(1, Math.round(overlayRect.h))}
                className="absolute z-20 cursor-crosshair touch-none"
                style={{
                  left: overlayRect.x,
                  top: overlayRect.y,
                  width: overlayRect.w,
                  height: overlayRect.h,
                  touchAction: "none",
                }}
                aria-label="Arrastra sobre la imagen para elegir la zona a recortar"
                onPointerDown={(e) => {
                  e.stopPropagation();
                  const overlay = cropOverlayRef.current;
                  if (!overlay) return;
                  const rect = overlay.getBoundingClientRect();
                  const px = e.clientX - rect.left;
                  const py = e.clientY - rect.top;
                  cropDragRef.current = { startX: px, startY: py, curX: px, curY: py };
                  (e.target as HTMLCanvasElement).setPointerCapture(e.pointerId);
                  setCropDragVersion((v) => v + 1);
                }}
                onPointerMove={(e) => {
                  const drag = cropDragRef.current;
                  if (!drag) return;
                  e.stopPropagation();
                  const overlay = cropOverlayRef.current;
                  if (!overlay) return;
                  const rect = overlay.getBoundingClientRect();
                  drag.curX = Math.max(0, Math.min(rect.width, e.clientX - rect.left));
                  drag.curY = Math.max(0, Math.min(rect.height, e.clientY - rect.top));
                  setCropDragVersion((v) => v + 1);
                }}
                onPointerUp={(e) => {
                  e.stopPropagation();
                  const drag = cropDragRef.current;
                  cropDragRef.current = null;
                  const overlay = cropOverlayRef.current;
                  if (!drag || !overlay) return;
                  const w = Math.abs(drag.curX - drag.startX);
                  const h = Math.abs(drag.curY - drag.startY);
                  // Un clic sin arrastrar no es un recorte.
                  if (w < 8 || h < 8) {
                    setCropDragVersion((v) => v + 1);
                    return;
                  }
                  onFreeCropChange?.({
                    x: Math.max(0, Math.min(drag.startX, drag.curX)) / overlay.width,
                    y: Math.max(0, Math.min(drag.startY, drag.curY)) / overlay.height,
                    w: w / overlay.width,
                    h: h / overlay.height,
                  });
                }}
                onPointerCancel={() => {
                  cropDragRef.current = null;
                  setCropDragVersion((v) => v + 1);
                }}
              />
            )}
            {/* Velo de «Mover»: cubre justo la imagen visible y captura el
                puntero para desplazar la zona del recorte por proporción. */}
            {moveActive && overlayRect && overlayRect.w > 0 && overlayRect.h > 0 && (
              <canvas
                ref={moveOverlayRef}
                width={Math.max(1, Math.round(overlayRect.w))}
                height={Math.max(1, Math.round(overlayRect.h))}
                className="absolute z-20 cursor-grab touch-none active:cursor-grabbing"
                style={{
                  left: overlayRect.x,
                  top: overlayRect.y,
                  width: overlayRect.w,
                  height: overlayRect.h,
                  touchAction: "none",
                }}
                aria-label="Arrastra para desplazar la zona del recorte por proporción"
                onPointerDown={(e) => {
                  e.stopPropagation();
                  (e.target as HTMLCanvasElement).setPointerCapture(e.pointerId);
                  const startOffset = selected.cropOffset ?? { x: 0, y: 0 };
                  moveDragRef.current = { startX: e.clientX, startY: e.clientY, startOffset };
                  moveOffsetRef.current = startOffset;
                  setMoveOffset(startOffset);
                }}
                onPointerMove={(e) => {
                  if (!moveDragRef.current) return;
                  e.stopPropagation();
                  const offset = moveOffsetFromPointer(e);
                  if (!offset) return;
                  moveOffsetRef.current = offset;
                  setMoveOffset(offset);
                  setMoveDragVersion((v) => v + 1);
                }}
                onPointerUp={(e) => {
                  e.stopPropagation();
                  const drag = moveDragRef.current;
                  if (!drag) return;
                  // El desplazamiento final se calcula del puntero (no del
                  // estado, que puede ir un frame por detrás).
                  const offset = moveOffsetFromPointer(e) ?? moveOffsetRef.current ?? drag.startOffset;
                  moveDragRef.current = null;
                  moveOffsetRef.current = null;
                  setMoveOffset(null);
                  if (offset.x !== drag.startOffset.x || offset.y !== drag.startOffset.y) {
                    onCropOffsetChange?.(offset);
                  }
                }}
                onPointerCancel={() => {
                  moveDragRef.current = null;
                  moveOffsetRef.current = null;
                  setMoveOffset(null);
                  setMoveDragVersion((v) => v + 1);
                }}
              />
            )}
          </div>

          {mode === "slider" && (
            <label className="mt-2 block text-xs text-slate-500">
              Arrastra sobre la imagen o usa el deslizador para comparar:
              <input
                type="range"
                min={0}
                max={100}
                value={pos}
                onChange={(e) => setPos(Number(e.target.value))}
                className="w-full accent-cyan-600"
                aria-label="Comparar antes y después"
              />
            </label>
          )}

          {/* Original vs. resultado (dimensiones reales de salida) */}
          <dl className="mt-3 grid grid-cols-1 gap-x-4 gap-y-2 text-sm text-slate-700 sm:grid-cols-2">
            <div>
              <dt className="font-semibold">Original</dt>
              <dd>
                {selected.width} × {selected.height} px ·{" "}
                {formatBytes(selected.file.size)}
              </dd>
            </div>
            <div>
              <dt className="font-semibold">Resultado ({result.format.toUpperCase()})</dt>
              <dd>
                {result.width} × {result.height} px · {formatBytes(result.size)}
                {result.scaled ? " (aprox.)" : ""} ·{" "}
                {pct !== null && pct >= 0
                  ? `${pct} % más ligera`
                  : `${Math.abs(pct ?? 0)} % más pesada`}
                {result.scaled ? " (aprox.)" : ""}
              </dd>
            </div>
          </dl>
        </>
      )}
    </section>
  );
}
