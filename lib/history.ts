/**
 * Historial de procesados guardado en IndexedDB (sin librerías).
 * Cada entrada guarda los blobs resultantes para poder re-descargarlos
 * sin reprocesar. Límite: 20 entradas o ~100 MB totales; al guardar,
 * las más antiguas se expulsan primero (LRU).
 */

export interface HistoryEntry {
  id: string;
  /** Marca de tiempo (ms desde epoch). */
  date: number;
  /** Número de imágenes de la entrada. */
  count: number;
  /** Resumen legible (p. ej. «5 imágenes · WebP · 800 px»). */
  summary: string;
  /** Etiqueta de los ajustes aplicados. */
  settingsLabel: string;
  files: { name: string; blob: Blob; width: number; height: number }[];
}

const DB_NAME = "nouspixel-history-v1";
const STORE_NAME = "entries";
const MAX_ENTRIES = 20;
const MAX_TOTAL_BYTES = 100 * 1024 * 1024; // ~100 MB

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: "id" });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(new Error("No se pudo abrir el historial."));
  });
}

function requestToPromise<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(new Error("Error al acceder al historial."));
  });
}

function entryBytes(entry: HistoryEntry): number {
  return entry.files.reduce((sum, f) => sum + (f.blob?.size ?? 0), 0);
}

async function getAllEntries(db: IDBDatabase): Promise<HistoryEntry[]> {
  const tx = db.transaction(STORE_NAME, "readonly");
  const store = tx.objectStore(STORE_NAME);
  const entries = await requestToPromise(store.getAll() as IDBRequest<HistoryEntry[]>);
  return Array.isArray(entries) ? entries : [];
}

export async function saveHistoryEntry(entry: HistoryEntry): Promise<void> {
  const db = await openDb();
  try {
    // Expulsión LRU: borra las más antiguas hasta caber en los límites.
    const existing = await getAllEntries(db);
    const withoutSame = existing.filter((e) => e.id !== entry.id);
    // Más antiguas primero (por fecha; desempate por id para estabilidad).
    const oldestFirst = [...withoutSame].sort(
      (a, b) => a.date - b.date || (a.id < b.id ? -1 : 1),
    );
    let totalBytes = oldestFirst.reduce((sum, e) => sum + entryBytes(e), 0) + entryBytes(entry);
    let count = oldestFirst.length + 1;
    const toDelete: string[] = [];
    for (const old of oldestFirst) {
      if (count <= MAX_ENTRIES && totalBytes <= MAX_TOTAL_BYTES) break;
      toDelete.push(old.id);
      totalBytes -= entryBytes(old);
      count--;
    }
    if (toDelete.length > 0) {
      const delTx = db.transaction(STORE_NAME, "readwrite");
      const delStore = delTx.objectStore(STORE_NAME);
      for (const id of toDelete) delStore.delete(id);
      await new Promise<void>((resolve, reject) => {
        delTx.oncomplete = () => resolve();
        delTx.onerror = () => reject(new Error("No se pudo limpiar el historial."));
      });
    }
    const tx = db.transaction(STORE_NAME, "readwrite");
    tx.objectStore(STORE_NAME).put(entry);
    await new Promise<void>((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(new Error("No se pudo guardar en el historial."));
    });
  } finally {
    db.close();
  }
}

export async function listHistoryEntries(): Promise<HistoryEntry[]> {
  try {
    const db = await openDb();
    try {
      const entries = await getAllEntries(db);
      return entries.sort((a, b) => b.date - a.date || (a.id < b.id ? -1 : 1));
    } finally {
      db.close();
    }
  } catch {
    return [];
  }
}

export async function deleteHistoryEntry(id: string): Promise<void> {
  const db = await openDb();
  try {
    const tx = db.transaction(STORE_NAME, "readwrite");
    tx.objectStore(STORE_NAME).delete(id);
    await new Promise<void>((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(new Error("No se pudo borrar la entrada del historial."));
    });
  } finally {
    db.close();
  }
}

export async function clearHistory(): Promise<void> {
  const db = await openDb();
  try {
    const tx = db.transaction(STORE_NAME, "readwrite");
    tx.objectStore(STORE_NAME).clear();
    await new Promise<void>((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(new Error("No se pudo vaciar el historial."));
    });
  } finally {
    db.close();
  }
}

export async function getHistoryUsageBytes(): Promise<number> {
  try {
    const db = await openDb();
    try {
      const entries = await getAllEntries(db);
      return entries.reduce((sum, e) => sum + entryBytes(e), 0);
    } finally {
      db.close();
    }
  } catch {
    return 0;
  }
}
