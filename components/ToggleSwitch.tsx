"use client";

import { useId } from "react";

interface ToggleSwitchProps {
  /** Estado activado. */
  checked: boolean;
  /** Se avisa al cambiar (clic o teclado). */
  onChange: (checked: boolean) => void;
  /** Deshabilitado (p. ej. mientras corre el lote). */
  disabled?: boolean;
  /** Nombre accesible (se anuncia como interruptor). */
  label: string;
  /** Texto del title (tooltip). Por defecto, el label. */
  title?: string;
}

/**
 * Interruptor en píldora con borde en degradado azul→violeta (diseño del
 * usuario, v1.8.3): la píldora lleva el borde en degradado y el interior
 * blanco; activado, la perilla va a la derecha con su propio anillo en
 * degradado y una palomita ✓ también en degradado; desactivado, la
 * perilla va a la izquierda, el borde es gris y no hay palomita.
 *
 * v1.8.4: tamaño reducido a ~20 px de alto (h-5 w-9, perilla 16 px) para
 * que el interruptor y su texto quepan en una sola línea junto a la
 * etiqueta de la sección.
 *
 * Sustituye a los checks que habilitan secciones (desenfoque,
 * súper-resolución, quitar fondo, marca de agua, marco, encajar en
 * cuadrado, renombrar por lote). Los checks de opciones dentro de una
 * sección (grises, sepia, volteos, campos de metadatos, rejilla, peso
 * objetivo…) siguen siendo checks nativos.
 */
export default function ToggleSwitch({ checked, onChange, disabled, label, title }: ToggleSwitchProps) {
  const gradientId = useId();
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      title={title ?? label}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={`relative h-5 w-9 shrink-0 rounded-full transition-opacity focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-np-indigo disabled:cursor-not-allowed disabled:opacity-50 ${
        checked ? "np-switch-track-on" : "np-switch-track-off"
      }`}
    >
      <span
        aria-hidden
        className={`absolute top-1/2 left-0 flex h-4 w-4 -translate-y-1/2 items-center justify-center rounded-full transition-transform duration-200 ${
          checked ? "np-switch-knob-on translate-x-[20px]" : "np-switch-knob-off translate-x-0"
        }`}
      >
        {checked && (
          <svg width="10" height="10" viewBox="0 0 16 16" fill="none" aria-hidden>
            <defs>
              <linearGradient id={gradientId} x1="0" y1="0" x2="16" y2="0" gradientUnits="userSpaceOnUse">
                <stop stopColor="#2563eb" />
                <stop offset="1" stopColor="#7c3aed" />
              </linearGradient>
            </defs>
            <path
              d="M3 8.5 L6.5 12 L13 4.5"
              stroke={`url(#${gradientId})`}
              strokeWidth="2.5"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
        )}
      </span>
    </button>
  );
}
