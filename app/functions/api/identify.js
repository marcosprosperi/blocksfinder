// Cloudflare Pages Function: reenvía la foto a Brickognize desde el servidor,
// así la app no depende de que Brickognize acepte llamadas directas del navegador.
const ENDPOINT = 'https://api.brickognize.com/predict/parts/';
const MAX_BYTES = 5 * 1024 * 1024;

export async function onRequestPost({ request }) {
  const len = Number(request.headers.get('content-length') || 0);
  if (len > MAX_BYTES) return new Response('Imagen demasiado grande', { status: 413 });
  const res = await fetch(ENDPOINT, {
    method: 'POST',
    body: request.body,
    headers: { 'content-type': request.headers.get('content-type') || '' },
  });
  return new Response(res.body, {
    status: res.status,
    headers: { 'content-type': res.headers.get('content-type') || 'application/json' },
  });
}
