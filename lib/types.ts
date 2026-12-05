/**
 * Formato de salida. «original» = no convertir: cada imagen conserva
 * el formato de su archivo de entrada (es el valor por defecto, para
 * que una sección sin tocar no cambie nada). Se resuelve por imagen en
 * lib/imageProcessor.ts (resolveOutputFormat).
 */
export type OutputFormat = "original" | "avif" | "webp" | "jpeg" | "png" | "gif" | "ico";

/**
 * Compresión. «ninguna» = calidad 100 % (no se reduce la calidad; es
 * el valor por defecto, para que una sección sin tocar no cambie nada).
 * PNG es sin pérdida: la calidad no le afecta.
 */
export type CompressionLevel = "ninguna" | "basica" | "media" | "alta";

/** Calidad JPEG/WebP/AVIF (0-1). PNG es sin pérdida: la calidad no le afecta. */
export const COMPRESSION_QUALITY: Record<CompressionLevel, number> = {
  ninguna: 1.0,
  basica: 0.92,
  media: 0.75,
  alta: 0.5,
};

export const COMPRESSION_LABEL: Record<CompressionLevel, string> = {
  ninguna: "Sin compresión",
  basica: "Básica",
  media: "Media",
  alta: "Alta",
};

export type ResizeMode =
  | { kind: "original" }
  | { kind: "width"; width: number }
  | { kind: "percent"; percent: number }
  | { kind: "custom"; width?: number; height?: number };

/** Ajustes de color. Valores neutros = sin cambio visible. */
export interface Adjustments {
  brightness: number; // 100 = neutro (0–200)
  contrast: number; // 100 = neutro (0–200)
  saturation: number; // 100 = neutro (0–200)
  grayscale: boolean; // false = neutro
  sepia: boolean; // false = neutro
}

export type Rotation = 0 | 90 | 180 | 270;

export type FilterPreset = "none" | "vintage" | "frio" | "calido" | "byn";

export type CropRatio = "original" | "1:1" | "4:5" | "16:9" | "3:2";

export type WatermarkPosition =
  | "sup-izq"
  | "sup-der"
  | "inf-izq"
  | "inf-der"
  | "centro";

export interface WatermarkSettings {
  enabled: boolean; // false = neutro (sin marca)
  text: string;
  opacity: number; // 0–1, por defecto 0.6
  size: number; // px, por defecto 24
  position: WatermarkPosition;
}

export type SequenceType = "numerico" | "alfabetico" | "romano";

export interface RenameSettings {
  enabled: boolean; // false = se conserva el nombre original
  baseName: string;
  separator: "-" | "_";
  sequence: SequenceType;
  /** Texto tal cual lo escribe el usuario: "222", "C", "V", "1"... */
  start: string;
  /** Relleno con ceros para numérico: 0 = sin relleno, 2–4 = dígitos. */
  padDigits: 0 | 2 | 3 | 4;
}

/** Encajar en un lienzo cuadrado (para redes sociales): la imagen queda
    centrada, sin estirar, sobre un fondo difuminado o de color. */
export interface FitSquareSettings {
  enabled: boolean;
  /** Lado del lienzo en px (la imagen se escala hacia abajo, nunca hacia arriba). */
  size: number;
  background: "blur" | "color";
  color: string;
}

/** Marco y esquinas redondeadas sobre la imagen ya procesada. */
export interface FrameSettings {
  enabled: boolean;
  color: string;
  /** Grosor del borde en px. */
  width: number;
  /** Radio de las esquinas en px (0 = esquinas rectas). */
  radius: number;
}

export interface EditorSettings {
  format: OutputFormat;
  resize: ResizeMode;
  compression: CompressionLevel;
  adjustments: Adjustments;
  rotation: Rotation;
  /** Enderezar: giro fino de -45° a +45° que se suma a la rotación. */
  straighten: number;
  flipH: boolean;
  flipV: boolean;
  filter: FilterPreset;
  crop: CropRatio;
  watermark: WatermarkSettings;
  /** Color de fondo para JPG (sin transparencia). Blanco por defecto. */
  backgroundColor: string;
  /**
   * Quitar fondo con IA (ISNet int8, Apache-2.0, en el navegador):
   * desactivado por defecto. La primera vez descarga el modelo (~44 MB,
   * una sola vez, queda en caché); si el formato es JPG la salida se
   * fuerza a PNG (JPG no admite transparencia). Ver lib/backgroundRemoval.ts.
   */
  removeBackground: boolean;
  /**
   * Rellenar el fondo quitado con un color sólido (null = transparente).
   * Con un color, JPG ya no se fuerza a PNG.
   */
  bgFillColor: string | null;
  /** Peso objetivo en KB (null = desactivado): solo para formatos con
      pérdida (WebP, JPG, AVIF). Busca la calidad que cumpla el peso. */
  targetWeightKB: number | null;
  fitSquare: FitSquareSettings;
  frame: FrameSettings;
  rename: RenameSettings;
}

export const DEFAULT_SETTINGS: EditorSettings = {
  format: "original",
  resize: { kind: "original" },
  compression: "ninguna",
  adjustments: { brightness: 100, contrast: 100, saturation: 100, grayscale: false, sepia: false },
  rotation: 0,
  straighten: 0,
  flipH: false,
  flipV: false,
  filter: "none",
  crop: "original",
  watermark: { enabled: false, text: "", opacity: 0.6, size: 24, position: "inf-der" },
  backgroundColor: "#ffffff",
  removeBackground: false,
  bgFillColor: null,
  targetWeightKB: null,
  fitSquare: { enabled: false, size: 1080, background: "blur", color: "#ffffff" },
  frame: { enabled: false, color: "#ffffff", width: 8, radius: 0 },
  rename: { enabled: false, baseName: "", separator: "-", sequence: "numerico", start: "1", padDigits: 0 },
};

/**
 * Límites unificados del lote: viven en lib/limits.ts (una sola fuente de
 * verdad, igual que en el prototipo web) y se reexportan aquí para no
 * romper las importaciones existentes.
 */
export {
  ESTIMATED_SECONDS_PER_MEGAPIXEL,
  LIGHT_MAX_IMAGES,
  LIGHT_MAX_TOTAL_BYTES,
  LIGHT_MAX_TOTAL_MEGAPIXELS,
  MAX_FILE_BYTES,
  MAX_IMAGES_PER_BATCH,
  MAX_MEGAPIXELS_PER_IMAGE,
  MAX_TOTAL_BYTES,
  MAX_TOTAL_MEGAPIXELS,
  NO_PROGRESS_MS,
  SLOW_IMAGE_MS,
  SLOW_TOTAL_MS,
} from "./limits";

export type ItemStatus = "pendiente" | "procesando" | "listo" | "error" | "omitido";

export interface ImageItem {
  id: string;
  file: File;
  previewUrl: string;
  width: number;
  height: number;
  status: ItemStatus;
  /** Resultado del procesado (si status === "listo"). */
  resultBlob?: Blob;
  resultUrl?: string;
  resultName?: string;
  resultSize?: number;
  resultWidth?: number;
  resultHeight?: number;
  error?: string;
  /**
   * Fuente editada con «Quitar elementos» (lienzo a resolución original):
   * si existe, processImage la usa en vez del archivo. «Antes» sigue
   * mostrando el archivo original (previewUrl).
   */
  editedCanvas?: HTMLCanvasElement | null;
  /** Fuente anterior al último «Quitar»: un paso de Deshacer. */
  editedBackup?: HTMLCanvasElement | null;
  /** Contador que sube en cada Quitar/Deshacer/Restablecer: la vista
      previa lo observa para regenerarse (el resto de deps no cambia). */
  editedVersion?: number;
  /**
   * Recorte libre dibujado sobre la vista previa (coordenadas normalizadas
   * 0..1 respecto a la imagen original). Tiene prioridad sobre la
   * proporción de recorte. null = sin recorte libre.
   */
  freeCrop?: { x: number; y: number; w: number; h: number } | null;
}

export function formatBytes(bytes: number): string {
  if (bytes === 0) return "0 B";
  const units = ["B", "KB", "MB", "GB"];
  const i = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  const value = bytes / Math.pow(1024, i);
  return `${value >= 100 ? Math.round(value) : value.toFixed(1)} ${units[i]}`;
}

export function savedPercent(original: number, result: number): number {
  if (original <= 0) return 0;
  return Math.round(((original - result) / original) * 100);
}
