"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Donations from "@/components/Donations";
import BatchSummaryCard from "@/components/BatchSummaryCard";
import ImagesPanelContent from "@/components/ImagesPanelContent";
import PreviewPanel from "@/components/PreviewPanel";
import SettingsPanelContent from "@/components/SettingsPanelContent";
import {
  cancelModelDownload,
  ensureModel,
  subscribeModelStatus,
  type ModelStatus,
} from "@/lib/backgroundRemoval";
import { checkOutputSupport, downloadBlob, downloadResults, effectiveFormat, processImage, applyBlur, type ConcreteFormat } from "@/lib/imageProcessor";
import { readImageMetadata } from "@/lib/metadata";
import { clearHistory, deleteHistoryEntry, getHistoryUsageBytes, listHistoryEntries, saveHistoryEntry, type HistoryEntry } from "@/lib/history";
import { loadCustomPresets, saveCustomPresets, type CustomPreset } from "@/lib/presets";
import { buildContactSheet, type PdfLayout } from "@/lib/pdf";
import { ensureSuperres, resetSuperres, subscribeSuperresStatus, upscaleImage, SUPERRES_MAX_INPUT_SIDE, type SuperresStatus } from "@/lib/superres";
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
  COMPRESSION_LABEL,
  DEFAULT_SETTINGS,
  formatBytes,
  SLOW_IMAGE_MS,
  SLOW_TOTAL_MS,
  type EditorSettings,
  type ImageItem,
  type ImageMetaInfo,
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

/** Clave de los ajustes persistidos (solo ajustes: nunca imágenes ni máscaras). */
const SETTINGS_KEY = "nouspixel-settings-v1";

/** Fusiona un guardado (quizá viejo, sin los campos nuevos) con los
    valores por defecto, sección por sección, para que nada se rompa. */
function mergeSettings(parsed: unknown): EditorSettings {
  if (typeof parsed !== "object" || parsed === null) return DEFAULT_SETTINGS;
  const p = parsed as Partial<EditorSettings> & Record<string, unknown>;
  const obj = (v: unknown): Record<string, unknown> =>
    typeof v === "object" && v !== null ? (v as Record<string, unknown>) : {};
  const md = obj(p.metadata);
  const wm = obj(p.watermark);
  return {
    ...DEFAULT_SETTINGS,
    ...(p as Partial<EditorSettings>),
    adjustments: { ...DEFAULT_SETTINGS.adjustments, ...obj(p.adjustments) },
    watermark: {
      ...DEFAULT_SETTINGS.watermark,
      ...wm,
      grid: { ...DEFAULT_SETTINGS.watermark.grid, ...obj(wm.grid) },
    },
    fitSquare: { ...DEFAULT_SETTINGS.fitSquare, ...obj(p.fitSquare) },
    frame: { ...DEFAULT_SETTINGS.frame, ...obj(p.frame) },
    rename: { ...DEFAULT_SETTINGS.rename, ...obj(p.rename) },
    metadata: {
      ...DEFAULT_SETTINGS.metadata,
      ...md,
      fields: { ...DEFAULT_SETTINGS.metadata.fields, ...obj(md.fields) },
    },
  };
}

function loadPersistedSettings(): EditorSettings | null {
  try {
    if (typeof window === "undefined") return null;
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (!raw) return null;
    return mergeSettings(JSON.parse(raw) as unknown);
  } catch {
    return null;
  }
}

/** Etiqueta legible de los ajustes de un lote (para el historial). */
function settingsLabelFor(s: EditorSettings): string {
  const format = s.format === "original" ? "Original" : s.format.toUpperCase();
  const r = s.resize;
  const resize =
    r.kind === "original"
      ? "Original"
      : r.kind === "width"
        ? `${r.width} px`
        : r.kind === "percent"
          ? `${r.percent} %`
          : "Personalizado";
  return `${format} · ${resize} · ${COMPRESSION_LABEL[s.compression]}`;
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
    <section className="overflow-hidden rounded-3xl border border-np-line bg-np-panel shadow-soft">
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={open}
        title={`Mostrar u ocultar la sección ${title}`}
        className="flex w-full items-center justify-between gap-2 px-4 py-3 text-left"
      >
        <span className="np-label text-np-ink">{title}</span>
        <span className="flex shrink-0 items-center gap-2">
          {badge && (
            <span className="rounded-full bg-np-lavender-mid px-2 py-0.5 font-mono text-[11px] font-bold uppercase tracking-wider text-np-indigo">
              {badge}
            </span>
          )}
          <span className="text-lg leading-none text-np-muted" aria-hidden>
            {open ? "▾" : "▸"}
          </span>
        </span>
      </button>
      {open && <div className="border-t border-np-line">{children}</div>}
    </section>
  );
}

export default function Home() {
  const [items, setItems] = useState<ImageItem[]>([]);
  const [settings, setSettings] = useState<EditorSettings>(DEFAULT_SETTINGS);
  /** Pulso en las tarjetas de imágenes (v1.8.3): al elegir el alcance
      «Solo seleccionadas» de Metadatos, las tarjetas parpadean para
      mostrar que se habilitó un check en cada una. */
  const [metaPulse, setMetaPulse] = useState(0);
  useEffect(() => {
    if (settings.metadata.scope === "seleccionadas") setMetaPulse((v) => v + 1);
  }, [settings.metadata.scope]);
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
  /** Quitar elementos (borrador): motor, pincel y máscara por imagen.
      v1.8.3: el motor por defecto es Desactivado («off»): no se descarga
      ningún motor ni se puede pintar hasta elegir OpenCV o LaMa IA. */
  const [eraseEngine, setEraseEngine] = useState<EraseEngine>("off");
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

  /* ---------- v1.8.0: persistencia, presets, logo, desenfoque, super-res, metadatos, historial, PDF ---------- */
  /** true cuando hay imágenes cargadas sin descargar (aviso beforeunload). */
  const unsavedRef = useRef(false);
  /** Presets propios (localStorage, se cargan al montar). */
  const [customPresets, setCustomPresets] = useState<CustomPreset[]>([]);
  /** Logo de la marca de agua: archivo, URL para el panel y lienzo listo para processImage. */
  const [watermarkLogo, setWatermarkLogo] = useState<{ url: string; name: string } | null>(null);
  const [watermarkLogoCanvas, setWatermarkLogoCanvas] = useState<HTMLCanvasElement | null>(null);
  const watermarkLogoUrlRef = useRef<string | null>(null);
  /** Pincel de desenfoque (espeja Quitar elementos). */
  const [blurActive, setBlurActive] = useState(false);
  /** v1.8.3: sin esta casilla, la sección de desenfoque no aplica nada. */
  const [blurEnabled, setBlurEnabled] = useState(false);
  const [blurMode, setBlurMode] = useState<"add" | "erase">("add");
  const [blurBrushSize, setBlurBrushSize] = useState(30);
  const [blurRadius, setBlurRadius] = useState(15);
  const [blurBusy, setBlurBusy] = useState(false);
  const [blurHasMask, setBlurHasMask] = useState(false);
  const [blurMaskVersion, setBlurMaskVersion] = useState(0);
  const blurMasksRef = useRef(new Map<string, HTMLCanvasElement>());
  /** Super-resolución IA (modelo perezoso, como OpenCV/LaMa). */
  const [superresScale, setSuperresScale] = useState<2 | 4>(2);
  /** v1.8.3: sin este interruptor, la súper-resolución no aplica nada ni descarga el modelo. */
  const [superresEnabled, setSuperresEnabled] = useState(false);
  const [superresStatus, setSuperresStatus] = useState<SuperresStatus>({ state: "idle", progress: 0 });
  const [superresBusy, setSuperresBusy] = useState(false);
  /** Visor de metadatos (modal). */
  const [metadataModal, setMetadataModal] = useState<{ item: ImageItem; info: ImageMetaInfo } | null>(null);
  /** Historial de procesados (IndexedDB). */
  const [historyEntries, setHistoryEntries] = useState<HistoryEntry[]>([]);
  const [historyUsageBytes, setHistoryUsageBytes] = useState(0);
  const [historyAvailable, setHistoryAvailable] = useState(true);
  /** Diseño del PDF (1x1 = una imagen por página, como hasta ahora). */
  const [pdfLayout, setPdfLayout] = useState<PdfLayout>("1x1");

  // Cargar los ajustes guardados al montar (fusión por secciones, ver arriba).
  const settingsHydratedRef = useRef(false);
  useEffect(() => {
    const saved = loadPersistedSettings();
    settingsHydratedRef.current = true;
    if (saved) setSettings(saved);
  }, []);

  // Guardar los ajustes con debounce de 500 ms (solo ajustes).
  useEffect(() => {
    if (!settingsHydratedRef.current) return;
    const timer = setTimeout(() => {
      try {
        localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
      } catch {
        // Almacenamiento lleno o no disponible: nada se rompe.
      }
    }, 500);
    return () => clearTimeout(timer);
  }, [settings]);

  // Cargar los presets propios al montar.
  useEffect(() => {
    setCustomPresets(loadCustomPresets());
  }, []);

  // Seguir el estado del modelo de super-resolución.
  useEffect(() => subscribeSuperresStatus(setSuperresStatus), []);

  // Aviso antes de recargar/cerrar si hay imágenes sin descargar.
  useEffect(() => {
    const handler = (e: BeforeUnloadEvent) => {
      if (!unsavedRef.current) return;
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", handler);
    return () => window.removeEventListener("beforeunload", handler);
  }, []);

  /** Recarga la lista del historial y su uso (MB). */
  const refreshHistory = useCallback(async () => {
    if (typeof indexedDB === "undefined") {
      setHistoryAvailable(false);
      return;
    }
    try {
      const [entries, usage] = await Promise.all([listHistoryEntries(), getHistoryUsageBytes()]);
      setHistoryEntries(entries);
      setHistoryUsageBytes(usage);
    } catch {
      setHistoryAvailable(false);
    }
  }, []);
  useEffect(() => {
    void refreshHistory();
  }, [refreshHistory]);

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
  // plano para que no espere al pulsar Iniciar. Al desactivar, cancelar
  // la descarga en curso (v1.8.2): no gastar datos si ya no se quiere.
  useEffect(() => {
    if (settings.removeBackground) {
      ensureModel().catch(() => {
        // El error queda en modelStatus y se muestra en el aviso; el lote
        // lo reflejará por imagen sin detenerse.
      });
    } else {
      cancelModelDownload();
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

  // Liberar las URLs de vista previa (y del logo) al desmontar.
  useEffect(() => {
    return () => {
      items.forEach((i) => { URL.revokeObjectURL(i.previewUrl); if (i.resultUrl) URL.revokeObjectURL(i.resultUrl); });
      if (watermarkLogoUrlRef.current) URL.revokeObjectURL(watermarkLogoUrlRef.current);
    };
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
    unsavedRef.current = true;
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
    blurMasksRef.current.delete(id);
    setItems((prev) => {
      const item = prev.find((i) => i.id === id);
      if (item) { URL.revokeObjectURL(item.previewUrl); if (item.resultUrl) URL.revokeObjectURL(item.resultUrl); }
      const next = prev.filter((i) => i.id !== id);
      if (next.length === 0) unsavedRef.current = false;
      return next;
    });
    setSplitConfirmed(false);
  }, []);

  const clearAll = useCallback(() => {
    items.forEach((i) => { URL.revokeObjectURL(i.previewUrl); if (i.resultUrl) URL.revokeObjectURL(i.resultUrl); });
    eraseMasksRef.current.clear();
    blurMasksRef.current.clear();
    setBlurHasMask(false);
    unsavedRef.current = false;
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
    unsavedRef.current = true;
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
  // v1.8.3: se observa también el ancho: si la sección se abrió mientras
  // la imagen aún se decodificaba (ancho 0), la máscara no se creaba y el
  // pincel no pintaba hasta cerrar y reabrir la sección.
  useEffect(() => {
    if (!eraseActive) return;
    const item = selectedItem;
    if (item && item.width > 0) {
      const mask = getEraseMask(item);
      setEraseHasMask(maskHasStrokes(mask));
      setEraseMaskVersion((v) => v + 1);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [previewSelectedId, eraseActive, selectedItem?.width]);

  const handleEraseActiveChange = useCallback(
    (active: boolean) => {
      // v1.8.3: con el motor Desactivado, la zona de pintado no se activa.
      if (active && eraseEngine === "off") {
        setEraseActive(false);
        return;
      }
      setEraseActive(active);
      // Solo un modo de pintado activo a la vez.
      if (active) setBlurActive(false);
      if (active && selectedItem && selectedItem.width > 0) {
        const mask = getEraseMask(selectedItem);
        setEraseHasMask(maskHasStrokes(mask));
        setEraseMaskVersion((v) => v + 1);
      }
    },
    [selectedItem, getEraseMask, eraseEngine],
  );

  const handleEraseEngineChange = useCallback((engine: EraseEngine, options?: { load: boolean }) => {
    setEraseEngine(engine);
    if (engine === "off") {
      // Desactivado: no se descarga ningún motor y se apaga el pincel.
      setEraseActive(false);
      return;
    }
    // Con { load: false } solo cambia el estado, sin cargar el motor:
    // «Por defecto» usa esta vía (v1.8.3: el reset cargaba OpenCV y
    // congelaba la pestaña hasta crashear).
    if (options?.load === false) return;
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
    // v1.8.3: con el motor Desactivado no hay nada que aplicar.
    if (eraseEngine === "off") {
      setNotice("Elige un motor de borrado (OpenCV o LaMa IA) para quitar lo pintado.");
      return;
    }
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
          // v1.8.1: el estado de borrado es propio (eraseApplied/eraseBase/
          // eraseLastBackup) y no se lee de editedCanvas, que comparten el
          // desenfoque y la super-resolución. eraseBase guarda el lienzo
          // previo al primer borrado de la cadena (puede llevar un
          // desenfoque aplicado antes) para que «Volver al original» de
          // borrado lo conserve.
          const prevSteps = i.eraseSteps ?? 0;
          return {
            ...i,
            ...staleResultFields(i),
            editedBackup: i.editedCanvas ?? null,
            editedCanvas: result,
            editedVersion: (i.editedVersion ?? 0) + 1,
            eraseApplied: true,
            eraseSteps: prevSteps + 1,
            eraseBase: prevSteps === 0 ? (i.editedCanvas ?? null) : i.eraseBase,
            eraseLastBackup: i.editedCanvas ?? null,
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
    // v1.8.1: deshacer solo el borrado, con su propio respaldo. El
    // respaldo compartido (editedBackup) lo reescriben el desenfoque y
    // la super-resolución, así que leerlo aquí podía deshacer lo que no
    // era (o habilitar Deshacer tras solo un desenfoque).
    if (!item || !item.eraseApplied || item.eraseLastBackup === undefined) return;
    setItems((prev) =>
      prev.map((i) => {
        if (i.id !== item.id) return i;
        const steps = Math.max(0, (i.eraseSteps ?? 1) - 1);
        return {
          ...i,
          ...staleResultFields(i),
          editedCanvas: i.eraseLastBackup ?? undefined,
          editedBackup: undefined,
          editedVersion: (i.editedVersion ?? 0) + 1,
          eraseApplied: steps > 0,
          eraseSteps: steps,
          eraseBase: steps > 0 ? i.eraseBase : undefined,
          eraseLastBackup: undefined,
        };
      }),
    );
    setSummary(null);
    setNotice("↩ Deshecho el último borrado.");
  }, [selectedItem]);

  const handleEraseResetOriginal = useCallback(() => {
    const item = selectedItem;
    // v1.8.1: «Volver al original» de borrado restaura el estado previo
    // al primer borrado (eraseBase), no la imagen original: un desenfoque
    // o una super-resolución aplicados antes del borrado se conservan.
    if (!item || !item.eraseApplied) return;
    const hadPriorEdit = item.eraseBase !== undefined && item.eraseBase !== null;
    setItems((prev) =>
      prev.map((i) => {
        if (i.id !== item.id) return i;
        return {
          ...i,
          ...staleResultFields(i),
          editedCanvas: i.eraseBase ?? undefined,
          editedBackup: undefined,
          editedVersion: (i.editedVersion ?? 0) + 1,
          eraseApplied: false,
          eraseSteps: 0,
          eraseBase: undefined,
          eraseLastBackup: undefined,
        };
      }),
    );
    setSummary(null);
    setNotice(
      hadPriorEdit
        ? "Borrados eliminados; se conservan los cambios aplicados antes del borrado."
        : "Imagen restaurada a la original.",
    );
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
    // v1.8.1: el estado de borrado es propio (eraseApplied/eraseLastBackup).
    // Leer editedCanvas/editedBackup aquí mentía: el desenfoque y la
    // super-resolución escriben en ese mismo lienzo compartido.
    hasEdit: !!selectedItem?.eraseApplied,
    canUndo: !!selectedItem?.eraseApplied && selectedItem?.eraseLastBackup !== undefined,
    busy: eraseBusy,
    lamaAvailable: eraseLamaAvailable,
    lamaUnavailableReason: eraseLamaReason,
    status: eraseStatus,
    onApply: handleEraseApply,
    onClearMask: handleEraseClearMask,
    onUndo: handleEraseUndo,
    onResetOriginal: handleEraseResetOriginal,
  };

  /* ---------- Presets personalizados ---------- */

  const handleSaveCustomPreset = useCallback(
    (name: string) => {
      const preset: CustomPreset = {
        id: crypto.randomUUID(),
        name,
        patch: {
          format: settings.format,
          resize: settings.resize,
          compression: settings.compression,
        },
      };
      setCustomPresets((prev) => {
        const next = [...prev, preset];
        saveCustomPresets(next);
        return next;
      });
      setNotice(`✅ Preset «${name}» guardado.`);
    },
    [settings],
  );

  const handleApplyCustomPreset = useCallback((preset: CustomPreset) => {
    setSettings((prev) => ({ ...prev, ...preset.patch }));
  }, []);

  const handleDeleteCustomPreset = useCallback((id: string) => {
    setCustomPresets((prev) => {
      const next = prev.filter((p) => p.id !== id);
      saveCustomPresets(next);
      return next;
    });
  }, []);

  /* ---------- Marca de agua con logo ---------- */

  const handleWatermarkLogoChange = useCallback(async (file: File | null) => {
    if (watermarkLogoUrlRef.current) {
      URL.revokeObjectURL(watermarkLogoUrlRef.current);
      watermarkLogoUrlRef.current = null;
    }
    if (!file) {
      setWatermarkLogo(null);
      setWatermarkLogoCanvas(null);
      return;
    }
    try {
      const url = URL.createObjectURL(file);
      const bitmap = await createImageBitmap(file);
      const canvas = document.createElement("canvas");
      canvas.width = bitmap.width;
      canvas.height = bitmap.height;
      const ctx = canvas.getContext("2d");
      if (!ctx) throw new Error("No se pudo cargar el logo.");
      ctx.drawImage(bitmap, 0, 0);
      bitmap.close();
      watermarkLogoUrlRef.current = url;
      setWatermarkLogo({ url, name: file.name });
      setWatermarkLogoCanvas(canvas);
    } catch {
      setWatermarkLogo(null);
      setWatermarkLogoCanvas(null);
      setNotice("⚠️ No se pudo cargar el logo de la marca de agua.");
    }
  }, []);

  /* ---------- Copiar al portapapeles ---------- */

  const handleCopyImage = useCallback(async (item: ImageItem) => {
    const blob = item.resultBlob;
    if (!blob) return;
    try {
      let png = blob;
      if (blob.type !== "image/png") {
        const bitmap = await createImageBitmap(blob);
        const canvas = document.createElement("canvas");
        canvas.width = bitmap.width;
        canvas.height = bitmap.height;
        const ctx = canvas.getContext("2d");
        if (!ctx) throw new Error("No se pudo copiar la imagen.");
        ctx.drawImage(bitmap, 0, 0);
        bitmap.close();
        png = await new Promise<Blob>((resolve, reject) =>
          canvas.toBlob(
            (b) => (b ? resolve(b) : reject(new Error("No se pudo copiar la imagen."))),
            "image/png",
          ),
        );
      }
      await navigator.clipboard.write([new ClipboardItem({ "image/png": png })]);
      setNotice("Copiado al portapapeles");
    } catch {
      setNotice("Este navegador no permite copiar imágenes");
    }
  }, []);

  /* ---------- Pincel de desenfoque (espeja Quitar elementos) ---------- */

  const getBlurMask = useCallback((item: ImageItem): HTMLCanvasElement => {
    let mask = blurMasksRef.current.get(item.id);
    if (!mask) {
      mask = createEraseMask(item.width, item.height);
      blurMasksRef.current.set(item.id, mask);
    }
    return mask;
  }, []);

  // Al cambiar de imagen con el pincel activo, preparar su máscara.
  // v1.8.3: se observa también el ancho (misma carrera que en borrado:
  // abrir la sección mientras la imagen se decodifica dejaba la máscara
  // sin crear y el pincel no pintaba).
  useEffect(() => {
    if (!blurActive) return;
    const item = selectedItem;
    if (item && item.width > 0) {
      const mask = getBlurMask(item);
      setBlurHasMask(maskHasStrokes(mask));
      setBlurMaskVersion((v) => v + 1);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [previewSelectedId, blurActive, selectedItem?.width]);

  const handleBlurActiveChange = useCallback(
    (active: boolean) => {
      // v1.8.3: sin la casilla de desenfoque, el pincel no se activa.
      if (active && !blurEnabled) {
        setBlurActive(false);
        return;
      }
      setBlurActive(active);
      // Solo un modo de pintado activo a la vez.
      if (active) setEraseActive(false);
      if (active && selectedItem && selectedItem.width > 0) {
        const mask = getBlurMask(selectedItem);
        setBlurHasMask(maskHasStrokes(mask));
        setBlurMaskVersion((v) => v + 1);
      }
    },
    [selectedItem, getBlurMask, blurEnabled],
  );

  const handleBlurApply = useCallback(async () => {
    const item = selectedItem;
    if (!item || blurBusy) return;
    // v1.8.3: sin la casilla de desenfoque, no se aplica nada.
    if (!blurEnabled) {
      setNotice("Activa la casilla «Habilitar desenfoque» para aplicar el desenfoque.");
      return;
    }
    const mask = blurMasksRef.current.get(item.id);
    if (!mask || !maskHasStrokes(mask)) {
      setNotice("Pinta primero sobre la imagen la zona que quieras desenfocar.");
      return;
    }
    setBlurBusy(true);
    try {
      const source = await sourceToCanvas(item);
      const result = applyBlur(source, mask, blurRadius);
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
      blurMasksRef.current.set(item.id, createEraseMask(item.width, item.height));
      setBlurHasMask(false);
      setBlurMaskVersion((v) => v + 1);
      setSummary(null);
      unsavedRef.current = true;
      setNotice(`✅ Desenfoque aplicado a ${item.file.name}. Pulsa Iniciar para procesarla con los ajustes actuales.`);
    } catch (err) {
      setNotice(
        `⚠️ No se pudo aplicar el desenfoque: ${err instanceof Error ? err.message : "error desconocido."}`,
      );
    } finally {
      setBlurBusy(false);
    }
  }, [selectedItem, blurBusy, blurRadius, blurEnabled]);

  const handleBlurClearMask = useCallback(() => {
    const item = selectedItem;
    if (!item) return;
    blurMasksRef.current.set(item.id, createEraseMask(item.width, item.height));
    setBlurHasMask(false);
    setBlurMaskVersion((v) => v + 1);
  }, [selectedItem]);

  const currentBlurMask = selectedItem
    ? (blurMasksRef.current.get(selectedItem.id) ?? null)
    : null;
  const blurProps = {
    enabled: blurEnabled,
    onEnabledChange: (enabled: boolean) => {
      setBlurEnabled(enabled);
      // Al desactivar, se apaga el pincel.
      if (!enabled) setBlurActive(false);
    },
    active: blurActive,
    onActiveChange: handleBlurActiveChange,
    mode: blurMode,
    onModeChange: setBlurMode,
    brushSize: blurBrushSize,
    onBrushSizeChange: setBlurBrushSize,
    radius: blurRadius,
    onRadiusChange: setBlurRadius,
    busy: blurBusy,
    hasMask: blurHasMask,
    onApply: handleBlurApply,
    onClearMask: handleBlurClearMask,
  };

  /* ---------- Super-resolución IA ---------- */

  /** Solo con imagen seleccionada y lado mayor ≤ 1024 px. */
  const superresAvailable =
    !!selectedItem && Math.max(selectedItem.width, selectedItem.height) <= SUPERRES_MAX_INPUT_SIDE;
  const superresUnavailableReason = !selectedItem
    ? "Carga una imagen"
    : !superresAvailable
      ? "La imagen supera 1024 px de lado"
      : undefined;

  const handleSuperresApply = useCallback(async () => {
    const item = selectedItem;
    if (!item || superresBusy || !superresAvailable) return;
    // v1.8.3: sin el interruptor, no se aplica nada ni se descarga el modelo.
    if (!superresEnabled) {
      setNotice("Activa el interruptor «Habilitar súper-resolución» para aplicarla.");
      return;
    }
    setSuperresBusy(true);
    try {
      // El modelo se descarga solo al pulsar Aplicar (nunca al abrir la sección).
      if (superresStatus.state !== "ready") await ensureSuperres();
      const source = await sourceToCanvas(item);
      const result = await upscaleImage(source, superresScale);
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
      setSummary(null);
      unsavedRef.current = true;
      setNotice(`✅ Super-resolución ×${superresScale} aplicada a ${item.file.name}. Pulsa Iniciar para procesarla con los ajustes actuales.`);
    } catch (err) {
      setNotice(
        `⚠️ No se pudo aplicar la super-resolución: ${err instanceof Error ? err.message : "error desconocido."}`,
      );
    } finally {
      setSuperresBusy(false);
    }
  }, [selectedItem, superresBusy, superresAvailable, superresStatus.state, superresScale, superresEnabled]);

  const handleSuperresRetry = useCallback(() => {
    // v1.8.3: sin el interruptor, no se descarga el modelo.
    if (!superresEnabled) return;
    resetSuperres();
    ensureSuperres().catch(() => {
      // El error queda en el status y se muestra en el panel.
    });
  }, [superresEnabled]);

  const superresProps = {
    enabled: superresEnabled,
    onEnabledChange: (enabled: boolean) => setSuperresEnabled(enabled),
    scale: superresScale,
    onScaleChange: setSuperresScale,
    status: superresStatus,
    busy: superresBusy,
    onApply: handleSuperresApply,
    available: superresAvailable,
    unavailableReason: superresUnavailableReason,
    onRetry: handleSuperresRetry,
  };

  /* ---------- Metadatos ---------- */

  const handleShowMetadata = useCallback(async (item: ImageItem) => {
    if (item.metaInfo) {
      setMetadataModal({ item, info: item.metaInfo });
      return;
    }
    try {
      const info = await readImageMetadata(item.file);
      setItems((prev) => prev.map((i) => (i.id === item.id ? { ...i, metaInfo: info } : i)));
      setMetadataModal({ item, info });
    } catch {
      setNotice("⚠️ No se pudieron leer los metadatos de esta imagen.");
    }
  }, []);

  const handleToggleMetaSelected = useCallback((id: string) => {
    setItems((prev) =>
      prev.map((i) => (i.id === id ? { ...i, metaSelected: !i.metaSelected } : i)),
    );
  }, []);

  const scopeSelectedCount = items.filter((i) => i.metaSelected).length;

  /* ---------- Historial ---------- */

  const handleDownloadHistoryEntry = useCallback(async (entry: HistoryEntry) => {
    try {
      const JSZip = (await import("jszip")).default;
      const zip = new JSZip();
      for (const f of entry.files) zip.file(f.name, f.blob);
      const blob = await zip.generateAsync({ type: "blob" });
      downloadBlob(blob, `historial-${new Date(entry.date).toISOString().slice(0, 10)}.zip`);
    } catch {
      setNotice("⚠️ No se pudo descargar esa entrada del historial.");
    }
  }, []);

  const handleDeleteHistoryEntry = useCallback(
    async (id: string) => {
      try {
        await deleteHistoryEntry(id);
        await refreshHistory();
      } catch {
        setHistoryAvailable(false);
        setNotice("⚠️ No se pudo eliminar esa entrada del historial.");
      }
    },
    [refreshHistory],
  );

  const handleClearHistory = useCallback(async () => {
    try {
      await clearHistory();
      await refreshHistory();
    } catch {
      setHistoryAvailable(false);
      setNotice("⚠️ No se pudo limpiar el historial.");
    }
  }, [refreshHistory]);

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

  /** Mover (v1.8.3): desplaza la zona del recorte por proporción de la
      imagen seleccionada; se aplica al procesar (cropSource) y se ve en
      la preview, que regenera con editedVersion. */
  const handleCropOffsetChange = useCallback(
    (offset: { x: number; y: number }) => {
      const item = selectedItem;
      if (!item) return;
      setItems((prev) =>
        prev.map((i) =>
          i.id === item.id
            ? {
                ...i,
                ...staleResultFields(i),
                cropOffset: offset,
                editedVersion: (i.editedVersion ?? 0) + 1,
              }
            : i,
        ),
      );
      setSummary(null);
      setNotice(
        `↔️ Recorte desplazado en ${item.file.name}. Pulsa Iniciar para procesarla con los ajustes actuales.`,
      );
    },
    [selectedItem],
  );

  // v1.8.3: al cambiar la proporción de recorte, el desplazamiento
  // anterior (fracción del hueco de otra proporción) se descarta y el
  // recorte vuelve a centrarse.
  const prevCropRef = useRef(settings.crop);
  useEffect(() => {
    if (prevCropRef.current === settings.crop) return;
    prevCropRef.current = settings.crop;
    setItems((prev) =>
      prev.some((i) => i.cropOffset)
        ? prev.map((i) => (i.cropOffset ? { ...i, cropOffset: null } : i))
        : prev,
    );
  }, [settings.crop]);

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

  /** Descargar las procesadas en un PDF: 1x1 = una imagen por página
      (como hasta ahora); 2x2 / 3x3 = hoja de contacto A4. */
  const handleDownloadPdf = useCallback(async () => {
    try {
      const { blob, included, skipped } =
        pdfLayout === "1x1"
          ? await (await import("@/lib/pdf")).buildPdf(items)
          : await buildContactSheet(items, pdfLayout);
      downloadBlob(blob, "imagenes-procesadas.pdf");
      unsavedRef.current = false;
      setNotice(
        `📄 PDF descargado con ${included} imagen${included === 1 ? "" : "es"}.` +
          (skipped > 0 ? ` ${skipped} no se ${skipped === 1 ? "pudo añadir" : "pudieron añadir"}.` : ""),
      );
    } catch (err) {
      setNotice(
        err instanceof Error ? `⚠️ ${err.message}` : "⚠️ No se pudo generar el PDF.",
      );
    }
  }, [items, pdfLayout]);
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

      // Dar al navegador un respiro para PINTAR el estado «procesando»
      // antes de que la inferencia de quitar fondo bloquee el hilo
      // principal durante segundos (v1.8.6): sin esta pausa, el render de
      // React con processing=true queda en cola detrás de la cadena de
      // microtareas del lote y la primera inferencia ONNX (`sess.run`,
      // síncrona en el hilo principal) impide que el navegador pinte
      // ningún fotograma con el lote en marcha — el compositor sigue
      // mostrando el fotograma anterior al lote y el borde con gradiente
      // (que sí está en el DOM) nunca se ve. Dos requestAnimationFrame
      // garantizan un pintado (el segundo rAF solo dispara tras un
      // fotograma), con un tope de 500 ms por si la pestaña está oculta y
      // rAF no dispara. Sin esto, las revisiones v1.8.4/v1.8.5 y el
      // muestreo por DOM solo capturaron fotogramas en reposo (borde cian
      // 1 px). Una vez pintado, ese fotograma con el borde en gradiente
      // queda visible durante toda la inferencia.
      await new Promise<void>((resolve) => {
        let done = false;
        const finish = () => {
          if (!done) {
            done = true;
            resolve();
          }
        };
        setTimeout(finish, 500);
        requestAnimationFrame(() => requestAnimationFrame(finish));
      });

      let cancelled = false;
      // Resultados de ESTE lote (para el historial): nombre, blob y tamaño.
      const doneResults: { name: string; blob: Blob; width: number; height: number }[] = [];
      let errorCount = 0;
      const omittedCount = working.filter((i) => i.status === "omitido").length;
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
          const result = await processImage(
            item,
            settings,
            renamed,
            watermarkLogoCanvas ? { watermarkLogo: watermarkLogoCanvas } : undefined,
          );
          doneResults.push({ name: result.name, blob: result.blob, width: result.width, height: result.height });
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
          errorCount += 1;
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
      // Historial: guardar este lote (al menos una imagen lista) con sus
      // blobs, para re-descargarlo sin reprocesar. Si IndexedDB falla,
      // la sección lo indica y el resto sigue funcionando.
      if (doneResults.length > 0) {
        const summaryText = `${doneResults.length} procesada${doneResults.length === 1 ? "" : "s"} · ${errorCount} con error · ${omittedCount} omitida${omittedCount === 1 ? "" : "s"}.`;
        void (async () => {
          try {
            await saveHistoryEntry({
              id: crypto.randomUUID(),
              date: Date.now(),
              count: doneResults.length,
              summary: summaryText,
              settingsLabel: settingsLabelFor(settings),
              files: doneResults,
            });
            await refreshHistory();
          } catch {
            setHistoryAvailable(false);
          }
        })();
      }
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
    [items, settings, processing, splitConfirmed, watermarkLogoCanvas, refreshHistory],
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
      unsavedRef.current = false;
    } catch (err) {
      setNotice(err instanceof Error ? err.message : "No se pudo generar la descarga.");
    }
  }, [items]);

  const readyCount = items.filter((i) => i.status === "listo").length;
  const failedItems = items.filter((i) => i.status === "error");

  return (
    <div className="flex h-dvh flex-col overflow-hidden bg-np-page">
      {/* Barra superior compacta */}
      <header className="z-40 flex h-12 shrink-0 items-center justify-between gap-3 border-b border-np-line bg-np-bar/90 px-3 backdrop-blur sm:px-4">
        <div className="flex min-w-0 items-center gap-2">
          <span className="text-xl" aria-hidden>
            🖼️
          </span>
          <h1 className="truncate text-lg font-extrabold tracking-tight text-np-ink">NousPixel</h1>
          <span className="hidden truncate text-xs font-semibold text-np-indigo sm:block">
            por NousLogic · «La razón ordena el cosmos»
          </span>
        </div>
        <p className="hidden shrink-0 text-xs text-np-muted md:block">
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
              <p className="text-xl font-bold text-np-ink">Tu vista previa aparecerá aquí</p>
              <p className="max-w-md text-sm text-np-muted">
                Carga una o varias imágenes desde el panel de la izquierda (o arrástralas
                hasta aquí) y verás el antes y el después con tus ajustes en tiempo real.
              </p>
              <button
                type="button"
                onClick={() => setLeftOpen(true)}
                title="Abrir panel de imágenes"
                className="np-btn-primary lg:hidden"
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
              onCropOffsetChange={handleCropOffsetChange}
              watermarkLogo={watermarkLogoCanvas}
              blurActive={blurActive}
              blurMask={currentBlurMask}
              blurMaskVersion={blurMaskVersion}
              blurBrushSize={blurBrushSize}
              blurMode={blurMode}
              onBlurMaskChange={setBlurHasMask}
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
          className={`fixed top-[60px] bottom-3 left-3 z-30 flex w-[min(340px,calc(100vw-1.5rem))] flex-col overflow-hidden rounded-3xl border border-np-line bg-np-panel/90 shadow-soft backdrop-blur transition-transform duration-300 ${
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
            pdfLayout={pdfLayout}
            onPdfLayoutChange={setPdfLayout}
            metadataSettings={settings.metadata}
            onToggleMetaSelected={handleToggleMetaSelected}
            metaPulse={metaPulse}
            onShowMetadata={handleShowMetadata}
            onCopyImage={handleCopyImage}
            historyEntries={historyEntries}
            historyUsageBytes={historyUsageBytes}
            historyAvailable={historyAvailable}
            onDownloadHistoryEntry={handleDownloadHistoryEntry}
            onDeleteHistoryEntry={handleDeleteHistoryEntry}
            onClearHistory={handleClearHistory}
            onClear={clearAll}
            onShowDonations={() => setShowDonations(true)}
            onResetResults={resetResults}
            onHide={() => setLeftOpen(false)}
          />
        </aside>

        {/* Panel derecho flotante: configuraciones */}
        <aside
          aria-label="Panel de ajustes"
          className={`fixed top-[60px] bottom-3 right-3 z-30 flex w-[min(340px,calc(100vw-1.5rem))] flex-col overflow-hidden rounded-3xl border border-np-line bg-np-panel/90 shadow-soft backdrop-blur transition-transform duration-300 ${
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
            customPresets={customPresets}
            onSaveCustomPreset={handleSaveCustomPreset}
            onApplyCustomPreset={handleApplyCustomPreset}
            onDeleteCustomPreset={handleDeleteCustomPreset}
            watermarkLogo={watermarkLogo}
            onWatermarkLogoChange={handleWatermarkLogoChange}
            scopeSelectedCount={scopeSelectedCount}
            onMetaScopePulse={() => setMetaPulse((v) => v + 1)}
            blur={blurProps}
            superres={superresProps}
            onHide={() => setRightOpen(false)}
          />
        </aside>

        {/* Pestañas en el borde para reabrir los paneles (escritorio) */}
        {!leftOpen && (
          <button
            type="button"
            onClick={() => setLeftOpen(true)}
            className="fixed top-1/2 left-0 z-30 hidden -translate-y-1/2 rounded-r-full bg-np-bar/90 px-2 py-4 text-sm font-bold text-np-indigo shadow-soft ring-1 ring-np-line backdrop-blur hover:bg-np-bar lg:block"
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
            className="fixed top-1/2 right-0 z-30 hidden -translate-y-1/2 rounded-l-full bg-np-bar/90 px-2 py-4 text-sm font-bold text-np-indigo shadow-soft ring-1 ring-np-line backdrop-blur hover:bg-np-bar lg:block"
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
            className="fixed bottom-4 left-4 z-30 np-btn-primary lg:hidden"
          >
            🖼 Imágenes
          </button>
        )}
        {!rightOpen && (
          <button
            type="button"
            onClick={() => setRightOpen(true)}
            title="Abrir panel de ajustes"
            className="fixed bottom-4 right-4 z-30 np-btn-primary lg:hidden"
          >
            ⚙ Ajustes
          </button>
        )}
        </div>
      )}

      {/* Pie Stitch Loop (v1.8.9): banda negra de ancho completo con el
          texto actual. Solo escritorio: en móvil el pie vive dentro del
          acordeón (misma banda, mismo texto). */}
      {!isMobile && (
        <footer className="flex shrink-0 items-center justify-center bg-np-ink px-4 py-2">
          <p className="np-label text-center text-white/70">
            Tus imágenes nunca salen de tu dispositivo · NousPixel por NousLogic
          </p>
        </footer>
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
                  pdfLayout={pdfLayout}
                  onPdfLayoutChange={setPdfLayout}
                  metadataSettings={settings.metadata}
                  onToggleMetaSelected={handleToggleMetaSelected}
                  metaPulse={metaPulse}
                  onShowMetadata={handleShowMetadata}
                  onCopyImage={handleCopyImage}
                  historyEntries={historyEntries}
                  historyUsageBytes={historyUsageBytes}
                  historyAvailable={historyAvailable}
                  onDownloadHistoryEntry={handleDownloadHistoryEntry}
                  onDeleteHistoryEntry={handleDeleteHistoryEntry}
                  onClearHistory={handleClearHistory}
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
                  customPresets={customPresets}
                  onSaveCustomPreset={handleSaveCustomPreset}
                  onApplyCustomPreset={handleApplyCustomPreset}
                  onDeleteCustomPreset={handleDeleteCustomPreset}
                  watermarkLogo={watermarkLogo}
                  onWatermarkLogoChange={handleWatermarkLogoChange}
                  scopeSelectedCount={scopeSelectedCount}
                  onMetaScopePulse={() => setMetaPulse((v) => v + 1)}
                  blur={blurProps}
                  superres={superresProps}
                />
              </MobileSection>

              <MobileSection
                title="👁️ Preview"
                open={mobileOpen.preview}
                onToggle={() => toggleMobile("preview")}
              >
                {items.length === 0 ? (
                  <p className="px-4 py-4 text-sm text-np-muted">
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
                      onCropOffsetChange={handleCropOffsetChange}
                      watermarkLogo={watermarkLogoCanvas}
                      blurActive={blurActive}
                      blurMask={currentBlurMask}
                      blurMaskVersion={blurMaskVersion}
                      blurBrushSize={blurBrushSize}
                      blurMode={blurMode}
                      onBlurMaskChange={setBlurHasMask}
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

              <p className="np-label rounded-full bg-np-ink px-4 py-2 text-center text-white/70">
                Tus imágenes nunca salen de tu dispositivo · NousPixel por NousLogic
              </p>
            </div>
          </div>

          {items.length > 0 && (
            <div className="fixed inset-x-0 bottom-0 z-40 border-t border-np-line bg-np-bar/95 px-3 pt-2.5 pb-[calc(0.625rem+env(safe-area-inset-bottom))] shadow-[0_-4px_16px_rgba(14,13,19,0.06)] backdrop-blur">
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
                  className="flex-1 np-btn-hero disabled:cursor-not-allowed"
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
                  className="np-btn-secondary py-3 disabled:cursor-not-allowed"
                >
                  ⬇ Descargar{readyCount > 0 ? ` (${readyCount})` : ""}
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Modal de metadatos: solo lectura; la salida nunca lleva metadatos. */}
      {metadataModal && (() => {
        const { item, info } = metadataModal;
        const meta = settings.metadata;
        const inScope = meta.scope === "todas" || item.metaSelected === true;
        const hideField = (f: "gps" | "camera" | "date" | "other") =>
          inScope && (meta.mode === "todos" || meta.fields[f]);
        return (
          <div
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
            role="dialog"
            aria-modal="true"
            aria-label={`Metadatos de ${item.file.name}`}
          >
            <div className="max-h-[85vh] w-full max-w-lg overflow-y-auto rounded-3xl bg-np-bar p-4 shadow-soft">
              <div className="flex items-start justify-between gap-2">
                <h2 className="np-label text-np-ink">🏷️ Metadatos</h2>
                <button
                  type="button"
                  onClick={() => setMetadataModal(null)}
                  className="shrink-0 rounded-full px-2 py-1 text-sm font-bold text-np-muted hover:bg-np-bar"
                  aria-label="Cerrar metadatos"
                  title="Cerrar metadatos"
                >
                  ✕ Cerrar
                </button>
              </div>
              <p className="mt-1 truncate text-sm font-semibold text-np-body">{item.file.name}</p>
              <dl className="mt-3 space-y-2 text-sm text-np-body">
                <div className="flex justify-between gap-2">
                  <dt className="np-label">Dimensiones</dt>
                  <dd>{info.width > 0 ? `${info.width} × ${info.height} px` : "sin dimensiones"}</dd>
                </div>
                <div className="flex justify-between gap-2">
                  <dt className="np-label">Peso</dt>
                  <dd>{formatBytes(info.sizeBytes)}</dd>
                </div>
                <div className="flex justify-between gap-2">
                  <dt className="np-label">Formato</dt>
                  <dd>{info.format}</dd>
                </div>
                {!hideField("date") && info.date && (
                  <div className="flex justify-between gap-2">
                    <dt className="np-label">Fecha</dt>
                    <dd>{info.date}</dd>
                  </div>
                )}
                {!hideField("camera") && info.camera && (
                  <div className="flex justify-between gap-2">
                    <dt className="np-label">Cámara</dt>
                    <dd>{info.camera}</dd>
                  </div>
                )}
                {!hideField("gps") && info.gps && (
                  <div className="flex justify-between gap-2">
                    <dt className="np-label">GPS</dt>
                    <dd>
                      {info.gps.lat.toFixed(5)}, {info.gps.lon.toFixed(5)}
                    </dd>
                  </div>
                )}
                {!hideField("other") && info.extra && Object.entries(info.extra).map(([k, v]) => (
                  <div key={k} className="flex justify-between gap-2">
                    <dt className="np-label">{k}</dt>
                    <dd className="text-right">{v}</dd>
                  </div>
                ))}
              </dl>
              {!info.hasExif && (
                <p className="mt-3 rounded-2xl bg-np-bar px-3 py-2 text-xs text-np-muted">
                  Sin datos EXIF: solo se muestra la información básica del archivo.
                </p>
              )}
              {!hideField("gps") && info.gps && (
                <p className="mt-3 rounded-2xl bg-amber-50 px-3 py-2 text-xs font-medium text-amber-800">
                  ⚠️ Esta foto incluye ubicación GPS. La salida nunca la lleva, pero ten
                  cuidado al compartir el original.
                </p>
              )}
              <p className="mt-3 text-xs text-np-muted">
                La salida nunca lleva metadatos: el lienzo regenera los píxeles sin copiar
                los datos de la cámara.
              </p>
            </div>
          </div>
        );
      })()}

      {/* Modal de donaciones (la sección completa, fuera de la vista previa) */}
      {showDonations && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Apoya NousPixel"
        >
          <div className="max-h-[85vh] w-full max-w-lg overflow-y-auto rounded-3xl bg-np-bar p-4 shadow-soft">
            <div className="flex justify-end">
              <button
                type="button"
                onClick={() => setShowDonations(false)}
                className="rounded-full px-2 py-1 text-sm font-bold text-np-muted hover:bg-np-bar"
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
