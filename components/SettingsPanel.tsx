"use client";

import { useRef, useState } from "react";
import Spinner from "@/components/Spinner";
import ToggleSwitch from "@/components/ToggleSwitch";
import {
  ensureModel,
  MODEL_NAME,
  MODEL_SIZE_LABEL,
  resetBackgroundModel,
  type ModelStatus,
} from "@/lib/backgroundRemoval";
import {
  ensureLama,
  ensureOpenCV,
  LAMA_MODEL_NAME,
  LAMA_MODEL_SIZE_LABEL,
  OPENCV_SIZE_LABEL,
  resetEraseEngines,
  type EraseEngine,
  type EraseStatus,
} from "@/lib/objectRemoval";
import { PRESETS, type CustomPreset } from "@/lib/presets";
import type { SuperresStatus } from "@/lib/superres";
import type {
  CropRatio,
  EditorSettings,
  FilterPreset,
  FitSquarePosition,
  OutputFormat,
  Rotation,
  WatermarkPosition,
} from "@/lib/types";

interface Props {
  settings: EditorSettings;
  onChange: (settings: EditorSettings) => void;
  disabled?: boolean;
  /** true mientras corre el lote (Iniciar): el borde con gradiente de
      «Quitar fondo» solo se enciende entonces (v1.8.3). */
  processing?: boolean;
  /** Estado de descarga del modelo de quitar fondo (lo sigue page.tsx). */
  modelStatus?: ModelStatus;
  /** true si alguna imagen del lote tiene un recorte libre dibujado. */
  hasFreeCrop?: boolean;
  /** Quitar elementos (borrador): todo el estado lo lleva page.tsx. */
  erase?: {
    active: boolean;
    onActiveChange: (active: boolean) => void;
    engine: EraseEngine;
    /**
     * Cambia el motor. Con { load: false } solo cambia el estado, sin
     * cargar el motor (v1.8.3: «Por defecto» usa esta vía; cargar el
     * motor desde el reset congelaba la pestaña).
     */
    onEngineChange: (engine: EraseEngine, options?: { load: boolean }) => void;
    brushSize: number;
    onBrushSizeChange: (size: number) => void;
    mode: "add" | "erase";
    onModeChange: (mode: "add" | "erase") => void;
    hasMask: boolean;
    hasEdit: boolean;
    canUndo: boolean;
    busy: boolean;
    lamaAvailable: boolean;
    lamaUnavailableReason?: string;
    status: EraseStatus;
    onApply: () => void;
    onClearMask: () => void;
    onUndo: () => void;
    onResetOriginal: () => void;
  };
  /** Presets propios del usuario (los guarda page.tsx en localStorage). */
  customPresets?: CustomPreset[];
  /** Guarda el preset actual (formato + resolución + compresión) con este nombre. */
  onSaveCustomPreset?: (name: string) => void;
  /** Aplica un preset propio (su formato, resolución y compresión). */
  onApplyCustomPreset?: (preset: CustomPreset) => void;
  /** Elimina un preset propio. */
  onDeleteCustomPreset?: (id: string) => void;
  /** Logo subido para la marca de agua (modo Logo); null si no hay logo. */
  watermarkLogo?: { url: string; name: string } | null;
  /** Sube (o quita, con null) el logo de la marca de agua. */
  onWatermarkLogoChange?: (file: File | null) => void;
  /** Imágenes marcadas para el alcance «Solo seleccionadas» de Metadatos. */
  scopeSelectedCount?: number;
  /** Dispara el pulso de las tarjetas al pulsar «Solo seleccionadas» aunque ya estuviera seleccionado (v1.8.5). */
  onMetaScopePulse?: () => void;
  /** Pincel de desenfoque: todo el estado lo lleva page.tsx. */
  blur?: {
    /** v1.8.3: sin esta casilla, la sección no aplica nada. */
    enabled: boolean;
    onEnabledChange: (enabled: boolean) => void;
    active: boolean;
    onActiveChange: (open: boolean) => void;
    mode: "add" | "erase";
    onModeChange: (mode: "add" | "erase") => void;
    brushSize: number;
    onBrushSizeChange: (size: number) => void;
    radius: number;
    onRadiusChange: (radius: number) => void;
    busy: boolean;
    hasMask: boolean;
    onApply: () => void;
    onClearMask: () => void;
  };
  /** Super-resolución IA: todo el estado lo lleva page.tsx. */
  superres?: {
    /** v1.8.3: sin este interruptor, la sección no aplica nada ni descarga el modelo. */
    enabled: boolean;
    onEnabledChange: (enabled: boolean) => void;
    scale: 2 | 4;
    onScaleChange: (scale: 2 | 4) => void;
    status: SuperresStatus;
    busy: boolean;
    onApply: () => void;
    available: boolean;
    unavailableReason?: string;
    /** Reintenta la descarga del modelo tras un error (opcional). */
    onRetry?: () => void;
  };
}

const FORMATS: { value: OutputFormat; label: string; note: string }[] = [
  { value: "original", label: "Original (mantener el formato)", note: "No convierte: cada imagen conserva el formato de su archivo." },
  { value: "webp", label: "WebP", note: "Recomendado: buena calidad y poco peso." },
  { value: "avif", label: "AVIF", note: "El más ligero, pero depende del navegador." },
  { value: "jpeg", label: "JPG / JPEG", note: "Compatible con todo. Sin transparencia." },
  { value: "png", label: "PNG", note: "Sin pérdida, admite transparencia. Más pesado." },
  { value: "gif", label: "GIF", note: "Paleta limitada. Canvas no lo puede exportar (ver aviso)." },
  { value: "ico", label: "ICO (icono / favicon)", note: "Icono para webs: 16, 32 y 48 px en un solo archivo .ico." },
];

const FILTERS: { value: FilterPreset; label: string; short: string }[] = [
  { value: "none", label: "Ninguno", short: "Ninguno" },
  { value: "vintage", label: "Vintage", short: "Vintage" },
  { value: "frio", label: "Frío", short: "Frío" },
  { value: "calido", label: "Cálido", short: "Cálido" },
  { value: "byn", label: "Blanco y negro", short: "B/N" },
];

const CROPS: { value: CropRatio; label: string; short: string }[] = [
  { value: "original", label: "Original (sin recortar)", short: "Sin" },
  { value: "1:1", label: "1:1 (cuadrado)", short: "1:1" },
  { value: "4:5", label: "4:5 (retrato)", short: "4:5" },
  { value: "16:9", label: "16:9 (panorámico)", short: "16:9" },
  { value: "3:2", label: "3:2 (foto)", short: "3:2" },
];

const inputCls =
  "rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-800 focus:border-cyan-500 focus:outline-none disabled:opacity-60";
/** Botón de opción en una sola fila (v1.7.4–v1.7.5): ocupa su parte del
    ancho del contenedor. En v1.7.5 el texto baja a 11 px y las etiquetas
    se acortan (con el texto completo en el title): con text-xs las
    palabras se partían a mitad («Ori/gin/al», «Nin/gun/o») en el panel
    de 340 px. En v1.8.1 se partían igual a 11 px («Ning uno»,
    «Vinta ge») y el whitespace-nowrap a 10 px pasó a recortar «Ninguno»
    («Ningun»): la fila mide en realidad ~234 px (panel 340 − borde 2 −
    p-4 32 − p-5 40 − px-4 32), así que 5 botones quedan a ~43,6 px y el
    texto dispone de ~39,6 px; «Ninguno» mide 41,8 px a 10 px en DejaVu
    (la fuente más ancha) y «Original» 39,1 px, por eso uno se recortaba
    y el otro no. Las filas de 5 botones con etiqueta larga (Resolución,
    Filtros) usan la variante compacta: 9 px + px-0 + gap-1 («Ninguno»
    mide 37,6 px a 9 px, con ~6 px de margen). */
const optionBtnCls = (active: boolean, compact = false) =>
  `min-w-0 flex-1 rounded-lg border ${compact ? "px-0 text-[9px]" : "px-0.5 text-[10px]"} py-2 leading-tight whitespace-nowrap transition ${
    active
      ? "border-cyan-600 bg-cyan-600 text-white"
      : "border-slate-300 bg-white text-slate-700 hover:border-cyan-500"
  }`;
/** Select con flecha propia centrada (v1.7.4): la flecha nativa quedaba
    descentrada; .np-select la dibuja en background-position right center. */
const selectCls = `${inputCls} np-select`;
const labelCls = "mb-1 block text-sm font-semibold text-slate-700";

/** Botón «Por defecto»: devuelve una sección a su valor neutro (no tocar). */
function ResetButton({ onReset, disabled }: { onReset: () => void; disabled?: boolean }) {
  return (
    <button
      type="button"
      onClick={onReset}
      disabled={disabled}
      title="Volver al valor por defecto: esta sección no tocará la imagen"
      className="ml-2 shrink-0 rounded-lg px-2 py-0.5 text-xs font-bold text-cyan-700 hover:bg-cyan-50 disabled:opacity-50"
    >
      ↺ Por defecto
    </button>
  );
}

/** Insignia «● Configurado»: una sección resalta cuando el usuario cambió
    algo respecto al valor neutro (por defecto), para ver de un vistazo
    qué se va a aplicar y qué no. */
function ConfiguredBadge() {
  return (
    <span className="shrink-0 rounded-full bg-cyan-600 px-2 py-0.5 text-[10px] font-bold whitespace-nowrap text-white">
      ● Configurado
    </span>
  );
}

/** Sección desplegable estándar del panel (v1.8.3): fila 1 flecha +
    icono + título, fila 2 descriptor ≤5 palabras, fila 3 «● Configurado»
    y «↺ Por defecto» solo si hay configuración activa. Exportado para
    que Renombrar por lote lo use igual que el resto (v1.8.4). */
export function Section({
  title,
  hint,
  onToggle,
  onReset,
  configured,
  accent,
  children,
}: {
  title: string;
  /** Descriptor corto de la sección (máx. 5 palabras), en su propia fila
      bajo el título. */
  hint?: string;
  /** Se avisa al abrir/cerrar el colapsable. */
  onToggle?: (open: boolean) => void;
  /** Devuelve la sección a su valor neutro (no tocar). */
  onReset?: () => void;
  /** true si la sección tiene algo configurado (no neutro): resalta. */
  configured?: boolean;
  /** Borde con gradiente animado (v1.8.3): la sección está procesando
      (p. ej. Quitar fondo con la casilla activada mientras corre el lote). */
  accent?: boolean;
  children: React.ReactNode;
}) {
  // Estado abierto propio: la fila 1 muestra ▸ cerrado / ▾ abierto y se
  // oculta el marcador nativo del <summary>.
  const [open, setOpen] = useState(false);
  return (
    <details
      className={`mt-5 rounded-xl border px-3 py-3 ${
        accent
          ? "np-active-border"
          : configured
            ? "border-cyan-400 bg-cyan-50"
            : "border-slate-200 bg-slate-50"
      }`}
      onToggle={(e) => {
        setOpen(e.currentTarget.open);
        onToggle?.(e.currentTarget.open);
      }}
    >
      <summary className="cursor-pointer list-none text-sm font-bold text-slate-800 [&::-webkit-details-marker]:hidden">
        <span className="flex items-center gap-2">
          <span aria-hidden className="shrink-0 text-xs text-slate-500">
            {open ? "▾" : "▸"}
          </span>
          <span>{title}</span>
        </span>
        {hint && (
          <span className="mt-0.5 block pl-5 text-xs font-normal text-slate-500">{hint}</span>
        )}
        {configured && (
          <span className="mt-1.5 flex items-center gap-2 pl-5">
            <ConfiguredBadge />
            {onReset && (
              <span
                role="button"
                tabIndex={0}
                onClick={(e) => {
                  // No abrir/cerrar el colapsable al pulsar el botón.
                  e.preventDefault();
                  e.stopPropagation();
                  onReset();
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    onReset();
                  }
                }}
                title="Volver al valor por defecto: esta sección no tocará la imagen"
                className="shrink-0 rounded-lg px-2 py-0.5 text-xs font-bold whitespace-nowrap text-cyan-700 hover:bg-cyan-50 hover:underline"
              >
                ↺ Por defecto
              </span>
            )}
          </span>
        )}
      </summary>
      <div className="pt-3">{children}</div>
    </details>
  );
}

export default function SettingsPanel({
  settings,
  onChange,
  disabled,
  processing,
  modelStatus,
  erase,
  hasFreeCrop,
  customPresets = [],
  onSaveCustomPreset,
  onApplyCustomPreset,
  onDeleteCustomPreset,
  watermarkLogo = null,
  onWatermarkLogoChange,
  scopeSelectedCount = 0,
  onMetaScopePulse,
  blur,
  superres,
}: Props) {
  const set = (patch: Partial<EditorSettings>) => onChange({ ...settings, ...patch });
  const resize = settings.resize;
  const adj = settings.adjustments;
  const wm = settings.watermark;
  const meta = settings.metadata;
  /** Nombre del preset propio que se está escribiendo. */
  const [customPresetName, setCustomPresetName] = useState("");
  /** Input del logo de la marca de agua (para limpiarlo al quitar el logo). */
  const logoInputRef = useRef<HTMLInputElement | null>(null);

  // --- Qué secciones tienen algo configurado (no neutro): resaltan ---
  const formatConfigured = settings.format !== "original";
  const resizeConfigured = resize.kind !== "original";
  const compressionConfigured = settings.compression !== "ninguna";
  const targetWeightConfigured = settings.targetWeightKB !== null;
  const colorConfigured =
    adj.brightness !== 100 ||
    adj.contrast !== 100 ||
    adj.saturation !== 100 ||
    adj.grayscale ||
    adj.sepia ||
    adj.temperature !== 0 ||
    adj.tint !== 0 ||
    adj.autoEnhance;
  const rotationConfigured =
    settings.rotation !== 0 ||
    settings.straighten !== 0 ||
    settings.flipH ||
    settings.flipV;
  const filterConfigured = settings.filter !== "none";
  const cropConfigured = settings.crop !== "original" || !!hasFreeCrop;
  const fitSquareConfigured =
    settings.fitSquare.enabled ||
    settings.fitSquare.mode !== "completa" ||
    settings.fitSquare.position !== "centro";
  const watermarkConfigured =
    wm.enabled || wm.mode !== "texto" || wm.logoScale !== 25 || (wm.grid?.enabled ?? false);
  const frameConfigured = settings.frame.enabled;
  const jpgBgConfigured = settings.backgroundColor.toLowerCase() !== "#ffffff";
  const bgRemovalConfigured = settings.removeBackground || settings.bgFillColor !== null;
  const eraseConfigured = !!erase && (erase.hasMask || erase.hasEdit || erase.engine !== "off");
  /** Neutro de Metadatos: quitar todos + los 4 campos + todas las imágenes. */
  const metadataConfigured =
    meta.mode !== "todos" ||
    !meta.fields.gps ||
    !meta.fields.camera ||
    !meta.fields.date ||
    !meta.fields.other ||
    meta.scope !== "todas";

  const slider = (label: string, value: number, onChangeValue: (v: number) => void) => (
    <div>
      <label className={labelCls}>
        {label}: {value} %
      </label>
      <input
        type="range"
        min={0}
        max={200}
        step={5}
        disabled={disabled}
        className="w-full accent-cyan-600"
        value={value}
        onChange={(e) => onChangeValue(Number(e.target.value))}
      />
    </div>
  );

  return (
    <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
      <h2 className="text-lg font-bold text-slate-900">⚙️ Configuración</h2>
      <p className="mt-1 text-xs text-slate-500">
        Tus ajustes se guardan en este navegador y se restauran al volver. Las imágenes y
        las máscaras nunca se guardan.
      </p>

      {/* Presets de un toque: atajos que ajustan formato, resolución y
          compresión; las secciones opcionales no se tocan. */}
      <div className="mt-4">
        <span className="text-sm font-semibold text-slate-700">⚡ Presets de un toque</span>
        {/* v1.8.1: sin break-words en estos botones — el detalle parte
            solo por los espacios, nunca a mitad de palabra. */}
        <div className="mt-1 flex gap-2">
          {PRESETS.map((p) => (
            <button
              key={p.id}
              type="button"
              disabled={disabled}
              onClick={() => set(p.patch)}
              title={p.detail}
              className="min-w-0 flex-1 rounded-lg border border-amber-300 bg-amber-50 px-1 py-2 text-xs leading-tight font-semibold text-amber-800 transition hover:border-amber-500 hover:bg-amber-100"
            >
              <span className="block">{p.label}</span>
              <span className="block text-[11px] font-normal text-amber-700">{p.detail}</span>
            </button>
          ))}
        </div>
        <p className="mt-1 text-xs text-slate-500">
          Cada preset es un atajo: después puedes afinar cualquier ajuste a mano.
        </p>
        {/* Presets propios: guardan el ajuste actual de formato,
            resolución y compresión con un nombre, en este navegador. */}
        <div className="mt-3 flex gap-2">
          <input
            type="text"
            disabled={disabled}
            className={`${inputCls} min-w-0 flex-1`}
            placeholder="Nombre del preset (ej. Para Instagram)"
            value={customPresetName}
            onChange={(e) => setCustomPresetName(e.target.value)}
            aria-label="Nombre del preset propio"
          />
          <button
            type="button"
            disabled={disabled || !customPresetName.trim()}
            onClick={() => {
              onSaveCustomPreset?.(customPresetName.trim());
              setCustomPresetName("");
            }}
            title="Guardar el formato, la resolución y la compresión actuales como preset propio"
            className="shrink-0 rounded-lg bg-cyan-600 px-3 py-2 text-xs font-bold text-white hover:bg-cyan-700 disabled:opacity-50"
          >
            Guardar preset actual
          </button>
        </div>
        {customPresets.length > 0 && (
          <ul className="mt-2 space-y-1">
            {customPresets.map((p) => (
              <li
                key={p.id}
                className="flex items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5"
              >
                {/* v1.8.1: el nombre completo debe verse (antes truncate lo
                    dejaba en «Revisión …»): hasta dos líneas, parte solo
                    por los espacios, nunca a mitad de palabra. */}
                <span className="min-w-0 flex-1 text-sm leading-snug font-semibold break-words text-slate-700 line-clamp-2">
                  {p.name}
                </span>
                <button
                  type="button"
                  disabled={disabled}
                  onClick={() => onApplyCustomPreset?.(p)}
                  title={`Aplicar el preset «${p.name}» (formato, resolución y compresión)`}
                  className="shrink-0 rounded-lg bg-cyan-600 px-2.5 py-1 text-xs font-bold text-white hover:bg-cyan-700 disabled:opacity-50"
                >
                  Aplicar
                </button>
                <button
                  type="button"
                  disabled={disabled}
                  onClick={() => onDeleteCustomPreset?.(p.id)}
                  title={`Eliminar el preset «${p.name}»`}
                  className="shrink-0 rounded-lg px-2.5 py-1 text-xs font-bold text-red-700 hover:bg-red-50 disabled:opacity-50"
                >
                  Eliminar
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>

      {/* Formato */}
      <div className="mt-4">
        <div className="mb-1 flex items-center">
          <label className="text-sm font-semibold text-slate-700" htmlFor="formato">
            Formato de salida
          </label>
          {formatConfigured && <ConfiguredBadge />}
          <ResetButton onReset={() => set({ format: "original" })} disabled={disabled} />
        </div>
        <select
          id="formato"
          disabled={disabled}
          className={`${selectCls} w-full`}
          value={settings.format}
          onChange={(e) => set({ format: e.target.value as OutputFormat })}
        >
          {FORMATS.map((f) => (
            <option key={f.value} value={f.value}>
              {f.label}
            </option>
          ))}
        </select>
        <p className="mt-1 text-xs text-slate-500">
          {FORMATS.find((f) => f.value === settings.format)?.note}
        </p>
        {settings.format === "original" && (
          <p className="mt-2 rounded-lg bg-slate-100 px-3 py-2 text-xs text-slate-600">
            Si alguna imagen de entrada es GIF, dará error al procesar (Canvas no genera
            GIF). Elige PNG o WebP en ese caso.
          </p>
        )}
        {settings.format === "gif" && (
          <p className="mt-2 rounded-lg bg-amber-50 px-3 py-2 text-xs font-medium text-amber-800">
            Si alguna imagen de entrada es GIF, dará error al procesar (Canvas no genera
            GIF). Elige PNG o WebP en ese caso.
          </p>
        )}
        {settings.format === "avif" && (
          <p className="mt-2 rounded-lg bg-amber-50 px-3 py-2 text-xs font-medium text-amber-800">
            ⚠️ AVIF depende del navegador: en navegadores sin soporte de exportación, esa
            imagen dará error. WebP es la alternativa segura.
          </p>
        )}
        {settings.format === "png" && (
          <p className="mt-2 rounded-lg bg-slate-100 px-3 py-2 text-xs text-slate-600">
            PNG es sin pérdida: el nivel de compresión no cambia su calidad, solo el tamaño
            por la resolución.
          </p>
        )}
      </div>

      {/* Resolución */}
      <div className="mt-5">
        <div className="mb-1 flex items-center">
          <span className="text-sm font-semibold text-slate-700">Resolución</span>
          {resizeConfigured && <ConfiguredBadge />}
          <ResetButton onReset={() => set({ resize: { kind: "original" } })} disabled={disabled} />
        </div>
        {/* v1.8.1: gap-1 (antes gap-2). v1.8.2: variante compacta (9 px +
            px-0): a 10 px «Original» cabía por 0,5 px y «Ninguno» no. */}
        <div className="flex gap-1">
          {(
            [
              { kind: "original", label: "Original", short: "Original" },
              { kind: "width", width: 1920, label: "1920 px de ancho", short: "1920" },
              { kind: "width", width: 1280, label: "1280 px de ancho", short: "1280" },
              { kind: "width", width: 800, label: "800 px de ancho", short: "800" },
              { kind: "width", width: 512, label: "512 px de ancho", short: "512" },
            ] as const
          ).map((opt) => {
            const active =
              resize.kind === opt.kind &&
              (opt.kind !== "width" || (resize.kind === "width" && resize.width === opt.width));
            return (
              <button
                key={opt.label}
                type="button"
                disabled={disabled}
                title={opt.label}
                onClick={() =>
                  set({
                    resize:
                      opt.kind === "original"
                        ? { kind: "original" }
                        : { kind: "width", width: opt.width },
                  })
                }
                className={optionBtnCls(active, true)}
              >
                {opt.short}
              </button>
            );
          })}
        </div>
        {/* El desplegable de porcentaje va debajo de la fila, a todo lo
            ancho: dentro de la fila quedaba recortado («Po» + flecha). */}
        <select
          disabled={disabled}
          title="Reducir a un porcentaje del tamaño original"
          className={`${selectCls} mt-2 w-full`}
          value={resize.kind === "percent" ? String(resize.percent) : ""}
          onChange={(e) =>
            e.target.value && set({ resize: { kind: "percent", percent: Number(e.target.value) } })
          }
        >
          <option value="">Porcentaje…</option>
          <option value="75">75 % del tamaño</option>
          <option value="50">50 % del tamaño</option>
          <option value="25">25 % del tamaño</option>
        </select>

        <div className="mt-3 grid grid-cols-2 gap-3">
          <div>
            <label className={labelCls} htmlFor="ancho">
              Ancho personalizado (px)
            </label>
            <input
              id="ancho"
              type="number"
              min={1}
              disabled={disabled}
              className={`${inputCls} w-full`}
              placeholder="Ej. 1000"
              value={resize.kind === "custom" ? (resize.width ?? "") : ""}
              onChange={(e) =>
                set({
                  resize: {
                    kind: "custom",
                    width: e.target.value ? Number(e.target.value) : undefined,
                    height: resize.kind === "custom" ? resize.height : undefined,
                  },
                })
              }
            />
          </div>
          <div>
            <label className={labelCls} htmlFor="alto">
              Alto personalizado (px)
            </label>
            <input
              id="alto"
              type="number"
              min={1}
              disabled={disabled}
              className={`${inputCls} w-full`}
              placeholder="Ej. 800"
              value={resize.kind === "custom" ? (resize.height ?? "") : ""}
              onChange={(e) =>
                set({
                  resize: {
                    kind: "custom",
                    width: resize.kind === "custom" ? resize.width : undefined,
                    height: e.target.value ? Number(e.target.value) : undefined,
                  },
                })
              }
            />
          </div>
        </div>
        <p className="mt-1 text-xs text-slate-500">
          Si solo indicas un lado, el otro se calcula manteniendo la proporción original.
        </p>
      </div>

      {/* Compresión */}
      <div className="mt-5">
        <div className="mb-1 flex items-center">
          <span className="text-sm font-semibold text-slate-700">Compresión</span>
          {compressionConfigured && <ConfiguredBadge />}
          <ResetButton onReset={() => set({ compression: "ninguna" })} disabled={disabled} />
        </div>
        <div className="flex gap-2">
          {(
            [
              { value: "ninguna", label: "Ninguna", detail: "Calidad 100 %", fullLabel: "Sin compresión" },
              { value: "basica", label: "Básica", detail: "Calidad 92 %" },
              { value: "media", label: "Media", detail: "Calidad 75 %" },
              { value: "alta", label: "Alta", detail: "Calidad 50 %" },
            ] as const
          ).map((opt) => (
            <button
              key={opt.value}
              type="button"
              disabled={disabled}
              onClick={() => set({ compression: opt.value })}
              title={`${"fullLabel" in opt ? opt.fullLabel : opt.label} · ${opt.detail}`}
              className={optionBtnCls(settings.compression === opt.value)}
            >
              <span className="block font-semibold">{opt.label}</span>
              {/* v1.8.1: el botón es whitespace-nowrap (las palabras no se
                  parten), pero el detalle sí puede partirse por los
                  espacios («Calidad» / «100 %»): se devuelve a normal. */}
              <span className="block text-xs whitespace-normal opacity-80">{opt.detail}</span>
            </button>
          ))}
        </div>
        {settings.compression === "ninguna" ? (
          <p className="mt-2 rounded-lg bg-slate-100 px-3 py-2 text-xs text-slate-600">
            Sin compresión: la calidad no se reduce (solo cambian el formato y la
            resolución que elijas).
          </p>
        ) : (
          <p className="mt-2 rounded-lg bg-red-50 px-3 py-2 text-xs font-medium text-red-700">
            ⚠️ La compresión con pérdida reduce la calidad de forma irreversible. Guarda siempre
            una copia de tus imágenes originales.
          </p>
        )}
      </div>

      {/* Peso objetivo */}
      <div className="mt-5">
        <div className="mb-1 flex items-center">
          <span className="text-sm font-semibold text-slate-700">🎯 Peso objetivo</span>
          {targetWeightConfigured && <ConfiguredBadge />}
          <ResetButton onReset={() => set({ targetWeightKB: null })} disabled={disabled} />
        </div>
        <label className="flex items-start gap-2 text-sm text-slate-700">
          <input
            type="checkbox"
            disabled={disabled}
            checked={settings.targetWeightKB !== null}
            onChange={(e) =>
              set({ targetWeightKB: e.target.checked ? 500 : null })
            }
            className="mt-0.5 accent-cyan-600"
          />
          <span>
            Que cada imagen pese menos de
            <input
              type="number"
              min={10}
              max={20000}
              disabled={disabled || settings.targetWeightKB === null}
              className={`${inputCls} mx-1 w-24 px-2 py-1 text-center`}
              value={settings.targetWeightKB ?? 500}
              onChange={(e) =>
                set({ targetWeightKB: e.target.value ? Math.max(10, Number(e.target.value)) : null })
              }
              aria-label="Peso objetivo en KB"
            />
            KB
            <span className="block text-xs text-slate-500">
              Busca sola la calidad que cumpla el peso (hasta 7 intentos por imagen).
              Solo para formatos con pérdida (WebP, JPG, AVIF): PNG es sin pérdida y no
              se puede ajustar por calidad. Si ni con la calidad mínima cabe, se usa la
              mínima y el peso real se ve en la lista.
            </span>
          </span>
        </label>
      </div>

      {/* --- Opciones extra: todas neutras o desactivadas por defecto --- */}

      <Section
        title="🎨 Ajustes de color"
        hint="Brillo, contraste y saturación"
        configured={colorConfigured}
        onReset={() =>
          set({ adjustments: { brightness: 100, contrast: 100, saturation: 100, grayscale: false, sepia: false, temperature: 0, tint: 0, autoEnhance: false } })
        }
      >
        <div className="space-y-3">
          {slider("Brillo", adj.brightness, (v) => set({ adjustments: { ...adj, brightness: v } }))}
          {slider("Contraste", adj.contrast, (v) => set({ adjustments: { ...adj, contrast: v } }))}
          {slider("Saturación", adj.saturation, (v) => set({ adjustments: { ...adj, saturation: v } }))}
          <div>
            <label className={labelCls}>
              Temperatura: {adj.temperature > 0 ? `+${adj.temperature}` : adj.temperature}
            </label>
            <input
              type="range"
              min={-100}
              max={100}
              step={1}
              disabled={disabled}
              className="w-full accent-cyan-600"
              value={adj.temperature}
              onChange={(e) => set({ adjustments: { ...adj, temperature: Number(e.target.value) } })}
              aria-label="Temperatura de color"
            />
            <p className="mt-1 text-xs text-slate-500">
              0 es neutro: valores negativos enfrían (más azul) y positivos calientan (más rojo).
            </p>
          </div>
          <div>
            <label className={labelCls}>
              Tinte: {adj.tint > 0 ? `+${adj.tint}` : adj.tint}
            </label>
            <input
              type="range"
              min={-100}
              max={100}
              step={1}
              disabled={disabled}
              className="w-full accent-cyan-600"
              value={adj.tint}
              onChange={(e) => set({ adjustments: { ...adj, tint: Number(e.target.value) } })}
              aria-label="Tinte de color"
            />
            <p className="mt-1 text-xs text-slate-500">
              0 es neutro: valores negativos tiran a magenta y positivos a verde.
            </p>
          </div>
          <label className="flex items-start gap-2 text-sm text-slate-700">
            <input
              type="checkbox"
              disabled={disabled}
              checked={adj.autoEnhance}
              onChange={(e) => set({ adjustments: { ...adj, autoEnhance: e.target.checked } })}
              className="mt-0.5 accent-cyan-600"
            />
            <span>
              Mejora automática
              <span className="block text-xs text-slate-500">
                Estira el contraste por percentiles; no toca nada más.
              </span>
            </span>
          </label>
          <div className="flex flex-wrap gap-4">
            <label className="flex items-center gap-2 text-sm text-slate-700">
              <input
                type="checkbox"
                disabled={disabled}
                checked={adj.grayscale}
                onChange={(e) => set({ adjustments: { ...adj, grayscale: e.target.checked } })}
                className="accent-cyan-600"
              />
              Escala de grises
            </label>
            <label className="flex items-center gap-2 text-sm text-slate-700">
              <input
                type="checkbox"
                disabled={disabled}
                checked={adj.sepia}
                onChange={(e) => set({ adjustments: { ...adj, sepia: e.target.checked } })}
                className="accent-cyan-600"
              />
              Sepia
            </label>
          </div>
          <button
            type="button"
            disabled={disabled}
            onClick={() =>
              set({ adjustments: { brightness: 100, contrast: 100, saturation: 100, grayscale: false, sepia: false, temperature: 0, tint: 0, autoEnhance: false } })
            }
            title="Volver los ajustes a brillo, contraste y saturación al 100 %, temperatura y tinte a 0, sin mejora automática, escala de grises ni sepia"
            className="text-xs font-semibold text-cyan-700 hover:underline"
          >
            Restablecer ajustes
          </button>
        </div>
      </Section>

      <Section
        title="🔄 Rotación y volteo"
        hint="0° por defecto"
        configured={rotationConfigured}
        onReset={() => set({ rotation: 0, straighten: 0, flipH: false, flipV: false })}
      >
        <div className="mb-3">
          <label className={labelCls}>
            Enderezar: {settings.straighten > 0 ? `+${settings.straighten}` : settings.straighten}°
          </label>
          <input
            type="range"
            min={-45}
            max={45}
            step={1}
            disabled={disabled}
            className="w-full accent-cyan-600"
            value={settings.straighten}
            onChange={(e) => set({ straighten: Number(e.target.value) })}
            aria-label="Enderezar en grados"
          />
          <p className="mt-1 text-xs text-slate-500">
            Giro fino para fotos torcidas (−45° a +45°): se suma a la rotación de 90°.
          </p>
        </div>
        <div className="flex gap-2">
          {([0, 90, 180, 270] as Rotation[]).map((deg) => (
            <button
              key={deg}
              type="button"
              disabled={disabled}
              onClick={() => set({ rotation: deg })}
              title={`Rotar ${deg}°`}
              className={optionBtnCls(settings.rotation === deg)}
            >
              {deg}°
            </button>
          ))}
        </div>
        <div className="mt-3 flex flex-wrap gap-4">
          <label className="flex items-center gap-2 text-sm text-slate-700">
            <input
              type="checkbox"
              disabled={disabled}
              checked={settings.flipH}
              onChange={(e) => set({ flipH: e.target.checked })}
              className="accent-cyan-600"
            />
            Voltear horizontal
          </label>
          <label className="flex items-center gap-2 text-sm text-slate-700">
            <input
              type="checkbox"
              disabled={disabled}
              checked={settings.flipV}
              onChange={(e) => set({ flipV: e.target.checked })}
              className="accent-cyan-600"
            />
            Voltear vertical
          </label>
        </div>
      </Section>

      <Section
        title="✨ Filtros"
        hint="Ninguno por defecto"
        configured={filterConfigured}
        onReset={() => set({ filter: "none" })}
      >
        {/* v1.8.1: gap-1 (antes gap-2). v1.8.2: variante compacta (9 px +
            px-0): a 10 px «Ninguno» se recortaba («Ningun»). */}
        <div className="flex gap-1">
          {FILTERS.map((f) => (
            <button
              key={f.value}
              type="button"
              disabled={disabled}
              onClick={() => set({ filter: f.value })}
              title={f.label}
              className={optionBtnCls(settings.filter === f.value, true)}
            >
              {f.short}
            </button>
          ))}
        </div>
      </Section>

      <Section
        title="✂️ Recorte por proporción"
        hint="Original = sin recortar"
        configured={cropConfigured}
        onReset={() => set({ crop: "original" })}
      >
        <div className="flex gap-2">
          {CROPS.map((c) => (
            <button
              key={c.value}
              type="button"
              disabled={disabled}
              onClick={() => set({ crop: c.value })}
              title={c.label}
              className={optionBtnCls(settings.crop === c.value)}
            >
              {c.short}
            </button>
          ))}
        </div>
        <p className="mt-2 text-xs text-slate-500">
          El recorte es centrado: se quita lo que sobra de los bordes para lograr la proporción.
          Con una proporción elegida, usa «Mover» en la vista previa para desplazar la zona
          de recorte sin cambiar la proporción.
        </p>
        <p className="mt-1 text-xs text-slate-500">
          ✂️ Recorte libre: en la vista previa, activa «Recorte libre» y arrastra con el
          ratón o el dedo sobre la imagen para recortar justo esa zona (por imagen, tiene
          prioridad sobre la proporción).
        </p>
      </Section>

      {/* Encajar en cuadrado */}
      <Section
        title="🖼️ Encajar en cuadrado"
        hint="Desactivado por defecto"
        configured={fitSquareConfigured}
        onReset={() => set({ fitSquare: { enabled: false, size: 1080, background: "blur", color: "#ffffff", mode: "completa", position: "centro" } })}
      >
        <div className="flex items-start gap-2 text-sm text-slate-700">
          <ToggleSwitch
            checked={settings.fitSquare.enabled}
            onChange={(enabled) =>
              set({ fitSquare: { ...settings.fitSquare, enabled } })
            }
            disabled={disabled}
            label="Encajar en un lienzo cuadrado"
          />
          <span>
            <span className="text-xs whitespace-nowrap">Encajar en un lienzo cuadrado</span>
            <span className="block text-xs text-slate-500">
              Para redes sociales: la imagen queda centrada, sin estirar, en un cuadrado
              (se escala hacia abajo, nunca hacia arriba).
            </span>
          </span>
        </div>
        {settings.fitSquare.enabled && (
          <div className="mt-3 space-y-3">
            <div>
              <label className={labelCls} htmlFor="cuadrado-tamano">
                Tamaño del lienzo
              </label>
              <select
                id="cuadrado-tamano"
                disabled={disabled}
                className={`${selectCls} w-full`}
                value={String(settings.fitSquare.size)}
                onChange={(e) =>
                  set({ fitSquare: { ...settings.fitSquare, size: Number(e.target.value) } })
                }
              >
                <option value="512">512 × 512 px</option>
                <option value="800">800 × 800 px</option>
                <option value="1080">1080 × 1080 px</option>
              </select>
            </div>
            <div>
              <span className={labelCls}>Fondo del lienzo</span>
              <div className="flex gap-2">
                <button
                  type="button"
                  disabled={disabled}
                  onClick={() => set({ fitSquare: { ...settings.fitSquare, background: "blur" } })}
                  title="Fondo difuminado con la propia imagen"
                  className={optionBtnCls(settings.fitSquare.background === "blur")}
                >
                  Difuminado
                </button>
                <button
                  type="button"
                  disabled={disabled}
                  onClick={() => set({ fitSquare: { ...settings.fitSquare, background: "color" } })}
                  title="Fondo de color sólido (elige el color debajo)"
                  className={optionBtnCls(settings.fitSquare.background === "color")}
                >
                  Color sólido
                </button>
                {settings.fitSquare.background === "color" && (
                  <input
                    type="color"
                    disabled={disabled}
                    className="h-10 w-14 cursor-pointer rounded border border-slate-300 bg-white"
                    value={settings.fitSquare.color}
                    onChange={(e) =>
                      set({ fitSquare: { ...settings.fitSquare, color: e.target.value } })
                    }
                    aria-label="Color del fondo del lienzo"
                  />
                )}
              </div>
            </div>
            <div role="radiogroup" aria-label="Modo de encaje en el cuadrado">
              <span className={labelCls}>Modo</span>
              <label className="flex items-start gap-2 text-sm text-slate-700">
                <input
                  type="radio"
                  name="fit-square-mode"
                  disabled={disabled}
                  checked={settings.fitSquare.mode === "completa"}
                  onChange={() => set({ fitSquare: { ...settings.fitSquare, mode: "completa" } })}
                  className="mt-0.5 accent-cyan-600"
                />
                <span>
                  Completa (se ve entera, puede quedar pequeña)
                </span>
              </label>
              <label className="mt-1 flex items-start gap-2 text-sm text-slate-700">
                <input
                  type="radio"
                  name="fit-square-mode"
                  disabled={disabled}
                  checked={settings.fitSquare.mode === "llenar"}
                  onChange={() => set({ fitSquare: { ...settings.fitSquare, mode: "llenar" } })}
                  className="mt-0.5 accent-cyan-600"
                />
                <span>
                  Llenar (ocupa todo el cuadrado, recorta bordes)
                </span>
              </label>
            </div>
            <div>
              <span className={labelCls}>Posición en el lienzo</span>
              <div className="grid w-36 grid-cols-3 gap-1" role="group" aria-label="Posición de la imagen en el cuadrado">
                {(
                  [
                    ["sup-izq", "superior izquierda", "↖"],
                    ["sup-centro", "superior centro", "↑"],
                    ["sup-der", "superior derecha", "↗"],
                    ["centro-izq", "centro izquierda", "←"],
                    ["centro", "centro", "●"],
                    ["centro-der", "centro derecha", "→"],
                    ["inf-izq", "inferior izquierda", "↙"],
                    ["inf-centro", "inferior centro", "↓"],
                    ["inf-der", "inferior derecha", "↘"],
                  ] as [FitSquarePosition, string, string][]
                ).map(([value, title, glyph]) => (
                  <button
                    key={value}
                    type="button"
                    disabled={disabled}
                    onClick={() => set({ fitSquare: { ...settings.fitSquare, position: value } })}
                    title={title}
                    aria-label={`Posición: ${title}`}
                    aria-pressed={settings.fitSquare.position === value}
                    className={`flex h-9 items-center justify-center rounded-lg border text-base transition ${
                      settings.fitSquare.position === value
                        ? "border-cyan-600 bg-cyan-600 text-white"
                        : "border-slate-300 bg-white text-slate-700 hover:border-cyan-500"
                    }`}
                  >
                    {glyph}
                  </button>
                ))}
              </div>
              <p className="mt-1 text-xs text-slate-500">
                Dónde queda la imagen dentro del cuadrado (solo importa si sobra espacio
                o si el modo Llenar recorta bordes).
              </p>
            </div>
          </div>
        )}
      </Section>

      <Section
        title="💧 Marca de agua"
        hint="Desactivada por defecto"
        configured={watermarkConfigured}
        onReset={() =>
          set({ watermark: { enabled: false, mode: "texto", text: "", opacity: 0.6, size: 24, position: "inf-der", logoScale: 25, grid: { enabled: false, cols: 3, rows: 3 } } })
        }
      >
        <div className="flex items-center gap-2">
          <ToggleSwitch
            checked={wm.enabled}
            onChange={(enabled) => set({ watermark: { ...wm, enabled } })}
            disabled={disabled}
            label="Añadir marca de agua"
          />
          <span className="text-xs font-semibold whitespace-nowrap text-slate-700">Añadir marca de agua</span>
        </div>
        {wm.enabled && (
          <div className="mt-3 space-y-3">
            <div role="radiogroup" aria-label="Tipo de marca de agua">
              <span className={labelCls}>Tipo de marca</span>
              <label className="flex items-center gap-2 text-sm text-slate-700">
                <input
                  type="radio"
                  name="watermark-mode"
                  disabled={disabled}
                  checked={wm.mode === "texto"}
                  onChange={() => set({ watermark: { ...wm, mode: "texto" } })}
                  className="accent-cyan-600"
                />
                Texto
              </label>
              <label className="mt-1 flex items-center gap-2 text-sm text-slate-700">
                <input
                  type="radio"
                  name="watermark-mode"
                  disabled={disabled}
                  checked={wm.mode === "logo"}
                  onChange={() => set({ watermark: { ...wm, mode: "logo" } })}
                  className="accent-cyan-600"
                />
                Logo (imagen)
              </label>
            </div>
            {wm.mode === "texto" ? (
              <div>
                <label className={labelCls} htmlFor="marca-texto">
                  Texto
                </label>
                <input
                  id="marca-texto"
                  type="text"
                  disabled={disabled}
                  className={`${inputCls} w-full`}
                  placeholder="Ej. © NousLogic"
                  value={wm.text}
                  onChange={(e) => set({ watermark: { ...wm, text: e.target.value } })}
                />
              </div>
            ) : (
              <div>
                <span className={labelCls}>Logo</span>
                <input
                  id="marca-logo"
                  ref={logoInputRef}
                  type="file"
                  accept="image/*"
                  disabled={disabled}
                  className="hidden"
                  onChange={(e) => {
                    onWatermarkLogoChange?.(e.target.files?.[0] ?? null);
                    // Permite volver a elegir el mismo archivo.
                    e.target.value = "";
                  }}
                />
                <button
                  type="button"
                  onClick={() => logoInputRef.current?.click()}
                  disabled={disabled}
                  title="Elegir una imagen como logo"
                  className="mt-1 w-full cursor-pointer rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-medium text-slate-700 hover:border-cyan-500 hover:text-cyan-700 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  Subir imagen
                </button>
                {watermarkLogo ? (
                  <div className="mt-2 flex items-center gap-3">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={watermarkLogo.url}
                      alt="Logo de la marca de agua"
                      className="h-12 w-12 rounded-lg border border-slate-300 bg-white object-contain"
                    />
                    <span className="min-w-0 flex-1 truncate text-sm text-slate-700">
                      {watermarkLogo.name}
                    </span>
                    <button
                      type="button"
                      disabled={disabled}
                      onClick={() => {
                        onWatermarkLogoChange?.(null);
                        if (logoInputRef.current) logoInputRef.current.value = "";
                      }}
                      title="Quitar el logo cargado"
                      className="shrink-0 rounded-lg px-2 py-1 text-xs font-bold text-red-700 hover:bg-red-50 disabled:opacity-50"
                    >
                      Quitar logo
                    </button>
                  </div>
                ) : (
                  <p className="mt-2 rounded-lg bg-amber-50 px-3 py-2 text-xs font-medium text-amber-800">
                    ⚠️ Sube un logo para ver la marca de agua.
                  </p>
                )}
                <div className="mt-3">
                  <label className={labelCls}>
                    Escala del logo: {wm.logoScale} %
                  </label>
                  <input
                    type="range"
                    min={5}
                    max={80}
                    step={1}
                    disabled={disabled}
                    className="w-full accent-cyan-600"
                    value={wm.logoScale}
                    onChange={(e) =>
                      set({ watermark: { ...wm, logoScale: Number(e.target.value) } })
                    }
                    aria-label="Escala del logo como porcentaje del ancho de la imagen"
                  />
                  <p className="mt-1 text-xs text-slate-500">
                    Tamaño del logo como % del ancho de la imagen.
                  </p>
                </div>
              </div>
            )}
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className={labelCls}>
                  Opacidad: {Math.round(wm.opacity * 100)} %
                </label>
                <input
                  type="range"
                  min={10}
                  max={100}
                  step={5}
                  disabled={disabled}
                  className="w-full accent-cyan-600"
                  value={Math.round(wm.opacity * 100)}
                  onChange={(e) =>
                    set({ watermark: { ...wm, opacity: Number(e.target.value) / 100 } })
                  }
                />
              </div>
              {wm.mode === "texto" && (
                <div>
                  <label className={labelCls} htmlFor="marca-tamano">
                    Tamaño (px)
                  </label>
                  <input
                    id="marca-tamano"
                    type="number"
                    min={10}
                    max={120}
                    disabled={disabled}
                    className={`${inputCls} w-full`}
                    value={wm.size}
                    onChange={(e) => set({ watermark: { ...wm, size: Number(e.target.value) || 24 } })}
                  />
                </div>
              )}
            </div>
            <div>
              <label className={labelCls} htmlFor="marca-pos">
                Posición
              </label>
              <select
                id="marca-pos"
                disabled={disabled || (wm.grid?.enabled ?? false)}
                className={`${selectCls} w-full`}
                value={wm.position}
                onChange={(e) => set({ watermark: { ...wm, position: e.target.value as WatermarkPosition } })}
              >
                <option value="inf-der">Abajo a la derecha</option>
                <option value="inf-izq">Abajo a la izquierda</option>
                <option value="sup-der">Arriba a la derecha</option>
                <option value="sup-izq">Arriba a la izquierda</option>
                <option value="centro">Centro</option>
              </select>
              {(wm.grid?.enabled ?? false) && (
                <p className="mt-1 text-xs text-slate-500">
                  Con la rejilla activada, la posición única no se usa: la marca se
                  centra en cada celda.
                </p>
              )}
            </div>
            {/* Rejilla (v1.8.3): repetir el texto o el logo en N columnas
                por N filas sobre toda la imagen. */}
            <div className="mt-3">
              <label className="flex cursor-pointer items-center gap-2 text-sm font-semibold text-slate-700">
                <input
                  type="checkbox"
                  checked={wm.grid?.enabled ?? false}
                  disabled={disabled}
                  onChange={(e) =>
                    set({
                      watermark: {
                        ...wm,
                        grid: { ...(wm.grid ?? { enabled: false, cols: 3, rows: 3 }), enabled: e.target.checked },
                      },
                    })
                  }
                  className="h-4 w-4 accent-cyan-600"
                />
                Repetir en rejilla
              </label>
              {(wm.grid?.enabled ?? false) && (
                <div className="mt-2 grid grid-cols-2 gap-3">
                  <div>
                    <label className={labelCls} htmlFor="marca-grid-cols">
                      Columnas (horizontal)
                    </label>
                    <input
                      id="marca-grid-cols"
                      type="number"
                      min={1}
                      max={10}
                      disabled={disabled}
                      className={`${inputCls} w-full`}
                      value={wm.grid?.cols ?? 3}
                      onChange={(e) => {
                        const n = Math.max(1, Math.min(10, Math.round(Number(e.target.value) || 1)));
                        set({
                          watermark: {
                            ...wm,
                            grid: { ...(wm.grid ?? { enabled: true, cols: 3, rows: 3 }), cols: n },
                          },
                        });
                      }}
                    />
                  </div>
                  <div>
                    <label className={labelCls} htmlFor="marca-grid-rows">
                      Filas (vertical)
                    </label>
                    <input
                      id="marca-grid-rows"
                      type="number"
                      min={1}
                      max={10}
                      disabled={disabled}
                      className={`${inputCls} w-full`}
                      value={wm.grid?.rows ?? 3}
                      onChange={(e) => {
                        const n = Math.max(1, Math.min(10, Math.round(Number(e.target.value) || 1)));
                        set({
                          watermark: {
                            ...wm,
                            grid: { ...(wm.grid ?? { enabled: true, cols: 3, rows: 3 }), rows: n },
                          },
                        });
                      }}
                    />
                  </div>
                </div>
              )}
              <p className="mt-1 text-xs text-slate-500">
                Repite la marca en N columnas por N filas sobre toda la imagen
                (en rejilla, la escala del logo es % del ancho de cada celda).
              </p>
            </div>
          </div>
        )}
      </Section>

      {/* Metadatos: qué campos se marcan como quitados y se ocultan del
          visor. La salida nunca lleva metadatos (el lienzo regenera los
          píxeles); esto solo controla las insignias y el visor. */}
      <Section
        title="🏷️ Metadatos"
        hint="La salida nunca lleva metadatos"
        configured={metadataConfigured}
        onReset={() =>
          set({
            metadata: {
              mode: "todos",
              fields: { gps: true, camera: true, date: true, other: true },
              scope: "todas",
            },
          })
        }
      >
        <p className="text-sm text-slate-700">
          La salida nunca lleva metadatos: el lienzo regenera los píxeles sin copiar los
          datos de la cámara. Aquí eliges qué campos se marcan como quitados y se ocultan
          del visor por imagen.
        </p>
        <div className="mt-3 space-y-2" role="radiogroup" aria-label="Campos de metadatos a quitar">
          <label className="flex items-start gap-2 text-sm text-slate-700">
            <input
              type="radio"
              name="metadata-mode"
              disabled={disabled}
              checked={meta.mode === "todos"}
              onChange={() => set({ metadata: { ...meta, mode: "todos" } })}
              className="mt-0.5 accent-cyan-600"
            />
            <span>Quitar todos</span>
          </label>
          <label className="flex items-start gap-2 text-sm text-slate-700">
            <input
              type="radio"
              name="metadata-mode"
              disabled={disabled}
              checked={meta.mode === "elegir"}
              onChange={() => set({ metadata: { ...meta, mode: "elegir" } })}
              className="mt-0.5 accent-cyan-600"
            />
            <span>Elegir campos</span>
          </label>
        </div>
        {meta.mode === "elegir" && (
          <div className="mt-3 flex flex-wrap gap-x-4 gap-y-2">
            {(
              [
                ["gps", "GPS"],
                ["camera", "Cámara"],
                ["date", "Fecha y hora"],
                ["other", "Otros"],
              ] as ["gps" | "camera" | "date" | "other", string][]
            ).map(([key, label]) => (
              <label key={key} className="flex items-center gap-2 text-sm text-slate-700">
                <input
                  type="checkbox"
                  disabled={disabled}
                  checked={meta.fields[key]}
                  onChange={(e) =>
                    set({ metadata: { ...meta, fields: { ...meta.fields, [key]: e.target.checked } } })
                  }
                  className="accent-cyan-600"
                />
                {label}
              </label>
            ))}
          </div>
        )}
        {/* Divisor entre el modo de limpieza y el alcance (v1.8.3). */}
        <hr className="my-4 border-slate-200" />
        <div className="mt-3 space-y-2" role="radiogroup" aria-label="Alcance de la limpieza de metadatos">
          <label className="flex items-start gap-2 text-sm text-slate-700">
            <input
              type="radio"
              name="metadata-scope"
              disabled={disabled}
              checked={meta.scope === "todas"}
              onChange={() => set({ metadata: { ...meta, scope: "todas" } })}
              className="mt-0.5 accent-cyan-600"
            />
            <span>Todas las imágenes</span>
          </label>
          {/* v1.8.7: el pulso se dispara en onChange (cubre círculo, etiqueta
              y teclado al cambiar de verdad el alcance), en onClick del input
              (re-clic ya seleccionado, donde no hay change) Y en onClick de
              todo el <label> (cualquier clic en la fila dispara el pulso
              aunque el clic no llegue al input). Un doble disparo solo
              reinicia el pulso de 2,8 s. */}
          <label
            className="flex items-start gap-2 text-sm text-slate-700"
            onClick={() => onMetaScopePulse?.()}
            onKeyDown={(e) => {
              // v1.8.8: Espacio/Intro en un radio ya marcado no dispara
              // click en todos los navegadores/entornos, así que el
              // re-clic por teclado no llegaba al pulso (la revisión de
              // v1.8.7 lo midió en plano tras desvanecerse). Dispararlo
              // directamente. Solo cuando ya es «seleccionadas»: si aún es
              // «todas», Espacio debe conservar su comportamiento nativo
              // (seleccionar el radio; el pulso llega por onChange) y
              // preventDefault lo rompería.
              if ((e.key === " " || e.key === "Enter") && meta.scope === "seleccionadas") {
                e.preventDefault();
                onMetaScopePulse?.();
              }
            }}
          >
            <input
              type="radio"
              name="metadata-scope"
              disabled={disabled}
              checked={meta.scope === "seleccionadas"}
              onChange={() => {
                set({ metadata: { ...meta, scope: "seleccionadas" } });
                onMetaScopePulse?.();
              }}
              onClick={() => onMetaScopePulse?.()}
              className="mt-0.5 accent-cyan-600"
            />
            <span>
              Solo seleccionadas ({scopeSelectedCount})
              <span className="block text-xs text-slate-500">
                Solo las imágenes marcadas en la lista entran en la limpieza.
              </span>
            </span>
          </label>
        </div>
      </Section>

      {/* Marco y bordes */}
      <Section
        title="🖼️ Marco y bordes"
        hint="Desactivado por defecto"
        configured={frameConfigured}
        onReset={() => set({ frame: { enabled: false, color: "#ffffff", width: 8, radius: 0 } })}
      >
        <div className="flex items-start gap-2 text-sm text-slate-700">
          <ToggleSwitch
            checked={settings.frame.enabled}
            onChange={(enabled) => set({ frame: { ...settings.frame, enabled } })}
            disabled={disabled}
            label="Añadir marco y esquinas redondeadas"
          />
          <span>
            <span className="text-xs whitespace-nowrap">Añadir marco y esquinas redondeadas</span>
            <span className="block text-xs text-slate-500">
              Se aplica al final, sobre la imagen ya procesada.
            </span>
          </span>
        </div>
        {settings.frame.enabled && (
          <div className="mt-3 space-y-3">
            <div>
              <label className={labelCls} htmlFor="marco-color">
                Color del marco
              </label>
              <div className="flex items-center gap-3">
                <input
                  id="marco-color"
                  type="color"
                  disabled={disabled}
                  className="h-10 w-14 cursor-pointer rounded border border-slate-300 bg-white"
                  value={settings.frame.color}
                  onChange={(e) => set({ frame: { ...settings.frame, color: e.target.value } })}
                />
                <span className="text-sm text-slate-600">{settings.frame.color}</span>
              </div>
            </div>
            <div>
              <label className={labelCls}>
                Grosor del marco: {settings.frame.width} px
              </label>
              <input
                type="range"
                min={1}
                max={50}
                step={1}
                disabled={disabled}
                className="w-full accent-cyan-600"
                value={settings.frame.width}
                onChange={(e) => set({ frame: { ...settings.frame, width: Number(e.target.value) } })}
              />
            </div>
            <div>
              <label className={labelCls}>
                Esquinas redondeadas: {settings.frame.radius} px
              </label>
              <input
                type="range"
                min={0}
                max={100}
                step={1}
                disabled={disabled}
                className="w-full accent-cyan-600"
                value={settings.frame.radius}
                onChange={(e) => set({ frame: { ...settings.frame, radius: Number(e.target.value) } })}
              />
            </div>
          </div>
        )}
      </Section>

      <Section
        title="🎨 Fondo para JPG"
        hint="Blanco por defecto"
        configured={jpgBgConfigured}
        onReset={() => set({ backgroundColor: "#ffffff" })}
      >
        <label className={labelCls} htmlFor="fondo-jpg">
          Color de fondo (JPG no admite transparencia)
        </label>
        <div className="flex items-center gap-3">
          <input
            id="fondo-jpg"
            type="color"
            disabled={disabled}
            className="h-10 w-14 cursor-pointer rounded border border-slate-300 bg-white"
            value={settings.backgroundColor}
            onChange={(e) => set({ backgroundColor: e.target.value })}
          />
          <span className="text-sm text-slate-600">{settings.backgroundColor}</span>
        </div>
      </Section>

      {/* v1.8.1: al abrir esta sección ya NO se precarga el modelo (~44 MB).
          Antes se descargaba solo por mirar el colapsable; ahora se descarga
          solo al activar la casilla «Quitar fondo» (useEffect de page.tsx
          sobre settings.removeBackground) o al pulsar «Reintentar descarga»
          tras un error. */}
      <Section
        title="🧩 Quitar fondo"
        hint="IA en tu navegador"
        configured={bgRemovalConfigured}
        accent={settings.removeBackground && processing}
        onReset={() => set({ removeBackground: false, bgFillColor: null })}
      >
        <div className="flex items-start gap-2 text-sm text-slate-700">
          <ToggleSwitch
            checked={settings.removeBackground}
            onChange={(checked) => set({ removeBackground: checked })}
            disabled={disabled}
            label="Quitar el fondo automáticamente"
          />
          <span>
            <span className="text-xs whitespace-nowrap">
              Quitar el fondo automáticamente{" "}
              <span
                className="text-amber-500"
                title="IA en el navegador"
                role="img"
                aria-label="IA en el navegador"
              >
                ★
              </span>
            </span>
            <span className="block text-xs text-slate-500">
              La IA detecta el sujeto y quita el fondo en tu navegador, sin subir la
              imagen. La primera vez descarga el modelo (~44 MB) y queda guardado en
              tu navegador.
            </span>
          </span>
        </div>
        <p className="mt-2 rounded-lg bg-slate-100 px-3 py-2 text-xs text-slate-600">
          🔒 Privacidad: las imágenes resultantes nunca incluyen metadatos (EXIF, GPS,
          etc.) porque se regeneran desde cero en tu navegador. La orientación de las
          fotos verticales del móvil se respeta al leerlas.
        </p>
        <div className="mt-3">
          <span className={labelCls}>Relleno de fondo</span>
          <div className="flex gap-2">
            <button
              type="button"
              disabled={disabled}
              onClick={() => set({ bgFillColor: null })}
              title="Mantener el fondo transparente"
              className={optionBtnCls(settings.bgFillColor === null)}
            >
              Transparente
            </button>
            <button
              type="button"
              disabled={disabled}
              onClick={() => set({ bgFillColor: "#ffffff" })}
              title="Rellenar el fondo quitado con un color"
              className={optionBtnCls(settings.bgFillColor !== null)}
            >
              Color sólido
            </button>
          </div>
          {settings.bgFillColor !== null && (
            <input
              type="color"
              disabled={disabled}
              className="mt-2 h-10 w-14 cursor-pointer rounded border border-slate-300 bg-white"
              value={settings.bgFillColor}
              onChange={(e) => set({ bgFillColor: e.target.value })}
              aria-label="Color de relleno del fondo"
            />
          )}
        </div>
        {/* Estado de las herramientas de quitar fondo. Se muestra al
            activar la casilla (o si la descarga está en curso o falló). */}
        {modelStatus &&
          (settings.removeBackground ||
            modelStatus.state === "downloading" ||
            modelStatus.state === "ready" ||
            modelStatus.state === "error") && (
            <div
              className={`mt-3 rounded-xl px-4 py-3 text-sm font-medium ${
                modelStatus.state === "error"
                  ? "bg-red-50 text-red-800"
                  : modelStatus.state === "ready"
                    ? "bg-emerald-50 text-emerald-800"
                    : "bg-cyan-50 text-cyan-800"
              }`}
              role="status"
            >
              {modelStatus.state === "downloading" && (
                <>
                  <p className="flex items-center gap-2 font-bold">
                    <Spinner />
                    Cargando herramientas de procesado de imágenes con IA…{" "}
                    {modelStatus.progress} %
                  </p>
                  <div className="mt-2 h-2.5 overflow-hidden rounded-full bg-cyan-100">
                    <div
                      className="h-full rounded-full bg-cyan-600 transition-all"
                      style={{ width: `${modelStatus.progress}%` }}
                    />
                  </div>
                  <p className="mt-2 text-xs font-normal">
                    Solo pasa la primera vez, el modelo queda guardado en tu navegador
                    ({MODEL_NAME}, {MODEL_SIZE_LABEL}). Las imágenes nunca salen de tu
                    dispositivo; solo se descarga el modelo.
                  </p>
                </>
              )}
            {modelStatus.state === "ready" && (
              <p title={MODEL_NAME}>✅ Modelo quitar fondo, listo.</p>
            )}
            {modelStatus.state === "error" && (
              <div>
                <p>⚠️ Error al cargar modelo quitar fondo - reintentar</p>
                <button
                  type="button"
                  onClick={() => {
                    resetBackgroundModel();
                    ensureModel().catch(() => {});
                  }}
                  title="Reintentar la descarga del modelo de quitar fondo"
                  className="mt-2 rounded-lg bg-red-600 px-3 py-1.5 text-sm font-bold text-white hover:bg-red-700"
                >
                  ↻ Reintentar descarga
                </button>
              </div>
            )}
            {modelStatus.state === "idle" && (
              <p>
                🧩 Quitar fondo activado: el modelo ({MODEL_NAME}, {MODEL_SIZE_LABEL}) se
                descargará una sola vez al procesar la primera imagen.
              </p>
            )}
          </div>
        )}
        {settings.removeBackground && settings.format === "jpeg" && (
          <p className="mt-2 rounded-lg bg-amber-50 px-3 py-2 text-xs font-medium text-amber-800">
            ⚠️ Con quitar fondo activado, JPG no admite transparencia: la salida será PNG.
          </p>
        )}
      </Section>

      <Section
        title="🧹 Quitar elementos"
        hint="Pinta lo que quieras borrar"
        configured={eraseConfigured}
        onReset={() => {
          // Por defecto (v1.8.3): sin máscara, motor Desactivado, pincel
          // 30 px, modo Pintar. El motor se cambia SIN cargarlo: el reset
          // anterior llamaba a onEngineChange("opencv"), que cargaba
          // OpenCV (~10 MB + WASM en el hilo principal) y congelaba la
          // pestaña hasta crashear (mismo fallo que v1.7.5 al abrir).
          erase?.onClearMask();
          erase?.onEngineChange("off", { load: false });
          erase?.onBrushSizeChange(30);
          erase?.onModeChange("add");
        }}
        onToggle={(open) => {
          // Al abrir se activa el pincel; al cerrar ya NO se desactiva:
          // en móvil la sección vive en el acordeón «Configuración» y la
          // imagen en «Preview», y cerrar la sección dejaba de pintar sin
          // avisar. El pincel se apaga con su botón o al cambiar de motor.
          if (open) erase?.onActiveChange(true);
          // v1.7.5: al abrir NO se precarga OpenCV. Su arranque (~10 MB +
          // inicialización WASM en el hilo principal) congelaba la página
          // al abrir la sección — en el navegador de pruebas la pestaña
          // quedó sin responder más de 10 minutos. El motor se carga solo
          // al pulsar «Quitar lo pintado» (o con «Cargar motor ahora»),
          // con el indicador de carga ya visible antes del bloqueo.
        }}
      >
        {erase ? (
          <>
            <p className="text-sm text-slate-700">
              Pinta con el pincel sobre cables, personas al fondo o manchas: en la vista
              previa se muestra la imagen original y lo pintado queda marcado en rojo.
              Después pulsa «Quitar». Úsalo en tus propias fotos.
            </p>

            {/* Motor de borrado: Desactivado por defecto (v1.8.3); OpenCV
                siempre; LaMa IA solo ≤512×512. */}
            <div className="mt-3 space-y-2" role="radiogroup" aria-label="Motor de borrado">
              <label className="flex items-start gap-2 text-sm text-slate-700">
                <input
                  type="radio"
                  name="erase-engine"
                  disabled={disabled}
                  checked={erase.engine === "off"}
                  onChange={() => erase.onEngineChange("off", { load: false })}
                  className="mt-0.5 accent-cyan-600"
                />
                <span>
                  Desactivado
                  <span className="block text-xs text-slate-500">
                    La herramienta no hace nada: no se descarga ningún motor
                    ni se puede pintar hasta elegir OpenCV o LaMa IA.
                  </span>
                </span>
              </label>
              <label className="flex items-start gap-2 text-sm text-slate-700">
                <input
                  type="radio"
                  name="erase-engine"
                  disabled={disabled}
                  checked={erase.engine === "opencv"}
                  onChange={() => erase.onEngineChange("opencv")}
                  className="mt-0.5 accent-cyan-600"
                />
                <span>
                  OpenCV — siempre disponible ({OPENCV_SIZE_LABEL}, se descarga la
                  primera vez)
                  <span className="block text-xs text-slate-500">
                    Rellena desde los píxeles vecinos. Perfecto para objetos pequeños y
                    fondos simples.
                  </span>
                </span>
              </label>
              <label
                className={`flex items-start gap-2 text-sm text-slate-700 ${
                  erase.lamaAvailable ? "" : "opacity-60"
                }`}
              >
                <input
                  type="radio"
                  name="erase-engine"
                  disabled={disabled || !erase.lamaAvailable}
                  checked={erase.engine === "lama"}
                  onChange={() => erase.onEngineChange("lama")}
                  className="mt-0.5 accent-cyan-600"
                />
                <span>
                  LaMa IA — mejor relleno, solo imágenes de 512×512 o menos (
                  {LAMA_MODEL_NAME}, {LAMA_MODEL_SIZE_LABEL})
                  <span className="block text-xs text-slate-500">
                    Reconstruye el fondo con IA (textura y estructura). Tarda unos
                    segundos por imagen.
                  </span>
                </span>
              </label>
              {!erase.lamaAvailable && erase.lamaUnavailableReason && (
                <p className="rounded-lg bg-amber-50 px-3 py-2 text-xs font-medium text-amber-800">
                  ⚠️ {erase.lamaUnavailableReason} OpenCV sigue disponible.
                </p>
              )}
            </div>

            {/* Pincel: botón explícito para activar/desactivar (además de
                abrir la sección). Sin motor, deshabilitado por diseño. */}
            <button
              type="button"
              onClick={() => erase.onActiveChange(!erase.active)}
              disabled={disabled || erase.engine === "off"}
              title={erase.active ? "Desactivar el pincel" : "Activar el pincel para pintar sobre la imagen"}
              aria-pressed={erase.active}
              className={`mt-3 w-full rounded-xl px-4 py-2.5 text-sm font-bold shadow disabled:cursor-not-allowed disabled:opacity-50 ${
                erase.active
                  ? "bg-cyan-600 text-white hover:bg-cyan-700"
                  : "border border-slate-300 bg-white text-slate-700 hover:bg-slate-50"
              }`}
            >
              {erase.active ? "🖌️ Pincel activo — tocar para desactivar" : "🖌️ Activar pincel"}
            </button>
            <div className="mt-3">
              <label className={labelCls}>
                Tamaño del pincel: {erase.brushSize} px
              </label>
              <input
                type="range"
                min={5}
                max={100}
                step={1}
                disabled={disabled || erase.engine === "off"}
                className="w-full accent-cyan-600"
                value={erase.brushSize}
                onChange={(e) => erase.onBrushSizeChange(Number(e.target.value))}
                aria-label="Tamaño del pincel"
              />
              <div className="mt-2 flex gap-2" role="group" aria-label="Modo del pincel">
                {(
                  [
                    ["add", "🖌️ Pintar", "Pintar la zona a quitar"],
                    ["erase", "🧽 Borrar marca", "Borrar parte de la marca pintada"],
                  ] as ["add" | "erase", string, string][]
                ).map(([value, label, title]) => (
                  <button
                    key={value}
                    type="button"
                    onClick={() => erase.onModeChange(value)}
                    disabled={disabled || erase.engine === "off"}
                    title={title}
                    aria-pressed={erase.mode === value}
                    className={`min-w-0 flex-1 rounded-lg px-3 py-1.5 text-sm font-semibold disabled:opacity-50 ${
                      erase.mode === value
                        ? "bg-cyan-600 text-white"
                        : "border border-slate-300 bg-white text-slate-700 hover:bg-slate-50"
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>

            {/* Estado del motor elegido */}
            {erase.engine === "off" ? (
              <p className="mt-3 rounded-xl bg-slate-100 px-4 py-3 text-sm text-slate-700" role="status">
                🛑 Motor desactivado: elige OpenCV o LaMa IA para pintar y quitar
                elementos. Con el motor desactivado no se descarga nada ni se
                puede pintar.
              </p>
            ) : (
              (() => {
              const st = erase.status[erase.engine];
              if (st.state === "downloading") {
                return (
                  <div className="mt-3 rounded-xl bg-cyan-50 px-4 py-3 text-sm font-medium text-cyan-800" role="status">
                    <p className="flex items-center gap-2 font-bold">
                      <Spinner />
                      {erase.engine === "lama"
                        ? `Descargando LaMa IA… ${st.progress} %`
                        : `Cargando OpenCV… ${st.progress} %`}
                    </p>
                    <div className="mt-2 h-2.5 overflow-hidden rounded-full bg-cyan-100">
                      <div
                        className="h-full rounded-full bg-cyan-600 transition-all"
                        style={{ width: `${st.progress}%` }}
                      />
                    </div>
                    <p className="mt-2 text-xs font-normal">
                      Solo pasa la primera vez; el motor queda guardado en tu navegador.
                      Las imágenes nunca salen de tu dispositivo.
                    </p>
                  </div>
                );
              }
              if (st.state === "ready") {
                return (
                  <p className="mt-3 rounded-xl bg-emerald-50 px-4 py-3 text-sm font-medium text-emerald-800" role="status">
                    ✅ {erase.engine === "lama" ? "LaMa IA lista." : "OpenCV listo."} Pinta
                    la zona y pulsa «Quitar».
                  </p>
                );
              }
              if (st.state === "error") {
                return (
                  <div className="mt-3 rounded-xl bg-red-50 px-4 py-3 text-sm font-medium text-red-800" role="alert">
                    <p>⚠️ {st.error ?? "No se pudo preparar el motor de borrado."}</p>
                    <button
                      type="button"
                      onClick={() => {
                        resetEraseEngines();
                        if (erase.engine === "lama") {
                          void ensureLama().catch(() => {});
                        } else {
                          void ensureOpenCV().catch(() => {});
                        }
                      }}
                      title="Reintentar la preparación del motor de borrado"
                      className="mt-2 rounded-lg bg-red-600 px-3 py-1.5 text-sm font-bold text-white hover:bg-red-700"
                    >
                      ↻ Reintentar
                    </button>
                  </div>
                );
              }
              if (st.state === "idle") {
                return (
                  <div className="mt-3 rounded-xl bg-slate-100 px-4 py-3 text-sm text-slate-700" role="status">
                    <p>
                      Motor no cargado todavía: se descarga al pulsar «Quitar lo pintado» (
                      {erase.engine === "lama" ? LAMA_MODEL_SIZE_LABEL : OPENCV_SIZE_LABEL},
                      solo la primera vez).
                    </p>
                    <button
                      type="button"
                      onClick={() => {
                        if (erase.engine === "lama") {
                          void ensureLama().catch(() => {});
                        } else {
                          void ensureOpenCV().catch(() => {});
                        }
                      }}
                      title="Descargar ahora el motor de borrado elegido"
                      className="mt-2 rounded-lg bg-slate-700 px-3 py-1.5 text-sm font-bold text-white hover:bg-slate-800"
                    >
                      Cargar motor ahora
                    </button>
                  </div>
                );
              }
              return null;
              })()
            )}

            {/* Acciones */}
            <div className="mt-3 flex flex-wrap gap-2">
              <button
                type="button"
                onClick={erase.onApply}
                title="Quitar las zonas pintadas de la imagen"
                disabled={disabled || erase.busy || !erase.hasMask || erase.engine === "off"}
                className="rounded-xl bg-cyan-600 px-4 py-2.5 text-sm font-bold text-white shadow hover:bg-cyan-700 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {erase.busy ? "Quitando…" : "🧹 Quitar lo pintado"}
              </button>
              <button
                type="button"
                onClick={erase.onClearMask}
                title="Borrar toda la marca pintada"
                disabled={disabled || erase.busy || !erase.hasMask}
                className="rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
              >
                Limpiar máscara
              </button>
              <button
                type="button"
                onClick={erase.onUndo}
                title="Deshacer el último borrado aplicado"
                disabled={disabled || erase.busy || !erase.canUndo}
                className="rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
              >
                ↩ Deshacer
              </button>
              <button
                type="button"
                onClick={erase.onResetOriginal}
                title="Quitar todos los borrados y volver al estado previo al borrado (se conservan el desenfoque o la super-resolución aplicados antes)"
                disabled={disabled || erase.busy || !erase.hasEdit}
                className="rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
              >
                Volver al original
              </button>
            </div>
            {erase.hasEdit && (
              <p className="mt-2 rounded-lg bg-emerald-50 px-3 py-2 text-xs font-medium text-emerald-800">
                ✅ Ya quitaste elementos de esta imagen. La vista «Antes» sigue mostrando
                la original; pulsa Iniciar para procesarla con los ajustes actuales.
              </p>
            )}
          </>
        ) : (
          <p className="text-sm text-slate-500">
            Carga una imagen para pintar sobre lo que quieras quitar.
          </p>
        )}
      </Section>

      <Section
        title="🌀 Desenfoque"
        hint="Pinta la zona a difuminar"
        configured={!!blur && (blur.enabled || blur.hasMask || blur.brushSize !== 30 || blur.radius !== 15)}
        onReset={() => {
          // Por defecto: desenfoque desactivado, pincel 30 px, radio 15 px,
          // modo Pintar, sin marca.
          blur?.onEnabledChange(false);
          blur?.onClearMask();
          blur?.onBrushSizeChange(30);
          blur?.onRadiusChange(15);
          blur?.onModeChange("add");
        }}
        onToggle={(open) => {
          // Igual que en Quitar elementos: al abrir se activa el pincel;
          // al cerrar ya no se desactiva (en móvil la sección y la imagen
          // viven en acordeones distintos).
          if (open) blur?.onActiveChange(true);
        }}
      >
        {blur ? (
          <>
            <p className="text-sm text-slate-700">
              Pinta la zona a difuminar sobre la vista previa; solo esa zona se desenfoca.
            </p>
            {/* v1.8.3: sin esta casilla, la sección no aplica nada. */}
            <div className="mt-3 flex items-start gap-2 text-sm text-slate-700">
              <ToggleSwitch
                checked={blur.enabled}
                onChange={(enabled) => blur.onEnabledChange(enabled)}
                disabled={disabled}
                label="Habilitar desenfoque"
              />
              <span>
                <span className="text-xs whitespace-nowrap">Habilitar desenfoque</span>
                <span className="block text-xs text-slate-500">
                  Sin este interruptor, no se puede pintar ni aplicar el desenfoque.
                </span>
              </span>
            </div>
            {/* Pincel de desenfoque: botón explícito (además de abrir la sección). */}
            <button
              type="button"
              onClick={() => blur.onActiveChange(!blur.active)}
              disabled={disabled || !blur.enabled}
              title={blur.active ? "Desactivar el pincel de desenfoque" : "Activar el pincel para pintar la zona a desenfocar"}
              aria-pressed={blur.active}
              className={`mt-3 w-full rounded-xl px-4 py-2.5 text-sm font-bold shadow disabled:cursor-not-allowed disabled:opacity-50 ${
                blur.active
                  ? "bg-cyan-600 text-white hover:bg-cyan-700"
                  : "border border-slate-300 bg-white text-slate-700 hover:bg-slate-50"
              }`}
            >
              {blur.active ? "🌀 Pincel activo — tocar para desactivar" : "🌀 Activar pincel"}
            </button>
            <div className="mt-3 flex gap-2" role="group" aria-label="Modo del pincel de desenfoque">
              {(
                [
                  ["add", "🖌️ Pintar", "Pintar la zona a desenfocar"],
                  ["erase", "🧽 Borrar marca", "Borrar parte de la marca pintada"],
                ] as ["add" | "erase", string, string][]
              ).map(([value, label, title]) => (
                <button
                  key={value}
                  type="button"
                  onClick={() => blur.onModeChange(value)}
                  disabled={disabled || !blur.enabled}
                  title={title}
                  aria-pressed={blur.mode === value}
                  className={`min-w-0 flex-1 rounded-lg px-3 py-1.5 text-sm font-semibold disabled:opacity-50 ${
                    blur.mode === value
                      ? "bg-cyan-600 text-white"
                      : "border border-slate-300 bg-white text-slate-700 hover:bg-slate-50"
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
            <div className="mt-3">
              <label className={labelCls}>
                Tamaño del pincel: {blur.brushSize} px
              </label>
              <input
                type="range"
                min={5}
                max={100}
                step={1}
                disabled={disabled || !blur.enabled}
                className="w-full accent-cyan-600"
                value={blur.brushSize}
                onChange={(e) => blur.onBrushSizeChange(Number(e.target.value))}
                aria-label="Tamaño del pincel de desenfoque"
              />
            </div>
            <div className="mt-3">
              <label className={labelCls}>
                Radio de desenfoque: {blur.radius} px
              </label>
              <input
                type="range"
                min={5}
                max={50}
                step={1}
                disabled={disabled || !blur.enabled}
                className="w-full accent-cyan-600"
                value={blur.radius}
                onChange={(e) => blur.onRadiusChange(Number(e.target.value))}
                aria-label="Radio de desenfoque"
              />
            </div>
            <div className="mt-3 flex flex-wrap gap-2">
              <button
                type="button"
                onClick={blur.onApply}
                title="Aplicar el desenfoque a la zona pintada"
                disabled={disabled || blur.busy || !blur.hasMask || !blur.enabled}
                className="rounded-xl bg-cyan-600 px-4 py-2.5 text-sm font-bold text-white shadow hover:bg-cyan-700 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {blur.busy ? "Desenfocando…" : "🌀 Aplicar desenfoque"}
              </button>
              <button
                type="button"
                onClick={blur.onClearMask}
                title="Borrar toda la marca pintada"
                disabled={disabled || blur.busy || !blur.hasMask}
                className="rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
              >
                Limpiar máscara
              </button>
            </div>
          </>
        ) : (
          <p className="text-sm text-slate-500">
            Carga una imagen para pintar la zona a desenfocar.
          </p>
        )}
      </Section>

      <Section
        title="🔍 Super-resolución IA (experimental)"
        hint="Amplía la imagen con IA"
        configured={!!superres && (superres.enabled || superres.scale !== 2)}
        onReset={() => {
          // Por defecto: súper-resolución desactivada y escala ×2.
          superres?.onEnabledChange(false);
          superres?.onScaleChange(2);
        }}
      >
        {superres ? (
          <>
            <p className="rounded-lg bg-amber-50 px-3 py-2 text-xs font-medium text-amber-800">
              ⚠️ Experimental y lenta: descarga el modelo (~34 MB) solo la primera vez; la
              imagen no debe pasar de 1024 px de lado.
            </p>
            {/* v1.8.3: sin este interruptor, la sección no aplica nada ni descarga el modelo. */}
            <div className="mt-3 flex items-start gap-2 text-sm text-slate-700">
              <ToggleSwitch
                checked={superres.enabled}
                onChange={(enabled) => superres.onEnabledChange(enabled)}
                disabled={disabled}
                label="Habilitar súper-resolución"
              />
              <span>
                <span className="text-xs whitespace-nowrap">Habilitar súper-resolución</span>
                <span className="block text-xs text-slate-500">
                  Sin este interruptor, no se aplica nada ni se descarga el modelo.
                </span>
              </span>
            </div>
            <div className="mt-3 flex gap-2" role="radiogroup" aria-label="Escala de super-resolución">
              {(
                [
                  [2, "×2", "Ampliar al doble"],
                  [4, "×4", "Ampliar cuatro veces"],
                ] as [2 | 4, string, string][]
              ).map(([value, label, title]) => (
                <button
                  key={value}
                  type="button"
                  disabled={disabled || !superres.enabled}
                  onClick={() => superres.onScaleChange(value)}
                  title={title}
                  aria-pressed={superres.scale === value}
                  className={optionBtnCls(superres.scale === value)}
                >
                  {label}
                </button>
              ))}
            </div>
            <p className="mt-1 text-xs text-slate-500">
              ×2 es la salida ×4 reducida a la mitad.
            </p>
            {superres.status.state === "downloading" ? (
              <div className="mt-3 rounded-xl bg-cyan-50 px-4 py-3 text-sm font-medium text-cyan-800" role="status">
                <p className="flex items-center gap-2 font-bold">
                  <Spinner />
                  Descargando el modelo de super-resolución… {superres.status.progress} %
                </p>
                <div className="mt-2 h-2.5 overflow-hidden rounded-full bg-cyan-100">
                  <div
                    className="h-full rounded-full bg-cyan-600 transition-all"
                    style={{ width: `${superres.status.progress}%` }}
                  />
                </div>
                <p className="mt-2 text-xs font-normal">
                  Solo pasa la primera vez; el modelo queda guardado en tu navegador. Las
                  imágenes nunca salen de tu dispositivo.
                </p>
              </div>
            ) : superres.status.state === "ready" ? (
              <p className="mt-3 rounded-xl bg-emerald-50 px-4 py-3 text-sm font-medium text-emerald-800" role="status">
                ✅ Modelo listo: pulsa «Aplicar super-resolución».
              </p>
            ) : superres.status.state === "error" ? (
              <div className="mt-3 rounded-xl bg-red-50 px-4 py-3 text-sm font-medium text-red-800" role="alert">
                <p>
                  ⚠️ {superres.status.error ?? "No se pudo preparar el modelo de super-resolución."}
                </p>
                {superres.onRetry && (
                  <button
                    type="button"
                    onClick={superres.onRetry}
                    title="Reintentar la descarga del modelo de super-resolución"
                    disabled={disabled || !superres.enabled}
                    className="mt-2 rounded-lg bg-red-600 px-3 py-1.5 text-sm font-bold text-white hover:bg-red-700 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    ↻ Reintentar
                  </button>
                )}
              </div>
            ) : (
              <p className="mt-3 rounded-xl bg-slate-100 px-4 py-3 text-sm text-slate-700" role="status">
                Motor no cargado todavía.
              </p>
            )}
            {!superres.available && superres.unavailableReason && (
              <p className="mt-2 rounded-lg bg-amber-50 px-3 py-2 text-xs font-medium text-amber-800">
                ⚠️ {superres.unavailableReason}
              </p>
            )}
            <button
              type="button"
              onClick={superres.onApply}
              title="Ampliar la imagen con super-resolución IA"
              disabled={disabled || superres.busy || !superres.available || !superres.enabled}
              className="mt-3 rounded-xl bg-cyan-600 px-4 py-2.5 text-sm font-bold text-white shadow hover:bg-cyan-700 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {superres.busy ? "Ampliando…" : "🔍 Aplicar super-resolución"}
            </button>
          </>
        ) : (
          <p className="text-sm text-slate-500">
            Carga una imagen para usar la super-resolución IA.
          </p>
        )}
      </Section>
    </section>
  );
}
