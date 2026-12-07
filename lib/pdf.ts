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

export type PdfLayout = "1x1" | "2x2" | "3x3";

const CONTACT_SHEET_PAGE = { width: 595, height: 842 }; // A4 vertical en pt
const CONTACT_SHEET_MARGIN = 36;
const CONTACT_SHEET_GAP = 12;
const CONTACT_SHEET_LABEL_HEIGHT = 14;

/** Trunca el texto con «…» hasta que quepa en el ancho dado (pt). */
function truncateToWidth(
  doc: { getTextWidth: (text: string) => number },
  text: string,
  maxWidth: number,
): string {
  if (doc.getTextWidth(text) <= maxWidth) return text;
  let cut = text;
  while (cut.length > 1 && doc.getTextWidth(cut + "…") > maxWidth) {
    cut = cut.slice(0, -1);
  }
  return cut + "…";
}

/**
 * Hoja de contacto: varias imágenes por página A4 con su nombre de
 * archivo debajo. «1x1» delega en buildPdf (una imagen por página).
 */
export async function buildContactSheet(
  items: ImageItem[],
  layout: PdfLayout,
): Promise<PdfResult> {
  if (layout === "1x1") return buildPdf(items);
  const done = items.filter((i) => i.status === "listo" && i.resultBlob);
  if (done.length === 0) throw new Error("No hay imágenes procesadas para el PDF.");
  const { jsPDF } = await import("jspdf");
  const cols = layout === "2x2" ? 2 : 3;
  const rows = cols;
  const cellW =
    (CONTACT_SHEET_PAGE.width - CONTACT_SHEET_MARGIN * 2 - CONTACT_SHEET_GAP * (cols - 1)) / cols;
  const cellH =
    (CONTACT_SHEET_PAGE.height - CONTACT_SHEET_MARGIN * 2 - CONTACT_SHEET_GAP * (rows - 1)) / rows;
  const imageH = cellH - CONTACT_SHEET_LABEL_HEIGHT;
  const perPage = cols * rows;

  const doc = new jsPDF({ unit: "pt", format: "a4", orientation: "portrait" });
  doc.setFont("helvetica", "normal");
  doc.setFontSize(8);
  let included = 0;
  let skipped = 0;

  for (let idx = 0; idx < done.length; idx++) {
    const item = done[idx];
    const posInPage = idx % perPage;
    if (idx > 0 && posInPage === 0) doc.addPage("a4", "portrait");
    const col = posInPage % cols;
    const row = Math.floor(posInPage / cols);
    const cellX = CONTACT_SHEET_MARGIN + col * (cellW + CONTACT_SHEET_GAP);
    const cellY = CONTACT_SHEET_MARGIN + row * (cellH + CONTACT_SHEET_GAP);
    try {
      const dataUrl = await blobToDataUrl(item.resultBlob!);
      const format = item.resultBlob!.type === "image/png" ? "PNG" : "JPEG";
      const w = item.resultWidth ?? 595;
      const h = item.resultHeight ?? 842;
      // Ajuste «contain» dentro del área de imagen de la celda.
      const scale = Math.min(cellW / w, imageH / h);
      const drawW = Math.max(1, w * scale);
      const drawH = Math.max(1, h * scale);
      const drawX = cellX + (cellW - drawW) / 2;
      const drawY = cellY + (imageH - drawH) / 2;
      doc.addImage(dataUrl, format, drawX, drawY, drawW, drawH);
      const label = truncateToWidth(
        doc,
        item.resultName ?? item.file.name,
        cellW,
      );
      doc.text(label, cellX, cellY + imageH + 10);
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
