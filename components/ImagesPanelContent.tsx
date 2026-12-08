"use client";

import ImageList from "@/components/ImageList";
import UploadArea from "@/components/UploadArea";
import type { ModelStatus } from "@/lib/backgroundRemoval";
import type { HistoryEntry } from "@/lib/history";
import type { PdfLayout } from "@/lib/pdf";
import { type BatchSummary } from "@/lib/limits";
import { formatBytes, type ImageItem, type MetadataSettings } from "@/lib/types";

interface Props {
  items: ImageItem[];
  batchSummary: BatchSummary;
  processing: boolean;
  progress: { done: number; total: number };
  elapsedLabel: string;
  slow: boolean;
  heartbeat: boolean;
  summary: string | null;
  notice: string | null;
  failedItems: ImageItem[];
  readyCount: number;
  memoryReadyBytes: number;
  /** true si quitar fondo está activado: el progreso dice «Quitando fondo…». */
  removeBackground: boolean;
  /** Estado de descarga del modelo de quitar fondo. */
  modelStatus: ModelStatus;
  onAddFiles: (files: File[]) => void;
  onRemoveItem: (id: string) => void;
  /** Id de la imagen que muestra la vista previa (la lista la selecciona). */
  selectedId?: string | null;
  /** Al pulsar una imagen de la lista, se ve en la vista previa. */
  onSelectImage?: (id: string) => void;
  /** Mover una imagen arrastrando (el orden manda en renombrado y ZIP). */
  onReorder: (fromId: string, toId: string) => void;
  /** Pegar una imagen desde el portapapeles (Ctrl+V). */
  onPaste: () => void;
  onStart: () => void;
  /** Vuelve a poner en pendiente lo ya procesado (listo/error/omitido),
      para reprocesar con los ajustes actuales. */
  onResetResults: () => void;
  onSplit: () => void;
  onCancel: () => void;
  onDownload: () => void;
  /** Descargar las procesadas en un PDF (una imagen por página). */
  onDownloadPdf: () => void;
  /** Diseño del PDF: 1x1 = una por página; 2x2 / 3x3 = hoja de contacto. */
  pdfLayout: PdfLayout;
  onPdfLayoutChange: (layout: PdfLayout) => void;
  /** Ajustes de metadatos (insignia y checkbox de alcance en la lista). */
  metadataSettings: MetadataSettings;
  onToggleMetaSelected: (id: string) => void;
  /** Pulso en las tarjetas (v1.8.3): sube al elegir el alcance «Solo
      seleccionadas» de Metadatos; las tarjetas parpadean para mostrar
      que se habilitó un check en cada una. */
  metaPulse?: number;
  /** Abre el visor de metadatos de una imagen. */
  onShowMetadata: (item: ImageItem) => void;
  /** Copia una imagen procesada al portapapeles como PNG. */
  onCopyImage: (item: ImageItem) => void;
  /** Historial de procesados (IndexedDB): entradas, uso y acciones. */
  historyEntries: HistoryEntry[];
  historyUsageBytes: number;
  historyAvailable: boolean;
  onDownloadHistoryEntry: (entry: HistoryEntry) => void;
  onDeleteHistoryEntry: (id: string) => void;
  onClearHistory: () => void;
  onClear: () => void;
  onShowDonations: () => void;
  /** Solo en escritorio: muestra el encabezado con el botón Ocultar. */
  onHide?: () => void;
}

/**
 * Contenido completo del panel de imágenes: subida, lista, progreso y
 * acciones (Iniciar / Descargar / Limpiar). El resumen del lote vive al
 * pie del preview (BatchSummaryCard, en page.tsx). Se usa igual en el
 * panel flotante de escritorio y en la sección «Tus imágenes» del
 * acordeón móvil.
 */
export default function ImagesPanelContent({
  items,
  batchSummary,
  processing,
  progress,
  elapsedLabel,
  slow,
  heartbeat,
  summary,
  notice,
  failedItems,
  readyCount,
  memoryReadyBytes,
  removeBackground,
  modelStatus,
  onAddFiles,
  onRemoveItem,
  selectedId,
  onSelectImage,
  onReorder,
  onPaste,
  onStart,
  onResetResults,
  onSplit,
  onCancel,
  onDownload,
  onDownloadPdf,
  pdfLayout,
  onPdfLayoutChange,
  metadataSettings,
  onToggleMetaSelected,
  metaPulse,
  onShowMetadata,
  onCopyImage,
  historyEntries,
  historyUsageBytes,
  historyAvailable,
  onDownloadHistoryEntry,
  onDeleteHistoryEntry,
  onClearHistory,
  onClear,
  onShowDonations,
  onHide,
}: Props) {
  return (
    <>
      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto p-4">
        {onHide && (
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-lg font-bold text-slate-900">🖼 Imágenes</h2>
            <button
              type="button"
              onClick={onHide}
              className="rounded-lg px-2 py-1 text-sm font-bold text-slate-500 hover:bg-slate-100"
              aria-label="Ocultar panel de imágenes"
              title="Ocultar panel de imágenes"
            >
              ‹ Ocultar
            </button>
          </div>
        )}
        <div className="mt-3">
          <UploadArea onFiles={onAddFiles} disabled={processing} />
          <button
            type="button"
            onClick={onPaste}
            disabled={processing}
            title="Pega una imagen copiada (captura de pantalla o desde otra app)"
            className="mt-2 w-full rounded-xl border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
          >
            📋 Pegar desde el portapapeles (Ctrl+V)
          </button>
          <p className="mt-1 text-center text-[11px] text-slate-500">
            También puedes pulsar Ctrl+V (o ⌘V en Mac) en cualquier parte de la página.
          </p>
        </div>

        {items.length > 0 && (
          <>
            <ImageList items={items} onRemove={onRemoveItem} disabled={processing} onReorder={onReorder} selectedId={selectedId} onSelect={onSelectImage} metadata={metadataSettings} onToggleMetaSelected={onToggleMetaSelected} metaPulse={metaPulse} onShowMetadata={onShowMetadata} onCopy={onCopyImage} />

            {/* Historial de procesados: debajo de la lista, colapsable. */}
            {historyAvailable ? (
              <details className="mt-4 rounded-xl border border-slate-200 bg-slate-50 px-4 py-3">
                <summary className="cursor-pointer text-sm font-bold text-slate-800">
                  🕘 Historial ({historyEntries.length})
                </summary>
                {historyEntries.length === 0 ? (
                  <p className="mt-2 text-xs text-slate-500">
                    Aún no hay procesados guardados: al terminar un lote con al menos una
                    imagen lista, se guarda aquí para re-descargarlo sin reprocesar.
                  </p>
                ) : (
                  <ul className="mt-2 space-y-2">
                    {historyEntries.map((entry) => (
                      <li key={entry.id} className="rounded-lg border border-slate-200 bg-white px-3 py-2">
                        <p className="text-xs font-semibold text-slate-800">
                          {new Date(entry.date).toLocaleString("es-MX", {
                            day: "2-digit",
                            month: "short",
                            year: "numeric",
                            hour: "2-digit",
                            minute: "2-digit",
                          })}{" "}
                          · {entry.count} imagen{entry.count === 1 ? "" : "es"}
                        </p>
                        <p className="text-xs text-slate-600">{entry.summary}</p>
                        <p className="text-xs text-slate-500">{entry.settingsLabel}</p>
                        <div className="mt-1 flex flex-wrap gap-x-3 gap-y-1">
                          <button
                            type="button"
                            onClick={() => onDownloadHistoryEntry(entry)}
                            title="Descargar esta entrada del historial como ZIP"
                            className="text-xs font-semibold text-emerald-700 hover:underline"
                          >
                            ⬇ Descargar ZIP
                          </button>
                          <button
                            type="button"
                            onClick={() => onDeleteHistoryEntry(entry.id)}
                            title="Eliminar esta entrada del historial"
                            className="text-xs font-semibold text-red-700 hover:underline"
                          >
                            Eliminar
                          </button>
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
                <p className="mt-2 text-xs text-slate-500">
                  Historial: {formatBytes(historyUsageBytes)} de 100 MB
                </p>
                {historyEntries.length > 0 && (
                  <button
                    type="button"
                    onClick={onClearHistory}
                    title="Vaciar todo el historial guardado"
                    className="mt-1 text-xs font-semibold text-red-700 hover:underline"
                  >
                    Limpiar historial
                  </button>
                )}
              </details>
            ) : (
              <p className="mt-4 rounded-xl bg-slate-100 px-4 py-3 text-sm text-slate-600">
                El historial no está disponible en este navegador
              </p>
            )}

            {processing && progress.total > 0 && (
              <div className="mt-4 rounded-2xl border border-cyan-200 bg-cyan-50 p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-sm font-semibold text-cyan-800">
                    {removeBackground && modelStatus.state === "downloading" ? (
                      <>⬇ Descargando la IA… {modelStatus.progress} %</>
                    ) : removeBackground ? (
                      <>
                        Quitando fondo… {progress.done} de {progress.total} · ⏱{" "}
                        {elapsedLabel}
                      </>
                    ) : (
                      <>
                        Procesando {progress.done} de {progress.total}… · ⏱{" "}
                        {elapsedLabel}
                      </>
                    )}
                  </p>
                  <button
                    type="button"
                    onClick={onCancel}
                    title="Cancelar el procesado; lo ya procesado se conserva"
                    className="rounded-lg bg-red-600 px-3 py-1.5 text-sm font-bold text-white hover:bg-red-700"
                  >
                    ✕ Cancelar
                  </button>
                </div>
                {removeBackground && modelStatus.state === "downloading" ? (
                  <>
                    <div className="mt-2 h-3 overflow-hidden rounded-full bg-cyan-100">
                      <div
                        className="h-full rounded-full bg-cyan-600 transition-all"
                        style={{ width: `${modelStatus.progress}%` }}
                      />
                    </div>
                    <p className="mt-2 text-xs text-cyan-700">
                      El modelo de quitar fondo aún se está descargando (solo pasa la
                      primera vez). El procesado empezará en cuanto esté listo; no
                      cierres la pestaña.
                    </p>
                  </>
                ) : (
                  <div className="mt-2 h-3 overflow-hidden rounded-full bg-cyan-100">
                    <div
                      className="h-full rounded-full bg-cyan-600 transition-all"
                      style={{ width: `${(progress.done / progress.total) * 100}%` }}
                    />
                  </div>
                )}
                <p className="mt-2 text-xs text-cyan-700">
                  En memoria para el ZIP: {formatBytes(memoryReadyBytes)} ({readyCount}{" "}
                  resultado
                  {readyCount === 1 ? "" : "s"} listo{readyCount === 1 ? "" : "s"}). Las
                  vistas previas se conservan para el comparador; al pulsar «Limpiar» se
                  libera todo.
                </p>
                {slow && (
                  <p
                    className="mt-3 rounded-lg bg-amber-50 px-3 py-2 text-sm font-medium text-amber-800"
                    role="alert"
                  >
                    <span className="block font-bold">
                      ⏳ Sigue trabajando, no cierres la pestaña…
                    </span>
                    <span className="mt-1 block">
                      Tarda más de lo normal, probablemente por imágenes grandes o muchas
                      imágenes. Puedes esperar o cancelar: lo ya procesado se conserva y se
                      puede descargar.
                    </span>
                  </p>
                )}
                {heartbeat && !slow && (
                  <p
                    className="mt-3 rounded-lg bg-cyan-100 px-3 py-2 text-sm font-medium text-cyan-800"
                    role="status"
                  >
                    💓 Aún procesando… sin progreso visible en los últimos segundos, pero el
                    proceso sigue en marcha. No cierres la pestaña.
                  </p>
                )}
              </div>
            )}

            {summary && (
              <p
                className="mt-4 rounded-xl bg-slate-100 px-4 py-3 text-sm font-medium text-slate-800"
                role="status"
              >
                Resumen: {summary}
              </p>
            )}

            {failedItems.length > 0 && (
              <details className="mt-3 rounded-xl border border-red-200 bg-red-50 px-4 py-3">
                <summary className="cursor-pointer text-sm font-bold text-red-800">
                  Ver motivos de las {failedItems.length} con error
                </summary>
                <ul className="mt-2 list-disc pl-5 text-xs text-red-700">
                  {failedItems.map((i) => (
                    <li key={i.id}>
                      <span className="font-semibold">{i.file.name}:</span> {i.error}
                    </li>
                  ))}
                </ul>
              </details>
            )}

            {notice && (
              <p
                className={`mt-4 rounded-xl px-4 py-3 text-sm font-medium ${
                  notice.startsWith("⚠️")
                    ? "bg-amber-50 text-amber-800"
                    : "bg-emerald-50 text-emerald-800"
                }`}
                role="status"
              >
                {notice}
              </p>
            )}
          </>
        )}
      </div>

      {/* Acciones siempre visibles al pie del panel izquierdo */}
      <div className="shrink-0 border-t border-slate-200 bg-white/90 p-4">
        <button
          type="button"
          onClick={onStart}
          disabled={processing || batchSummary.candidates.length === 0 || batchSummary.blocked}
          title={
            batchSummary.blocked
              ? "Límite excedido: quita imágenes o usa «Procesar solo las primeras que caben»"
              : "Procesar las imágenes con los ajustes actuales"
          }
          className="w-full rounded-xl bg-cyan-600 px-6 py-3 text-base font-bold text-white shadow hover:bg-cyan-700 disabled:cursor-not-allowed disabled:opacity-50"
        >
          {processing
            ? removeBackground
              ? "Quitando fondo…"
              : "Procesando…"
            : "▶ Iniciar"}
        </button>
        {/* Sin pendientes pero con resultados: cambiar ajustes ya no deja
            Iniciar deshabilitado sin salida. Este botón vuelve a poner
            las imágenes en pendiente para reprocesarlas con los ajustes
            actuales (los resultados anteriores se descartan). */}
        {!processing && batchSummary.candidates.length === 0 && readyCount > 0 && (
          <>
            <button
              type="button"
              onClick={onResetResults}
              title="Volver a poner las imágenes en pendiente para procesarlas con los ajustes actuales"
              className="mt-2 w-full rounded-xl border-2 border-cyan-600 bg-white px-6 py-2.5 text-sm font-bold text-cyan-700 shadow-sm hover:bg-cyan-50"
            >
              ↻ Volver a procesar con los ajustes actuales
            </button>
            <p className="mt-1 text-center text-[11px] text-slate-500">
              Ya procesaste estas imágenes con otros ajustes. Al volver a procesar, los
              resultados anteriores se descartan.
            </p>
          </>
        )}
        {/* Acciones en vertical: cada botón ocupa todo el ancho de la
            sección, para que ninguno quede cortado (antes «Limpiar» no
            cabía en la fila con Descargar y Descargar PDF). */}
        <div className="mt-2 flex flex-col gap-2">
          <button
            type="button"
            onClick={onDownload}
            disabled={processing || readyCount === 0}
            title="Descargar las imágenes procesadas (una directa, varias en ZIP)"
            className="w-full rounded-xl bg-emerald-600 px-6 py-2.5 text-sm font-bold text-white shadow hover:bg-emerald-700 disabled:cursor-not-allowed disabled:opacity-50"
          >
            ⬇ Descargar {items.length > 1 ? "ZIP" : "imagen"}
            {readyCount > 0 ? ` (${readyCount})` : ""}
          </button>
          <div className="flex gap-2">
            <select
              value={pdfLayout}
              onChange={(e) => onPdfLayoutChange(e.target.value as PdfLayout)}
              disabled={processing || readyCount === 0}
              title="Diseño del PDF: una imagen por página, o varias por página en hoja de contacto A4"
              aria-label="Diseño del PDF"
              className="w-28 shrink-0 rounded-xl border-2 border-emerald-600 bg-white px-2 py-2.5 text-sm font-bold text-emerald-700 disabled:cursor-not-allowed disabled:opacity-50"
            >
              <option value="1x1">1 × 1</option>
              <option value="2x2">2 × 2</option>
              <option value="3x3">3 × 3</option>
            </select>
            <button
              type="button"
              onClick={onDownloadPdf}
              disabled={processing || readyCount === 0}
              title={
                pdfLayout === "1x1"
                  ? "Un PDF con las imágenes procesadas, una por página"
                  : `Un PDF con las imágenes procesadas en hoja de contacto ${pdfLayout} por página A4`
              }
              className="min-w-0 flex-1 rounded-xl border-2 border-emerald-600 bg-white px-6 py-2.5 text-sm font-bold text-emerald-700 shadow-sm hover:bg-emerald-50 disabled:cursor-not-allowed disabled:opacity-50"
            >
              📄 Descargar PDF
              {readyCount > 0 ? ` (${readyCount})` : ""}
            </button>
          </div>
          <button
            type="button"
            onClick={onClear}
            disabled={processing}
            title="Quitar todas las imágenes y empezar de cero"
            className="w-full rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
          >
            Limpiar
          </button>
        </div>
        <p className="mt-2 text-center text-[11px] text-slate-500">
          Con 1 imagen se descarga el archivo directo; con varias, un ZIP con todas las
          procesadas. El PDF lleva una imagen por página con 1 × 1, o varias por página
          A4 con 2 × 2 y 3 × 3.
        </p>
        <div className="mt-3 flex items-center justify-between gap-2 border-t border-slate-100 pt-3">
          <button
            type="button"
            onClick={onShowDonations}
            title="Apoyar NousPixel con una donación voluntaria"
            className="text-sm font-bold text-amber-600 hover:underline"
          >
            💛 Apoyar NousPixel
          </button>
          <span className="text-[10px] text-slate-400">Next.js + Canvas + JSZip + jsPDF</span>
        </div>
      </div>
    </>
  );
}
