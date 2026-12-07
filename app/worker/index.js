// Cloudflare Worker: sirve la app (carpeta dist) y hace de intermediario para
// que el celu solo tenga que hablar con este sitio:
//   /api/identify   → Brickognize (identificar piezas)
//   /hf/...         → Hugging Face (modelo de IA SlimSAM), solo ese modelo
//   /ort/<ver>/...  → jsDelivr (motor de IA onnxruntime-web)
// Los archivos de la IA se guardan en la caché de Cloudflare.
const BRICKOGNIZE = 'https://api.brickognize.com/predict/parts/';
const MAX_BYTES = 5 * 1024 * 1024;
const MODEL_PREFIX = '/hf/Xenova/slimsam-77-uniform/';
const ORT_RE = /^\/ort\/([0-9A-Za-z.\-]+)\/(ort[\w.\-]*\.(?:mjs|wasm))$/;
const MONTH = 60 * 60 * 24 * 30;

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    if (url.pathname === '/api/identify') return identify(request);
    if (url.pathname.startsWith(MODEL_PREFIX)) {
      return cachedProxy(request, ctx, 'https://huggingface.co/' + url.pathname.slice('/hf/'.length));
    }
    const ort = url.pathname.match(ORT_RE);
    if (ort) {
      return cachedProxy(request, ctx, `https://cdn.jsdelivr.net/npm/onnxruntime-web@${ort[1]}/dist/${ort[2]}`);
    }
    return env.ASSETS.fetch(request);
  },
};

async function identify(request) {
  if (request.method !== 'POST') return new Response('Usar POST', { status: 405 });
  const len = Number(request.headers.get('content-length') || 0);
  if (len > MAX_BYTES) return new Response('Imagen demasiado grande', { status: 413 });
  const res = await fetch(BRICKOGNIZE, {
    method: 'POST',
    body: request.body,
    headers: { 'content-type': request.headers.get('content-type') || '' },
  });
  return new Response(res.body, {
    status: res.status,
    headers: { 'content-type': res.headers.get('content-type') || 'application/json' },
  });
}

async function cachedProxy(request, ctx, upstream) {
  if (request.method !== 'GET' && request.method !== 'HEAD') return new Response('Usar GET', { status: 405 });
  const cache = caches.default;
  const key = new Request(new URL(request.url).toString(), { method: 'GET' });
  const hit = await cache.match(key);
  if (hit) return request.method === 'HEAD' ? new Response(null, hit) : hit;

  let res;
  try {
    res = await fetch(upstream, { redirect: 'follow' });
  } catch (err) {
    return new Response(`No se pudo conectar con ${upstream}: ${err}`, { status: 502 });
  }
  if (!res.ok) return new Response(`No se pudo bajar ${upstream} (${res.status})`, { status: res.status });
  const headers = new Headers();
  for (const h of ['content-type', 'content-length', 'etag']) {
    const v = res.headers.get(h);
    if (v) headers.set(h, v);
  }
  if (upstream.endsWith('.mjs')) headers.set('content-type', 'text/javascript; charset=utf-8');
  if (upstream.endsWith('.wasm')) headers.set('content-type', 'application/wasm');
  headers.set('cache-control', `public, max-age=${MONTH}`);
  const out = new Response(res.body, { status: 200, headers });
  ctx.waitUntil(cache.put(key, out.clone()));
  return request.method === 'HEAD' ? new Response(null, out) : out;
}
