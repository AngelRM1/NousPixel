"use client";

import RenamePanel from "@/components/RenamePanel";
import SettingsPanel from "@/components/SettingsPanel";
import type { ModelStatus } from "@/lib/backgroundRemoval";
import type { EraseEngine, EraseStatus } from "@/lib/objectRemoval";
import type { CustomPreset } from "@/lib/presets";
import type { SuperresStatus } from "@/lib/superres";
import type { EditorSettings, ImageItem } from "@/lib/types";

interface Props {
  items: ImageItem[];
  settings: EditorSettings;
  onSettingsChange: (settings: EditorSettings) => void;
  processing: boolean;
  modelStatus: ModelStatus;
  renameInfo: { names: string[]; error?: string };
  /** Quitar elementos (borrador): lo lleva page.tsx, se reenvía tal cual. */
  erase?: {
    active: boolean;
    onActiveChange: (active: boolean) => void;
    engine: EraseEngine;
    onEngineChange: (engine: EraseEngine) => void;
    brushSize: number;
    onBrushSizeChange: (size: number) => void;
    mode: "add" | "erase";
    onModeChange: (mode: "add" | "erase") => void;
    hasMask: boolean;
    hasEdit: boolean;
    canUndo: boolean;
    busy: boolean;
    lamaAvailable: boolean;
    lamaUnavailableReason?: string;
    status: EraseStatus;
    onApply: () => void;
    onClearMask: () => void;
    onUndo: () => void;
    onResetOriginal: () => void;
  };
  /** Presets propios (los lleva page.tsx; se reenvían tal cual). */
  customPresets?: CustomPreset[];
  onSaveCustomPreset?: (name: string) => void;
  onApplyCustomPreset?: (preset: CustomPreset) => void;
  onDeleteCustomPreset?: (id: string) => void;
  /** Logo de la marca de agua (modo Logo). */
  watermarkLogo?: { url: string; name: string } | null;
  onWatermarkLogoChange?: (file: File | null) => void;
  /** Imágenes marcadas para el alcance «Solo seleccionadas» de Metadatos. */
  scopeSelectedCount?: number;
  /** Dispara el pulso de las tarjetas al pulsar «Solo seleccionadas», aunque ya estuviera seleccionado (v1.8.5). */
  onMetaScopePulse?: () => void;
  /** Pincel de desenfoque (lo lleva page.tsx; se reenvía tal cual). */
  blur?: {
    /** v1.8.3: sin esta casilla, la sección no aplica nada. */
    enabled: boolean;
    onEnabledChange: (enabled: boolean) => void;
    active: boolean;
    onActiveChange: (open: boolean) => void;
    mode: "add" | "erase";
    onModeChange: (mode: "add" | "erase") => void;
    brushSize: number;
    onBrushSizeChange: (size: number) => void;
    radius: number;
    onRadiusChange: (radius: number) => void;
    busy: boolean;
    hasMask: boolean;
    onApply: () => void;
    onClearMask: () => void;
  };
  /** Super-resolución IA (la lleva page.tsx; se reenvía tal cual). */
  superres?: {
    enabled: boolean;
    onEnabledChange: (enabled: boolean) => void;
    scale: 2 | 4;
    onScaleChange: (scale: 2 | 4) => void;
    status: SuperresStatus;
    busy: boolean;
    onApply: () => void;
    available: boolean;
    unavailableReason?: string;
    onRetry?: () => void;
  };
  /** Solo en escritorio: muestra el encabezado con el botón Ocultar. */
  onHide?: () => void;
}

/**
 * Contenido completo del panel de ajustes: SettingsPanel, estado del
 * modelo de quitar fondo, RenamePanel y notas. Se usa igual en el panel
 * flotante de escritorio y en la sección «Configuración» del acordeón móvil.
 */
export default function SettingsPanelContent({
  items,
  settings,
  onSettingsChange,
  processing,
  modelStatus,
  renameInfo,
  erase,
  customPresets,
  onSaveCustomPreset,
  onApplyCustomPreset,
  onDeleteCustomPreset,
  watermarkLogo,
  onWatermarkLogoChange,
  scopeSelectedCount,
  onMetaScopePulse,
  blur,
  superres,
  onHide,
}: Props) {
  return (
      <div className="flex min-h-0 flex-1 flex-col overflow-x-hidden overflow-y-auto p-3 [scrollbar-width:thin] [&::-webkit-scrollbar]:w-2">
        {onHide && (
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-lg font-bold text-slate-900">⚙️ Ajustes</h2>
            <button
              type="button"
              onClick={onHide}
              className="rounded-lg px-2 py-1 text-sm font-bold text-slate-500 hover:bg-slate-100"
              aria-label="Ocultar panel de ajustes"
              title="Ocultar panel de ajustes"
            >
              Ocultar ›
            </button>
          </div>
        )}
        {items.length === 0 ? (
          <p className="mt-3 text-sm text-slate-500">
            Carga imágenes para ajustar el formato, la resolución, la compresión, quitar
            el fondo, quitar elementos, recortar (también libre, arrastrando sobre la vista
            previa), rotar y enderezar, aplicar filtros, renombrar por lote, encajar en
            cuadrado, poner marco y añadir marca de agua. También puedes pegar imágenes
            con Ctrl+V y descargar los resultados en ZIP o en PDF.
          </p>
        ) : (
          <>
            <div className="mt-3">
              <SettingsPanel
                settings={settings}
                onChange={onSettingsChange}
                disabled={processing}
                processing={processing}
                modelStatus={modelStatus}
                erase={erase}
                hasFreeCrop={items.some((i) => i.freeCrop)}
                customPresets={customPresets}
                onSaveCustomPreset={onSaveCustomPreset}
                onApplyCustomPreset={onApplyCustomPreset}
                onDeleteCustomPreset={onDeleteCustomPreset}
                watermarkLogo={watermarkLogo}
                onWatermarkLogoChange={onWatermarkLogoChange}
                scopeSelectedCount={scopeSelectedCount}
                onMetaScopePulse={onMetaScopePulse}
                blur={blur}
                superres={superres}
              />
            </div>

            <RenamePanel
              settings={settings}
              onChange={onSettingsChange}
              disabled={processing}
              previewNames={renameInfo.names}
              previewError={renameInfo.error}
            />

            <div className="mt-4 border-t border-slate-200 pt-3 text-[11px] leading-relaxed text-slate-400">
              <p className="mt-1">
                Quitar fondo: modelo ISNet general-use int8 (ORMBG, Apache-2.0, de Qin et
                al. 2022) · ONNX Runtime Web (MIT). Sin @imgly/background-removal ni RMBG
                de BRIA.
              </p>
              <p className="mt-1">
                Quitar elementos: OpenCV.js 4.10.0 (Apache-2.0) · LaMa big-lama int4/int8
                (Apache-2.0).
              </p>
            </div>
          </>
        )}
      </div>
  );
}
