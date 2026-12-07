import type { ImageMetaInfo } from "./types";

/**
 * Lectura de metadatos EXIF (solo lectura, nunca se escriben en la
 * salida). exifr se importa de forma dinámica para no engordar el
 * First Load JS: solo se descarga cuando el visor pide los metadatos.
 * NUNCA lanza: ante cualquier fallo devuelve la información mínima
 * con hasExif en false.
 */

function formatFromFile(file: File): string {
  if (file.type) return file.type;
  const name = file.name ?? "";
  const dot = name.lastIndexOf(".");
  if (dot >= 0 && dot < name.length - 1) return name.slice(dot + 1).toLowerCase();
  return "desconocido";
}

async function readDimensions(file: File): Promise<{ width: number; height: number }> {
  try {
    const bitmap = await createImageBitmap(file);
    const dims = { width: bitmap.width, height: bitmap.height };
    bitmap.close();
    return dims;
  } catch {
    // Respaldo: elemento <img> con URL de objeto.
    try {
      const url = URL.createObjectURL(file);
      try {
        const dims = await new Promise<{ width: number; height: number }>((resolve, reject) => {
          const img = new Image();
          img.onload = () => resolve({ width: img.naturalWidth, height: img.naturalHeight });
          img.onerror = () => reject(new Error("No se pudo leer la imagen."));
          img.src = url;
        });
        return dims;
      } finally {
        URL.revokeObjectURL(url);
      }
    } catch {
      return { width: 0, height: 0 };
    }
  }
}

function toLegibleDate(value: unknown): string | null {
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    return value.toLocaleString("es-MX", {
      day: "2-digit",
      month: "short",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    });
  }
  if (typeof value === "string" && value.trim().length > 0) return value.trim();
  return null;
}

function toNumber(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  return null;
}

function toText(value: unknown): string | null {
  if (typeof value === "string" && value.trim().length > 0) return value.trim();
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  return null;
}

export async function readImageMetadata(file: File): Promise<ImageMetaInfo> {
  const base: ImageMetaInfo = {
    format: formatFromFile(file),
    width: 0,
    height: 0,
    sizeBytes: file.size,
    hasExif: false,
  };

  try {
    const dims = await readDimensions(file);
    base.width = dims.width;
    base.height = dims.height;
  } catch {
    // Dimensiones en 0: la info mínima sigue siendo válida.
  }

  try {
    const exifr = await import("exifr");
    const tags = await exifr.parse(file);
    if (!tags || typeof tags !== "object") return base;

    const keys = Object.keys(tags);
    if (keys.length === 0) return base;
    base.hasExif = true;

    const date = toLegibleDate(tags.DateTimeOriginal ?? tags.CreateDate ?? tags.ModifyDate);
    if (date) base.date = date;

    const make = toText(tags.Make);
    const model = toText(tags.Model);
    const camera = [make, model].filter(Boolean).join(" ");
    if (camera) base.camera = camera;

    const lat = toNumber(tags.GPSLatitude);
    const lon = toNumber(tags.GPSLongitude);
    if (lat !== null && lon !== null) base.gps = { lat, lon };

    const extra: Record<string, string> = {};
    const iso = toNumber(tags.ISO);
    if (iso !== null) extra["ISO"] = String(iso);
    const fNumber = toNumber(tags.FNumber);
    if (fNumber !== null) extra["Apertura"] = `f/${fNumber}`;
    const focal = toNumber(tags.FocalLength);
    if (focal !== null) extra["Distancia focal"] = `${focal} mm`;
    const software = toText(tags.Software);
    if (software) extra["Software"] = software;
    const exposure = toNumber(tags.ExposureTime);
    if (exposure !== null && exposure > 0) {
      extra["Exposición"] =
        exposure >= 1 ? `${exposure} s` : `1/${Math.round(1 / exposure)} s`;
    }
    if (Object.keys(extra).length > 0) base.extra = extra;

    return base;
  } catch {
    // Sin EXIF legible (o exifr falló): info mínima, hasExif false.
    return base;
  }
}
