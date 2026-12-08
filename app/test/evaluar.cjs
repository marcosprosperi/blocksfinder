// Mide la detección contra piezas marcadas a mano (test/*.gt.json).
// Uso: node test/evaluar.cjs <gt.json> <salida.json> [ia=1] [carpetaModelos]
// Necesita `npx vite --port 5173` corriendo. Los archivos de la IA se sirven
// desde carpetaModelos (estructura /hf/... y /ort/...), si se indica.
const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');

(async () => {
  const [gtFile, outFile, ai = '1', models, samOpts = '{}'] = process.argv.slice(2);
  const gt = JSON.parse(fs.readFileSync(gtFile, 'utf8'));
  const photo = path.resolve(path.dirname(gtFile), '..', '..', gt.foto);
  const b = await chromium.launch();
  const ctx = await b.newContext({ serviceWorkers: 'block' });
  const p = await ctx.newPage();
  const logs = [];
  p.on('console', (m) => (m.type() === 'error' || m.text().startsWith('[sam]') ? logs.push(m.text().slice(0, 200)) : null));
  if (models) {
    const disk = (r) => {
      const f = models + new URL(r.request().url()).pathname;
      if (!fs.existsSync(f)) return r.fulfill({ status: 404 });
      const ct = f.endsWith('.mjs') ? 'text/javascript' : f.endsWith('.wasm') ? 'application/wasm' : f.endsWith('.json') ? 'application/json' : 'application/octet-stream';
      return r.fulfill({ path: f, contentType: ct });
    };
    await p.route(/\/(hf|ort)\//, disk);
  }
  await p.route('**/__foto__', (r) => r.fulfill({ path: photo, contentType: 'image/jpeg' }));
  await p.goto('http://localhost:5173/');
  const t0 = Date.now();
  const res = await p.evaluate(async ([useAi, samOpts]) => {
    const seg = await import('/src/segment.ts');
    globalThis.__BLOCKSFINDER_SAM__ = JSON.parse(samOpts);
    const blob = await (await fetch('/__foto__')).blob();
    const img = await seg.loadImage(blob);
    let aiError = null;
    const dets = await seg.segment(img, { threshold: JSON.parse(samOpts).threshold ?? 17, ai: useAi, debug: true, onAiError: (e) => (aiError = String(e)) });
    return { aiError, W: dets[0]?.debug.W, H: dets[0]?.debug.H, dets: dets.map((d) => d.debug.pixels) };
  }, [ai === '1', samOpts]);
  const secs = (Date.now() - t0) / 1000;
  const { W, H, dets } = res;
  const label = new Int32Array(W * H).fill(-1);
  dets.forEach((px, i) => px.forEach((j) => (label[j] = i)));
  const hits = dets.map(() => []);
  const where = gt.piezas.map(([x, y], g) => {
    let best = -1, bd = 1e9;
    for (let dy = -4; dy <= 4; dy++)
      for (let dx = -4; dx <= 4; dx++) {
        const xx = x + dx, yy = y + dy;
        if (xx < 0 || yy < 0 || xx >= W || yy >= H) continue;
        const l = label[yy * W + xx];
        if (l >= 0 && dx * dx + dy * dy < bd) { bd = dx * dx + dy * dy; best = l; }
      }
    if (best >= 0) hits[best].push(g);
    return best;
  });
  const ok = where.filter((d) => d >= 0 && hits[d].length === 1).length;
  const merged = where.filter((d) => d >= 0 && hits[d].length > 1).length;
  const missed = where.filter((d) => d < 0).length;
  const empty = hits.filter((h) => h.length === 0).length;
  const summary = {
    piezas: gt.piezas.length, detecciones: dets.length, bien: ok,
    juntas: merged, perdidas: missed, sobrantes: empty, segundos: secs, errorIA: res.aiError,
  };
  console.log(JSON.stringify(summary));
  fs.writeFileSync(outFile, JSON.stringify({ summary, W, H, dets, where, hits }));
  if (logs.length) console.log(logs.slice(0, 5).join('\n'));
  await b.close();
})();
