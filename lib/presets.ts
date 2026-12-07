import type {
  CompressionLevel,
  EditorSettings,
  OutputFormat,
  ResizeMode,
} from "./types";

/**
 * Presets de un toque: ajustan solo el trío principal (formato,
 * resolución y compresión); las secciones opcionales no se tocan.
 * Cada preset es un atajo, no un modo: después se puede afinar a mano.
 */
export interface Preset {
  id: string;
  label: string;
  detail: string;
  patch: Partial<EditorSettings>;
}

export const PRESETS: Preset[] = [
  {
    id: "whatsapp",
    label: "Para WhatsApp",
    detail: "WebP · 1280 px · Media",
    patch: {
      format: "webp",
      resize: { kind: "width", width: 1280 },
      compression: "media",
    },
  },
  {
    id: "web",
    label: "Para web",
    detail: "WebP · 1920 px · Media",
    patch: {
      format: "webp",
      resize: { kind: "width", width: 1920 },
      compression: "media",
    },
  },
  {
    id: "imprimir",
    label: "Para imprimir",
    detail: "PNG · Original · Sin compresión",
    patch: {
      format: "png",
      resize: { kind: "original" },
      compression: "ninguna",
    },
  },
];

/**
 * Preset personalizado: guarda el mismo trío principal que los presets
 * fijos (formato, resolución y compresión) con el nombre que elija el
 * usuario. Se guarda en localStorage (clave de abajo); nada sale del
 * navegador.
 */
export interface CustomPreset {
  id: string;
  name: string;
  patch: {
    format: OutputFormat;
    resize: ResizeMode;
    compression: CompressionLevel;
  };
}

const CUSTOM_PRESETS_KEY = "nouspixel-custom-presets-v1";

const FORMATS: OutputFormat[] = [
  "original",
  "avif",
  "webp",
  "jpeg",
  "png",
  "gif",
  "ico",
];
const COMPRESSIONS: CompressionLevel[] = ["ninguna", "basica", "media", "alta"];

function isValidCustomPreset(value: unknown): value is CustomPreset {
  if (typeof value !== "object" || value === null) return false;
  const v = value as Record<string, unknown>;
  if (typeof v.id !== "string" || !v.id) return false;
  if (typeof v.name !== "string" || !v.name.trim()) return false;
  if (typeof v.patch !== "object" || v.patch === null) return false;
  const p = v.patch as Record<string, unknown>;
  if (!FORMATS.includes(p.format as OutputFormat)) return false;
  if (!COMPRESSIONS.includes(p.compression as CompressionLevel)) return false;
  if (typeof p.resize !== "object" || p.resize === null) return false;
  const r = p.resize as Record<string, unknown>;
  if (r.kind !== "original" && r.kind !== "width" && r.kind !== "percent" && r.kind !== "custom") {
    return false;
  }
  return true;
}

/** Lee los presets personalizados guardados en este navegador. */
export function loadCustomPresets(): CustomPreset[] {
  try {
    const raw = localStorage.getItem(CUSTOM_PRESETS_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(isValidCustomPreset);
  } catch {
    return [];
  }
}

/** Guarda la lista de presets personalizados en este navegador. */
export function saveCustomPresets(list: CustomPreset[]): void {
  try {
    localStorage.setItem(CUSTOM_PRESETS_KEY, JSON.stringify(list));
  } catch {
    // Almacenamiento lleno o no disponible: los presets de la sesión
    // se pierden al recargar, pero nada se rompe.
  }
}
