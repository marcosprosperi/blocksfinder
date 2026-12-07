// Cliente de Brickognize (https://brickognize.com): identifica una pieza por foto
// y devuelve candidatos con número de pieza (numeración BrickLink).

export interface Candidate {
  id: string; // número de pieza
  name: string;
  imgUrl?: string;
  score: number; // 0-1
}

// En Cloudflare Pages se usa el intermediario de functions/api/identify.js.
// Si no está (por ejemplo, en desarrollo local), se llama directo a Brickognize.
const PROXY = '/api/identify';
const DIRECT = 'https://api.brickognize.com/predict/parts/';

export async function identify(image: Blob): Promise<Candidate[]> {
  const form = () => {
    const f = new FormData();
    f.append('query_image', image, 'pieza.jpg');
    return f;
  };
  let res = await fetch(PROXY, { method: 'POST', body: form() }).catch(() => null);
  if (!res || res.status === 404 || res.status === 405) {
    res = await fetch(DIRECT, { method: 'POST', body: form() });
  }
  if (!res.ok) throw new Error(`Brickognize respondió ${res.status}`);
  const data = (await res.json()) as {
    items?: { id: string; name: string; img_url?: string; score?: number }[];
  };
  return (data.items ?? []).slice(0, 5).map((it) => ({
    id: it.id,
    name: it.name,
    imgUrl: it.img_url,
    score: it.score ?? 0,
  }));
}

/** Corre tareas de a pocas a la vez para no saturar el servicio. */
export async function runLimited<T>(tasks: (() => Promise<T>)[], limit = 3): Promise<void> {
  let i = 0;
  const worker = async () => {
    while (i < tasks.length) {
      const t = tasks[i++];
      await t().catch(() => undefined);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, tasks.length) }, worker));
}
