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
  /** Temperatura: -100 (frío, más azul) a +100 (cálido, más rojo). 0 = neutro. */
  temperature: number;
  /** Tinte: -100 (magenta) a +100 (verde). 0 = neutro. */
  tint: number;
  /** Mejora automática: estiramiento por percentiles (1–99) por canal. */
  autoEnhance: boolean;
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
  /** "texto" = la marca es el texto; "logo" = una imagen subida en la sesión. */
  mode: "texto" | "logo";
  text: string;
  opacity: number; // 0–1, por defecto 0.6
  size: number; // px, por defecto 24 (solo modo texto)
  position: WatermarkPosition;
  /** Escala del logo como % del ancho de la imagen (solo modo logo). */
  logoScale: number;
  /** Rejilla (v1.8.3): repite la marca en cols × rows celdas sobre toda
      la imagen, centrada en cada celda. En rejilla, la posición única no
      se usa; la escala del logo es % del ancho de cada celda. */
  grid: { enabled: boolean; cols: number; rows: number };
}

export type SequenceType = "numerico" | "alfabetico" | "romano";

export interface RenameSettings {
  enabled: boolean; // false = se conserva el nombre original
  baseName: string;
  separator: "-" | "_" | "." | "";
  sequence: SequenceType;
  /** Texto tal cual lo escribe el usuario: "222", "C", "V", "1"... */
  start: string;
  /** Relleno con ceros para numérico: 0 = sin relleno, 2–4 = dígitos. */
  padDigits: 0 | 2 | 3 | 4;
}

/** Posición de la imagen dentro del lienzo cuadrado (9 puntos). */
export type FitSquarePosition =
  | "sup-izq"
  | "sup-centro"
  | "sup-der"
  | "centro-izq"
  | "centro"
  | "centro-der"
  | "inf-izq"
  | "inf-centro"
  | "inf-der";

/** Encajar en un lienzo cuadrado (para redes sociales): la imagen queda
    sin estirar sobre un fondo difuminado o de color. «completa» (por
    defecto) deja ver la imagen entera aunque quede pequeña; «llenar»
    ocupa todo el cuadrado recortando bordes. */
export interface FitSquareSettings {
  enabled: boolean;
  /** Lado del lienzo en px (la imagen se escala hacia abajo, nunca hacia arriba). */
  size: number;
  background: "blur" | "color";
  color: string;
  mode: "completa" | "llenar";
  position: FitSquarePosition;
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

/**
 * Metadatos: qué campos se marcan como quitados y se ocultan del visor.
 * VERDAD TÉCNICA: la salida del lienzo NUNCA lleva metadatos (Canvas
 * regenera los píxeles), así que esto no conserva nada en el archivo de
 * salida; solo controla las insignias y el visor por imagen.
 */
export type MetadataMode = "todos" | "elegir";
export type MetadataScope = "todas" | "seleccionadas";
export interface MetadataFieldSelection {
  gps: boolean;
  camera: boolean;
  date: boolean;
  other: boolean;
}
export interface MetadataSettings {
  /** "todos" = quitar todos los campos; "elegir" = quitar solo los marcados. */
  mode: MetadataMode;
  /** Campos a quitar cuando mode === "elegir". */
  fields: MetadataFieldSelection;
  /** "todas" = el ajuste aplica a todas; "seleccionadas" = solo a las marcadas. */
  scope: MetadataScope;
}

/** Metadatos leídos de una imagen (solo lectura, nunca se escriben en la salida). */
export interface ImageMetaInfo {
  format: string;
  width: number;
  height: number;
  sizeBytes: number;
  /** Fecha de la foto (EXIF DateTimeOriginal) si existe. */
  date?: string | null;
  /** Cámara (marca + modelo) si existe. */
  camera?: string | null;
  /** GPS si existe (se muestra con aviso de privacidad). */
  gps?: { lat: number; lon: number } | null;
  /** true si el archivo trae algún bloque EXIF. */
  hasExif: boolean;
  /** Otros campos EXIF legibles (etiqueta → valor). */
  extra?: Record<string, string>;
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
  metadata: MetadataSettings;
}

export const DEFAULT_SETTINGS: EditorSettings = {
  format: "original",
  resize: { kind: "original" },
  compression: "ninguna",
  adjustments: { brightness: 100, contrast: 100, saturation: 100, grayscale: false, sepia: false, temperature: 0, tint: 0, autoEnhance: false },
  rotation: 0,
  straighten: 0,
  flipH: false,
  flipV: false,
  filter: "none",
  crop: "original",
  watermark: { enabled: false, mode: "texto", text: "", opacity: 0.6, size: 24, position: "inf-der", logoScale: 25, grid: { enabled: false, cols: 3, rows: 3 } },
  backgroundColor: "#ffffff",
  removeBackground: false,
  bgFillColor: null,
  targetWeightKB: null,
  fitSquare: { enabled: false, size: 1080, background: "blur", color: "#ffffff", mode: "completa", position: "centro" },
  frame: { enabled: false, color: "#ffffff", width: 8, radius: 0 },
  rename: { enabled: false, baseName: "", separator: "-", sequence: "numerico", start: "1", padDigits: 0 },
  metadata: { mode: "todos", fields: { gps: true, camera: true, date: true, other: true }, scope: "todas" },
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
   * Borrado («Quitar elementos») aplicado en el lienzo actual (v1.8.1):
   * true si hay al menos un borrado sin deshacer. Es propio del borrado:
   * el desenfoque y la super-resolución comparten editedCanvas, así que
   * leer editedCanvas para el estado de borrado mentía («Ya quitaste
   * elementos» tras solo un desenfoque).
   */
  eraseApplied?: boolean;
  /** Número de borrados aplicados que siguen en el lienzo actual. */
  eraseSteps?: number;
  /**
   * Lienzo previo al primer borrado de la cadena actual (puede llevar
   * un desenfoque o una super-resolución aplicados antes): «Volver al
   * original» de borrado restaura a este estado, no a la imagen
   * original. null = sin ediciones previas (la imagen original).
   */
  eraseBase?: HTMLCanvasElement | null;
  /** Lienzo previo al último borrado: un paso de Deshacer de borrado. */
  eraseLastBackup?: HTMLCanvasElement | null;
  /**
   * Recorte libre dibujado sobre la vista previa (coordenadas normalizadas
   * 0..1 respecto a la imagen original). Tiene prioridad sobre la
   * proporción de recorte. null = sin recorte libre.
   */
  freeCrop?: { x: number; y: number; w: number; h: number } | null;
  /**
   * Desplazamiento del recorte por proporción (v1.8.3): fracción del
   * hueco sobrante, -1 = al borde inicial, 0 = centrado, 1 = al borde
   * final. Solo tiene efecto cuando hay recorte por proporción y sobra
   * espacio en ese eje; el recorte libre tiene prioridad y lo ignora.
   * null = centrado.
   */
  cropOffset?: { x: number; y: number } | null;
  /**
   * Alcance «Seleccionadas» de Metadatos: true = esta imagen entra en la
   * limpieza de metadatos. Solo se usa cuando settings.metadata.scope es
   * "seleccionadas".
   */
  metaSelected?: boolean;
  /** Metadatos leídos del archivo (vía exifr, bajo demanda, solo lectura). */
  metaInfo?: ImageMetaInfo | null;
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
