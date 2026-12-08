// Separación con IA de piezas que se tocan, usando SAM (Segment Anything, de Meta)
// en su versión chica SlimSAM, que corre en el navegador con transformers.js.
//
// Se usa solo sobre los "grupos" que la separación clásica no pudo dividir:
// se le marca a la IA un punto dentro del grupo, devuelve la pieza que está en
// ese punto, se la saca del grupo y se repite hasta cubrirlo entero.

import type { Component } from './segment';

const MODEL_ID = 'Xenova/slimsam-77-uniform';
/** Parámetros de la separación con IA (medidos con test/evaluar.cjs). */
const DEFAULTS = {
  /** Se revisan con IA las manchas más grandes que esto, en veces el tamaño típico
   *  de una pieza de la foto (el percentil 25 de las manchas): una pieza sola casi
   *  nunca lo supera, y la IA a veces corta una pieza en dos… */
  splitFactor: 1,
  /** …y más grandes que esto, en veces el área mínima de una pieza. */
  minFactor: 0,
  /** Si dos máscaras de la IA tienen puntaje parecido (diferencia menor a esto), se elige la más chica. */
  tie: 0.06,
  /** Una pieza encontrada por la IA tiene que medir al menos esto, en veces el área mínima. */
  minPiece: 1,
  /** Restos sin asignar: área mínima (en veces el área mínima de una pieza)… */
  restMin: 1,
  /** …y qué tanto llenan su recuadro (0-1); los bordes sueltos llenan poco. */
  restFill: 0,
  /** Un pedazo rodeado en esta fracción de su borde por otra pieza (p. ej. el agujero
   *  de un engranaje) se une a esa pieza. 1 = no unir nunca. */
  enclosed: 0.75,
  /** Un pedazo más chico que esto (en veces el tamaño típico de una pieza de la
   *  foto: el percentil 25 de las manchas) que toca otra pieza… */
  smallMerge: 0.25,
  /** …en al menos esta fracción de su borde, también se une a ella. */
  smallTouch: 0.2,
};
type SamOptions = typeof DEFAULTS;
/** Las pruebas pueden cambiar los parámetros con globalThis.__BLOCKSFINDER_SAM__. */
function options(): SamOptions {
  return { ...DEFAULTS, ...((globalThis as { __BLOCKSFINDER_SAM__?: Partial<SamOptions> }).__BLOCKSFINDER_SAM__ ?? {}) };
}

/* eslint-disable @typescript-eslint/no-explicit-any */
interface Sam {
  model: any;
  processor: any;
  RawImage: any;
}

let loading: Promise<Sam> | null = null;

/** Error con el paso en que falló la IA, para mostrarlo en pantalla. */
export class AiError extends Error {
  constructor(step: string, cause: unknown) {
    super(`${step}: ${cause instanceof Error ? cause.message : String(cause)}`);
  }
}

async function step<T>(name: string, fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (e) {
    throw e instanceof AiError ? e : new AiError(name, e);
  }
}

export function loadSam(onProgress?: (msg: string) => void): Promise<Sam> {
  if (!loading) {
    loading = (async () => {
      onProgress?.('Cargando la IA…');
      const t = await step('cargar la librería', () => import('@huggingface/transformers'));
      t.env.allowLocalModels = false;
      // Todo se baja a través de este mismo sitio (worker/index.js), que lo
      // trae de Hugging Face y jsDelivr: así el celu no depende de llegar a esos
      // sitios directamente.
      t.env.remoteHost = `${location.origin}/hf/`;
      const onnx = t.env.backends.onnx as { versions?: { web?: string }; wasm?: { wasmPaths?: unknown } };
      const viaWorker = (u: string) =>
        u.replace(/^https:\/\/cdn\.jsdelivr\.net\/npm\/onnxruntime-web@([^/]+)\/dist\//, `${location.origin}/ort/$1/`);
      const wp = onnx.wasm?.wasmPaths;
      if (onnx.wasm && wp && typeof wp === 'object') {
        onnx.wasm.wasmPaths = Object.fromEntries(
          Object.entries(wp as Record<string, string>).map(([k, v]) => [k, typeof v === 'string' ? viaWorker(v) : v]),
        );
      } else if (onnx.wasm && onnx.versions?.web) {
        onnx.wasm.wasmPaths = `${location.origin}/ort/${onnx.versions.web}/`;
      }
      const files = new Map<string, number>();
      const progress = (p: any) => {
        if (p.status === 'progress' && p.total) {
          files.set(p.file, p.loaded / p.total);
          const avg = [...files.values()].reduce((a, b) => a + b, 0) / files.size;
          onProgress?.(`Descargando la IA (solo la primera vez)… ${Math.round(avg * 100)}%`);
        }
      };
      const [model, processor] = await Promise.all([
        step('bajar el modelo', () =>
          t.SamModel.from_pretrained(MODEL_ID, { dtype: 'q8', device: 'wasm', progress_callback: progress }),
        ),
        step('bajar el procesador', () => t.AutoProcessor.from_pretrained(MODEL_ID, { progress_callback: progress })),
      ]);
      return { model, processor, RawImage: t.RawImage };
    })().catch((e) => {
      loading = null;
      throw e;
    });
  }
  return loading;
}

export interface SplitContext {
  px: Uint8ClampedArray; // RGBA de la imagen de trabajo
  W: number;
  H: number;
  minArea: number;
  makeComponent: (pixels: number[], W: number) => Component;
  onProgress?: (msg: string) => void;
  /** Tamaño típico de una pieza en esta foto (lo calcula splitClusters). */
  typical?: number;
}

/** Divide con IA las manchas que parecen ser varias piezas juntas. */
export async function splitClusters(comps: Component[], ctx: SplitContext): Promise<Component[]> {
  if (comps.length === 0) return comps;
  const opt = options();
  const areas = comps.map((c) => c.area).sort((a, b) => a - b);
  ctx = { ...ctx, typical: areas[areas.length >> 2] };
  const big = new Set(comps.filter((c) => c.area > opt.splitFactor * ctx.typical! && c.area > opt.minFactor * ctx.minArea));
  if (big.size === 0) return comps;

  const sam = await loadSam(ctx.onProgress);
  ctx.onProgress?.('Analizando la foto con IA…');
  const { W, H, px } = ctx;
  const rgb = new Uint8ClampedArray(W * H * 3);
  for (let i = 0; i < W * H; i++) {
    rgb[i * 3] = px[i * 4];
    rgb[i * 3 + 1] = px[i * 4 + 1];
    rgb[i * 3 + 2] = px[i * 4 + 2];
  }
  const image = new sam.RawImage(rgb, W, H, 3);
  const inputs: any = await step('preparar la foto', () => sam.processor(image));
  const embeddings: any = await step('analizar la foto', () => sam.model.get_image_embeddings(inputs));

  // Las funciones de puntos y máscaras están en el procesador de imágenes interno.
  const ip = sam.processor.image_processor ?? sam.processor;
  const segmentAt: SegmentAt = async (...pts) => {
    const input_points = ip.reshape_input_points(
      [pts], inputs.original_sizes, inputs.reshaped_input_sizes,
    );
    const input_labels = ip.add_input_labels([pts.map(() => 1)], input_points);
    const out = await sam.model({ ...embeddings, input_points, input_labels });
    const masks = await ip.post_process_masks(
      out.pred_masks, inputs.original_sizes, inputs.reshaped_input_sizes,
    );
    return { data: masks[0].data as Uint8Array, scores: Array.from(out.iou_scores.data as Float32Array) };
  };

  const result = comps.filter((c) => !big.has(c));
  let n = 0;
  for (const c of big) {
    ctx.onProgress?.(`Separando piezas juntas con IA… (${++n} de ${big.size})`);
    result.push(...(await step('separar piezas', () => splitOne(c, ctx, opt, segmentAt))));
  }
  return result;
}

async function splitOne(
  c: Component,
  ctx: SplitContext,
  opt: SamOptions,
  segmentAt: SegmentAt,
): Promise<Component[]> {
  const { W, H, minArea } = ctx;
  const x0 = c.x0, y0 = c.y0, bw = c.x1 - c.x0 + 1, bh = c.y1 - c.y0 + 1;
  const inC = new Uint8Array(bw * bh);
  for (const i of c.pixels) inC[(((i / W) | 0) - y0) * bw + (i % W) - x0] = 1;
  const uncovered = inC.slice();
  const pieces: Component[] = [];
  const plane = W * H;

  for (let iter = 0; iter < 40; iter++) {
    let left = 0;
    for (let i = 0; i < uncovered.length; i++) left += uncovered[i];
    if (left < minArea * 0.6) break;

    // Punto más "adentro" de lo que falta cubrir.
    const dt = chamfer(uncovered, bw, bh);
    let best = -1, bestD = 0;
    for (let i = 0; i < dt.length; i++) if (dt[i] > bestD) { bestD = dt[i]; best = i; }
    if (best < 0 || bestD < 2.5) break;
    const lx = best % bw, ly = (best / bw) | 0;

    const { data, scores } = await segmentAt([lx + x0, ly + y0]);
    // Elegir la máscara con mejor puntaje; si dos empatan, la más chica.
    const areaOf = (k: number) => {
      let a = 0;
      for (let y = 0; y < bh; y++)
        for (let x = 0; x < bw; x++) if (data[k * plane + (y + y0) * W + x + x0] && inC[y * bw + x]) a++;
      return a;
    };
    const opts = scores.map((s, k) => ({ k, s, a: areaOf(k) })).filter((o) => o.a > 0);
    opts.sort((p, q) => (Math.abs(p.s - q.s) < opt.tie ? p.a - q.a : q.s - p.s));
    const k = opts[0]?.k;

    const pixels: number[] = [];
    if (k !== undefined) {
      for (let y = 0; y < bh; y++)
        for (let x = 0; x < bw; x++) {
          const li = y * bw + x;
          if (uncovered[li] && data[k * plane + (y + y0) * W + x + x0]) pixels.push((y + y0) * W + x + x0);
        }
    }
    if (pixels.length < minArea * opt.minPiece) {
      // La IA no encontró una pieza acá: tapar un poco alrededor del punto y seguir.
      for (let y = Math.max(0, ly - 4); y <= Math.min(bh - 1, ly + 4); y++)
        for (let x = Math.max(0, lx - 4); x <= Math.min(bw - 1, lx + 4); x++) uncovered[y * bw + x] = 0;
      continue;
    }
    const filled = fillLocalHoles(pixels, inC, W, x0, y0, bw, bh);
    pieces.push(ctx.makeComponent(filled, W));
    pixels.push(...filled.filter((i) => uncovered[(((i / W) | 0) - y0) * bw + (i % W) - x0]));
    // Sacar la pieza (con un borde de 1 px) de lo que falta cubrir.
    for (const i of pixels) {
      const x = (i % W) - x0, y = ((i / W) | 0) - y0;
      for (let dy = -1; dy <= 1; dy++)
        for (let dx = -1; dx <= 1; dx++) {
          const xx = x + dx, yy = y + dy;
          if (xx >= 0 && yy >= 0 && xx < bw && yy < bh) uncovered[yy * bw + xx] = 0;
        }
    }
  }

  // Lo que quedó sin cubrir: se agrega si tiene forma de pieza (compacto y no
  // muy chico); los bordes sueltos entre piezas se descartan.
  for (const rest of localComponents(openLocal(uncovered, bw, bh, 2), bw, bh)) {
    if (rest.length < minArea * opt.restMin) continue;
    let rx0 = bw, ry0 = bh, rx1 = 0, ry1 = 0;
    for (const li of rest) {
      const x = li % bw, y = (li / bw) | 0;
      if (x < rx0) rx0 = x;
      if (x > rx1) rx1 = x;
      if (y < ry0) ry0 = y;
      if (y > ry1) ry1 = y;
    }
    if (rest.length / ((rx1 - rx0 + 1) * (ry1 - ry0 + 1)) < opt.restFill) continue;
    pieces.push(ctx.makeComponent(rest.map((li) => ((li / bw) | 0) * W + y0 * W + (li % bw) + x0), W));
  }
  if (!pieces.length) return [c];
  return mergeEnclosed(pieces, c, ctx, opt);
}

type SegmentAt = (...pts: [number, number][]) => Promise<{ data: Uint8Array; scores: number[] }>;

/**
 * Une los pedazos que quedaron casi rodeados por otra pieza más grande: la IA a
 * veces marca el agujero de un engranaje o de una viga como si fuera otra pieza.
 */
function mergeEnclosed(pieces: Component[], blob: Component, ctx: SplitContext, opt: SamOptions): Component[] {
  if (pieces.length < 2) return pieces;
  const { W, H } = ctx;
  const inBlob = new Set(blob.pixels);
  let list = pieces.slice();
  for (let changed = true; changed && list.length > 1; ) {
    changed = false;
    const label = new Map<number, number>();
    list.forEach((p, k) => p.pixels.forEach((i) => label.set(i, k)));
    // De chico a grande, así un agujero se une antes que la pieza que lo rodea.
    const order = list.map((_, k) => k).sort((a, b) => list[a].area - list[b].area);
    for (const k of order) {
      const own = new Set(list[k].pixels);
      const ring = new Set<number>();
      for (const i of list[k].pixels) {
        const x = i % W, y = (i / W) | 0;
        for (let dy = -3; dy <= 3; dy++)
          for (let dx = -3; dx <= 3; dx++) {
            const xx = x + dx, yy = y + dy;
            if (xx < 0 || yy < 0 || xx >= W || yy >= H) continue;
            const j = yy * W + xx;
            if (!own.has(j)) ring.add(j);
          }
      }
      const count = new Map<number, number>();
      for (const j of ring) {
        const l = label.get(j);
        if (l !== undefined) count.set(l, (count.get(l) ?? 0) + 1);
      }
      // Rodeado por otras piezas (una o varias): se une a la que más toca.
      // Lo que es de la mancha pero no quedó en ninguna pieza (el borde de 1 px
      // entre piezas) no cuenta; lo de afuera de la mancha es fondo.
      let best = -1, n = 0, total = 0, outside = 0;
      for (const j of ring) if (!inBlob.has(j)) outside++;
      for (const [l, v] of count) {
        total += v;
        if (v > n) { n = v; best = l; }
      }
      const enclosed = total >= opt.enclosed * (total + outside);
      const small = list[k].area < opt.smallMerge * (ctx.typical ?? 0) && n >= opt.smallTouch * (total + outside);
      if (best >= 0 && (enclosed || small) && list[best].area > list[k].area) {
        const merged = ctx.makeComponent([...list[best].pixels, ...list[k].pixels], W);
        list = list.filter((_, q) => q !== k && q !== best).concat([merged]);
        changed = true;
        break;
      }
    }
  }
  return list;
}

/** Distancia aproximada al borde (chamfer 3-4) dentro de una máscara. */
function chamfer(mask: Uint8Array, w: number, h: number): Float32Array {
  const INF = 1e9;
  const d = new Float32Array(mask.length);
  for (let i = 0; i < d.length; i++) d[i] = mask[i] ? INF : 0;
  const at = (x: number, y: number) => (x < 0 || y < 0 || x >= w || y >= h ? 0 : d[y * w + x]);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      if (!d[i]) continue;
      d[i] = Math.min(d[i], at(x - 1, y) + 3, at(x, y - 1) + 3, at(x - 1, y - 1) + 4, at(x + 1, y - 1) + 4);
    }
  for (let y = h - 1; y >= 0; y--)
    for (let x = w - 1; x >= 0; x--) {
      const i = y * w + x;
      if (!d[i]) continue;
      d[i] = Math.min(d[i], at(x + 1, y) + 3, at(x, y + 1) + 3, at(x + 1, y + 1) + 4, at(x - 1, y + 1) + 4);
    }
  for (let i = 0; i < d.length; i++) d[i] /= 3;
  return d;
}

function localComponents(mask: Uint8Array, w: number, h: number): number[][] {
  const seen = new Uint8Array(mask.length);
  const out: number[][] = [];
  for (let s = 0; s < mask.length; s++) {
    if (!mask[s] || seen[s]) continue;
    const list: number[] = [];
    const stack = [s];
    seen[s] = 1;
    while (stack.length) {
      const i = stack.pop()!;
      list.push(i);
      const x = i % w, y = (i / w) | 0;
      for (let dy = -1; dy <= 1; dy++)
        for (let dx = -1; dx <= 1; dx++) {
          const xx = x + dx, yy = y + dy;
          if (xx < 0 || yy < 0 || xx >= w || yy >= h) continue;
          const j = yy * w + xx;
          if (mask[j] && !seen[j]) { seen[j] = 1; stack.push(j); }
        }
    }
    out.push(list);
  }
  return out;
}

/** Rellena los agujeros de una pieza (dentro de su mancha original). */
function fillLocalHoles(pixels: number[], inC: Uint8Array, W: number, x0: number, y0: number, bw: number, bh: number): number[] {
  const m = new Uint8Array(bw * bh);
  for (const i of pixels) m[(((i / W) | 0) - y0) * bw + (i % W) - x0] = 1;
  const outside = new Uint8Array(bw * bh);
  const stack: number[] = [];
  const seed = (j: number) => { if (!m[j] && !outside[j]) { outside[j] = 1; stack.push(j); } };
  for (let x = 0; x < bw; x++) { seed(x); seed((bh - 1) * bw + x); }
  for (let y = 0; y < bh; y++) { seed(y * bw); seed(y * bw + bw - 1); }
  while (stack.length) {
    const j = stack.pop()!;
    const x = j % bw, y = (j / bw) | 0;
    if (x > 0) seed(j - 1);
    if (x < bw - 1) seed(j + 1);
    if (y > 0) seed(j - bw);
    if (y < bh - 1) seed(j + bw);
  }
  const out: number[] = [];
  for (let j = 0; j < m.length; j++) if ((m[j] || !outside[j]) && inC[j]) out.push((((j / bw) | 0) + y0) * W + (j % bw) + x0);
  return out;
}

/** Apertura (erosión + dilatación) con un cuadrado de lado 2r+1. */
function openLocal(m: Uint8Array, w: number, h: number, r: number): Uint8Array {
  const pass = (src: Uint8Array, keep: number) => {
    const out = new Uint8Array(src.length);
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        let v = 1 - keep;
        for (let dy = -r; dy <= r && v !== keep; dy++)
          for (let dx = -r; dx <= r && v !== keep; dx++) {
            const xx = x + dx, yy = y + dy;
            const s = xx < 0 || yy < 0 || xx >= w || yy >= h ? 0 : src[yy * w + xx];
            if (s === keep) v = keep;
          }
        out[y * w + x] = v;
      }
    return out;
  };
  return pass(pass(m, 0), 1);
}
