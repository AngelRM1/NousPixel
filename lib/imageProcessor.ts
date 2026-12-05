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

/** Recorte centrado en la imagen original según la proporción pedida. */
function cropSource(
  originalWidth: number,
  originalHeight: number,
  crop: CropRatio,
): { sx: number; sy: number; sw: number; sh: number } {
  if (crop === "original") return { sx: 0, sy: 0, sw: originalWidth, sh: originalHeight };
  const aspect = CROP_ASPECT[crop];
  const originalAspect = originalWidth / originalHeight;
  if (originalAspect > aspect) {
    // Sobran laterales: recortar ancho.
    const sw = Math.round(originalHeight * aspect);
    return { sx: Math.round((originalWidth - sw) / 2), sy: 0, sw, sh: originalHeight };
  }
  // Sobra arriba/abajo: recortar alto.
  const sh = Math.round(originalWidth / aspect);
  return { sx: 0, sy: Math.round((originalHeight - sh) / 2), sw: originalWidth, sh };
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
  return cropSource(item.width, item.height, settings.crop);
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
    return "GIF no se puede generar desde el navegador (Canvas no codifica GIF). Elige PNG o WebP como salida.";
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

    // Marca de agua de texto (solo si está activada y hay texto).
    const wm = settings.watermark;
    if (wm.enabled && wm.text.trim()) {
      const pad = 12;
      ctx.save();
      ctx.globalAlpha = Math.min(1, Math.max(0, wm.opacity));
      ctx.font = `bold ${wm.size}px sans-serif`;
      ctx.fillStyle = "#ffffff";
      ctx.strokeStyle = "rgba(0,0,0,0.6)";
      ctx.lineWidth = 3;
      const textWidth = ctx.measureText(wm.text).width;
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

    // --- Post-proceso: fondo de color, encajar en cuadrado y marco ---
    let finalCanvas = canvas;
    if (settings.bgFillColor) {
      finalCanvas = fillBackground(finalCanvas, settings.bgFillColor);
    }
    if (settings.fitSquare.enabled) {
      finalCanvas = fitToSquare(finalCanvas, settings);
    }
    if (settings.frame.enabled) {
      finalCanvas = applyFrame(finalCanvas, settings, format);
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
          "GIF no se puede generar desde el navegador (Canvas no codifica GIF). Elige PNG o WebP como salida.",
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
 * Encaja la imagen en un lienzo cuadrado, centrada y sin estirar: se
 * escala hacia abajo (nunca hacia arriba) y el resto es fondo difuminado
 * (la propia imagen estirada con desenfoque) o de color.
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
  const scale = Math.min(1, s / Math.max(source.width, source.height));
  const dw = Math.max(1, Math.round(source.width * scale));
  const dh = Math.max(1, Math.round(source.height * scale));
  ctx.drawImage(
    source,
    0, 0, source.width, source.height,
    Math.round((s - dw) / 2), Math.round((s - dh) / 2), dw, dh,
  );
  return canvas;
}

/** Marco y esquinas redondeadas sobre la imagen ya procesada. */
function applyFrame(
  source: HTMLCanvasElement,
  settings: EditorSettings,
  format: ConcreteFormat,
): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  canvas.width = source.width;
  canvas.height = source.height;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("No se pudo crear el lienzo de dibujo en este navegador.");
  const fr = settings.frame;
  // Con JPG las esquinas redondeadas dejan ver el fondo: se rellena con
  // el color de fondo elegido (blanco por defecto).
  if (format === "jpeg") {
    ctx.fillStyle = settings.backgroundColor || "#ffffff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
  }
  ctx.save();
  if (fr.radius > 0 && typeof ctx.roundRect === "function") {
    ctx.beginPath();
    ctx.roundRect(
      0, 0, canvas.width, canvas.height,
      Math.min(fr.radius, canvas.width / 2, canvas.height / 2),
    );
    ctx.clip();
  }
  ctx.drawImage(source, 0, 0);
  ctx.restore();
  if (fr.width > 0) {
    ctx.save();
    ctx.strokeStyle = fr.color;
    ctx.lineWidth = fr.width;
    ctx.strokeRect(fr.width / 2, fr.width / 2, canvas.width - fr.width, canvas.height - fr.width);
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
