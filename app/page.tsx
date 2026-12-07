"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Donations from "@/components/Donations";
import BatchSummaryCard from "@/components/BatchSummaryCard";
import ImagesPanelContent from "@/components/ImagesPanelContent";
import PreviewPanel from "@/components/PreviewPanel";
import SettingsPanelContent from "@/components/SettingsPanelContent";
import {
  ensureModel,
  subscribeModelStatus,
  type ModelStatus,
} from "@/lib/backgroundRemoval";
import { checkOutputSupport, downloadBlob, downloadResults, effectiveFormat, processImage, type ConcreteFormat } from "@/lib/imageProcessor";
import {
  individualIssuesOf,
  NO_PROGRESS_MS,
  summarizeBatch,
} from "@/lib/limits";
import {
  createEraseMask,
  ensureLama,
  ensureOpenCV,
  inpaintWithEngine,
  lamaAvailableFor,
  maskHasStrokes,
  subscribeEraseStatus,
  type EraseEngine,
  type EraseStatus,
} from "@/lib/objectRemoval";
import { buildRenamedName, parseStart, renamePreview } from "@/lib/rename";
import {
  DEFAULT_SETTINGS,
  SLOW_IMAGE_MS,
  SLOW_TOTAL_MS,
  type EditorSettings,
  type ImageItem,
} from "@/lib/types";

let counter = 0;
function nextId(): string {
  counter += 1;
  return `img-${Date.now()}-${counter}`;
}

async function readDimensions(file: File): Promise<{ width: number; height: number }> {
  // imageOrientation: "from-image" respeta la orientación EXIF de las
  // fotos verticales del móvil (si no, saldrían giradas).
  const bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
  const dims = { width: bitmap.width, height: bitmap.height };
  bitmap.close();
  return dims;
}

/** Decodifica una imagen a lienzo (su fuente editada, si la tiene). */
async function sourceToCanvas(item: ImageItem): Promise<HTMLCanvasElement> {
  if (item.editedCanvas) return item.editedCanvas;
  const bitmap = await createImageBitmap(item.file, { imageOrientation: "from-image" });
  const canvas = document.createElement("canvas");
  canvas.width = item.width;
  canvas.height = item.height;
  const ctx = canvas.getContext("2d");
  if (!ctx) {
    bitmap.close();
    throw new Error("No se pudo crear el lienzo de la imagen.");
  }
  ctx.drawImage(bitmap, 0, 0);
  bitmap.close();
  return canvas;
}

function formatElapsed(ms: number): string {
  const s = Math.floor(ms / 1000);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

/** Sección colapsable del acordeón móvil: encabezado siempre visible. */
function MobileSection({
  title,
  badge,
  open,
  onToggle,
  children,
}: {
  title: string;
  badge?: string;
  open: boolean;
  onToggle: () => void;
  children: React.ReactNode;
}) {
  return (
    <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={open}
        title={`Mostrar u ocultar la sección ${title}`}
        className="flex w-full items-center justify-between gap-2 px-4 py-3 text-left"
      >
        <span className="text-base font-bold text-slate-900">{title}</span>
        <span className="flex shrink-0 items-center gap-2">
          {badge && (
            <span className="rounded-full bg-cyan-100 px-2 py-0.5 text-xs font-bold text-cyan-800">
              {badge}
            </span>
          )}
          <span className="text-lg leading-none text-slate-500" aria-hidden>
            {open ? "▾" : "▸"}
          </span>
        </span>
      </button>
      {open && <div className="border-t border-slate-100">{children}</div>}
    </section>
  );
}

export default function Home() {
  const [items, setItems] = useState<ImageItem[]>([]);
  const [settings, setSettings] = useState<EditorSettings>(DEFAULT_SETTINGS);
  const [processing, setProcessing] = useState(false);
  const [progress, setProgress] = useState({ done: 0, total: 0 });
  const [notice, setNotice] = useState<string | null>(null);
  const [elapsedMs, setElapsedMs] = useState(0);
  const [slow, setSlow] = useState(false);
  const [heartbeat, setHeartbeat] = useState(false);
  const [summary, setSummary] = useState<string | null>(null);
  const [splitConfirmed, setSplitConfirmed] = useState(false);
  /** Imagen elegida para la vista previa (null = la primera cargada). */
  const [previewId, setPreviewId] = useState<string | null>(null);
  /** Estado del modelo de quitar fondo (descarga ~44 MB, una sola vez). */
  const [modelStatus, setModelStatus] = useState<ModelStatus>({ state: "idle", progress: 0 });
  /** Quitar elementos (borrador): motor, pincel y máscara por imagen. */
  const [eraseEngine, setEraseEngine] = useState<EraseEngine>("opencv");
  const [eraseBrushSize, setEraseBrushSize] = useState(30);
  const [eraseMode, setEraseMode] = useState<"add" | "erase">("add");
  const [eraseActive, setEraseActive] = useState(false);
  const [eraseStatus, setEraseStatus] = useState<EraseStatus>({
    opencv: { state: "idle", progress: 0 },
    lama: { state: "idle", progress: 0 },
  });
  const [eraseBusy, setEraseBusy] = useState(false);
  const [eraseHasMask, setEraseHasMask] = useState(false);
  const [eraseMaskVersion, setEraseMaskVersion] = useState(0);
  /** Máscaras por imagen (negro = conservar, blanco = borrar). */
  const eraseMasksRef = useRef(new Map<string, HTMLCanvasElement>());
  /** Paneles laterales flotantes: abiertos por defecto en escritorio, cerrados en móvil. */
  const [leftOpen, setLeftOpen] = useState(true);
  const [rightOpen, setRightOpen] = useState(true);
  /** Modal con la sección completa de donaciones (no tapa la vista previa). */
  const [showDonations, setShowDonations] = useState(false);

  // En móvil los paneles empiezan cerrados como cajones.
  useEffect(() => {
    if (window.innerWidth < 1024) {
      setLeftOpen(false);
      setRightOpen(false);
    }
  }, []);

  // Responsivo (<1024 px): la página se apila en una sola columna con
  // secciones colapsables (acordeón móvil). El escritorio no cambia.
  const [isMobile, setIsMobile] = useState(false);
  useEffect(() => {
    const mq = window.matchMedia("(max-width: 1023px)");
    const update = () => {
      setIsMobile(mq.matches);
      // Mantener la clase anti-flash sincronizada si cambia el tamaño.
      document.documentElement.classList.toggle("np-mobile", mq.matches);
    };
    update();
    mq.addEventListener("change", update);
    return () => mq.removeEventListener("change", update);
  }, []);

  /** Acordeón móvil: cada sección se abre/cierra por separado. */
  const [mobileOpen, setMobileOpen] = useState({
    images: true,
    settings: false,
    preview: false,
  });
  /** La preview solo se auto-abre una vez por lote, si el usuario no la cerró. */
  const previewDismissedRef = useRef(false);
  const prevItemsCountRef = useRef(0);
  const toggleMobile = useCallback((key: "images" | "settings" | "preview") => {
    if (key === "preview") {
      if (mobileOpen.preview) previewDismissedRef.current = true;
      else previewDismissedRef.current = false;
    }
    setMobileOpen((m) => ({ ...m, [key]: !m[key] }));
  }, [mobileOpen.preview]);

  // Al cargar las primeras imágenes, abrir sola la sección Preview, sin
  // cerrar la que el usuario está usando (el acordeón permite varias abiertas).
  useEffect(() => {
    const prev = prevItemsCountRef.current;
    prevItemsCountRef.current = items.length;
    if (items.length === 0) {
      previewDismissedRef.current = false;
      return;
    }
    if (prev === 0 && !previewDismissedRef.current) {
      setMobileOpen((m) => ({ ...m, preview: true }));
    }
  }, [items.length]);

  // Seguir el estado del modelo de quitar fondo (descarga, listo o error).
  useEffect(() => subscribeModelStatus(setModelStatus), []);

  // Seguir el estado de los motores de quitar elementos.
  useEffect(() => subscribeEraseStatus(setEraseStatus), []);

  // Al activar quitar fondo, empezar a descargar el modelo en segundo
  // plano para que no espere al pulsar Iniciar.
  useEffect(() => {
    if (settings.removeBackground) {
      ensureModel().catch(() => {
        // El error queda en modelStatus y se muestra en el aviso; el lote
        // lo reflejará por imagen sin detenerse.
      });
    }
    // Solo interesa el cambio del toggle.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [settings.removeBackground]);

  const cancelRef = useRef(false);
  const startTimeRef = useRef(0);
  const currentItemStartRef = useRef(0);
  /** Último momento con progreso visible (imagen terminada). */
  const lastProgressRef = useRef(0);

  // Cronómetro durante el procesado: actualiza cada 500 ms sin bloquear la UI.
  useEffect(() => {
    if (!processing) return;
    const id = setInterval(() => {
      const now = Date.now();
      setElapsedMs(now - startTimeRef.current);
      setSlow(now - startTimeRef.current > SLOW_TOTAL_MS || now - currentItemStartRef.current > SLOW_IMAGE_MS);
      // Latido: si no hay progreso visible desde hace > 8 s, avisar que
      // sigue trabajando (una imagen muy grande puede tardar sin que la
      // barra avance).
      setHeartbeat(now - lastProgressRef.current > NO_PROGRESS_MS);
    }, 500);
    return () => clearInterval(id);
  }, [processing]);

  // Liberar las URLs de vista previa al desmontar.
  useEffect(() => {
    return () => items.forEach((i) => { URL.revokeObjectURL(i.previewUrl); if (i.resultUrl) URL.revokeObjectURL(i.resultUrl); });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const addFiles = useCallback(async (files: File[]) => {
    const imageFiles = files.filter((f) => f.type.startsWith("image/"));
    if (imageFiles.length === 0) {
      setNotice("No se encontró ninguna imagen en los archivos elegidos.");
      return;
    }
    setNotice(null);
    setSummary(null);
    setSplitConfirmed(false);
    for (const file of imageFiles) {
      try {
        const { width, height } = await readDimensions(file);
        const item: ImageItem = {
          id: nextId(),
          file,
          previewUrl: URL.createObjectURL(file),
          width,
          height,
          status: "pendiente",
        };
        setItems((prev) => [...prev, item]);
      } catch {
        const item: ImageItem = {
          id: nextId(),
          file,
          previewUrl: URL.createObjectURL(file),
          width: 0,
          height: 0,
          status: "error",
          error: "Este navegador no puede leer este formato de imagen (archivo no legible o corrupto).",
        };
        setItems((prev) => [...prev, item]);
      }
    }
  }, []);

  const removeItem = useCallback((id: string) => {
    eraseMasksRef.current.delete(id);
    setItems((prev) => {
      const item = prev.find((i) => i.id === id);
      if (item) { URL.revokeObjectURL(item.previewUrl); if (item.resultUrl) URL.revokeObjectURL(item.resultUrl); }
      return prev.filter((i) => i.id !== id);
    });
    setSplitConfirmed(false);
  }, []);

  const clearAll = useCallback(() => {
    items.forEach((i) => { URL.revokeObjectURL(i.previewUrl); if (i.resultUrl) URL.revokeObjectURL(i.resultUrl); });
    eraseMasksRef.current.clear();
    setEraseHasMask(false);
    setItems([]);
    setNotice(null);
    setSummary(null);
    setSplitConfirmed(false);
    setPreviewId(null);
  }, [items]);

  /**
   * Volver a procesar: las imágenes ya listas, con error u omitidas
   * vuelven a «pendiente» para procesarlas de nuevo con los ajustes
   * actuales. Sin esto, tras un lote Iniciar quedaba deshabilitado
   * («0 válidas para procesar») y la única salida era volver a subir
   * las imágenes. Se liberan los resultados anteriores (sus URLs) para
   * no ofrecer descargas con ajustes viejos.
   */
  const resetResults = useCallback(() => {
    setItems((prev) =>
      prev.map((i) => {
        if (i.status !== "listo" && i.status !== "error" && i.status !== "omitido") return i;
        if (i.resultUrl) URL.revokeObjectURL(i.resultUrl);
        return {
          ...i,
          status: "pendiente" as const,
          error: undefined,
          resultBlob: undefined,
          resultUrl: undefined,
          resultName: undefined,
          resultSize: undefined,
          resultWidth: undefined,
          resultHeight: undefined,
        };
      }),
    );
    setNotice(null);
    setSummary(null);
    setSplitConfirmed(false);
  }, []);

  /** Imagen de la vista previa: la elegida, o la primera si se quitó. */
  const previewSelectedId = items.some((i) => i.id === previewId)
    ? previewId
    : (items[0]?.id ?? null);

  const selectedItem = items.find((i) => i.id === previewSelectedId) ?? null;

  /* ---------- Quitar elementos (borrador) ---------- */

  const getEraseMask = useCallback((item: ImageItem): HTMLCanvasElement => {
    let mask = eraseMasksRef.current.get(item.id);
    if (!mask) {
      mask = createEraseMask(item.width, item.height);
      eraseMasksRef.current.set(item.id, mask);
    }
    return mask;
  }, []);

  // Al cambiar de imagen con el pincel activo, preparar su máscara para
  // que se pueda pintar sin esperar (si no existe, pintar no haría nada).
  useEffect(() => {
    if (!eraseActive) return;
    const item = selectedItem;
    if (item && item.width > 0) {
      const mask = getEraseMask(item);
      setEraseHasMask(maskHasStrokes(mask));
      setEraseMaskVersion((v) => v + 1);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [previewSelectedId, eraseActive]);

  const handleEraseActiveChange = useCallback(
    (active: boolean) => {
      setEraseActive(active);
      if (active && selectedItem && selectedItem.width > 0) {
        const mask = getEraseMask(selectedItem);
        setEraseHasMask(maskHasStrokes(mask));
        setEraseMaskVersion((v) => v + 1);
      }
    },
    [selectedItem, getEraseMask],
  );

  const handleEraseEngineChange = useCallback((engine: EraseEngine) => {
    setEraseEngine(engine);
    // El motor se descarga al elegirlo aquí (o al pulsar «Quitar»);
    // abrir la sección ya no precarga nada (v1.7.5: el arranque de
    // OpenCV congelaba la página). Si ya está listo, no se descarga.
    if (engine === "lama") void ensureLama().catch(() => {});
    else void ensureOpenCV().catch(() => {});
  }, []);

  /** Campos para marcar obsoleto un resultado anterior: tras borrar
      elementos, la fuente cambió y hay que reprocesar. */
  const staleResultFields = (i: ImageItem): Partial<ImageItem> => {
    if (i.status !== "listo" && i.status !== "error" && i.status !== "omitido") return {};
    if (i.resultUrl) URL.revokeObjectURL(i.resultUrl);
    return {
      status: "pendiente" as const,
      error: undefined,
      resultBlob: undefined,
      resultUrl: undefined,
      resultName: undefined,
      resultSize: undefined,
      resultWidth: undefined,
      resultHeight: undefined,
    };
  };

  const handleEraseApply = useCallback(async () => {
    const item = selectedItem;
    if (!item || eraseBusy) return;
    const mask = eraseMasksRef.current.get(item.id);
    if (!mask || !maskHasStrokes(mask)) {
      setNotice("Pinta primero sobre la imagen lo que quieras quitar.");
      return;
    }
    setEraseBusy(true);
    try {
      const source = await sourceToCanvas(item);
      const result = await inpaintWithEngine(eraseEngine, source, mask);
      setItems((prev) =>
        prev.map((i) => {
          if (i.id !== item.id) return i;
          return {
            ...i,
            ...staleResultFields(i),
            editedBackup: i.editedCanvas ?? null,
            editedCanvas: result,
            editedVersion: (i.editedVersion ?? 0) + 1,
          };
        }),
      );
      // La máscara ya se aplicó: se limpia para pintar otra zona.
      eraseMasksRef.current.set(item.id, createEraseMask(item.width, item.height));
      setEraseHasMask(false);
      setEraseMaskVersion((v) => v + 1);
      setSummary(null);
      setNotice(`✅ Elementos quitados de ${item.file.name}. Pulsa Iniciar para procesarla con los ajustes actuales.`);
    } catch (err) {
      setNotice(
        `⚠️ No se pudo quitar lo pintado: ${err instanceof Error ? err.message : "error desconocido."}`,
      );
    } finally {
      setEraseBusy(false);
    }
  }, [selectedItem, eraseBusy, eraseEngine]);

  const handleEraseClearMask = useCallback(() => {
    const item = selectedItem;
    if (!item) return;
    eraseMasksRef.current.set(item.id, createEraseMask(item.width, item.height));
    setEraseHasMask(false);
    setEraseMaskVersion((v) => v + 1);
  }, [selectedItem]);

  const handleEraseUndo = useCallback(() => {
    const item = selectedItem;
    if (!item || item.editedBackup === undefined) return;
    setItems((prev) =>
      prev.map((i) => {
        if (i.id !== item.id) return i;
        return {
          ...i,
          ...staleResultFields(i),
          editedCanvas: i.editedBackup ?? undefined,
          editedBackup: undefined,
          editedVersion: (i.editedVersion ?? 0) + 1,
        };
      }),
    );
    setSummary(null);
    setNotice("↩ Deshecho el último borrado.");
  }, [selectedItem]);

  const handleEraseResetOriginal = useCallback(() => {
    const item = selectedItem;
    if (!item || !item.editedCanvas) return;
    setItems((prev) =>
      prev.map((i) => {
        if (i.id !== item.id) return i;
        return {
          ...i,
          ...staleResultFields(i),
          editedCanvas: undefined,
          editedBackup: undefined,
          editedVersion: (i.editedVersion ?? 0) + 1,
        };
      }),
    );
    setSummary(null);
    setNotice("Imagen restaurada a la original.");
  }, [selectedItem]);

  /** LaMa IA solo cuando la imagen cabe en 512×512. */
  const eraseLamaAvailable = selectedItem
    ? lamaAvailableFor(selectedItem.width, selectedItem.height)
    : false;
  const eraseLamaReason =
    selectedItem && !eraseLamaAvailable
      ? `LaMa IA solo funciona con imágenes de 512×512 o menos (esta es ${selectedItem.width}×${selectedItem.height}).`
      : undefined;
  const currentEraseMask = selectedItem
    ? (eraseMasksRef.current.get(selectedItem.id) ?? null)
    : null;
  const eraseProps = {
    active: eraseActive,
    onActiveChange: handleEraseActiveChange,
    engine: eraseEngine,
    onEngineChange: handleEraseEngineChange,
    brushSize: eraseBrushSize,
    onBrushSizeChange: setEraseBrushSize,
    mode: eraseMode,
    onModeChange: setEraseMode,
    hasMask: eraseHasMask,
    hasEdit: !!selectedItem?.editedCanvas,
    canUndo: selectedItem?.editedBackup !== undefined,
    busy: eraseBusy,
    lamaAvailable: eraseLamaAvailable,
    lamaUnavailableReason: eraseLamaReason,
    status: eraseStatus,
    onApply: handleEraseApply,
    onClearMask: handleEraseClearMask,
    onUndo: handleEraseUndo,
    onResetOriginal: handleEraseResetOriginal,
  };

  /* ---------- Recorte libre ---------- */

  /** Zona dibujada sobre la vista previa (o null para quitar el recorte).
      La fuente cambia: el resultado anterior queda obsoleto y la vista
      previa se regenera (editedVersion). */
  const handleFreeCropChange = useCallback(
    (rect: { x: number; y: number; w: number; h: number } | null) => {
      const item = selectedItem;
      if (!item) return;
      setItems((prev) =>
        prev.map((i) =>
          i.id === item.id
            ? {
                ...i,
                ...staleResultFields(i),
                freeCrop: rect,
                editedVersion: (i.editedVersion ?? 0) + 1,
              }
            : i,
        ),
      );
      setSummary(null);
      if (rect) {
        setNotice(
          `✂️ Recorte libre aplicado a ${item.file.name}. Pulsa Iniciar para procesarla con los ajustes actuales.`,
        );
      }
    },
    [selectedItem],
  );

  /* ---------- Reordenar, pegar y PDF ---------- */

  /** Mover una imagen arrastrando: fromId queda justo antes de toId. */
  const reorderItems = useCallback((fromId: string, toId: string) => {
    setItems((prev) => {
      const fromIdx = prev.findIndex((i) => i.id === fromId);
      const toIdx = prev.findIndex((i) => i.id === toId);
      if (fromIdx < 0 || toIdx < 0 || fromIdx === toIdx) return prev;
      const next = [...prev];
      const [moved] = next.splice(fromIdx, 1);
      next.splice(toIdx, 0, moved);
      return next;
    });
    setSplitConfirmed(false);
  }, []);

  /** Pegar una imagen desde el portapapeles (botón 📋). Si el navegador
      no da permiso, se le pide al usuario que pulse Ctrl+V. */
  const handlePaste = useCallback(async () => {
    try {
      const clipboard = navigator.clipboard;
      if (!clipboard || typeof clipboard.read !== "function") {
        setNotice("Este navegador no permite leer el portapapeles con el botón: pulsa Ctrl+V (o ⌘V) sobre la página para pegar la imagen.");
        return;
      }
      const clipboardItems = await clipboard.read();
      const files: File[] = [];
      for (const ci of clipboardItems) {
        for (const type of ci.types) {
          if (type.startsWith("image/")) {
            const blob = await ci.getType(type);
            files.push(new File([blob], "imagen-pegada.png", { type: blob.type || "image/png" }));
          }
        }
      }
      if (files.length === 0) {
        setNotice("No hay ninguna imagen en el portapapeles. Copia una imagen (o una captura) y prueba de nuevo.");
        return;
      }
      await addFiles(files);
    } catch {
      setNotice("No se pudo leer el portapapeles (permiso denegado): pulsa Ctrl+V (o ⌘V) sobre la página para pegar la imagen.");
    }
  }, [addFiles]);

  // Pegar con Ctrl+V / ⌘V en cualquier parte de la página.
  useEffect(() => {
    const onPasteEvent = (e: ClipboardEvent) => {
      const files = Array.from(e.clipboardData?.files ?? []).filter((f) =>
        f.type.startsWith("image/"),
      );
      if (files.length === 0) return;
      e.preventDefault();
      void addFiles(files);
    };
    window.addEventListener("paste", onPasteEvent);
    return () => window.removeEventListener("paste", onPasteEvent);
  }, [addFiles]);

  /** Descargar las procesadas en un PDF (una imagen por página). */
  const handleDownloadPdf = useCallback(async () => {
    try {
      const { buildPdf } = await import("@/lib/pdf");
      const { blob, included, skipped } = await buildPdf(items);
      downloadBlob(blob, "imagenes-procesadas.pdf");
      setNotice(
        `📄 PDF descargado con ${included} imagen${included === 1 ? "" : "es"}.` +
          (skipped > 0 ? ` ${skipped} no se ${skipped === 1 ? "pudo añadir" : "pudieron añadir"}.` : ""),
      );
    } catch (err) {
      setNotice(
        err instanceof Error ? `⚠️ ${err.message}` : "⚠️ No se pudo generar el PDF.",
      );
    }
  }, [items]);
  const batchSummary = useMemo(() => summarizeBatch(items), [items]);

  /** Peso acumulado en memoria de los resultados listos (los blobs del ZIP). */
  const memoryReadyBytes = useMemo(
    () => items.filter((i) => i.status === "listo" && i.resultSize).reduce((sum, i) => sum + (i.resultSize ?? 0), 0),
    [items],
  );

  /* ---------- Renombrado: vista previa en vivo ---------- */
  // Con quitar fondo, JPG se fuerza a PNG: los nombres usan el formato efectivo.
  // Con formato «original», cada archivo conserva su propia extensión.
  const renameInfo = useMemo(() => {
    const eligible = items.filter((i) => i.status !== "error" && i.status !== "omitido");
    return renamePreview(
      settings.rename,
      (idx) => effectiveFormat(settings, eligible[idx]) as ConcreteFormat,
      eligible.length,
    );
  }, [items, settings]);

  const startProcessing = useCallback(
    async (opts?: { split?: boolean }) => {
      if (processing) return;
      const allowSplit = opts?.split === true || splitConfirmed;

      // 1) Límites duros de lote: no procesar a ciegas. Sin confirmación
      // de dividir, no iniciar si se excede alguno.
      const batchBefore = summarizeBatch(items);
      if (batchBefore.blocked && !allowSplit) {
        setNotice(
          `⚠️ Límite del lote excedido: ${batchBefore.hardIssues.join(" · ")}. Quita imágenes o usa «Procesar solo las primeras que caben» para dividir el lote.`,
        );
        return;
      }

      // 2) Validación ANTES de procesar (no detiene el lote: marca y excluye).
      let working: ImageItem[] = items.map((i) => ({ ...i }));
      // Con quitar fondo, JPG se fuerza a PNG (transparencia): se valida
      // el formato efectivo, no el elegido.
      const outputFormat = effectiveFormat(settings);
      const outputError = await checkOutputSupport(outputFormat);
      if (outputError) {
        working = working.map((i) =>
          i.status === "pendiente" ? { ...i, status: "error" as const, error: outputError } : i,
        );
        setItems(working);
        // El resumen cuenta también lo ya listo de antes: sin eso, tras
        // un lote anterior decía «0 procesadas» aunque la lista siguiera
        // mostrando resultados válidos.
        const readyBefore = working.filter((i) => i.status === "listo").length;
        const errorsNow = working.filter((i) => i.status === "error").length;
        setSummary(
          `${readyBefore > 0 ? `${readyBefore} listas de antes · ` : ""}0 procesadas en este intento · ${errorsNow} con error. Motivo: ${outputError}`,
        );
        setNotice(
          "⚠️ No se pudo procesar ninguna imagen: el formato de salida no está soportado en este navegador." +
            (readyBefore > 0 ? " Los resultados anteriores se conservan y se pueden descargar." : ""),
        );
        return;
      }
      // Quitar fondo ya está integrado: si el modelo falla, cada imagen
      // se marca con su motivo en el proceso (try/catch por imagen) y el
      // resto del lote continúa. No se bloquea aquí.
      // Imágenes que superan el límite individual (25 MB o 100 MP):
      // omitidas con su motivo exacto, no rompen el lote.
      working = working.map((i) => {
        if (i.status !== "pendiente") return i;
        const reasons = individualIssuesOf(i);
        return reasons.length > 0
          ? { ...i, status: "omitido" as const, error: `Supera el límite por imagen: ${reasons.join("; ")}.` }
          : i;
      });

      // Recalcular el lote tras marcar las omitidas: las candidatas son
      // las pendientes que quedan, y el subconjunto que cabe son las
      // primeras en orden que respetan 30 / 200 MB / 200 MP.
      const batch = summarizeBatch(working);
      if (batch.blocked && !allowSplit) {
        setItems(working);
        setNotice(
          `⚠️ Límite del lote excedido: ${batch.hardIssues.join(" · ")}. Quita imágenes o usa «Procesar solo las primeras que caben» para dividir el lote.`,
        );
        return;
      }
      let eligible = batch.candidates;
      if (allowSplit && batch.fit.length < batch.candidates.length) {
        const fitIds = new Set(batch.fit.map((i) => i.id));
        working = working.map((i) =>
          i.status === "pendiente" && !fitIds.has(i.id)
            ? { ...i, status: "omitido" as const, error: "Quedó fuera del lote dividido (máx. 30 imágenes / 200 MB / 200 MP en total)." }
            : i,
        );
        eligible = batch.fit;
      }

      if (eligible.length === 0) {
        setItems(working);
        const readyBefore = working.filter((i) => i.status === "listo").length;
        const failed = working.filter((i) => i.status === "error").length;
        const omitted = working.filter((i) => i.status === "omitido").length;
        setSummary(
          `${readyBefore > 0 ? `${readyBefore} listas de antes · ` : ""}0 procesadas en este intento · ${failed} con error · ${omitted} omitidas. Revisa los motivos en cada imagen.`,
        );
        setNotice("⚠️ No quedó ninguna imagen válida para procesar.");
        return;
      }

      // 3) Renombrado: inicio inválido → aviso y nombres originales (no bloquea).
      let startIndex = 1;
      let renameOk = true;
      if (settings.rename.enabled) {
        const parsed = parseStart(settings.rename.sequence, settings.rename.start);
        if (!parsed.ok) {
          renameOk = false;
          setNotice(`⚠️ ${parsed.error} Se procesará con los nombres originales.`);
        } else {
          startIndex = parsed.index;
        }
      }

      // 4) Proceso secuencial (una a una, nunca en paralelo), con
      // try/catch por imagen y cancelación.
      setItems(working);
      setProcessing(true);
      setNotice(null);
      setSummary(null);
      setSlow(false);
      setHeartbeat(false);
      setElapsedMs(0);
      setProgress({ done: 0, total: eligible.length });
      cancelRef.current = false;
      startTimeRef.current = Date.now();
      currentItemStartRef.current = Date.now();
      lastProgressRef.current = Date.now();

      let cancelled = false;
      for (let idx = 0; idx < eligible.length; idx++) {
        const item = eligible[idx];
        if (cancelRef.current) { cancelled = true; break; }
        currentItemStartRef.current = Date.now();
        setItems((prev) => prev.map((i) => (i.id === item.id ? { ...i, status: "procesando" } : i)));
        const renamed =
          settings.rename.enabled && renameOk
            ? buildRenamedName(
                settings.rename,
                startIndex,
                idx,
                effectiveFormat(settings, item) as ConcreteFormat,
              )
            : undefined;
        try {
          const result = await processImage(item, settings, renamed);
          const resultUrl = URL.createObjectURL(result.blob);
          setItems((prev) =>
            prev.map((i) =>
              i.id === item.id
                ? {
                    ...i,
                    status: "listo",
                    resultBlob: result.blob,
                    resultUrl,
                    resultName: result.name,
                    resultSize: result.blob.size,
                    resultWidth: result.width,
                    resultHeight: result.height,
                  }
                : i,
            ),
          );
        } catch (err) {
          setItems((prev) =>
            prev.map((i) =>
              i.id === item.id
                ? { ...i, status: "error", error: err instanceof Error ? err.message : "Error al procesar la imagen." }
                : i,
            ),
          );
        }
        setProgress((p) => ({ ...p, done: p.done + 1 }));
        // Progreso visible: esta imagen ya terminó.
        lastProgressRef.current = Date.now();
        // Ceder a la UI entre imágenes para que Cancelar y la barra de
        // progreso respondan: nunca un bucle síncrono largo. Los blobs de
        // resultado se conservan en memoria porque el ZIP los necesita;
        // su peso acumulado se muestra en el panel de progreso.
        await new Promise((resolve) => setTimeout(resolve, 0));
      }

      setProcessing(false);
      setItems((prev) => {
        const ok = prev.filter((i) => i.status === "listo").length;
        const bad = prev.filter((i) => i.status === "error").length;
        const omitted = prev.filter((i) => i.status === "omitido").length;
        const pendingLeft = prev.filter((i) => i.status === "pendiente" || i.status === "procesando").length;
        const parts = [`${ok} procesada${ok === 1 ? "" : "s"}`, `${bad} con error`, `${omitted} omitida${omitted === 1 ? "" : "s"}`];
        if (cancelled) parts.push(`proceso cancelado (${pendingLeft} sin procesar, las ya listas se pueden descargar)`);
        setSummary(parts.join(" · ") + ".");
        setNotice(
          bad === 0 && !cancelled
            ? `✅ ${ok} imagen${ok === 1 ? "" : "es"} procesada${ok === 1 ? "" : "s"}. Ya puedes descargar.`
            : `⚠️ ${ok} procesada${ok === 1 ? "" : "s"}, ${bad} con error y ${omitted} omitida${omitted === 1 ? "" : "s"}. Las correctas se pueden descargar.`,
        );
        return prev;
      });
    },
    [items, settings, processing, splitConfirmed],
  );

  const handleCancel = useCallback(() => {
    cancelRef.current = true;
    setNotice("Cancelando… se terminará la imagen actual y se conservará lo ya procesado.");
  }, []);

  /** Dividir el lote: procesar solo las primeras imágenes que caben. */
  const handleSplit = useCallback(() => {
    setSplitConfirmed(true);
    void startProcessing({ split: true });
  }, [startProcessing]);

  const handleDownload = useCallback(async () => {
    try {
      await downloadResults(items);
    } catch (err) {
      setNotice(err instanceof Error ? err.message : "No se pudo generar la descarga.");
    }
  }, [items]);

  const readyCount = items.filter((i) => i.status === "listo").length;
  const failedItems = items.filter((i) => i.status === "error");

  return (
    <div className="flex h-dvh flex-col overflow-hidden bg-slate-100">
      {/* Barra superior compacta */}
      <header className="z-40 flex h-12 shrink-0 items-center justify-between gap-3 border-b border-slate-200 bg-white/90 px-3 backdrop-blur sm:px-4">
        <div className="flex min-w-0 items-center gap-2">
          <span className="text-xl" aria-hidden>
            🖼️
          </span>
          <h1 className="truncate text-lg font-extrabold tracking-tight text-slate-900">NousPixel</h1>
          <span className="hidden truncate text-xs font-semibold text-cyan-700 sm:block">
            por NousLogic · «La razón ordena el cosmos»
          </span>
        </div>
        <p className="hidden shrink-0 text-xs text-slate-500 md:block">
          100% en tu navegador · sin subir nada · máx. 30 imágenes · 25 MB por imagen
        </p>
      </header>

      {!isMobile && (
        <div className="np-desktop-root relative min-h-0 flex-1">
        {/* Escenario central: la vista previa ocupa toda la pantalla */}
        <div
          className={`absolute inset-0 flex flex-col transition-all duration-300 ${leftOpen ? "lg:pl-[364px]" : ""} ${rightOpen ? "lg:pr-[364px]" : ""}`}
          onDragOver={(e) => {
            e.preventDefault();
          }}
          onDrop={(e) => {
            e.preventDefault();
            if (processing) return;
            const files = Array.from(e.dataTransfer.files);
            if (files.length > 0) void addFiles(files);
          }}
        >
          <div className="min-h-0 flex-1">
          {items.length === 0 ? (
            <div className="flex h-full flex-col items-center justify-center gap-3 px-6 text-center">
              <span className="text-6xl" aria-hidden>
                🖼️
              </span>
              <p className="text-xl font-bold text-slate-800">Tu vista previa aparecerá aquí</p>
              <p className="max-w-md text-sm text-slate-500">
                Carga una o varias imágenes desde el panel de la izquierda (o arrástralas
                hasta aquí) y verás el antes y el después con tus ajustes en tiempo real.
              </p>
              <button
                type="button"
                onClick={() => setLeftOpen(true)}
                title="Abrir panel de imágenes"
                className="rounded-xl bg-cyan-600 px-5 py-2.5 text-sm font-bold text-white hover:bg-cyan-700 lg:hidden"
              >
                🖼 Imágenes
              </button>
            </div>
          ) : (
            <PreviewPanel
              items={items}
              selectedId={previewSelectedId}
              onSelect={setPreviewId}
              settings={settings}
              processing={processing}
              fill
              modelStatus={modelStatus}
              eraseActive={eraseActive}
              eraseMask={currentEraseMask}
              eraseMaskVersion={eraseMaskVersion}
              eraseBrushSize={eraseBrushSize}
              eraseMode={eraseMode}
              onMaskChange={setEraseHasMask}
              onFreeCropChange={handleFreeCropChange}
            />
          )}
          </div>

          {/* Resumen del lote al pie del preview (no en el panel de imágenes) */}
          {items.length > 0 && !processing && (
            <div className="max-h-[36vh] shrink-0 overflow-y-auto px-3 pb-3 sm:px-4">
              <div className="mx-auto w-full max-w-3xl">
                <BatchSummaryCard batchSummary={batchSummary} onSplit={handleSplit} />
              </div>
            </div>
          )}
        </div>

        {/* Fondo oscuro en móvil cuando un cajón está abierto: tocar fuera lo cierra */}
        {(leftOpen || rightOpen) && (
          <button
            type="button"
            aria-label="Cerrar paneles"
            title="Cerrar paneles"
            onClick={() => {
              setLeftOpen(false);
              setRightOpen(false);
            }}
            className="fixed inset-0 z-20 bg-black/40 lg:hidden"
          />
        )}

        {/* Panel izquierdo flotante: adjuntar imágenes */}
        <aside
          aria-label="Panel de imágenes"
          className={`fixed top-[60px] bottom-3 left-3 z-30 flex w-[min(340px,calc(100vw-1.5rem))] flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white/90 shadow-xl backdrop-blur transition-transform duration-300 ${
            leftOpen ? "translate-x-0" : "-translate-x-[calc(100%+1rem)]"
          }`}
        >
          <ImagesPanelContent
            items={items}
            batchSummary={batchSummary}
            processing={processing}
            progress={progress}
            elapsedLabel={formatElapsed(elapsedMs)}
            slow={slow}
            heartbeat={heartbeat}
            summary={summary}
            notice={notice}
            failedItems={failedItems}
            readyCount={readyCount}
            memoryReadyBytes={memoryReadyBytes}
            removeBackground={settings.removeBackground}
            modelStatus={modelStatus}
            onAddFiles={addFiles}
            onRemoveItem={removeItem}
            selectedId={previewSelectedId}
            onSelectImage={setPreviewId}
            onReorder={reorderItems}
            onPaste={handlePaste}
            onStart={() => void startProcessing()}
            onSplit={handleSplit}
            onCancel={handleCancel}
            onDownload={handleDownload}
            onDownloadPdf={handleDownloadPdf}
            onClear={clearAll}
            onShowDonations={() => setShowDonations(true)}
            onResetResults={resetResults}
            onHide={() => setLeftOpen(false)}
          />
        </aside>

        {/* Panel derecho flotante: configuraciones */}
        <aside
          aria-label="Panel de ajustes"
          className={`fixed top-[60px] bottom-3 right-3 z-30 flex w-[min(340px,calc(100vw-1.5rem))] flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white/90 shadow-xl backdrop-blur transition-transform duration-300 ${
            rightOpen ? "translate-x-0" : "translate-x-[calc(100%+1rem)]"
          }`}
        >
          <SettingsPanelContent
            items={items}
            settings={settings}
            onSettingsChange={setSettings}
            processing={processing}
            modelStatus={modelStatus}
            renameInfo={renameInfo}
            erase={eraseProps}
            onHide={() => setRightOpen(false)}
          />
        </aside>

        {/* Pestañas en el borde para reabrir los paneles (escritorio) */}
        {!leftOpen && (
          <button
            type="button"
            onClick={() => setLeftOpen(true)}
            className="fixed top-1/2 left-0 z-30 hidden -translate-y-1/2 rounded-r-xl bg-white/90 px-2 py-4 text-sm font-bold text-cyan-700 shadow-lg ring-1 ring-slate-200 backdrop-blur hover:bg-white lg:block"
            aria-label="Abrir panel de imágenes"
            title="Abrir panel de imágenes"
          >
            › <span className="hidden xl:inline">Imágenes</span>
          </button>
        )}
        {!rightOpen && (
          <button
            type="button"
            onClick={() => setRightOpen(true)}
            className="fixed top-1/2 right-0 z-30 hidden -translate-y-1/2 rounded-l-xl bg-white/90 px-2 py-4 text-sm font-bold text-cyan-700 shadow-lg ring-1 ring-slate-200 backdrop-blur hover:bg-white lg:block"
            aria-label="Abrir panel de ajustes"
            title="Abrir panel de ajustes"
          >
            <span className="hidden xl:inline">Ajustes</span> ‹
          </button>
        )}

        {/* Botones flotantes para abrir los cajones (móvil) */}
        {!leftOpen && (
          <button
            type="button"
            onClick={() => setLeftOpen(true)}
            title="Abrir panel de imágenes"
            className="fixed bottom-4 left-4 z-30 rounded-full bg-cyan-600 px-4 py-2.5 text-sm font-bold text-white shadow-lg hover:bg-cyan-700 lg:hidden"
          >
            🖼 Imágenes
          </button>
        )}
        {!rightOpen && (
          <button
            type="button"
            onClick={() => setRightOpen(true)}
            title="Abrir panel de ajustes"
            className="fixed bottom-4 right-4 z-30 rounded-full bg-cyan-600 px-4 py-2.5 text-sm font-bold text-white shadow-lg hover:bg-cyan-700 lg:hidden"
          >
            ⚙ Ajustes
          </button>
        )}
        </div>
      )}

      {isMobile && (
        <div className="flex min-h-0 flex-1 flex-col">
          <div className="min-h-0 flex-1 overflow-y-auto">
            <div className="mx-auto flex w-full max-w-2xl flex-col gap-3 px-3 pt-3 pb-24">
              <MobileSection
                title="🖼 Tus imágenes"
                badge={
                  items.length > 0
                    ? `${items.length} cargada${items.length === 1 ? "" : "s"}`
                    : undefined
                }
                open={mobileOpen.images}
                onToggle={() => toggleMobile("images")}
              >
                <ImagesPanelContent
                  items={items}
                  batchSummary={batchSummary}
                  processing={processing}
                  progress={progress}
                  elapsedLabel={formatElapsed(elapsedMs)}
                  slow={slow}
                  heartbeat={heartbeat}
                  summary={summary}
                  notice={notice}
                  failedItems={failedItems}
                  readyCount={readyCount}
                  memoryReadyBytes={memoryReadyBytes}
                  removeBackground={settings.removeBackground}
                  modelStatus={modelStatus}
                  onAddFiles={addFiles}
                  onRemoveItem={removeItem}
                  selectedId={previewSelectedId}
                  onSelectImage={setPreviewId}
                  onReorder={reorderItems}
                  onPaste={handlePaste}
                  onStart={() => void startProcessing()}
                  onSplit={handleSplit}
                  onCancel={handleCancel}
                  onDownload={handleDownload}
                  onDownloadPdf={handleDownloadPdf}
                  onClear={clearAll}
                  onShowDonations={() => setShowDonations(true)}
                  onResetResults={resetResults}
                />
              </MobileSection>

              <MobileSection
                title="⚙️ Configuración"
                open={mobileOpen.settings}
                onToggle={() => toggleMobile("settings")}
              >
                <SettingsPanelContent
                  items={items}
                  settings={settings}
                  onSettingsChange={setSettings}
                  processing={processing}
                  modelStatus={modelStatus}
                  renameInfo={renameInfo}
                  erase={eraseProps}
                />
              </MobileSection>

              <MobileSection
                title="👁️ Preview"
                open={mobileOpen.preview}
                onToggle={() => toggleMobile("preview")}
              >
                {items.length === 0 ? (
                  <p className="px-4 py-4 text-sm text-slate-500">
                    Carga imágenes en «Tus imágenes» y aquí verás el antes y el
                    después con tus ajustes en tiempo real.
                  </p>
                ) : (
                  <>
                    <PreviewPanel
                      items={items}
                      selectedId={previewSelectedId}
                      onSelect={setPreviewId}
                      settings={settings}
                      processing={processing}
                      bare
                      modelStatus={modelStatus}
                              eraseActive={eraseActive}
                      eraseMask={currentEraseMask}
                      eraseMaskVersion={eraseMaskVersion}
                      eraseBrushSize={eraseBrushSize}
                      eraseMode={eraseMode}
                      onMaskChange={setEraseHasMask}
                      onFreeCropChange={handleFreeCropChange}
                    />
                    {/* Resumen del lote al pie del preview */}
                    {!processing && (
                      <div className="px-4 pb-4">
                        <BatchSummaryCard batchSummary={batchSummary} onSplit={handleSplit} />
                      </div>
                    )}
                  </>
                )}
              </MobileSection>

              <p className="pb-2 text-center text-xs text-slate-400">
                Tus imágenes nunca salen de tu dispositivo · NousPixel por NousLogic
              </p>
            </div>
          </div>

          {items.length > 0 && (
            <div className="fixed inset-x-0 bottom-0 z-40 border-t border-slate-200 bg-white/95 px-3 pt-2.5 pb-[calc(0.625rem+env(safe-area-inset-bottom))] shadow-[0_-4px_16px_rgba(0,0,0,0.08)] backdrop-blur">
              <div className="mx-auto flex max-w-2xl gap-2">
                <button
                  type="button"
                  onClick={
                    !processing && batchSummary.candidates.length === 0 && readyCount > 0
                      ? resetResults
                      : () => void startProcessing()
                  }
                  disabled={
                    processing ||
                    (batchSummary.candidates.length === 0 && readyCount === 0) ||
                    (batchSummary.candidates.length > 0 && batchSummary.blocked)
                  }
                  title="Iniciar el procesado o volver a procesar con los ajustes actuales"
                  className="flex-1 rounded-xl bg-cyan-600 px-6 py-3 text-base font-bold text-white shadow hover:bg-cyan-700 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {processing
                    ? settings.removeBackground
                      ? "Quitando fondo…"
                      : "Procesando…"
                    : !processing && batchSummary.candidates.length === 0 && readyCount > 0
                      ? "↻ Volver a procesar"
                      : "▶ Iniciar"}
                </button>
                <button
                  type="button"
                  onClick={handleDownload}
                  disabled={processing || readyCount === 0}
                  title="Descargar las imágenes procesadas"
                  className="rounded-xl bg-emerald-600 px-4 py-3 text-sm font-bold text-white shadow hover:bg-emerald-700 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  ⬇ Descargar{readyCount > 0 ? ` (${readyCount})` : ""}
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Modal de donaciones (la sección completa, fuera de la vista previa) */}
      {showDonations && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Apoya NousPixel"
        >
          <div className="max-h-[85vh] w-full max-w-lg overflow-y-auto rounded-2xl bg-white p-4 shadow-2xl">
            <div className="flex justify-end">
              <button
                type="button"
                onClick={() => setShowDonations(false)}
                className="rounded-lg px-2 py-1 text-sm font-bold text-slate-500 hover:bg-slate-100"
                aria-label="Cerrar donaciones"
                title="Cerrar donaciones"
              >
                ✕ Cerrar
              </button>
            </div>
            <Donations compact />
          </div>
        </div>
      )}
    </div>
  );
}
