// Separa las piezas de una foto con fondo liso, sin IA:
// 1. Estima el color del fondo (mediana de la imagen).
// 2. Marca los píxeles que se alejan de ese color.
// 3. Limpia la máscara (cierre + apertura morfológica).
// 4. Cada mancha conectada es una pieza; se recorta de la foto original.

import { nearestColor, rgbToLab, type PieceColor } from './colors';

export interface Detection {
  id: string;
  /** Recuadro en coordenadas de la foto original. */
  box: { x: number; y: number; w: number; h: number };
  /** Recorte para enviar al identificador. */
  blob: Blob;
  /** Miniatura chica (data URL) para mostrar y guardar. */
  thumb: string;
  /** Color sugerido según los píxeles de la pieza. */
  color: PieceColor;
}

export interface SegmentOptions {
  /** Diferencia de color mínima con el fondo. Más bajo = más sensible. */
  threshold: number;
}

const WORK_SIZE = 1000; // lado mayor de la imagen de trabajo

export async function loadImage(file: Blob): Promise<ImageBitmap> {
  return createImageBitmap(file, { imageOrientation: 'from-image' });
}

export async function segment(img: ImageBitmap, opts: SegmentOptions): Promise<Detection[]> {
  const scale = WORK_SIZE / Math.max(img.width, img.height);
  const W = Math.round(img.width * scale);
  const H = Math.round(img.height * scale);
  const canvas = new OffscreenCanvas(W, H);
  const ctx = canvas.getContext('2d')!;
  ctx.drawImage(img, 0, 0, W, H);
  const px = ctx.getImageData(0, 0, W, H).data;
  const N = W * H;

  // Lab escalado como OpenCV de 8 bits (L 0-255, a y b desplazados +128).
  const L = new Float32Array(N), A = new Float32Array(N), B = new Float32Array(N);
  for (let i = 0; i < N; i++) {
    const [l, a, b] = rgbToLab(px[i * 4], px[i * 4 + 1], px[i * 4 + 2]);
    L[i] = l * 2.55;
    A[i] = a + 128;
    B[i] = b + 128;
  }
  const bg = [median(L), median(A), median(B)];

  let dist: Float32Array = new Float32Array(N);
  for (let i = 0; i < N; i++) {
    dist[i] = Math.hypot(L[i] - bg[0], A[i] - bg[1], B[i] - bg[2]);
  }
  dist = blur5(dist, W, H);

  let mask: Uint8Array = new Uint8Array(N);
  for (let i = 0; i < N; i++) mask[i] = dist[i] > opts.threshold ? 1 : 0;
  mask = erode(dilate(mask, W, H, 1), W, H, 1); // cierre 3x3
  mask = dilate(erode(mask, W, H, 3), W, H, 3); // apertura 7x7

  const comps = components(mask, W, H);
  const minArea = 0.0007 * N;
  const out: Detection[] = [];
  let k = 0;
  for (const c of comps) {
    if (c.area < minArea) continue;
    // Lo que toca el borde suele ser otra cosa (teclado, caja, mesa).
    if (c.x0 === 0 || c.y0 === 0 || c.x1 === W - 1 || c.y1 === H - 1) continue;

    const pad = 8;
    const x = Math.max(0, Math.floor((c.x0 - pad) / scale));
    const y = Math.max(0, Math.floor((c.y0 - pad) / scale));
    const x2 = Math.min(img.width, Math.ceil((c.x1 + 1 + pad) / scale));
    const y2 = Math.min(img.height, Math.ceil((c.y1 + 1 + pad) / scale));
    const box = { x, y, w: x2 - x, h: y2 - y };

    const [r, g, b] = c.medianRgb(px);
    const cut = pieceMask(c, W, H, box, scale);
    out.push({
      id: `d${++k}`,
      box,
      blob: await crop(img, box, 640, 'blob', cut),
      thumb: await crop(img, box, 160, 'dataurl', cut),
      color: nearestColor(r, g, b),
    });
  }
  // Ordenar de arriba a abajo y de izquierda a derecha.
  out.sort((p, q) => Math.round(p.box.y / 200) - Math.round(q.box.y / 200) || p.box.x - q.box.x);
  return out;
}

function median(arr: Float32Array): number {
  const hist = new Uint32Array(256);
  for (let i = 0; i < arr.length; i++) hist[Math.max(0, Math.min(255, arr[i] | 0))]++;
  let acc = 0;
  for (let v = 0; v < 256; v++) {
    acc += hist[v];
    if (acc >= arr.length / 2) return v + 0.5;
  }
  return 128;
}

/** Desenfoque gaussiano 5x5 separable. */
function blur5(src: Float32Array, W: number, H: number): Float32Array {
  const k = [1, 4, 6, 4, 1];
  const tmp = new Float32Array(src.length);
  const dst = new Float32Array(src.length);
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      let s = 0;
      for (let j = -2; j <= 2; j++) s += k[j + 2] * src[y * W + Math.min(W - 1, Math.max(0, x + j))];
      tmp[y * W + x] = s / 16;
    }
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      let s = 0;
      for (let j = -2; j <= 2; j++) s += k[j + 2] * tmp[Math.min(H - 1, Math.max(0, y + j)) * W + x];
      dst[y * W + x] = s / 16;
    }
  return dst;
}

/** Dilatación/erosión con un cuadrado de lado 2r+1 (separable). */
function morph(src: Uint8Array, W: number, H: number, r: number, isDilate: boolean): Uint8Array {
  const pick = isDilate ? 1 : 0;
  const tmp = new Uint8Array(src.length);
  const dst = new Uint8Array(src.length);
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      let v = 1 - pick;
      for (let j = -r; j <= r && v !== pick; j++) {
        const xx = x + j;
        if (xx >= 0 && xx < W && src[y * W + xx] === pick) v = pick;
      }
      tmp[y * W + x] = v;
    }
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      let v = 1 - pick;
      for (let j = -r; j <= r && v !== pick; j++) {
        const yy = y + j;
        if (yy >= 0 && yy < H && tmp[yy * W + x] === pick) v = pick;
      }
      dst[y * W + x] = v;
    }
  return dst;
}
const dilate = (m: Uint8Array, W: number, H: number, r: number) => morph(m, W, H, r, true);
const erode = (m: Uint8Array, W: number, H: number, r: number) => morph(m, W, H, r, false);

interface Component {
  area: number;
  pixels: number[];
  x0: number; y0: number; x1: number; y1: number;
  medianRgb(px: Uint8ClampedArray): [number, number, number];
}

/** Componentes conectadas (vecindad de 8). */
function components(mask: Uint8Array, W: number, H: number): Component[] {
  const label = new Int32Array(mask.length);
  const result: Component[] = [];
  const stack: number[] = [];
  let next = 0;
  for (let start = 0; start < mask.length; start++) {
    if (!mask[start] || label[start]) continue;
    next++;
    const pixels: number[] = [];
    let x0 = W, y0 = H, x1 = 0, y1 = 0;
    label[start] = next;
    stack.push(start);
    while (stack.length) {
      const i = stack.pop()!;
      pixels.push(i);
      const x = i % W, y = (i / W) | 0;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
      for (let dy = -1; dy <= 1; dy++)
        for (let dx = -1; dx <= 1; dx++) {
          const nx = x + dx, ny = y + dy;
          if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
          const j = ny * W + nx;
          if (mask[j] && !label[j]) {
            label[j] = next;
            stack.push(j);
          }
        }
    }
    result.push({
      area: pixels.length, pixels, x0, y0, x1, y1,
      medianRgb(px) {
        const ch = (o: number) => {
          const v = pixels.map((i) => px[i * 4 + o]).sort((a, b) => a - b);
          return v[v.length >> 1];
        };
        return [ch(0), ch(1), ch(2)];
      },
    });
  }
  return result;
}

/**
 * Máscara de una sola pieza (en resolución de trabajo) dentro de su recuadro,
 * para que el recorte no incluya pedazos de piezas vecinas.
 */
function pieceMask(c: Component, W: number, H: number, box: Detection['box'], scale: number): OffscreenCanvas {
  const rx = Math.floor(box.x * scale), ry = Math.floor(box.y * scale);
  const rw = Math.min(W - rx, Math.ceil(box.w * scale)), rh = Math.min(H - ry, Math.ceil(box.h * scale));
  let m: Uint8Array = new Uint8Array(rw * rh);
  for (const i of c.pixels) {
    const x = (i % W) - rx, y = ((i / W) | 0) - ry;
    if (x >= 0 && y >= 0 && x < rw && y < rh) m[y * rw + x] = 1;
  }
  m = dilate(m, rw, rh, 4);
  const data = new ImageData(rw, rh);
  for (let i = 0; i < m.length; i++) if (m[i]) data.data[i * 4 + 3] = 255;
  const cv = new OffscreenCanvas(rw, rh);
  cv.getContext('2d')!.putImageData(data, 0, 0);
  return cv;
}

async function crop(img: ImageBitmap, box: Detection['box'], maxSide: number, kind: 'blob', cut: OffscreenCanvas): Promise<Blob>;
async function crop(img: ImageBitmap, box: Detection['box'], maxSide: number, kind: 'dataurl', cut: OffscreenCanvas): Promise<string>;
async function crop(img: ImageBitmap, box: Detection['box'], maxSide: number, kind: 'blob' | 'dataurl', cut: OffscreenCanvas) {
  const s = Math.min(1, maxSide / Math.max(box.w, box.h));
  const w = Math.max(1, Math.round(box.w * s));
  const h = Math.max(1, Math.round(box.h * s));
  const c = new OffscreenCanvas(w, h);
  const ctx = c.getContext('2d')!;
  ctx.drawImage(img, box.x, box.y, box.w, box.h, 0, 0, w, h);
  // Dejar solo la pieza y poner el resto en blanco.
  ctx.globalCompositeOperation = 'destination-in';
  ctx.drawImage(cut, 0, 0, w, h);
  ctx.globalCompositeOperation = 'destination-over';
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, w, h);
  const blob = await c.convertToBlob({ type: 'image/jpeg', quality: 0.85 });
  if (kind === 'blob') return blob;
  return new Promise<string>((resolve) => {
    const r = new FileReader();
    r.onload = () => resolve(r.result as string);
    r.readAsDataURL(blob);
  });
}
