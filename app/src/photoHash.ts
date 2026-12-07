// Huella simple de una foto (average hash 16x16) para avisar si se vuelve a
// cargar una foto casi igual a otra ya guardada.

const KEY = 'blocksfinder.photoHashes';
const SIZE = 16;
const MAX_DISTANCE = 24; // de 256 bits

export function photoHash(img: ImageBitmap): string {
  const c = new OffscreenCanvas(SIZE, SIZE);
  const ctx = c.getContext('2d')!;
  ctx.drawImage(img, 0, 0, SIZE, SIZE);
  const d = ctx.getImageData(0, 0, SIZE, SIZE).data;
  const gray: number[] = [];
  for (let i = 0; i < SIZE * SIZE; i++) gray.push(d[i * 4] * 0.299 + d[i * 4 + 1] * 0.587 + d[i * 4 + 2] * 0.114);
  const mean = gray.reduce((a, b) => a + b, 0) / gray.length;
  return gray.map((g) => (g > mean ? '1' : '0')).join('');
}

function stored(): string[] {
  try {
    return JSON.parse(localStorage.getItem(KEY) ?? '[]');
  } catch {
    return [];
  }
}

function distance(a: string, b: string): number {
  let n = 0;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) n++;
  return n;
}

export function checkDuplicate(img: ImageBitmap): { hash: string; duplicate: boolean } {
  const hash = photoHash(img);
  return { hash, duplicate: stored().some((h) => h.length === hash.length && distance(h, hash) <= MAX_DISTANCE) };
}

export function rememberPhoto(hash: string): void {
  if (!hash) return;
  localStorage.setItem(KEY, JSON.stringify([...stored(), hash].slice(-300)));
}
