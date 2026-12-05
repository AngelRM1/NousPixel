/**
 * Codificador ICO mínimo (formato de icono de Windows, usado como favicon).
 * Un ICO guarda varias imágenes PNG en un solo archivo: cabecera ICO +
 * un directorio por tamaño + los datos PNG concatenados. Sin dependencias.
 * Licencia: código propio de NousPixel.
 */

export interface IcoSize {
  size: number;
  blob: Blob;
}

function u16(n: number): [number, number] {
  return [n & 0xff, (n >> 8) & 0xff];
}

function u32(n: number): [number, number, number, number] {
  return [n & 0xff, (n >> 8) & 0xff, (n >> 16) & 0xff, (n >> 24) & 0xff];
}

/** Empaqueta varios PNG (uno por tamaño) en un único blob .ico. */
export async function encodeICO(sizes: IcoSize[]): Promise<Blob> {
  if (sizes.length === 0) throw new Error("No hay tamaños para el icono.");
  const pngs = await Promise.all(
    sizes.map(async (s) => new Uint8Array(await s.blob.arrayBuffer())),
  );
  const count = sizes.length;
  const headerSize = 6 + count * 16;
  const totalSize = headerSize + pngs.reduce((sum, p) => sum + p.byteLength, 0);
  const out = new Uint8Array(totalSize);
  let o = 0;
  // Cabecera: reservado (0), tipo (1 = icono), nº de imágenes.
  out[o++] = 0; out[o++] = 0;
  out[o++] = 1; out[o++] = 0;
  const [c0, c1] = u16(count);
  out[o++] = c0; out[o++] = c1;
  // Directorio: un registro de 16 bytes por imagen.
  let dataOffset = headerSize;
  sizes.forEach((s, i) => {
    out[o++] = s.size >= 256 ? 0 : s.size; // ancho (0 = 256)
    out[o++] = s.size >= 256 ? 0 : s.size; // alto
    out[o++] = 0; // nº de colores (0 = más de 256)
    out[o++] = 0; // reservado
    const [p0, p1] = u16(1); // planos de color
    out[o++] = p0; out[o++] = p1;
    const [b0, b1] = u16(32); // bits por píxel
    out[o++] = b0; out[o++] = b1;
    const [s0, s1, s2, s3] = u32(pngs[i].byteLength);
    out[o++] = s0; out[o++] = s1; out[o++] = s2; out[o++] = s3;
    const [d0, d1, d2, d3] = u32(dataOffset);
    out[o++] = d0; out[o++] = d1; out[o++] = d2; out[o++] = d3;
    dataOffset += pngs[i].byteLength;
  });
  // Datos PNG concatenados.
  pngs.forEach((p) => {
    out.set(p, o);
    o += p.byteLength;
  });
  return new Blob([out], { type: "image/x-icon" });
}

/** Redimensiona un lienzo a un tamaño dado y lo devuelve como PNG. */
export async function canvasToPngAtSize(
  source: HTMLCanvasElement,
  size: number,
): Promise<Blob> {
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("No se pudo crear el lienzo del icono.");
  ctx.drawImage(source, 0, 0, source.width, source.height, 0, 0, size, size);
  const blob = await new Promise<Blob | null>((resolve) =>
    canvas.toBlob(resolve, "image/png"),
  );
  if (!blob) throw new Error("No se pudo generar el PNG del icono.");
  return blob;
}

/**
 * Tamaños estándar de un favicon ICO, limitados a los que caben en la
 * imagen (una imagen de 32 px no puede dar un icono de 48 px).
 */
export function icoSizesFor(width: number, height: number): number[] {
  const max = Math.max(width, height);
  return [16, 32, 48].filter((s) => s <= max);
}
