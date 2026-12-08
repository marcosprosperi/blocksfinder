// Separa las piezas de una foto con fondo liso, sin IA:
// 1. Estima el color del fondo por zonas (mediana local).
// 2. Marca los píxeles que se alejan de ese color (el brillo pesa menos).
// 3. Limpia la máscara (cierre + apertura) y rellena los agujeros.
// 4. Cada mancha conectada es una pieza; se recorta de la foto original.

import { nearestColor, rgbToLab, type PieceColor } from './colors';
import { splitClusters } from './sam';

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
  /** Solo en pruebas: píxeles de la pieza en la imagen de trabajo. */
  debug?: { W: number; H: number; pixels: number[] };
}

export interface SegmentOptions {
  /** Diferencia de color mínima con el fondo. Más bajo = más sensible. */
  threshold: number;
  /** Separar con IA (SAM) las manchas que parecen varias piezas juntas. */
  ai?: boolean;
  onProgress?: (msg: string) => void;
  /** Se llama si la IA falla; se sigue sin ella. */
  onAiError?: (err: unknown) => void;
  /** Pruebas: incluir los píxeles de cada pieza en el resultado. */
  debug?: boolean;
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
  ctx.imageSmoothingQuality = 'high';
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
  // Fondo local: mediana por zonas (la luz y la veta de la madera cambian
  // a lo largo de la foto).
  const bgL = localBackground(L, W, H), bgA = localBackground(A, W, H), bgB = localBackground(B, W, H);

  // Diferencia con el fondo. El brillo pesa la mitad: las sombras y la luz
  // cambian mucho el brillo de la madera, pero poco su color.
  let dist: Float32Array = new Float32Array(N);
  for (let i = 0; i < N; i++) {
    dist[i] = Math.hypot(0.5 * (L[i] - bgL[i]), A[i] - bgA[i], B[i] - bgB[i]);
  }
  dist = blur3(dist, W, H);

  // Sombras: el fondo más oscuro pero del mismo color (los tres canales bajan
  // en la misma proporción). Una pieza gris o negra sobre un fondo de color no
  // cumple eso; sobre un fondo blanco o gris, una pieza oscura queda por debajo
  // del rango de sombra (más oscura que 0,35 del fondo).
  const shadow = shadowMask(px, W, H);

  let mask: Uint8Array = new Uint8Array(N);
  for (let i = 0; i < N; i++) mask[i] = dist[i] > opts.threshold && !shadow[i] ? 1 : 0;
  mask = erode(dilate(mask, W, H, 1), W, H, 1); // cierre 3x3
  mask = dilate(erode(mask, W, H, 1), W, H, 1); // apertura 3x3
  mask = fillHoles(mask, W, H); // agujeros de las vigas, engranajes, etc.
  mask = dropThin(mask, W, H, thinR());

  const comps = mergeNearby(components(mask, W, H), mask, W, H, px);
  const minArea = 0.0005 * N;
  const maxSide = 0.6 * Math.max(W, H);
  let kept = comps.filter(
    (c) =>
      c.area >= minArea &&
      // Lo que toca el borde suele ser otra cosa (teclado, caja, mesa).
      !(c.x0 <= 1 || c.y0 <= 1 || c.x1 >= W - 2 || c.y1 >= H - 2) &&
      Math.max(c.x1 - c.x0, c.y1 - c.y0) <= maxSide,
  );
  if (opts.ai) {
    try {
      kept = await splitClusters(kept, { px, W, H, minArea, makeComponent, onProgress: opts.onProgress });
    } catch (err) {
      opts.onAiError?.(err);
    }
  }

  const out: Detection[] = [];
  let k = 0;
  for (const c of kept) {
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
      ...(opts.debug ? { debug: { W, H, pixels: c.pixels } } : {}),
    });
  }
  // Ordenar de arriba a abajo y de izquierda a derecha.
  out.sort((p, q) => Math.round(p.box.y / 200) - Math.round(q.box.y / 200) || p.box.x - q.box.x);
  return out;
}

/**
 * Fondo estimado por zonas: mediana en una ventana grande, calculada sobre la
 * imagen reducida a 1/4 y luego agrandada (bilineal).
 */
function localBackground(ch: Float32Array, W: number, H: number): Float32Array {
  const f = 4, R = 9; // ventana de 19x19 en la imagen chica (~76 px en la de trabajo)
  const w = Math.max(1, Math.floor(W / f)), h = Math.max(1, Math.floor(H / f));
  const small = new Uint8Array(w * h);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      let s = 0;
      for (let dy = 0; dy < f; dy++) for (let dx = 0; dx < f; dx++) s += ch[(y * f + dy) * W + x * f + dx];
      small[y * w + x] = Math.max(0, Math.min(255, s / (f * f)));
    }
  const med = new Float32Array(w * h);
  const hist = new Uint16Array(256);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      hist.fill(0);
      let n = 0;
      for (let yy = y - R; yy <= y + R; yy++) {
        const cy = yy < 0 ? 0 : yy >= h ? h - 1 : yy;
        for (let xx = x - R; xx <= x + R; xx++) {
          const cx = xx < 0 ? 0 : xx >= w ? w - 1 : xx;
          hist[small[cy * w + cx]]++;
          n++;
        }
      }
      let acc = 0, v = 0;
      for (; v < 256; v++) if ((acc += hist[v]) > n / 2) break;
      med[y * w + x] = v;
    }
  const out = new Float32Array(W * H);
  for (let y = 0; y < H; y++) {
    const sy = Math.min(h - 1, Math.max(0, (y + 0.5) / f - 0.5));
    const y0 = Math.floor(sy), y1 = Math.min(h - 1, y0 + 1), ty = sy - y0;
    for (let x = 0; x < W; x++) {
      const sx = Math.min(w - 1, Math.max(0, (x + 0.5) / f - 0.5));
      const x0 = Math.floor(sx), x1 = Math.min(w - 1, x0 + 1), tx = sx - x0;
      const top = med[y0 * w + x0] * (1 - tx) + med[y0 * w + x1] * tx;
      const bot = med[y1 * w + x0] * (1 - tx) + med[y1 * w + x1] * tx;
      out[y * W + x] = top * (1 - ty) + bot * ty;
    }
  }
  return out;
}

/** Desenfoque 3x3 separable (1-2-1). */
function blur3(src: Float32Array, W: number, H: number): Float32Array {
  const tmp = new Float32Array(src.length), dst = new Float32Array(src.length);
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      const i = y * W + x;
      tmp[i] = (src[x > 0 ? i - 1 : i] + 2 * src[i] + src[x < W - 1 ? i + 1 : i]) / 4;
    }
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      const i = y * W + x;
      dst[i] = (tmp[y > 0 ? i - W : i] + 2 * tmp[i] + tmp[y < H - 1 ? i + W : i]) / 4;
    }
  return dst;
}

/** Rellena los huecos encerrados (fondo que no se conecta con el borde). */
function fillHoles(mask: Uint8Array, W: number, H: number): Uint8Array {
  const outside = new Uint8Array(mask.length);
  const stack: number[] = [];
  const seed = (i: number) => {
    if (!mask[i] && !outside[i]) { outside[i] = 1; stack.push(i); }
  };
  for (let x = 0; x < W; x++) { seed(x); seed((H - 1) * W + x); }
  for (let y = 0; y < H; y++) { seed(y * W); seed(y * W + W - 1); }
  while (stack.length) {
    const i = stack.pop()!;
    const x = i % W, y = (i / W) | 0;
    if (x > 0) seed(i - 1);
    if (x < W - 1) seed(i + 1);
    if (y > 0) seed(i - W);
    if (y < H - 1) seed(i + W);
  }
  const out = new Uint8Array(mask.length);
  for (let i = 0; i < mask.length; i++) out[i] = outside[i] ? 0 : 1;
  return out;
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

const thinR = () => (globalThis as { __BLOCKSFINDER_SAM__?: { thinR?: number } }).__BLOCKSFINDER_SAM__?.thinR ?? 2;

/**
 * Saca lo que es más fino que una pieza: líneas de una base cuadriculada,
 * marcas de una regla, bordes de una sombra. Una apertura de radio r borra
 * todo lo que mida menos de 2r+1 píxeles de ancho; después se devuelven los
 * píxeles originales pegados a lo que quedó (bordes y esquinas de las piezas).
 */
function dropThin(mask: Uint8Array, W: number, H: number, r: number): Uint8Array {
  if (r <= 0) return mask;
  const core = dilate(dilate(erode(mask, W, H, r), W, H, r), W, H, 2);
  const out = new Uint8Array(mask.length);
  for (let i = 0; i < mask.length; i++) out[i] = mask[i] & core[i];
  return out;
}

/** Píxeles que parecen sombra sobre el fondo local (ver segment). */
function shadowMask(px: Uint8ClampedArray, W: number, H: number): Uint8Array {
  const N = W * H;
  const ch = [0, 1, 2].map((c) => {
    const v = new Float32Array(N);
    for (let i = 0; i < N; i++) v[i] = px[i * 4 + c];
    return v;
  });
  const bg = ch.map((v) => localBackground(v, W, H));
  const out = new Uint8Array(N);
  for (let i = 0; i < N; i++) {
    const r = (ch[0][i] + 5) / (bg[0][i] + 5), g = (ch[1][i] + 5) / (bg[1][i] + 5), b = (ch[2][i] + 5) / (bg[2][i] + 5);
    const m = (r + g + b) / 3;
    const spread = Math.max(r, g, b) - Math.min(r, g, b);
    out[i] = m > 0.35 && m < 0.92 && spread < 0.12 * m + 0.04 ? 1 : 0;
  }
  return out;
}

/**
 * Une pedazos de una misma pieza: componentes separadas por 1-2 píxeles
 * (por ejemplo, una cremallera con dientes finos) y del mismo color.
 */
function mergeNearby(comps: Component[], mask: Uint8Array, W: number, H: number, px: Uint8ClampedArray): Component[] {
  const grown = dilate(mask, W, H, 3);
  const groupLabel = new Int32Array(mask.length);
  components(grown, W, H).forEach((g, gi) => {
    for (const i of g.pixels) groupLabel[i] = gi + 1;
  });
  // Dentro de cada grupo cercano, juntar los pedazos de color parecido.
  const byGroup = new Map<number, { color: [number, number, number]; parts: Component[] }[]>();
  for (const c of comps) {
    const g = groupLabel[c.pixels[0]];
    const lab = rgbToLab(...c.medianRgb(px));
    const list = byGroup.get(g) ?? [];
    const same = list.find((e) => similarColor(e.color, lab));
    if (same) same.parts.push(c);
    else list.push({ color: lab, parts: [c] });
    byGroup.set(g, list);
  }
  const byKey = new Map<string, Component[]>();
  for (const [g, list] of byGroup) list.forEach((e, i) => byKey.set(`${g}|${i}`, e.parts));
  return [...byKey.values()].map((list) => (list.length === 1 ? list[0] : makeComponent(list.flatMap((c) => c.pixels), W)));
}

/** Mismo color "a ojo": mismo tono si es de color, o ambos grises/negros parecidos. */
function similarColor(p: [number, number, number], q: [number, number, number]): boolean {
  const cp = Math.hypot(p[1], p[2]), cq = Math.hypot(q[1], q[2]);
  if (cp < 15 && cq < 15) return Math.abs(p[0] - q[0]) < 25;
  if (cp < 15 || cq < 15) return false;
  const hp = Math.atan2(p[2], p[1]), hq = Math.atan2(q[2], q[1]);
  let dh = Math.abs(hp - hq) * (180 / Math.PI);
  if (dh > 180) dh = 360 - dh;
  return dh < 25;
}

export interface Component {
  area: number;
  pixels: number[];
  x0: number; y0: number; x1: number; y1: number;
  medianRgb(px: Uint8ClampedArray): [number, number, number];
}

export function makeComponent(pixels: number[], W: number): Component {
  let x0 = Infinity, y0 = Infinity, x1 = -1, y1 = -1;
  for (const i of pixels) {
    const x = i % W, y = (i / W) | 0;
    if (x < x0) x0 = x;
    if (x > x1) x1 = x;
    if (y < y0) y0 = y;
    if (y > y1) y1 = y;
  }
  return {
    area: pixels.length, pixels, x0, y0, x1, y1,
    medianRgb(px) {
      const ch = (o: number) => {
        const v = pixels.map((i) => px[i * 4 + o]).sort((a, b) => a - b);
        return v[v.length >> 1];
      };
      return [ch(0), ch(1), ch(2)];
    },
  };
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
    label[start] = next;
    stack.push(start);
    while (stack.length) {
      const i = stack.pop()!;
      pixels.push(i);
      const x = i % W, y = (i / W) | 0;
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
    result.push(makeComponent(pixels, W));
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
