"use client";

import { useEffect, useRef, useState } from "react";
import { formatBytes, savedPercent, type ImageItem, type MetadataSettings } from "@/lib/types";

interface Props {
  items: ImageItem[];
  onRemove: (id: string) => void;
  disabled?: boolean;
  /** Id de la imagen que muestra la vista previa (la tira de miniaturas
      del preview se quitó: la selección vive aquí, en la lista). */
  selectedId?: string | null;
  /** Al pulsar una fila, esa imagen pasa a verse en la vista previa. */
  onSelect?: (id: string) => void;
  /** Reordenar arrastrando: mueve fromId justo antes de toId. El orden
      manda en el renombrado y en el ZIP. */
  onReorder?: (fromId: string, toId: string) => void;
  /** Ajustes de metadatos (para la insignia y el checkbox de alcance). */
  metadata?: MetadataSettings;
  /** Alterna si la imagen entra en el alcance «Solo seleccionadas». */
  onToggleMetaSelected?: (id: string) => void;
  /** Pulso en las tarjetas (v1.8.3): sube al elegir el alcance «Solo
      seleccionadas» de Metadatos; las tarjetas parpadean para mostrar
      que se habilitó un check en cada una. */
  metaPulse?: number;
  /** Abre el visor de metadatos de la imagen (bajo demanda). */
  onShowMetadata?: (item: ImageItem) => void;
  /** Copia la imagen procesada al portapapeles como PNG. */
  onCopy?: (item: ImageItem) => void;
}

const STATUS_LABEL: Record<ImageItem["status"], string> = {
  pendiente: "Pendiente",
  procesando: "Procesando…",
  listo: "Lista ✓",
  error: "Error",
  omitido: "Omitida",
};

/** Comparador antes/después: deslizador que recorta la imagen procesada sobre la original. */
function CompareView({ item }: { item: ImageItem }) {
  const [pos, setPos] = useState(50);
  if (!item.resultUrl) return null;
  return (
    <div className="mt-2">
      <div className="relative h-40 w-full overflow-hidden rounded-lg checkerboard select-none">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={item.previewUrl}
          alt={`Original de ${item.file.name}`}
          className="absolute inset-0 h-full w-full object-contain"
        />
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={item.resultUrl}
          alt={`Procesada de ${item.file.name}`}
          className="absolute inset-0 h-full w-full object-contain"
          style={{ clipPath: `inset(0 ${100 - pos}% 0 0)` }}
        />
        <div
          className="absolute top-0 bottom-0 w-0.5 bg-cyan-600"
          style={{ left: `${pos}%` }}
          aria-hidden
        />
        <span className="absolute left-1 top-1 rounded bg-black/60 px-1.5 py-0.5 text-[10px] font-bold text-white">
          Antes
        </span>
        <span className="absolute right-1 top-1 rounded bg-cyan-600 px-1.5 py-0.5 text-[10px] font-bold text-white">
          Después
        </span>
      </div>
      <label className="mt-1 block text-xs text-slate-500">
        Desliza para comparar:
        <input
          type="range"
          min={0}
          max={100}
          value={pos}
          onChange={(e) => setPos(Number(e.target.value))}
          className="w-full accent-cyan-600"
          aria-label="Comparar antes y después"
        />
      </label>
    </div>
  );
}

export default function ImageList({ items, onRemove, disabled, onReorder, selectedId, onSelect, metadata, onToggleMetaSelected, metaPulse, onShowMetadata, onCopy }: Props) {
  const [compareId, setCompareId] = useState<string | null>(null);
  const [dragId, setDragId] = useState<string | null>(null);
  const [dragOverId, setDragOverId] = useState<string | null>(null);
  // v1.8.3: al elegir el alcance «Solo seleccionadas» de Metadatos, las
  // tarjetas parpadean unos segundos para mostrar que se habilitó un
  // check en cada una.
  //
  // v1.8.8: el pulso se anima con la Web Animations API (element.animate)
  // directamente sobre cada tarjeta, en vez de con la clase CSS
  // np-meta-pulse. Causa raíz del fallo de v1.8.7 (verificado en código):
  // el reinicio quitaba la clase con setPulsing(false) y la volvía a poner
  // tras un doble requestAnimationFrame, pero nada garantiza que React
  // confirme el render sin la clase antes de que los rAF disparen: los
  // callbacks de rAF corren antes del pintado y el commit de React no está
  // sincronizado con ellos, así que falso→verdadero podía agruparse en un
  // solo commit, la clase nunca salía del DOM y la animación CSS finita
  // (0.9s ease-in-out 3) no se reiniciaba — el pulso moría en el horario
  // del primer clic, tal como midió la revisión de v1.8.7. El doble
  // incremento (onClick del <label> + onClick del <input>) lo agravaba: la
  // limpieza de la segunda corrida del efecto cancelaba el raf1 de la
  // primera antes de disparar. Con animate() no existe esa secuencia: cada
  // llamada crea y arranca una animación nueva de forma síncrona sobre el
  // nodo ya montado, sin depender de commits, pintados ni rAF, y la
  // limpieza cancela explícitamente la anterior. Un re-disparo dentro de
  // la ventana cancela el pulso en curso y arranca otro de 2,7 s.
  // Los fotogramas copian el @keyframes np-meta-pulse que había en
  // globals.css (anillo violeta de 6 px, rgba(139, 92, 246, 0.6)).
  const cardRefs = useRef(new Map<string, HTMLLIElement>());
  useEffect(() => {
    // Al salir de «seleccionadas» la limpieza de la corrida anterior ya
    // canceló las animaciones en curso; aquí solo se evita arrancar otras.
    if (!metaPulse || metadata?.scope !== "seleccionadas") return;
    const anims: Animation[] = [];
    cardRefs.current.forEach((el) => {
      const anim = el.animate(
        [
          { boxShadow: "0 0 0 0 rgba(139, 92, 246, 0)", offset: 0 },
          { boxShadow: "0 0 0 6px rgba(139, 92, 246, 0.6)", offset: 0.5 },
          { boxShadow: "0 0 0 0 rgba(139, 92, 246, 0)", offset: 1 },
        ],
        { duration: 900, easing: "ease-in-out", iterations: 3 },
      );
      anims.push(anim);
    });
    return () => {
      anims.forEach((a) => a.cancel());
    };
    // items.length: una tarjeta que se añade en mitad de un pulso también
    // recibe la animación (la corrida se reinicia para todas, sin efecto
    // visible distinto). Los cambios de estado durante el procesado no
    // tocan la longitud, así que no hay re-disparos espurios en un lote.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [metaPulse, metadata?.scope, items.length]);
  if (items.length === 0) return null;
  return (
    <section className="mt-4">
      <ul className="space-y-3">
        {items.map((item) => {
          const pct =
            item.status === "listo" && item.resultSize !== undefined
              ? savedPercent(item.file.size, item.resultSize)
              : null;
          const showCompare = compareId === item.id && item.status === "listo";
          // Insignia de metadatos: solo si la imagen entra en el alcance.
          const inMetaScope =
            !metadata || metadata.scope === "todas" || item.metaSelected === true;
          let metaBadge: string | null = null;
          if (metadata && inMetaScope) {
            if (metadata.mode === "todos") {
              metaBadge = "Sin metadatos";
            } else {
              const names: string[] = [];
              if (metadata.fields.gps) names.push("GPS");
              if (metadata.fields.camera) names.push("Cámara");
              if (metadata.fields.date) names.push("Fecha");
              if (metadata.fields.other) names.push("Otros");
              metaBadge = names.length > 0 ? `Sin ${names.join(", ")}` : "Metadatos intactos";
            }
          }
          return (
            <li
              key={item.id}
              ref={(el) => {
                if (el) cardRefs.current.set(item.id, el);
                else cardRefs.current.delete(item.id);
              }}
              draggable={!disabled && !!onReorder}
              onClick={() => onSelect?.(item.id)}
              title={`Ver ${item.file.name} en la vista previa`}
              onDragStart={(e) => {
                e.dataTransfer.setData("text/plain", item.id);
                e.dataTransfer.effectAllowed = "move";
                setDragId(item.id);
              }}
              onDragEnd={() => {
                setDragId(null);
                setDragOverId(null);
              }}
              onDragOver={(e) => {
                if (!dragId || dragId === item.id) return;
                e.preventDefault();
                e.dataTransfer.dropEffect = "move";
                setDragOverId(item.id);
              }}
              onDragLeave={() => {
                if (dragOverId === item.id) setDragOverId(null);
              }}
              onDrop={(e) => {
                e.preventDefault();
                const fromId = e.dataTransfer.getData("text/plain") || dragId;
                setDragId(null);
                setDragOverId(null);
                if (fromId && fromId !== item.id) onReorder?.(fromId, item.id);
              }}
              className={`cursor-pointer rounded-2xl border bg-white p-3 shadow-sm ${
                dragOverId === item.id || item.id === selectedId
                  ? "border-cyan-600 ring-2 ring-cyan-300"
                  : "border-slate-200"
              } ${dragId === item.id ? "opacity-50" : ""}`}
            >
              <div className="flex gap-4">
                {items.length > 1 && (
                  <span
                    className="shrink-0 cursor-grab touch-none self-center text-lg text-slate-400 select-none"
                    title="Arrastra para reordenar"
                    aria-hidden
                  >
                    ⠿
                  </span>
                )}
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={item.previewUrl}
                  alt={item.file.name}
                  className="h-20 w-20 shrink-0 rounded-lg object-cover checkerboard"
                />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-semibold text-slate-800">{item.file.name}</p>
                  <p className="text-xs text-slate-500">
                    Original: {item.width > 0 ? `${item.width} × ${item.height} px` : "sin dimensiones"} ·{" "}
                    {formatBytes(item.file.size)}
                  </p>
                  {item.status === "listo" && item.resultSize !== undefined && (
                    <p className="mt-1 text-xs font-medium text-emerald-700">
                      Resultado: {item.resultName} · {item.resultWidth} × {item.resultHeight} px ·{" "}
                      {formatBytes(item.resultSize)} ·{" "}
                      {pct !== null && pct >= 0
                        ? `${pct} % más ligera`
                        : `${Math.abs(pct ?? 0)} % más pesada`}
                    </p>
                  )}
                  {(item.status === "error" || item.status === "omitido") && item.error && (
                    <p className="mt-1 text-xs font-medium text-red-700">
                      {item.status === "omitido" ? "Omitida: " : "Error: "}
                      {item.error}
                    </p>
                  )}
                  {item.status === "procesando" && (
                    <p className="mt-1 text-xs font-medium text-cyan-700">Procesando…</p>
                  )}
                  <p className="mt-1 text-xs text-slate-400">{STATUS_LABEL[item.status]}</p>
                  {metaBadge && (
                    <p className="mt-1">
                      <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-semibold whitespace-nowrap text-slate-600">
                        🏷️ {metaBadge}
                      </span>
                    </p>
                  )}
                  <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1">
                    {metadata?.scope === "seleccionadas" && (
                      <label
                        className="flex cursor-pointer items-center gap-1 text-xs font-semibold text-slate-700"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <input
                          type="checkbox"
                          checked={!!item.metaSelected}
                          onChange={() => onToggleMetaSelected?.(item.id)}
                          title="Incluir esta imagen en la limpieza de metadatos"
                          aria-label={`Incluir ${item.file.name} en la limpieza de metadatos`}
                          className="accent-cyan-600"
                        />
                        En limpieza
                      </label>
                    )}
                    <button
                      type="button"
                      onClick={() => onShowMetadata?.(item)}
                      title="Ver los metadatos de esta imagen (fecha, cámara, GPS si los tiene)"
                      className="text-xs font-semibold text-slate-700 hover:underline"
                    >
                      🏷️ Metadatos
                    </button>
                    {item.status === "listo" && item.resultBlob && (
                      <button
                        type="button"
                        onClick={() => onCopy?.(item)}
                        title="Copiar la imagen procesada al portapapeles como PNG"
                        className="text-xs font-semibold text-cyan-700 hover:underline"
                      >
                        📋 Copiar
                      </button>
                    )}
                    {item.status === "listo" && item.resultUrl && (
                      <button
                        type="button"
                        onClick={() => setCompareId(showCompare ? null : item.id)}
                        title={showCompare ? "Ocultar la comparación antes / después" : "Comparar la original con la procesada"}
                        className="text-xs font-semibold text-cyan-700 hover:underline"
                      >
                        {showCompare ? "Ocultar comparación" : "Comparar antes / después"}
                      </button>
                    )}
                    {item.status === "listo" && item.resultUrl && item.resultName && (
                      <a
                        href={item.resultUrl}
                        download={item.resultName}
                        title={`Descargar ${item.resultName}`}
                        className="text-xs font-semibold text-emerald-700 hover:underline"
                      >
                        ⬇ Descargar esta imagen
                      </a>
                    )}
                  </div>
                </div>
                <button
                  type="button"
                  disabled={disabled}
                  onClick={() => onRemove(item.id)}
                  className="self-start rounded-lg px-2 py-1 text-sm text-red-600 hover:bg-red-50 disabled:opacity-50"
                  aria-label={`Quitar ${item.file.name}`}
                  title={`Quitar ${item.file.name} del lote`}
                >
                  ✕
                </button>
              </div>
              {showCompare && <CompareView item={item} />}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
