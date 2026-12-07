"use client";

import { formatEstimatedTime, type BatchSummary } from "@/lib/limits";
import { formatBytes } from "@/lib/types";

interface Props {
  batchSummary: BatchSummary;
  /** Procesar solo las primeras imágenes que caben en los límites. */
  onSplit: () => void;
}

/**
 * Resumen del lote: cálculo previo con semáforo (verde/ámbar/rojo),
 * imágenes, tamaño, megapíxeles, memoria estimada, tiempo estimado y
 * límites. Vive al pie del preview (escritorio y móvil), no en el panel
 * de imágenes, para que la lista de imágenes quede despejada.
 */
export default function BatchSummaryCard({ batchSummary, onSplit }: Props) {
  return (
    <div
      className={`mt-4 rounded-2xl border p-4 ${
        batchSummary.semaphore === "rojo"
          ? "border-red-300 bg-red-50"
          : batchSummary.semaphore === "ambar"
            ? "border-amber-300 bg-amber-50"
            : "border-emerald-300 bg-emerald-50"
      }`}
      role="status"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm font-bold text-slate-800">📋 Resumen del lote</p>
        <span
          className={`rounded-full px-3 py-1 text-xs font-bold text-white ${
            batchSummary.semaphore === "rojo"
              ? "bg-red-600"
              : batchSummary.semaphore === "ambar"
                ? "bg-amber-600"
                : "bg-emerald-600"
          }`}
        >
          {batchSummary.semaphore === "rojo"
            ? "🔴 Límite excedido"
            : batchSummary.semaphore === "ambar"
              ? "🟡 Lote pesado"
              : "🟢 Listo, lote ligero"}
        </span>
      </div>

      <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-2 text-sm text-slate-700">
        <div>
          <dt className="font-semibold">Imágenes</dt>
          <dd>
            {batchSummary.count} cargadas · {batchSummary.candidates.length} válidas
            para procesar
          </dd>
        </div>
        <div>
          <dt className="font-semibold">Tamaño total</dt>
          <dd>{formatBytes(batchSummary.totalBytes)}</dd>
        </div>
        <div>
          <dt className="font-semibold">Megapíxeles totales</dt>
          <dd>{batchSummary.totalMegapixels.toFixed(1)} MP</dd>
        </div>
        <div>
          <dt className="font-semibold">Memoria est. de decodificación</dt>
          <dd>{formatBytes(batchSummary.totalDecodeBytes)}</dd>
        </div>
        <div>
          <dt className="font-semibold">Tiempo estimado</dt>
          <dd>{formatEstimatedTime(batchSummary.estimatedSeconds)}</dd>
        </div>
        <div>
          <dt className="font-semibold">Límites</dt>
          <dd>30 img · 25 MB/img · 200 MB · 200 MP · 100 MP/img</dd>
        </div>
      </dl>
      <p className="mt-2 text-xs text-slate-500">
        Estimación: la memoria es ancho × alto × 4 bytes por imagen (Canvas usa
        además un búfer de salida del mismo tamaño); el tiempo es ~0,5 s por
        megapíxel en escritorio y varía según el dispositivo, el navegador y los
        ajustes.
      </p>

      {batchSummary.semaphore === "ambar" && (
        <p className="mt-3 rounded-lg bg-amber-100 px-3 py-2 text-sm font-medium text-amber-800">
          Este lote puede tardar: si quieres que vaya más rápido, baja la
          resolución de salida o divídelo en dos lotes. Puedes iniciar igualmente.
        </p>
      )}
      {batchSummary.semaphore === "rojo" && (
        <div className="mt-3" role="alert">
          <p className="text-sm font-bold text-red-800">
            Iniciar está bloqueado hasta quitar imágenes o dividir el lote:
          </p>
          <ul className="mt-1 list-disc pl-5 text-sm text-red-800">
            {batchSummary.hardIssues.map((issue) => (
              <li key={issue}>{issue}</li>
            ))}
          </ul>
          <button
            type="button"
            onClick={onSplit}
            title="Procesar solo las imágenes que caben en los límites del lote"
            className="mt-3 rounded-xl bg-red-600 px-4 py-2 text-sm font-bold text-white hover:bg-red-700"
          >
            Procesar solo las primeras que caben ({batchSummary.fit.length} de{" "}
            {batchSummary.candidates.length})
          </button>
        </div>
      )}
      {batchSummary.individualOmitted.length > 0 && (
        <div className="mt-3">
          <p className="text-sm font-bold text-amber-800">
            Se omitirán {batchSummary.individualOmitted.length} por superar el
            límite por imagen (el resto sigue):
          </p>
          <ul className="mt-1 list-disc pl-5 text-sm text-amber-800">
            {batchSummary.individualOmitted.map(({ item, reasons }) => (
              <li key={item.id}>
                «{item.file.name}»: {reasons.join("; ")}.
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
