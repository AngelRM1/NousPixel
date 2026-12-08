import JSZip from "jszip";
import { computeMask, maskToCanvas } from "./backgroundRemoval";
import { canvasToPngAtSize, encodeICO, icoSizesFor } from "./ico";
import {
  COMPRESSION_QUALITY,
  type CropRatio,
  type EditorSettings,
  type FilterPreset,
  type ImageItem,
  type OutputFormat,
} from "./types";

/** Formato concreto de salida (sin «original», que se resuelve por imagen). */
export type ConcreteFormat = Exclude<OutputFormat, "original">;

/**
 * Formato real de salida: quitar fondo fuerza PNG, porque JPG no admite
 * transparencia (si el usuario eligió JPG con quitar fondo, la salida es
 * PNG y se le avisa en la UI) — salvo que el fondo se rellene con un
 * color (bgFillColor), en cuyo caso ya no hay transparencia y JPG vale.
 * Sin imagen, «original» se devuelve tal cual (para mostrarlo); con
 * imagen se resuelve a su formato de entrada.
 */
export function effectiveFormat(settings: EditorSettings, item?: ImageItem): OutputFormat {
  const format: OutputFormat =
    settings.format === "original" && item ? resolveOriginalFormat(item) : settings.format;
  if (settings.removeBackground && !settings.bgFillColor && format === "jpeg") return "png";
  return format;
}

/** Formato de entrada de una imagen, por su tipo MIME o su extensión. */
export function resolveOriginalFormat(item: ImageItem): ConcreteFormat {
  const mime = item.file.type.toLowerCase();
  if (mime === "image/png") return "png";
  if (mime === "image/jpeg" || mime === "image/jpg") return "jpeg";
  if (mime === "image/webp") return "webp";
  if (mime === "image/avif") return "avif";
  if (mime === "image/gif") return "gif";
  if (mime === "image/x-icon" || mime === "image/vnd.microsoft.icon") return "ico";
  const name = item.file.name.toLowerCase();
  if (name.endsWith(".png")) return "png";
  if (name.endsWith(".jpg") || name.endsWith(".jpeg")) return "jpeg";
  if (name.endsWith(".webp")) return "webp";
  if (name.endsWith(".avif")) return "avif";
  if (name.endsWith(".gif")) return "gif";
  if (name.endsWith(".ico")) return "ico";
  // BMP/TIFF/HEIC y demás: Canvas no los puede exportar; PNG es la
  // salida segura (si el navegador ni siquiera lee la entrada, el error
  // exacto sale al decodificar).
  return "png";
}

export const FORMAT_MIME: Record<ConcreteFormat, string> = {
  avif: "image/avif",
  webp: "image/webp",
  jpeg: "image/jpeg",
  png: "image/png",
  gif: "image/gif",
  ico: "image/x-icon",
};

export const FORMAT_EXTENSION: Record<ConcreteFormat, string> = {
  avif: "avif",
  webp: "webp",
  jpeg: "jpg",
  png: "png",
  gif: "gif",
  ico: "ico",
};

/** Formatos con compresión con pérdida (la calidad sí les afecta). */
export const LOSSY_FORMATS: ConcreteFormat[] = ["avif", "webp", "jpeg"];

function baseName(fileName: string): string {
  const i = fileName.lastIndexOf(".");
  return i > 0 ? fileName.slice(0, i) : fileName;
}

function outputName(fileName: string, format: ConcreteFormat): string {
  return `${baseName(fileName)}.${FORMAT_EXTENSION[format]}`;
}

const CROP_ASPECT: Record<Exclude<CropRatio, "original">, number> = {
  "1:1": 1,
  "4:5": 4 / 5,
  "16:9": 16 / 9,
  "3:2": 3 / 2,
};

/**
 * Recorte según la proporción pedida. Sin desplazamiento (offset null o
 * {x:0,y:0}) es centrado; con desplazamiento (v1.8.3, botón «Mover» del
 * preview) la ventana se mueve dentro del hueco sobrante: offset.x/y en
 * -1..1, -1 = al borde inicial, 1 = al borde final. Se limita al hueco
 * para no salirse de la imagen.
 */
function cropSource(
  originalWidth: number,
  originalHeight: number,
  crop: CropRatio,
  offset?: { x: number; y: number } | null,
): { sx: number; sy: number; sw: number; sh: number } {
  if (crop === "original") return { sx: 0, sy: 0, sw: originalWidth, sh: originalHeight };
  const aspect = CROP_ASPECT[crop];
  const originalAspect = originalWidth / originalHeight;
  const ox = Math.max(-1, Math.min(1, offset?.x ?? 0));
  const oy = Math.max(-1, Math.min(1, offset?.y ?? 0));
  if (originalAspect > aspect) {
    // Sobran laterales: recortar ancho.
    const sw = Math.round(originalHeight * aspect);
    const slack = originalWidth - sw;
    return { sx: Math.round((slack / 2) * (1 + ox)), sy: 0, sw, sh: originalHeight };
  }
  // Sobra arriba/abajo: recortar alto.
  const sh = Math.round(originalWidth / aspect);
  const slack = originalHeight - sh;
  return { sx: 0, sy: Math.round((slack / 2) * (1 + oy)), sw: originalWidth, sh };
}

/**
 * Región de origen a dibujar: el recorte libre (si la imagen lo tiene)
 * tiene prioridad sobre la proporción de recorte.
 */
export function sourceRect(item: ImageItem, settings: EditorSettings): { sx: number; sy: number; sw: number; sh: number } {
  const fc = item.freeCrop;
  if (fc && fc.w > 0 && fc.h > 0) {
    const sx = Math.max(0, Math.min(item.width - 1, Math.round(fc.x * item.width)));
    const sy = Math.max(0, Math.min(item.height - 1, Math.round(fc.y * item.height)));
    const sw = Math.max(1, Math.min(item.width - sx, Math.round(fc.w * item.width)));
    const sh = Math.max(1, Math.min(item.height - sy, Math.round(fc.h * item.height)));
    return { sx, sy, sw, sh };
  }
  return cropSource(item.width, item.height, settings.crop, item.cropOffset);
}

/** Dimensiones tras recorte y resolución, ANTES de rotar/enderezar. */
function resizeDimensions(
  srcW: number,
  srcH: number,
  settings: EditorSettings,
): { width: number; height: number } {
  const { resize } = settings;
  let out: { width: number; height: number };
  if (resize.kind === "original") out = { width: srcW, height: srcH };
  else if (resize.kind === "width") {
    const width = Math.max(1, Math.round(resize.width));
    out = { width, height: Math.max(1, Math.round((srcH * width) / srcW)) };
  } else if (resize.kind === "percent") {
    const scale = Math.max(1, resize.percent) / 100;
    out = {
      width: Math.max(1, Math.round(srcW * scale)),
      height: Math.max(1, Math.round(srcH * scale)),
    };
  } else {
    // custom: si solo se da un lado, el otro se calcula por proporción.
    if (resize.width && !resize.height) {
      out = { width: resize.width, height: Math.max(1, Math.round((srcH * resize.width) / srcW)) };
    } else if (resize.height && !resize.width) {
      out = { width: Math.max(1, Math.round((srcW * resize.height) / srcH)), height: resize.height };
    } else if (resize.width && resize.height) {
      out = { width: resize.width, height: resize.height };
    } else {
      out = { width: srcW, height: srcH };
    }
  }
  return out;
}

/** Ángulo total de giro (rotación 90° + enderezar fino), en radianes. */
function totalAngleRad(settings: EditorSettings): number {
  return ((settings.rotation + (settings.straighten || 0)) * Math.PI) / 180;
}

/**
 * Dimensiones FINALES de salida (las que se muestran en la UI): recorte
 * → resolución → rotación/enderezar (caja envolvente del rectángulo
 * girado) → encajar en cuadrado (si está activado, S×S).
 */
export function targetDimensions(
  item: ImageItem,
  settings: EditorSettings,
): { width: number; height: number } {
  const src = sourceRect(item, settings);
  const pre = resizeDimensions(src.sw, src.sh, settings);
  if (settings.fitSquare.enabled) {
    const s = Math.max(1, Math.round(settings.fitSquare.size));
    return { width: s, height: s };
  }
  const phi = totalAngleRad(settings);
  const cos = Math.abs(Math.cos(phi));
  const sin = Math.abs(Math.sin(phi));
  return {
    width: Math.max(1, Math.round(pre.width * cos + pre.height * sin)),
    height: Math.max(1, Math.round(pre.width * sin + pre.height * cos)),
  };
}

/** Cadena de filtro Canvas: ajustes neutros (100/100/100, sin gris/sepia) no cambian nada. */
export function buildFilter(settings: EditorSettings): string {
  const parts: string[] = [];
  const a = settings.adjustments;
  if (a.brightness !== 100) parts.push(`brightness(${a.brightness / 100})`);
  if (a.contrast !== 100) parts.push(`contrast(${a.contrast / 100})`);
  if (a.saturation !== 100) parts.push(`saturate(${a.saturation / 100})`);
  if (a.grayscale) parts.push("grayscale(1)");
  if (a.sepia) parts.push("sepia(0.8)");
  const preset: Record<FilterPreset, string> = {
    none: "",
    vintage: "sepia(0.4) contrast(0.9) brightness(1.05) saturate(0.8)",
    frio: "saturate(1.1) brightness(1.02)",
    calido: "sepia(0.25) saturate(1.2) brightness(1.03)",
    byn: "grayscale(1)",
  };
  if (preset[settings.filter]) parts.push(preset[settings.filter]);
  return parts.join(" ");
}

/** Velo de color para los presets frío/cálido (el resto no lleva velo). */
function presetOverlay(settings: EditorSettings): string | null {
  if (settings.filter === "frio") return "rgba(0, 80, 255, 0.06)";
  if (settings.filter === "calido") return "rgba(255, 150, 0, 0.06)";
  if (settings.filter === "vintage") return "rgba(180, 140, 80, 0.05)";
  return null;
}

async function loadBitmap(file: File): Promise<ImageBitmap> {
  // imageOrientation: "from-image" respeta la orientación EXIF de las
  // fotos del móvil (verticales que saldrían giradas). En navegadores
  // que no la soportan, la opción se ignora sin error.
  return createImageBitmap(file, { imageOrientation: "from-image" });
}

/** Misma transformación (centro, rotación + enderezar, volteo) para foto y máscara. */
function applyTransform(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  settings: EditorSettings,
): void {
  ctx.translate(width / 2, height / 2);
  ctx.rotate(((settings.rotation + (settings.straighten || 0)) * Math.PI) / 180);
  ctx.scale(settings.flipH ? -1 : 1, settings.flipV ? -1 : 1);
}

function canvasToBlob(
  canvas: HTMLCanvasElement,
  mime: string,
  quality: number,
): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => (blob ? resolve(blob) : reject(new Error("El navegador no pudo generar la imagen."))),
      mime,
      quality,
    );
  });
}

/**
 * Comprueba si el navegador puede exportar a un formato, con un lienzo 1×1.
 * GIF nunca se puede (Canvas no lo codifica); AVIF depende del navegador.
 * Devuelve null si sí puede, o el motivo si no. Con formato «original» y
 * una imagen, se comprueba su formato de entrada; sin imagen no se puede
 * saber y se devuelve null (el error exacto saldrá por imagen al procesar).
 */
export async function checkOutputSupport(format: OutputFormat, item?: ImageItem): Promise<string | null> {
  const resolved: OutputFormat =
    format === "original" && item ? resolveOriginalFormat(item) : format;
  if (resolved === "original") return null;
  const concrete = resolved as ConcreteFormat;
  if (concrete === "gif") {
    return "Si alguna imagen de entrada es GIF, dará error al procesar (Canvas no genera GIF). Elige PNG o WebP en ese caso.";
  }
  // ICO se codifica a mano (no depende de Canvas): siempre soportado.
  if (concrete === "png" || concrete === "jpeg" || concrete === "webp" || concrete === "ico") return null;
  // avif: sonda real.
  try {
    const canvas = document.createElement("canvas");
    canvas.width = 1;
    canvas.height = 1;
    const blob = await canvasToBlob(canvas, FORMAT_MIME[concrete], 0.8);
    if (blob.type !== FORMAT_MIME[concrete]) {
      return "AVIF no está soportado por este navegador para exportar. Prueba con WebP o JPG, o usa Chrome/Edge actualizado.";
    }
    return null;
  } catch {
    return "AVIF no está soportado por este navegador para exportar. Prueba con WebP o JPG.";
  }
}

function clamp255(v: number): number {
  return v < 0 ? 0 : v > 255 ? 255 : v;
}

/**
 * Pase de píxeles (mejora automática / temperatura / tinte) con
 * getImageData/putImageData sobre el lienzo principal. No usa ctx.filter.
 *
 * Fórmulas (se aplican en este orden, por píxel):
 * - Mejora automática: estiramiento por percentiles 1 y 99 por canal.
 *   Se muestrean hasta ~200.000 píxeles (con stride) ignorando los de
 *   alfa < 10; para cada canal, p1 = percentil 1 y p99 = percentil 99 de
 *   la muestra. Cada valor v pasa a (v - p1) * 255 / (p99 - p1), con
 *   clamp a 0..255. Si en un canal p1 == p99, ese canal no se toca.
 * - Temperatura (-100..100): r += temp * 0.6; b -= temp * 0.6
 *   (positivo = más cálido: más rojo, menos azul), con clamp 0..255.
 * - Tinte (-100..100): g += tint * 0.6 (positivo = más verde),
 *   con clamp 0..255.
 */
function applyPixelAdjustments(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  settings: EditorSettings,
): void {
  const adj = settings.adjustments;
  const temp = Math.max(-100, Math.min(100, adj.temperature || 0));
  const tint = Math.max(-100, Math.min(100, adj.tint || 0));
  const doEnhance = adj.autoEnhance === true;
  if (!doEnhance && temp === 0 && tint === 0) return;
  if (width <= 0 || height <= 0) return;

  const imageData = ctx.getImageData(0, 0, width, height);
  const px = imageData.data;
  const total = width * height;

  // Percentiles 1 y 99 por canal (solo si hay mejora automática).
  let rP1 = 0;
  let rP99 = 0;
  let gP1 = 0;
  let gP99 = 0;
  let bP1 = 0;
  let bP99 = 0;
  if (doEnhance) {
    const stride = Math.max(1, Math.floor(total / 200_000));
    const rVals: number[] = [];
    const gVals: number[] = [];
    const bVals: number[] = [];
    for (let i = 0; i < total; i += stride) {
      const o = i * 4;
      if (px[o + 3] < 10) continue; // píxel casi transparente: no cuenta
      rVals.push(px[o]);
      gVals.push(px[o + 1]);
      bVals.push(px[o + 2]);
    }
    const percentile = (vals: number[], p: number): number => {
      if (vals.length === 0) return 0;
      const sorted = [...vals].sort((a, b) => a - b);
      return sorted[Math.floor(p * (sorted.length - 1))];
    };
    rP1 = percentile(rVals, 0.01);
    rP99 = percentile(rVals, 0.99);
    gP1 = percentile(gVals, 0.01);
    gP99 = percentile(gVals, 0.99);
    bP1 = percentile(bVals, 0.01);
    bP99 = percentile(bVals, 0.99);
  }

  const tempDelta = temp * 0.6;
  const tintDelta = tint * 0.6;
  for (let i = 0; i < total; i++) {
    const o = i * 4;
    let r = px[o];
    let g = px[o + 1];
    let b = px[o + 2];
    if (doEnhance) {
      if (rP99 > rP1) r = ((r - rP1) * 255) / (rP99 - rP1);
      if (gP99 > gP1) g = ((g - gP1) * 255) / (gP99 - gP1);
      if (bP99 > bP1) b = ((b - bP1) * 255) / (bP99 - bP1);
    }
    if (temp !== 0) {
      r += tempDelta;
      b -= tempDelta;
    }
    if (tint !== 0) {
      g += tintDelta;
    }
    px[o] = clamp255(Math.round(r));
    px[o + 1] = clamp255(Math.round(g));
    px[o + 2] = clamp255(Math.round(b));
  }
  ctx.putImageData(imageData, 0, 0);
}

/**
 * Marca de agua (texto o logo) sobre el lienzo ya procesado.
 * - Posición única (pad 12 px): un solo dibujo en la esquina elegida.
 * - Rejilla (v1.8.3): con wm.grid.enabled, la marca se repite centrada
 *   en cada celda de cols × rows sobre toda la imagen; la escala del
 *   logo es entonces % del ancho de cada celda y la posición única no
 *   se usa. La preview usa el mismo pipeline, así que la rejilla se ve
 *   igual en preview y en salida.
 */
function drawWatermark(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  wm: import("./types").WatermarkSettings,
  logo: HTMLCanvasElement | HTMLImageElement | null,
): void {
  if (!wm.enabled) return;
  const pad = 12;
  const alpha = Math.min(1, Math.max(0, wm.opacity));
  const grid = wm.grid?.enabled === true;
  const cols = Math.max(1, Math.min(10, wm.grid?.cols || 1));
  const rows = Math.max(1, Math.min(10, wm.grid?.rows || 1));
  if (wm.mode === "logo") {
    // Logo: si no hay logo, no se dibuja nada (en silencio).
    if (!logo) return;
    const logoW0 = (logo as HTMLImageElement).naturalWidth || logo.width;
    const logoH0 = (logo as HTMLImageElement).naturalHeight || logo.height;
    if (logoW0 <= 0 || logoH0 <= 0) return;
    const logoScale = Math.max(1, Math.min(100, wm.logoScale || 25));
    ctx.save();
    ctx.globalAlpha = alpha;
    if (grid) {
      const cellW = width / cols;
      const cellH = height / rows;
      const dw = Math.max(1, Math.round((cellW * logoScale) / 100));
      const dh = Math.max(1, Math.round((dw * logoH0) / logoW0));
      for (let r = 0; r < rows; r++) {
        for (let c = 0; c < cols; c++) {
          const x = Math.round(c * cellW + (cellW - dw) / 2);
          const y = Math.round(r * cellH + (cellH - dh) / 2);
          ctx.drawImage(logo, x, y, dw, dh);
        }
      }
      ctx.restore();
      return;
    }
    const dw = Math.max(1, Math.round((width * logoScale) / 100));
    const dh = Math.max(1, Math.round((dw * logoH0) / logoW0));
    let x = pad;
    let y = height - pad - dh;
    if (wm.position === "sup-izq") { x = pad; y = pad; }
    if (wm.position === "sup-der") { x = width - pad - dw; y = pad; }
    if (wm.position === "inf-izq") { x = pad; y = height - pad - dh; }
    if (wm.position === "inf-der") { x = width - pad - dw; y = height - pad - dh; }
    if (wm.position === "centro") { x = Math.round((width - dw) / 2); y = Math.round((height - dh) / 2); }
    ctx.drawImage(logo, x, y, dw, dh);
    ctx.restore();
    return;
  }
  // Modo texto.
  if (!wm.text.trim()) return;
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.font = `bold ${wm.size}px sans-serif`;
  ctx.fillStyle = "#ffffff";
  ctx.strokeStyle = "rgba(0,0,0,0.6)";
  ctx.lineWidth = 3;
  const textWidth = ctx.measureText(wm.text).width;
  if (grid) {
    const cellW = width / cols;
    const cellH = height / rows;
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const x = c * cellW + (cellW - textWidth) / 2;
        const y = r * cellH + cellH / 2 + wm.size / 2;
        ctx.strokeText(wm.text, x, y);
        ctx.fillText(wm.text, x, y);
      }
    }
    ctx.restore();
    return;
  }
  let x = pad;
  let y = height - pad;
  if (wm.position === "sup-izq") { x = pad; y = pad + wm.size; }
  if (wm.position === "sup-der") { x = width - pad - textWidth; y = pad + wm.size; }
  if (wm.position === "inf-izq") { x = pad; y = height - pad; }
  if (wm.position === "inf-der") { x = width - pad - textWidth; y = height - pad; }
  if (wm.position === "centro") { x = (width - textWidth) / 2; y = height / 2 + wm.size / 2; }
  ctx.strokeText(wm.text, x, y);
  ctx.fillText(wm.text, x, y);
  ctx.restore();
}

/**
 * Procesa UNA imagen según la configuración.
 * Limitaciones reales de Canvas (no es un fallo de esta app):
 * - GIF: ningún navegador actual codifica GIF desde canvas.
 * - AVIF: depende del navegador; si no, toBlob() devuelve PNG.
 * - PNG es sin pérdida: el nivel de compresión no cambia su calidad.
 * - JPEG no admite transparencia: el fondo transparente se rellena con
 *   el color de fondo elegido (blanco por defecto).
 * - La orientación EXIF se respeta al leer (fotos verticales del móvil).
 * - Las imágenes resultantes nunca llevan metadatos (EXIF/GPS): Canvas
 *   regenera los píxeles desde cero, sin copiar los datos de la cámara.
 * - ICO se codifica a mano (16/32/48 px en un archivo).
 * - El peso objetivo solo aplica a formatos con pérdida (WebP/JPG/AVIF).
 */
export async function processImage(
  item: ImageItem,
  settings: EditorSettings,
  outputNameOverride?: string,
  extra?: { watermarkLogo?: HTMLCanvasElement | HTMLImageElement | null },
): Promise<{ blob: Blob; name: string; width: number; height: number; format: OutputFormat; previewBlob?: Blob }> {
  // Quitar fondo fuerza PNG (JPG no admite transparencia). Con formato
  // «original», cada imagen conserva el formato de su archivo.
  const format = effectiveFormat(settings, item) as ConcreteFormat;
  const { width, height } = targetDimensions(item, settings);
  const mime = FORMAT_MIME[format];
  const quality = COMPRESSION_QUALITY[settings.compression];

  let bitmap: ImageBitmap;
  try {
    // Fuente editada con «Quitar elementos»: si existe, se usa en vez
    // del archivo original (la vista «Antes» sigue mostrando el archivo).
    bitmap = item.editedCanvas
      ? await createImageBitmap(item.editedCanvas)
      : await loadBitmap(item.file);
  } catch {
    throw new Error(
      "Formato no soportado por este navegador: no se pudo leer la imagen. Prueba con PNG, JPG, WebP o AVIF.",
    );
  }

  // Máscara de fondo (si está activada): se calcula ANTES de dibujar,
  // sobre la región recortada de la imagen original. Si el modelo no se
  // puede descargar o la inferencia falla, el error se propaga y esta
  // imagen se marca con su motivo, sin detener el resto del lote.
  // El recorte libre tiene prioridad sobre la proporción de recorte.
  const src = sourceRect(item, settings);
  const pre = resizeDimensions(src.sw, src.sh, settings);
  let maskCanvas: HTMLCanvasElement | null = null;
  if (settings.removeBackground) {
    const mask = await computeMask(bitmap, src);
    maskCanvas = maskToCanvas(mask);
  }

  try {
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("No se pudo crear el lienzo de dibujo en este navegador.");

    // Fondo para JPG (sin canal alfa). Con quitar fondo la salida es PNG.
    if (format === "jpeg") {
      ctx.fillStyle = settings.backgroundColor || "#ffffff";
      ctx.fillRect(0, 0, width, height);
    }

    // Dimensiones de dibujo antes de rotar/enderezar (las de la imagen
    // ya recortada y redimensionada, sin la caja envolvente del giro).
    const drawW = pre.width;
    const drawH = pre.height;

    ctx.save();
    ctx.filter = buildFilter(settings);
    applyTransform(ctx, width, height, settings);
    ctx.drawImage(bitmap, src.sx, src.sy, src.sw, src.sh, -drawW / 2, -drawH / 2, drawW, drawH);
    ctx.restore();

    // Aplicar la máscara con la misma transformación: destination-in
    // multiplica el alfa por la máscara (fondo → transparente).
    if (maskCanvas) {
      ctx.save();
      ctx.filter = "none";
      ctx.globalCompositeOperation = "destination-in";
      applyTransform(ctx, width, height, settings);
      ctx.drawImage(maskCanvas, 0, 0, maskCanvas.width, maskCanvas.height, -drawW / 2, -drawH / 2, drawW, drawH);
      ctx.restore();
      maskCanvas.width = 0;
      maskCanvas.height = 0;
    }

    // Velo de color de los presets frío/cálido/vintage.
    const overlay = presetOverlay(settings);
    if (overlay) {
      ctx.fillStyle = overlay;
      ctx.fillRect(0, 0, width, height);
    }

    // Pase de píxeles: mejora automática / temperatura / tinte, antes
    // de la marca de agua (sobre el lienzo principal).
    applyPixelAdjustments(ctx, width, height, settings);

    // Marca de agua (texto o logo, solo si está activada; con rejilla
    // se repite en celdas sobre toda la imagen).
    drawWatermark(ctx, width, height, settings.watermark, extra?.watermarkLogo ?? null);

    // --- Post-proceso: fondo de color, encajar en cuadrado y marco ---
    let finalCanvas = canvas;
    if (settings.bgFillColor) {
      finalCanvas = fillBackground(finalCanvas, settings.bgFillColor);
    }
    if (settings.fitSquare.enabled) {
      finalCanvas = fitToSquare(finalCanvas, settings);
    }
    if (settings.frame.enabled) {
      finalCanvas = applyFrame(finalCanvas, settings);
    }

    // --- Codificación ---
    let blob: Blob;
    let previewBlob: Blob | undefined;
    if (format === "ico") {
      const sizes = icoSizesFor(finalCanvas.width, finalCanvas.height);
      if (sizes.length === 0) {
        throw new Error("La imagen es demasiado pequeña para un icono (mín. 16 px).");
      }
      blob = await encodeICO(
        await Promise.all(
          sizes.map(async (s) => ({ size: s, blob: await canvasToPngAtSize(finalCanvas, s) })),
        ),
      );
      // La vista previa no puede mostrar el .ico en todos los navegadores:
      // se muestra su PNG de 48 px.
      previewBlob = await canvasToPngAtSize(finalCanvas, Math.max(...sizes));
    } else if (settings.targetWeightKB && LOSSY_FORMATS.includes(format)) {
      blob = await encodeWithTargetWeight(
        finalCanvas,
        mime,
        settings.targetWeightKB * 1024,
        quality,
      );
    } else {
      blob = await canvasToBlob(finalCanvas, mime, quality);
    }

    // Liberar la memoria de los lienzos en cuanto el blob ya existe: poner
    // el canvas a 0×0 suelta su búfer (ancho × alto × 4 bytes). El bitmap
    // se cierra en el finally de abajo.
    if (finalCanvas !== canvas) {
      finalCanvas.width = 0;
      finalCanvas.height = 0;
    }
    canvas.width = 0;
    canvas.height = 0;

    // Detección de codificación no soportada (ICO se codifica a mano y no
    // pasa por aquí).
    if (format !== "ico" && blob.type !== mime) {
      if (format === "gif") {
        throw new Error(
          "Si alguna imagen de entrada es GIF, dará error al procesar (Canvas no genera GIF). Elige PNG o WebP en ese caso.",
        );
      }
      if (format === "avif") {
        throw new Error(
          "AVIF no está soportado por este navegador para exportar. Prueba con WebP o JPG, o usa Chrome/Edge actualizado.",
        );
      }
      throw new Error(
        `Este navegador no puede exportar a ${format.toUpperCase()} (devolvió ${blob.type || "otro formato"}).`,
      );
    }

    return {
      blob,
      name: outputNameOverride ?? outputName(item.file.name, format),
      width,
      height,
      format,
      previewBlob,
    };
  } finally {
    bitmap.close();
  }
}

/** Compone un lienzo sobre un color sólido (para rellenar el fondo quitado). */
function fillBackground(source: HTMLCanvasElement, color: string): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  canvas.width = source.width;
  canvas.height = source.height;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("No se pudo crear el lienzo de dibujo en este navegador.");
  ctx.fillStyle = color;
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(source, 0, 0);
  return canvas;
}

/**
 * Desplazamiento de la imagen dentro del lienzo cuadrado según la
 * posición de 9 puntos: 0 = arriba/izquierda, 0.5 = centro,
 * 1 = abajo/derecha, aplicado al hueco (s - d). Vale igual para
 * «completa» (hueco positivo: la imagen es menor que el cuadrado) y
 * para «llenar» (hueco negativo: la imagen cubre y sobra, se recorta
 * el lado contrario al elegido).
 */
function fitSquareOffsets(
  position: import("./types").FitSquarePosition,
  s: number,
  dw: number,
  dh: number,
): { dx: number; dy: number } {
  let v: "sup" | "centro" | "inf" = "centro";
  let h: "izq" | "centro" | "der" = "centro";
  if (position !== "centro") {
    const parts = position.split("-");
    v = (parts[0] ?? "centro") as "sup" | "centro" | "inf";
    h = (parts[1] ?? "centro") as "izq" | "centro" | "der";
  }
  const fx = h === "izq" ? 0 : h === "der" ? 1 : 0.5;
  const fy = v === "sup" ? 0 : v === "inf" ? 1 : 0.5;
  return { dx: Math.round((s - dw) * fx), dy: Math.round((s - dh) * fy) };
}

/**
 * Encaja la imagen en un lienzo cuadrado, sin estirar.
 * - «completa» (por defecto): se escala hacia abajo (nunca hacia
 *   arriba) y se coloca según settings.fitSquare.position (por defecto
 *   «centro», el comportamiento de siempre); el resto es fondo
 *   difuminado (la propia imagen estirada con desenfoque) o de color.
 * - «llenar»: escala con cover (el lado menor cubre el cuadrado) y
 *   recorta el sobrante según position; el fondo blur/color se dibuja
 *   igual (queda tapado por la imagen, que cubre todo el cuadrado).
 */
function fitToSquare(source: HTMLCanvasElement, settings: EditorSettings): HTMLCanvasElement {
  const s = Math.max(1, Math.round(settings.fitSquare.size));
  const canvas = document.createElement("canvas");
  canvas.width = s;
  canvas.height = s;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("No se pudo crear el lienzo de dibujo en este navegador.");
  const fit = settings.fitSquare;
  if (fit.background === "color") {
    ctx.fillStyle = fit.color || "#ffffff";
    ctx.fillRect(0, 0, s, s);
  } else {
    ctx.save();
    ctx.filter = "blur(40px)";
    ctx.drawImage(source, 0, 0, source.width, source.height, 0, 0, s, s);
    ctx.restore();
  }
  if (fit.mode === "llenar") {
    const scale = Math.max(s / source.width, s / source.height);
    const dw = Math.max(1, Math.round(source.width * scale));
    const dh = Math.max(1, Math.round(source.height * scale));
    const { dx, dy } = fitSquareOffsets(fit.position, s, dw, dh);
    ctx.drawImage(source, 0, 0, source.width, source.height, dx, dy, dw, dh);
  } else {
    const scale = Math.min(1, s / Math.max(source.width, source.height));
    const dw = Math.max(1, Math.round(source.width * scale));
    const dh = Math.max(1, Math.round(source.height * scale));
    const { dx, dy } = fitSquareOffsets(fit.position, s, dw, dh);
    ctx.drawImage(
      source,
      0, 0, source.width, source.height,
      dx, dy, dw, dh,
    );
  }
  return canvas;
}

/**
 * Pincel de desenfoque: desenfoca solo la zona pintada en la máscara.
 * Convención igual que el borrado: blanco = desenfocar, negro =
 * conservar. La máscara del borrado es negro opaco con trazos blancos
 * opacos, así que su luminancia se convierte a alfa (blanco → opaco,
 * negro → transparente) antes de componer: con destination-in sobre el
 * lienzo difuminado solo queda la zona blanca, que se dibuja sobre una
 * copia intacta de la fuente. Devuelve un lienzo nuevo.
 */
export function applyBlur(
  source: HTMLCanvasElement,
  mask: HTMLCanvasElement,
  radius: number,
): HTMLCanvasElement {
  const width = source.width;
  const height = source.height;
  const result = document.createElement("canvas");
  result.width = width;
  result.height = height;
  const resultCtx = result.getContext("2d");
  if (!resultCtx) throw new Error("No se pudo crear el lienzo de dibujo en este navegador.");
  resultCtx.drawImage(source, 0, 0);
  if (width <= 0 || height <= 0 || radius <= 0) return result;

  // Lienzo temporal con la fuente difuminada.
  const blurred = document.createElement("canvas");
  blurred.width = width;
  blurred.height = height;
  const blurredCtx = blurred.getContext("2d");
  if (!blurredCtx) throw new Error("No se pudo crear el lienzo de dibujo en este navegador.");
  blurredCtx.filter = `blur(${radius}px)`;
  blurredCtx.drawImage(source, 0, 0);
  blurredCtx.filter = "none";

  // Máscara de alfa a partir de la luminancia de la máscara
  // (blanco = desenfocar, negro = conservar), escalada al tamaño fuente.
  const alphaMask = document.createElement("canvas");
  alphaMask.width = width;
  alphaMask.height = height;
  const alphaCtx = alphaMask.getContext("2d", { willReadFrequently: true });
  if (!alphaCtx) throw new Error("No se pudo crear el lienzo de dibujo en este navegador.");
  alphaCtx.drawImage(mask, 0, 0, mask.width, mask.height, 0, 0, width, height);
  const maskData = alphaCtx.getImageData(0, 0, width, height);
  const mp = maskData.data;
  for (let i = 0; i < width * height; i++) {
    const o = i * 4;
    const lum = mp[o]; // máscara en grises: R == G == B
    mp[o] = 255;
    mp[o + 1] = 255;
    mp[o + 2] = 255;
    mp[o + 3] = lum;
  }
  alphaCtx.putImageData(maskData, 0, 0);

  // Solo la zona blanca del difuminado, sobre la copia intacta.
  blurredCtx.globalCompositeOperation = "destination-in";
  blurredCtx.drawImage(alphaMask, 0, 0);
  resultCtx.drawImage(blurred, 0, 0);

  // Liberar los lienzos temporales.
  blurred.width = 0;
  blurred.height = 0;
  alphaMask.width = 0;
  alphaMask.height = 0;
  return result;
}

/** Marco y esquinas redondeadas sobre la imagen ya procesada.
 * v1.8.3: el radio se aplica SOLO al borde (el trazo), nunca a la
 * imagen: antes se recortaba todo el lienzo con roundRect+clip y la
 * imagen quedaba con las esquinas redondeadas. Ahora la imagen se
 * dibuja rectangular y completa, y solo el trazo del marco sigue un
 * rectángulo redondeado. */
function applyFrame(
  source: HTMLCanvasElement,
  settings: EditorSettings,
): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  canvas.width = source.width;
  canvas.height = source.height;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("No se pudo crear el lienzo de dibujo en este navegador.");
  const fr = settings.frame;
  // La imagen se dibuja rectangular y completa, sin recorte.
  ctx.drawImage(source, 0, 0);
  if (fr.width > 0) {
    ctx.save();
    ctx.strokeStyle = fr.color;
    ctx.lineWidth = fr.width;
    const inset = fr.width / 2;
    const w = canvas.width - fr.width;
    const h = canvas.height - fr.width;
    const radius = Math.max(
      0,
      Math.min(fr.radius, w / 2, h / 2),
    );
    ctx.beginPath();
    if (radius > 0 && typeof ctx.roundRect === "function") {
      ctx.roundRect(inset, inset, w, h, radius);
    } else {
      ctx.rect(inset, inset, w, h);
    }
    ctx.stroke();
    ctx.restore();
  }
  return canvas;
}

/**
 * Codifica buscando la calidad que cumpla el peso objetivo: primero se
 * prueba la calidad elegida; si pesa más, búsqueda binaria (7 pasos)
 * entre 0.05 y esa calidad. Si ni con la mínima cabe, se usa la mínima
 * (el resultado quedará por encima del objetivo y su peso se ve en la lista).
 */
async function encodeWithTargetWeight(
  canvas: HTMLCanvasElement,
  mime: string,
  targetBytes: number,
  startQuality: number,
): Promise<Blob> {
  const first = await canvasToBlob(canvas, mime, startQuality);
  if (first.size <= targetBytes) return first;
  let lo = 0.05;
  let hi = startQuality;
  let best: Blob | null = null;
  for (let i = 0; i < 7; i++) {
    const mid = (lo + hi) / 2;
    const blob = await canvasToBlob(canvas, mime, mid);
    if (blob.size <= targetBytes) {
      best = blob;
      lo = mid;
    } else {
      hi = mid;
    }
  }
  return best ?? (await canvasToBlob(canvas, mime, 0.05));
}

/** Descarga un blob como archivo. */
export function downloadBlob(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/**
 * Descarga el resultado: 1 imagen → el archivo directo;
 * varias → un ZIP con todas las procesadas.
 */
export async function downloadResults(items: ImageItem[]): Promise<void> {
  const done = items.filter((i) => i.status === "listo" && i.resultBlob && i.resultName);
  if (done.length === 0) throw new Error("No hay imágenes procesadas para descargar.");
  if (done.length === 1) {
    downloadBlob(done[0].resultBlob!, done[0].resultName!);
    return;
  }
  const zip = new JSZip();
  for (const item of done) {
    zip.file(item.resultName!, item.resultBlob!);
  }
  const blob = await zip.generateAsync({ type: "blob" });
  downloadBlob(blob, "imagenes-procesadas.zip");
}
