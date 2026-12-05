import type { ImageItem } from "./types";

/**
 * Exportar las imágenes procesadas a un PDF (una imagen por página,
 * página del tamaño de la imagen). jsPDF se importa de forma dinámica
 * para no engordar la carga inicial: solo se descarga al pulsar
 * «Descargar PDF».
 */

async function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = () => reject(new Error("No se pudo leer la imagen para el PDF."));
    reader.readAsDataURL(blob);
  });
}

export interface PdfResult {
  blob: Blob;
  /** Imágenes incluidas. */
  included: number;
  /** Imágenes que no se pudieron añadir (se saltaron). */
  skipped: number;
}

export async function buildPdf(items: ImageItem[]): Promise<PdfResult> {
  const done = items.filter((i) => i.status === "listo" && i.resultBlob);
  if (done.length === 0) throw new Error("No hay imágenes procesadas para el PDF.");
  const { jsPDF } = await import("jspdf");
  const first = done[0];
  const doc = new jsPDF({
    unit: "pt",
    format: [first.resultWidth ?? 595, first.resultHeight ?? 842],
    orientation:
      (first.resultWidth ?? 595) >= (first.resultHeight ?? 842) ? "landscape" : "portrait",
  });
  let included = 0;
  let skipped = 0;
  for (let idx = 0; idx < done.length; idx++) {
    const item = done[idx];
    const w = item.resultWidth ?? 595;
    const h = item.resultHeight ?? 842;
    try {
      const dataUrl = await blobToDataUrl(item.resultBlob!);
      const format = item.resultBlob!.type === "image/png" ? "PNG" : "JPEG";
      if (idx > 0) {
        doc.addPage([w, h], w >= h ? "landscape" : "portrait");
      }
      doc.addImage(dataUrl, format, 0, 0, w, h);
      included++;
    } catch {
      skipped++;
    }
  }
  if (included === 0) {
    throw new Error("No se pudo añadir ninguna imagen al PDF.");
  }
  return { blob: doc.output("blob"), included, skipped };
}
