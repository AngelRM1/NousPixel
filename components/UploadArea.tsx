"use client";

import { useRef, useState } from "react";

interface Props {
  onFiles: (files: File[]) => void;
  disabled?: boolean;
}

/** Recorre una entrada de carpeta (FileSystemEntry) de forma recursiva
    y devuelve todos sus archivos (las subcarpetas también se recorren). */
async function walkEntry(entry: FileSystemEntry, out: File[]): Promise<void> {
  if (entry.isFile) {
    const fileEntry = entry as FileSystemFileEntry;
    const file = await new Promise<File>((resolve, reject) =>
      fileEntry.file(resolve, reject),
    );
    out.push(file);
    return;
  }
  if (entry.isDirectory) {
    const dirEntry = entry as FileSystemDirectoryEntry;
    const reader = dirEntry.createReader();
    // readEntries puede devolver los resultados en varias tandas.
    let batch: FileSystemEntry[];
    do {
      batch = await new Promise<FileSystemEntry[]>((resolve, reject) =>
        reader.readEntries(resolve, reject),
      );
      for (const child of batch) await walkEntry(child, out);
    } while (batch.length > 0);
  }
}

/** Archivos soltados: si el navegador expone entradas (carpetas), se
    recorren de forma recursiva; si no, se usan los archivos directos. */
async function collectDroppedFiles(dt: DataTransfer): Promise<File[]> {
  const items = Array.from(dt.items);
  const hasEntry = items.some(
    (it) =>
      typeof it.webkitGetAsEntry === "function" && it.webkitGetAsEntry() !== null,
  );
  if (!hasEntry) return Array.from(dt.files);
  const out: File[] = [];
  for (const it of items) {
    const entry = it.webkitGetAsEntry?.();
    if (entry) await walkEntry(entry, out);
  }
  return out;
}

export default function UploadArea({ onFiles, disabled }: Props) {
  const inputRef = useRef<HTMLInputElement>(null);
  const folderInputRef = useRef<HTMLInputElement>(null);
  const [dragOver, setDragOver] = useState(false);

  const handleDrop = async (e: React.DragEvent) => {
    e.preventDefault();
    setDragOver(false);
    if (disabled) return;
    const files = await collectDroppedFiles(e.dataTransfer);
    const images = files.filter((f) => f.type.startsWith("image/"));
    if (images.length > 0) onFiles(images);
  };

  return (
    <div>
      <input
        ref={inputRef}
        type="file"
        accept="image/*"
        multiple
        className="hidden"
        onChange={(e) => {
          const files = e.target.files ? Array.from(e.target.files) : [];
          if (files.length > 0) onFiles(files);
          e.target.value = "";
        }}
      />
      {/* Elegir carpeta: webkitdirectory no es un atributo estándar de
          React, así que se pone con setAttribute en el ref. */}
      <input
        ref={(el) => {
          folderInputRef.current = el;
          if (el) el.setAttribute("webkitdirectory", "");
        }}
        type="file"
        accept="image/*"
        multiple
        className="hidden"
        onChange={(e) => {
          const files = e.target.files ? Array.from(e.target.files) : [];
          if (files.length > 0) onFiles(files);
          e.target.value = "";
        }}
      />
      <button
        type="button"
        disabled={disabled}
        onClick={() => inputRef.current?.click()}
        title="Elegir imágenes o soltarlas aquí (también carpetas)"
        onDragOver={(e) => {
          e.preventDefault();
          setDragOver(true);
        }}
        onDragLeave={() => setDragOver(false)}
        onDrop={handleDrop}
        className={`flex w-full flex-col items-center justify-center rounded-2xl border-2 border-dashed px-6 py-10 text-center transition ${
          dragOver
            ? "border-cyan-500 bg-cyan-500/10"
            : "border-slate-300 bg-slate-50 hover:border-cyan-500 hover:bg-cyan-50"
        } ${disabled ? "cursor-not-allowed opacity-60" : "cursor-pointer"}`}
      >
        <span className="text-4xl" aria-hidden>
          🖼️
        </span>
        <span className="mt-3 text-lg font-semibold text-slate-800">
          Arrastra tus imágenes aquí o haz clic para elegirlas
        </span>
        <span className="mt-1 text-sm text-slate-500">
          Una o varias imágenes, en cualquier formato (PNG, JPG, WebP, AVIF, GIF, BMP…).
          También puedes soltar una carpeta entera.
        </span>
        <span className="mt-3 rounded-full bg-cyan-600 px-4 py-2 text-sm font-semibold text-white">
          Elegir imágenes
        </span>
      </button>
      <button
        type="button"
        disabled={disabled}
        onClick={() => folderInputRef.current?.click()}
        title="Elegir una carpeta: se añaden todas sus imágenes, también de las subcarpetas"
        className="mt-2 w-full rounded-xl border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
      >
        📁 Elegir carpeta
      </button>
      <p className="mt-2 text-center text-xs text-slate-500">
        🔒 Privado: las imágenes se procesan en tu navegador y nunca salen de tu dispositivo.
      </p>
    </div>
  );
}
