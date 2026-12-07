/**
 * Super-resolución con Real-ESRGAN x4plus, 100% en el navegador.
 *
 * Modelo: Real-ESRGAN x4plus fp16 (othytenk, ~34 MB, BSD-3-Clause), el
 * mismo autor que el modelo LaMa de quitar elementos. Runtime:
 * onnxruntime-web (MIT), cargado de forma perezosa y ejecutado en el
 * navegador: solo el modelo se descarga, las imágenes nunca salen del
 * dispositivo.
 *
 * Verificación (2026-12-07, con curl):
 * - URL: https://huggingface.co/othytenk/realesrgan-x4plus/resolve/main/realesrgan_x4plus_fp16.onnx
 *   → HTTP 200, 33.754.434 bytes (~34 MB). No se usa otra URL.
 * - Contrato del modelo: entrada "input" float32 [1,3,H,W] RGB 0..1,
 *   salida "output" float32 [1,3,4H,4W] RGB ~0..1 (se hace clamp a
 *   0..1 antes de pasar a bytes).
 * - La escala ×2 NO es un modelo ×2: es la salida ×4 reducida a la
 *   mitad con drawImage.
 *
 * La imagen se procesa por teselas de 512×512 con solape de 16 px: de
 * cada tesela solo se pega su región central, para no dejar costuras
 * en los bordes. Límite de entrada: lado mayor de 1024 px.
 */

import { downloadWithProgress } from "./backgroundRemoval";

/** Real-ESRGAN x4plus fp16 (othytenk), ~34 MB, BSD-3-Clause. */
export const SUPERRES_MODEL_NAME = "Real-ESRGAN x4plus fp16";
export const SUPERRES_MODEL_LICENSE = "BSD-3-Clause";
export const SUPERRES_MODEL_SIZE_BYTES = 33_754_434;
export const SUPERRES_MODEL_SIZE_LABEL = "~34 MB";
export const SUPERRES_MODEL_URLS = [
  "https://huggingface.co/othytenk/realesrgan-x4plus/resolve/main/realesrgan_x4plus_fp16.onnx",
] as const;

/** Lado de cada tesela, en píxeles. */
export const SUPERRES_TILE_SIZE = 512;
/** Solape de cada tesela con sus vecinas, en píxeles. */
export const SUPERRES_TILE_OVERLAP = 16;
/** Lado mayor máximo de la imagen de entrada, en píxeles. */
export const SUPERRES_MAX_INPUT_SIDE = 1024;

const SUPERRES_CACHE_NAME = "nouspixel-superres-v1";

export type SuperresStatus = {
  state: "idle" | "downloading" | "ready" | "error";
  progress: number;
  error?: string;
};

type OrtModule = typeof import("onnxruntime-web");
type OrtSession = import("onnxruntime-web").InferenceSession;

let sessionPromise: Promise<{ session: OrtSession; ort: OrtModule }> | null = null;
let sessionReady: { session: OrtSession; ort: OrtModule } | null = null;

let status: SuperresStatus = { state: "idle", progress: 0 };
const listeners = new Set<(status: SuperresStatus) => void>();

function setStatus(next: SuperresStatus): void {
  status = next;
  listeners.forEach((cb) => cb(next));
}

/** Estado actual de la super-resolución (para mostrarlo en la UI). */
export function getSuperresStatus(): SuperresStatus {
  return status;
}

/** Suscribirse a los cambios de estado. Devuelve el desuscriptor. */
export function subscribeSuperresStatus(cb: (status: SuperresStatus) => void): () => void {
  listeners.add(cb);
  return () => listeners.delete(cb);
}

/** Limpia el error guardado para poder reintentar la carga. */
export function resetSuperres(): void {
  sessionPromise = null;
  sessionReady = null;
  setStatus({ state: "idle", progress: 0 });
}

async function loadSuperresBytes(onProgress: (p: number) => void): Promise<ArrayBuffer> {
  try {
    if (typeof caches !== "undefined") {
      const cache = await caches.open(SUPERRES_CACHE_NAME);
      for (const url of SUPERRES_MODEL_URLS) {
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
  for (const url of SUPERRES_MODEL_URLS) {
    try {
      const bytes = await downloadWithProgress(url, (loaded, total) => {
        const expected = total ?? SUPERRES_MODEL_SIZE_BYTES;
        onProgress(Math.min(100, Math.round((loaded / expected) * 100)));
      });
      if (bytes.byteLength < 1_000_000) {
        throw new Error("El modelo descargado está incompleto (menos de 1 MB).");
      }
      try {
        if (typeof caches !== "undefined") {
          const cache = await caches.open(SUPERRES_CACHE_NAME);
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
  throw lastError ?? new Error("No se pudo descargar el modelo de super-resolución.");
}

/**
 * Descarga (solo la primera vez) y prepara el modelo Real-ESRGAN x4plus.
 * Devuelve la sesión lista. Las llamadas concurrentes comparten la misma
 * promesa. El runtime onnxruntime-web se importa solo aquí, de forma
 * perezosa (entry point solo-WASM, como ensureLama).
 */
export function ensureSuperres(
  onProgress?: (percent: number) => void,
): Promise<{ session: OrtSession; ort: OrtModule }> {
  if (sessionReady) return Promise.resolve(sessionReady);
  if (sessionPromise) return sessionPromise;
  setStatus({ state: "downloading", progress: 0 });
  sessionPromise = (async () => {
    try {
      const bytes = await loadSuperresBytes((p) => {
        setStatus({ state: "downloading", progress: p });
        onProgress?.(p);
      });
      const ort = (await import("onnxruntime-web/wasm")) as unknown as OrtModule;
      ort.env.wasm.numThreads = 1;
      const session = await ort.InferenceSession.create(bytes, {
        executionProviders: ["wasm"],
      });
      sessionReady = { session, ort };
      setStatus({ state: "ready", progress: 100 });
      return sessionReady;
    } catch (err) {
      const message =
        err instanceof Error ? err.message : "No se pudo preparar el modelo de super-resolución.";
      setStatus({ state: "error", progress: 0, error: message });
      throw new Error(
        `No se pudo descargar o preparar la super-resolución (${SUPERRES_MODEL_NAME}, ${SUPERRES_MODEL_SIZE_LABEL}). Revisa tu conexión e inténtalo de nuevo. Detalle: ${message}`,
      );
    }
  })().catch((err) => {
    sessionPromise = null;
    throw err;
  });
  return sessionPromise;
}

function newCanvas(width: number, height: number): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(width));
  canvas.height = Math.max(1, Math.round(height));
  return canvas;
}

/**
 * Ejecuta el modelo sobre una tesela y devuelve su salida ×4 como lienzo.
 * Entrada "input" float32 [1,3,H,W] RGB 0..1; salida "output" float32
 * [1,3,4H,4W] RGB ~0..1 (con clamp a 0..1 antes de pasar a bytes).
 */
async function upscaleTile(
  session: OrtSession,
  ort: OrtModule,
  tile: HTMLCanvasElement,
): Promise<HTMLCanvasElement> {
  const w = tile.width;
  const h = tile.height;
  const ctx = tile.getContext("2d", { willReadFrequently: true });
  if (!ctx) throw new Error("No se pudo crear el lienzo para la super-resolución.");
  const imageData = ctx.getImageData(0, 0, w, h);
  const n = w * h;
  const input = new Float32Array(3 * n);
  const px = imageData.data;
  for (let i = 0; i < n; i++) {
    input[i] = px[i * 4] / 255;
    input[n + i] = px[i * 4 + 1] / 255;
    input[2 * n + i] = px[i * 4 + 2] / 255;
  }
  const inputName = session.inputNames.includes("input") ? "input" : session.inputNames[0];
  const outputName = session.outputNames.includes("output") ? "output" : session.outputNames[0];
  const results = await session.run({
    [inputName]: new ort.Tensor("float32", input, [1, 3, h, w]),
  });
  const output = results[outputName];
  const ow = w * 4;
  const oh = h * 4;
  if (!output || output.data.length !== 3 * ow * oh) {
    throw new Error("El modelo de super-resolución devolvió un resultado inválido.");
  }
  const outData = output.data as Float32Array;
  const on = ow * oh;
  const outCanvas = newCanvas(ow, oh);
  const outCtx = outCanvas.getContext("2d");
  if (!outCtx) throw new Error("No se pudo crear el lienzo del resultado.");
  const outImage = outCtx.createImageData(ow, oh);
  for (let i = 0; i < on; i++) {
    // RGB ~0..1: clamp antes de pasar a bytes (0..255).
    outImage.data[i * 4] = Math.round(Math.max(0, Math.min(1, outData[i])) * 255);
    outImage.data[i * 4 + 1] = Math.round(Math.max(0, Math.min(1, outData[on + i])) * 255);
    outImage.data[i * 4 + 2] = Math.round(Math.max(0, Math.min(1, outData[2 * on + i])) * 255);
    outImage.data[i * 4 + 3] = 255;
  }
  outCtx.putImageData(outImage, 0, 0);
  return outCanvas;
}

/**
 * Amplía una imagen ×2 o ×4 con Real-ESRGAN x4plus, por teselas de
 * 512×512 con solape de 16 px: de cada tesela solo se pega su región
 * central sobre el resultado, para no dejar costuras en los bordes.
 *
 * La escala ×2 es la salida ×4 reducida a la mitad con drawImage (no
 * existe un modelo ×2): se corre el modelo ×4 y el resultado se
 * redimensiona a la mitad.
 *
 * Límite de entrada: lado mayor de 1024 px; si es mayor, lanza un error
 * claro en español. Devuelve un lienzo nuevo.
 */
export async function upscaleImage(
  source: HTMLCanvasElement,
  scale: 2 | 4,
  onTileProgress?: (done: number, total: number) => void,
): Promise<HTMLCanvasElement> {
  const width = source.width;
  const height = source.height;
  if (width <= 0 || height <= 0) {
    throw new Error("No se puede ampliar esta imagen: no tiene un tamaño válido.");
  }
  if (Math.max(width, height) > SUPERRES_MAX_INPUT_SIDE) {
    throw new Error(
      `La super-resolución solo admite imágenes de hasta ${SUPERRES_MAX_INPUT_SIDE} px por el lado mayor (esta es ${width}×${height}). Reduce la resolución primero.`,
    );
  }
  if (scale !== 2 && scale !== 4) {
    throw new Error("La super-resolución solo admite escala ×2 o ×4.");
  }

  const { session, ort } = await ensureSuperres();

  const outW = width * 4;
  const outH = height * 4;
  const result = newCanvas(outW, outH);
  const resultCtx = result.getContext("2d");
  if (!resultCtx) throw new Error("No se pudo crear el lienzo del resultado.");

  // Teselas: paso = 512 - 2×16 = 480 px de región central por tesela.
  // Cada tesela se expande 16 px por cada lado (sin salirse de la
  // imagen) y solo su región central se pega en el resultado.
  const step = SUPERRES_TILE_SIZE - 2 * SUPERRES_TILE_OVERLAP;
  const cols = Math.max(1, Math.ceil(width / step));
  const rows = Math.max(1, Math.ceil(height / step));
  const total = cols * rows;
  let done = 0;

  for (let row = 0; row < rows; row++) {
    for (let col = 0; col < cols; col++) {
      const cx = col * step;
      const cy = row * step;
      const cw = Math.min(step, width - cx);
      const ch = Math.min(step, height - cy);
      const ex0 = Math.max(0, cx - SUPERRES_TILE_OVERLAP);
      const ey0 = Math.max(0, cy - SUPERRES_TILE_OVERLAP);
      const ex1 = Math.min(width, cx + cw + SUPERRES_TILE_OVERLAP);
      const ey1 = Math.min(height, cy + ch + SUPERRES_TILE_OVERLAP);
      const ew = ex1 - ex0;
      const eh = ey1 - ey0;

      const tile = newCanvas(ew, eh);
      const tileCtx = tile.getContext("2d", { willReadFrequently: true });
      if (!tileCtx) throw new Error("No se pudo crear el lienzo para la super-resolución.");
      tileCtx.drawImage(source, ex0, ey0, ew, eh, 0, 0, ew, eh);

      const upscaled = await upscaleTile(session, ort, tile);
      tile.width = 0;
      tile.height = 0;

      // Solo la región central de la tesela (el núcleo sin solape).
      const ox = (cx - ex0) * 4;
      const oy = (cy - ey0) * 4;
      resultCtx.drawImage(
        upscaled,
        ox, oy, cw * 4, ch * 4,
        cx * 4, cy * 4, cw * 4, ch * 4,
      );
      upscaled.width = 0;
      upscaled.height = 0;

      done++;
      onTileProgress?.(done, total);
    }
  }

  if (scale === 2) {
    // ×2 = salida ×4 reducida a la mitad con drawImage.
    const half = newCanvas(width * 2, height * 2);
    const halfCtx = half.getContext("2d");
    if (!halfCtx) throw new Error("No se pudo crear el lienzo del resultado.");
    halfCtx.drawImage(result, 0, 0, outW, outH, 0, 0, width * 2, height * 2);
    result.width = 0;
    result.height = 0;
    return half;
  }
  return result;
}
