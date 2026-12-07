// Inventario guardado en el navegador (IndexedDB). Una fila por pieza + color.

import { openDB } from 'idb';

export type Match = 'exacta' | 'parecida' | 'sin_equivalente';

export interface Item {
  key: string; // `${partNum}|${colorName}`
  partNum: string; // equivalente LEGO (BrickLink/Rebrickable); vacío si no hay
  name: string;
  colorId: number | null; // ID de color Rebrickable, si se conoce
  colorName: string;
  quantity: number;
  match: Match;
  thumb?: string; // miniatura de la foto propia
  refImg?: string; // imagen de referencia de la pieza LEGO
  notes?: string;
  updatedAt: number;
}

export function itemKey(partNum: string, colorName: string, name: string): string {
  return `${(partNum || name).trim().toLowerCase()}|${colorName.trim().toLowerCase()}`;
}

const dbPromise = openDB('blocksfinder', 1, {
  upgrade(db) {
    db.createObjectStore('items', { keyPath: 'key' });
  },
});

export async function listItems(): Promise<Item[]> {
  const items = (await (await dbPromise).getAll('items')) as Item[];
  return items.sort((a, b) => a.name.localeCompare(b.name));
}

export async function putItem(item: Item): Promise<void> {
  await (await dbPromise).put('items', { ...item, updatedAt: Date.now() });
}

export async function deleteItem(key: string): Promise<void> {
  await (await dbPromise).delete('items', key);
}

/** Suma piezas al inventario: si ya existe la misma pieza y color, suma la cantidad. */
export async function addItems(news: Omit<Item, 'key' | 'updatedAt'>[]): Promise<void> {
  const db = await dbPromise;
  const tx = db.transaction('items', 'readwrite');
  for (const n of news) {
    const key = itemKey(n.partNum, n.colorName, n.name);
    const prev = (await tx.store.get(key)) as Item | undefined;
    await tx.store.put({
      ...n,
      ...(prev ? { thumb: prev.thumb ?? n.thumb, notes: prev.notes || n.notes } : {}),
      key,
      quantity: (prev?.quantity ?? 0) + n.quantity,
      updatedAt: Date.now(),
    } satisfies Item);
  }
  await tx.done;
}
