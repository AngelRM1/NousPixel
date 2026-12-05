import type { EditorSettings } from "./types";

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
