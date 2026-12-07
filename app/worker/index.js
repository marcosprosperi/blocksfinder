// Cloudflare Worker: sirve la app (carpeta dist) y hace de intermediario con
// Brickognize en /api/identify, así la app no depende de que Brickognize
// acepte llamadas directas del navegador.
const BRICKOGNIZE = 'https://api.brickognize.com/predict/parts/';
const MAX_BYTES = 5 * 1024 * 1024;

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === '/api/identify') {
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
    return env.ASSETS.fetch(request);
  },
};
