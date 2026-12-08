/**
 * Quitar elementos de una imagen (borrador): el usuario pinta una
 * máscara sobre lo que quiere quitar y un motor rellena esa zona.
 *
 * Dos motores, los dos 100% en el navegador (las imágenes nunca salen
 * del dispositivo):
 *
 * - OpenCV (siempre disponible): cv.inpaint con INPAINT_TELEA, el
 *   algoritmo clásico que reconstruye la zona desde los píxeles vecinos.
 *   Rápido (milisegundos) y sin modelo que descargar: solo el runtime
 *   OpenCV.js 4.10.0 (~10 MB, una sola vez, servido desde /opencv/).
 *   Apache-2.0. Va muy bien en cables, manchas y objetos pequeños sobre
 *   fondos simples; en objetos grandes sobre fondos complicados el
 *   relleno queda suave.
 * - LaMa IA (solo para imágenes de 512×512 o menos): el modelo
 *   big-lama int4/int8 (othytenk, ~37 MB, Apache-2.0), el mismo motor
 *   de inpainting por IA que usan los borradores con IA: reconstruye el
 *   fondo con sentido (textura y estructura), no solo lo difumina.
 *   Corre con onnxruntime-web (el mismo runtime que quitar fondo).
 *   Lento sin GPU (~10-15 s por imagen en WASM) y con entrada fija de
 *   512×512, por eso solo se habilita cuando la imagen cabe en 512×512.
 *
 * Verificación (2026-12-04):
 * - OpenCV.js 4.10.0 de docs.opencv.org → HTTP 200, 10.378.211 bytes,
 *   build de un solo archivo (sin wasm aparte). En Node, tras cargar,
 *   `cv.inpaint` y `cv.INPAINT_TELEA` existen (el grep no los ve porque
 *   los nombres viven dentro del wasm embebido en base64).
 * - LaMa: https://huggingface.co/othytenk/lama-int4-int8/resolve/main/lama_int4_int8_r4.onnx
 *   → 302 al CDN, X-Linked-Size 36.931.151 bytes (~37 MB). Entradas
 *   `image` [1,3,512,512] y `mask` [1,1,512,512] (1 = borrar), salida
 *   `output` [1,3,512,512] en 0..255. Requiere onnxruntime-web ≥1.30
 *   con WebGPU (aquí va por WASM, 1.31.1) y la opción de sesión
 *   `disable_quant_qdq: "1"`.
 */

import { downloadWithProgress } from "./backgroundRemoval";

export type EraseEngine = "opencv" | "lama" | "off";

/** OpenCV.js 4.10.0, servido desde el propio despliegue. */
export const OPENCV_SIZE_LABEL = "~10 MB";
/** Primero mismo origen (pages.dev directo); si falla (URL enmascarada
    sin proxy), el despliegue directo de NousPixel. El script no necesita
    CORS para ejecutarse y el build es de un solo archivo (sin wasm aparte). */
export const OPENCV_URLS = [
  "/opencv/opencv.js",
  "https://nouspixel.pages.dev/opencv/opencv.js",
] as const;

/** LaMa big-lama int4/int8 (othytenk), ~37 MB, Apache-2.0. */
export const LAMA_MODEL_NAME = "LaMa big-lama int4/int8";
export const LAMA_MODEL_LICENSE = "Apache-2.0";
export const LAMA_MODEL_SIZE_BYTES = 36_931_151;
export const LAMA_MODEL_SIZE_LABEL = "~37 MB";
export const LAMA_MODEL_URLS = [
  "https://huggingface.co/othytenk/lama-int4-int8/resolve/main/lama_int4_int8_r4.onnx",
] as const;

/** Lado de entrada del modelo LaMa, en píxeles. */
export const LAMA_INPUT_SIZE = 512;
/** Lado máximo de la máscara guardada (para no gastar 4 bytes × MP por
    imagen): se escala desde la resolución original. */
export const ERASE_MASK_MAX_SIDE = 1024;

const LAMA_CACHE_NAME = "nouspixel-lama-v1";

export type EraseEngineState = "idle" | "downloading" | "ready" | "error";

export interface EraseEngineStatus {
  state: EraseEngineState;
  /** 0–100 durante la descarga/carga. */
  progress: number;
  error?: string;
}

export interface EraseStatus {
  opencv: EraseEngineStatus;
  lama: EraseEngineStatus;
}

/** ¿Se puede usar LaMa IA con esta imagen? Solo si cabe en 512×512. */
export function lamaAvailableFor(width: number, height: number): boolean {
  return width > 0 && height > 0 && width <= LAMA_INPUT_SIZE && height <= LAMA_INPUT_SIZE;
}

type OrtModule = typeof import("onnxruntime-web");
type OrtSession = import("onnxruntime-web").InferenceSession;

/** API mínima de OpenCV.js que usa este módulo. */
export interface CvMat {
  delete(): void;
}

export interface CvApi {
  Mat: new () => CvMat;
  imread(canvas: HTMLCanvasElement): CvMat;
  imshow(canvas: HTMLCanvasElement, mat: unknown): void;
  cvtColor(src: unknown, dst: unknown, code: number): void;
  getStructuringElement(shape: number, size: unknown): CvMat;
  dilate(src: unknown, dst: unknown, kernel: unknown): void;
  inpaint(src: unknown, mask: unknown, dst: unknown, radius: number, flags: number): void;
  Size: new (width: number, height: number) => unknown;
  COLOR_RGBA2RGB: number;
  COLOR_RGBA2GRAY: number;
  MORPH_RECT: number;
  INPAINT_TELEA: number;
}

let cvPromise: Promise<CvApi> | null = null;
let lamaPromise: Promise<{ session: OrtSession; ort: OrtModule }> | null = null;
let lamaSession: { session: OrtSession; ort: OrtModule } | null = null;

let status: EraseStatus = {
  opencv: { state: "idle", progress: 0 },
  lama: { state: "idle", progress: 0 },
};
const listeners = new Set<(status: EraseStatus) => void>();

function setEngineStatus(engine: EraseEngine, next: EraseEngineStatus): void {
  status = { ...status, [engine]: next };
  listeners.forEach((cb) => cb(status));
}

/** Estado actual de los motores (para mostrarlo en la UI). */
export function getEraseStatus(): EraseStatus {
  return status;
}

/** Suscribirse a los cambios de estado. Devuelve el desuscriptor. */
export function subscribeEraseStatus(cb: (status: EraseStatus) => void): () => void {
  listeners.add(cb);
  return () => listeners.delete(cb);
}

/** Limpia los errores guardados para poder reintentar la carga. */
export function resetEraseEngines(): void {
  cvPromise = null;
  lamaPromise = null;
  lamaSession = null;
  setEngineStatus("opencv", { state: "idle", progress: 0 });
  setEngineStatus("lama", { state: "idle", progress: 0 });
}

function loadScript(url: string, timeoutMs = 60000): Promise<void> {
  return new Promise((resolve, reject) => {
    const script = document.createElement("script");
    const timer = setTimeout(() => {
      script.remove();
      reject(new Error(`Tiempo agotado cargando ${url}.`));
    }, timeoutMs);
    script.onload = () => {
      clearTimeout(timer);
      resolve();
    };
    script.onerror = () => {
      clearTimeout(timer);
      script.remove();
      reject(new Error(`No se pudo cargar ${url}.`));
    };
    script.src = url;
    script.async = true;
    document.head.appendChild(script);
  });
}

/** Espera a que el runtime OpenCV esté listo (el módulo es una promesa). */
async function waitForCvReady(timeoutMs = 60000): Promise<CvApi> {
  const started = Date.now();
  for (;;) {
    const cv = (window as unknown as { cv?: unknown }).cv as
      | { then?: unknown; Mat?: unknown }
      | undefined;
    if (cv) {
      if (typeof cv.then === "function") {
        const ready = (await (cv as Promise<CvApi>)) as CvApi;
        if (ready && typeof ready.Mat === "function") return ready;
      } else if (typeof cv.Mat === "function") {
        return cv as unknown as CvApi;
      }
    }
    if (Date.now() - started > timeoutMs) {
      throw new Error("OpenCV tardó demasiado en arrancar.");
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
}

/**
 * Carga OpenCV.js (solo la primera vez) y devuelve la API lista.
 * Las llamadas concurrentes comparten la misma promesa.
 */
export function ensureOpenCV(): Promise<CvApi> {
  if (cvPromise) return cvPromise;
  setEngineStatus("opencv", { state: "downloading", progress: 0 });
  cvPromise = (async () => {
    let lastError: Error | null = null;
    for (const url of OPENCV_URLS) {
      try {
        await loadScript(url);
        const cv = await waitForCvReady();
        setEngineStatus("opencv", { state: "ready", progress: 100 });
        return cv;
      } catch (err) {
        lastError = err instanceof Error ? err : new Error("No se pudo cargar OpenCV.");
      }
    }
    throw lastError ?? new Error("No se pudo cargar OpenCV.");
  })().catch((err) => {
    const message = err instanceof Error ? err.message : "No se pudo cargar OpenCV.";
    setEngineStatus("opencv", { state: "error", progress: 0, error: message });
    cvPromise = null;
    throw new Error(
      `No se pudo cargar el motor OpenCV (${OPENCV_SIZE_LABEL}). Revisa tu conexión e inténtalo de nuevo. Detalle: ${message}`,
    );
  });
  return cvPromise;
}

async function loadLamaBytes(onProgress: (p: number) => void): Promise<ArrayBuffer> {
  try {
    if (typeof caches !== "undefined") {
      const cache = await caches.open(LAMA_CACHE_NAME);
      for (const url of LAMA_MODEL_URLS) {
        const hit = await cache.match(url);
        if (hit) {
          const buf = await hit.arrayBuffer();
          if (buf.byteLength > 1_000_000) {
            onProgress(100);
            return buf;
          }
        }
      }
    }
  } catch {
    // Sin Cache Storage, se descarga igualmente (sin caché).
  }

  let lastError: Error | null = null;
  for (const url of LAMA_MODEL_URLS) {
    try {
      const bytes = await downloadWithProgress(url, (loaded, total) => {
        const expected = total ?? LAMA_MODEL_SIZE_BYTES;
        onProgress(Math.min(100, Math.round((loaded / expected) * 100)));
      });
      if (bytes.byteLength < 1_000_000) {
        throw new Error("El modelo descargado está incompleto (menos de 1 MB).");
      }
      try {
        if (typeof caches !== "undefined") {
          const cache = await caches.open(LAMA_CACHE_NAME);
          await cache.put(url, new Response(bytes.slice(0)));
        }
      } catch {
        // Si no se puede cachear, el modelo sigue funcionando en esta sesión.
      }
      onProgress(100);
      return bytes;
    } catch (err) {
      lastError = err instanceof Error ? err : new Error("No se pudo descargar el modelo.");
    }
  }
  throw lastError ?? new Error("No se pudo descargar el modelo LaMa.");
}

/**
 * Descarga (solo la primera vez) y prepara el modelo LaMa. Devuelve la
 * sesión lista. Las llamadas concurrentes comparten la misma promesa.
 */
export function ensureLama(
  onProgress?: (percent: number) => void,
): Promise<{ session: OrtSession; ort: OrtModule }> {
  if (lamaSession) return Promise.resolve(lamaSession);
  if (lamaPromise) return lamaPromise;
  setEngineStatus("lama", { state: "downloading", progress: 0 });
  lamaPromise = (async () => {
    try {
      const bytes = await loadLamaBytes((p) => {
        setEngineStatus("lama", { state: "downloading", progress: p });
        onProgress?.(p);
      });
      const ort = (await import("onnxruntime-web/wasm")) as unknown as OrtModule;
      ort.env.wasm.numThreads = 1;
      // disable_quant_qdq: sin esto, el modelo int4/int8 no corre
      // (sus pesos DequantizeLinear deben plegarse a fp32 al cargar).
      const session = await ort.InferenceSession.create(bytes, {
        executionProviders: ["wasm"],
        extra: { session: { disable_quant_qdq: "1" } },
      } as never);
      lamaSession = { session, ort };
      setEngineStatus("lama", { state: "ready", progress: 100 });
      return lamaSession;
    } catch (err) {
      const message =
        err instanceof Error ? err.message : "No se pudo preparar el modelo LaMa.";
      setEngineStatus("lama", { state: "error", progress: 0, error: message });
      throw new Error(
        `No se pudo descargar o preparar LaMa IA (${LAMA_MODEL_NAME}, ${LAMA_MODEL_SIZE_LABEL}). Revisa tu conexión e inténtalo de nuevo. Detalle: ${message}`,
      );
    }
  })().catch((err) => {
    lamaPromise = null;
    throw err;
  });
  return lamaPromise;
}

function newCanvas(width: number, height: number): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(width));
  canvas.height = Math.max(1, Math.round(height));
  return canvas;
}

/**
 * OpenCV: inpaint Telea sobre la imagen completa. La máscara (negro =
 * conservar, blanco = borrar) se dilata 1 px para no dejar halo en el
 * borde. Devuelve un lienzo nuevo con la zona rellenada y el alfa
 * original conservado fuera de la máscara.
 */
async function inpaintOpenCV(
  source: HTMLCanvasElement,
  mask: HTMLCanvasElement,
): Promise<HTMLCanvasElement> {
  const cv = await ensureOpenCV();
  const width = source.width;
  const height = source.height;
  const src = cv.imread(source);
  const rgb = new cv.Mat();
  const maskRgba = cv.imread(mask);
  const maskGray = new cv.Mat();
  const kernel = cv.getStructuringElement(cv.MORPH_RECT, new cv.Size(3, 3));
  const dilated = new cv.Mat();
  const dst = new cv.Mat();
  try {
    cv.cvtColor(src, rgb, cv.COLOR_RGBA2RGB);
    cv.cvtColor(maskRgba, maskGray, cv.COLOR_RGBA2GRAY);
    cv.dilate(maskGray, dilated, kernel);
    cv.inpaint(rgb, dilated, dst, 3, cv.INPAINT_TELEA);
    const out = newCanvas(width, height);
    cv.imshow(out, dst);
    // Restaurar el alfa original: imshow deja alfa 255 en todo.
    const ctx = out.getContext("2d");
    if (!ctx) throw new Error("No se pudo crear el lienzo del resultado.");
    ctx.globalCompositeOperation = "destination-in";
    ctx.drawImage(source, 0, 0);
    return out;
  } finally {
    src.delete();
    rgb.delete();
    maskRgba.delete();
    maskGray.delete();
    kernel.delete();
    dilated.delete();
    dst.delete();
  }
}

/**
 * LaMa IA: la imagen debe caber en 512×512 (se comprueba en la UI).
 * Se coloca arriba a la izquierda en un lienzo 512×512 con la máscara
 * a juego, se corre el modelo y solo la zona de la máscara se compone
 * sobre la imagen original (el resto de píxeles queda intacto).
 */
async function inpaintLama(
  source: HTMLCanvasElement,
  mask: HTMLCanvasElement,
): Promise<HTMLCanvasElement> {
  const { session, ort } = await ensureLama();
  const width = source.width;
  const height = source.height;
  if (width > LAMA_INPUT_SIZE || height > LAMA_INPUT_SIZE) {
    throw new Error(
      `LaMa IA solo funciona con imágenes de ${LAMA_INPUT_SIZE}×${LAMA_INPUT_SIZE} o menos (esta es ${width}×${height}). Usa OpenCV o reduce la resolución.`,
    );
  }
  const size = LAMA_INPUT_SIZE;

  const img512 = newCanvas(size, size);
  const imgCtx = img512.getContext("2d", { willReadFrequently: true });
  const mask512 = newCanvas(size, size);
  const maskCtx = mask512.getContext("2d", { willReadFrequently: true });
  if (!imgCtx || !maskCtx) throw new Error("No se pudo crear el lienzo para LaMa IA.");
  imgCtx.drawImage(source, 0, 0);
  maskCtx.drawImage(mask, 0, 0, width, height);
  const imgData = imgCtx.getImageData(0, 0, size, size);
  const maskData = maskCtx.getImageData(0, 0, size, size);
  img512.width = 0;
  img512.height = 0;
  mask512.width = 0;
  mask512.height = 0;

  const n = size * size;
  const imgArr = new Float32Array(3 * n);
  const maskArr = new Float32Array(n);
  const px = imgData.data;
  const mp = maskData.data;
  for (let i = 0; i < n; i++) {
    imgArr[i] = px[i * 4] / 255;
    imgArr[n + i] = px[i * 4 + 1] / 255;
    imgArr[2 * n + i] = px[i * 4 + 2] / 255;
    // La máscara es negro/blanco: blanco = borrar (1).
    maskArr[i] = mp[i * 4] > 127 ? 1 : 0;
  }

  const imageName = session.inputNames.includes("image") ? "image" : session.inputNames[0];
  const maskName = session.inputNames.includes("mask")
    ? "mask"
    : (session.inputNames[1] ?? session.inputNames[0]);
  const outputName = session.outputNames[0] ?? "output";
  const results = await session.run({
    [imageName]: new ort.Tensor("float32", imgArr, [1, 3, size, size]),
    [maskName]: new ort.Tensor("float32", maskArr, [1, 1, size, size]),
  });
  const output = results[outputName];
  if (!output || output.data.length !== 3 * n) {
    throw new Error("LaMa IA devolvió un resultado inválido.");
  }
  const outData = output.data as Float32Array;

  // Salida 512×512 en 0..255 → lienzo, recortado al tamaño original.
  const out512 = newCanvas(size, size);
  const outCtx = out512.getContext("2d");
  if (!outCtx) throw new Error("No se pudo crear el lienzo del resultado.");
  const outImage = outCtx.createImageData(size, size);
  for (let i = 0; i < n; i++) {
    outImage.data[i * 4] = Math.max(0, Math.min(255, Math.round(outData[i])));
    outImage.data[i * 4 + 1] = Math.max(0, Math.min(255, Math.round(outData[n + i])));
    outImage.data[i * 4 + 2] = Math.max(0, Math.min(255, Math.round(outData[2 * n + i])));
    outImage.data[i * 4 + 3] = 255;
  }
  outCtx.putImageData(outImage, 0, 0);

  // Solo la zona de la máscara se compone sobre la original.
  const temp = newCanvas(width, height);
  const tempCtx = temp.getContext("2d");
  if (!tempCtx) throw new Error("No se pudo crear el lienzo del resultado.");
  tempCtx.drawImage(out512, 0, 0, width, height);
  tempCtx.globalCompositeOperation = "destination-in";
  tempCtx.drawImage(mask, 0, 0, width, height);
  out512.width = 0;
  out512.height = 0;

  const result = newCanvas(width, height);
  const resultCtx = result.getContext("2d");
  if (!resultCtx) throw new Error("No se pudo crear el lienzo del resultado.");
  resultCtx.drawImage(source, 0, 0);
  resultCtx.drawImage(temp, 0, 0);
  temp.width = 0;
  temp.height = 0;
  return result;
}

/**
 * Quita lo pintado en la máscara con el motor elegido. La máscara es un
 * lienzo negro con trazos blancos (blanco = borrar), a la resolución de
 * la imagen o escalada a ella.
 */
export async function inpaintWithEngine(
  engine: EraseEngine,
  source: HTMLCanvasElement,
  mask: HTMLCanvasElement,
): Promise<HTMLCanvasElement> {
  if (engine === "lama") return inpaintLama(source, mask);
  return inpaintOpenCV(source, mask);
}

/** Crea la máscara vacía (negra) para una imagen, con el lado mayor
    limitado para no gastar memoria. */
export function createEraseMask(width: number, height: number): HTMLCanvasElement {
  const scale = Math.min(1, ERASE_MASK_MAX_SIDE / Math.max(width, height));
  const mask = newCanvas(Math.max(1, Math.round(width * scale)), Math.max(1, Math.round(height * scale)));
  const ctx = mask.getContext("2d");
  if (ctx) {
    ctx.fillStyle = "#000000";
    ctx.fillRect(0, 0, mask.width, mask.height);
  }
  return mask;
}

/** ¿Tiene la máscara algún trazo blanco? (muestreo rápido). */
export function maskHasStrokes(mask: HTMLCanvasElement): boolean {
  const ctx = mask.getContext("2d", { willReadFrequently: true });
  if (!ctx) return false;
  const step = Math.max(1, Math.floor(Math.min(mask.width, mask.height) / 64));
  const data = ctx.getImageData(0, 0, mask.width, mask.height).data;
  for (let y = 0; y < mask.height; y += step) {
    for (let x = 0; x < mask.width; x += step) {
      if (data[(y * mask.width + x) * 4] > 127) return true;
    }
  }
  return false;
}
