// Exportar / importar el inventario como CSV.

import { colorByName } from './colors';
import type { Item, Match } from './db';

const CATALOG_HEADER = [
  'id', 'descripcion', 'tipo', 'medidas', 'color', 'cantidad', 'paquete_origen',
  'lego_part_num', 'lego_nombre', 'coincidencia', 'foto', 'notas',
];

function cell(v: string | number): string {
  const s = String(v ?? '');
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

const toCsv = (rows: (string | number)[][]) => rows.map((r) => r.map(cell).join(',')).join('\n') + '\n';

/** Mismo formato que catalogo.csv del repo. */
export function toCatalogCsv(items: Item[]): string {
  return toCsv([
    CATALOG_HEADER,
    ...items.map((it, i) => [
      `P${String(i + 1).padStart(3, '0')}`, it.name, '', '', it.colorName, it.quantity, '',
      it.partNum, it.name, it.match, '', it.notes ?? '',
    ]),
  ]);
}

/**
 * Lista de piezas para importar en Rebrickable ("Part,Color,Quantity").
 * Solo entran las piezas con número LEGO y color conocido.
 */
export function toRebrickableCsv(items: Item[]): { csv: string; skipped: number } {
  const ok = items.filter((it) => it.partNum && it.colorId !== null && it.match !== 'sin_equivalente');
  return {
    csv: toCsv([['Part', 'Color', 'Quantity'], ...ok.map((it) => [it.partNum, it.colorId!, it.quantity])]),
    skipped: items.length - ok.length,
  };
}

export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cur = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') { cur += '"'; i++; }
      else if (ch === '"') quoted = false;
      else cur += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ',') { row.push(cur); cur = ''; }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(cur); cur = '';
      if (row.some((c) => c !== '')) rows.push(row);
      row = [];
    } else cur += ch;
  }
  row.push(cur);
  if (row.some((c) => c !== '')) rows.push(row);
  return rows;
}

/** Lee un catalogo.csv y lo convierte en piezas del inventario. */
export function fromCatalogCsv(text: string): Omit<Item, 'key' | 'updatedAt'>[] {
  const [header, ...rows] = parseCsv(text);
  const col = (name: string) => header.indexOf(name);
  const get = (r: string[], name: string) => (col(name) >= 0 ? (r[col(name)] ?? '').trim() : '');
  return rows.map((r) => {
    const colorName = get(r, 'color');
    const match = get(r, 'coincidencia') as Match;
    return {
      partNum: get(r, 'lego_part_num'),
      name: get(r, 'descripcion') || get(r, 'lego_nombre'),
      colorId: colorByName(colorName)?.id ?? null,
      colorName,
      quantity: parseInt(get(r, 'cantidad'), 10) || 0,
      match: ['exacta', 'parecida', 'sin_equivalente'].includes(match) ? match : 'parecida',
      notes: get(r, 'notas'),
    };
  });
}

export function download(filename: string, content: string): void {
  const url = URL.createObjectURL(new Blob([content], { type: 'text/csv;charset=utf-8' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
