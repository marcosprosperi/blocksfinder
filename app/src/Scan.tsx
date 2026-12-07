import { useEffect, useRef, useState } from 'react';
import { identify, runLimited, type Candidate } from './brickognize';
import { COLORS, colorById } from './colors';
import { addItems, type Match } from './db';
import { loadImage, segment, type Detection } from './segment';
import { checkDuplicate, rememberPhoto } from './photoHash';

interface Review {
  det: Detection;
  include: boolean;
  status: 'loading' | 'done' | 'error';
  candidates: Candidate[];
  partNum: string;
  name: string;
  refImg?: string;
  colorId: number;
  quantity: number;
  match: Match;
}

export default function Scan({ onSaved }: { onSaved: () => void }) {
  const cameraRef = useRef<HTMLInputElement>(null);
  const galleryRef = useRef<HTMLInputElement>(null);
  const [ai, setAi] = useState(() => localStorage.getItem('blocksfinder.ai') !== '0');
  const [progress, setProgress] = useState('');
  const [aiError, setAiError] = useState('');
  const [img, setImg] = useState<ImageBitmap | null>(null);
  const [imgUrl, setImgUrl] = useState<string>('');
  const [threshold, setThreshold] = useState(20);
  const [busy, setBusy] = useState(false);
  const [reviews, setReviews] = useState<Review[]>([]);
  const [dupWarning, setDupWarning] = useState(false);
  const [hash, setHash] = useState<string>('');
  const [message, setMessage] = useState('');

  async function onFile(file: File | undefined) {
    if (!file) return;
    setMessage('');
    const bmp = await loadImage(file);
    setImg(bmp);
    setImgUrl((old) => {
      if (old) URL.revokeObjectURL(old);
      return URL.createObjectURL(file);
    });
    const { hash, duplicate } = checkDuplicate(bmp);
    setHash(hash);
    setDupWarning(duplicate);
  }

  // Separar piezas cada vez que cambia la foto o la sensibilidad.
  useEffect(() => {
    if (!img) return;
    let cancelled = false;
    setBusy(true);
    const t = setTimeout(async () => {
      setAiError('');
      setProgress('Buscando piezas…');
      const dets = await segment(img, {
        threshold,
        ai,
        onProgress: (msg) => !cancelled && setProgress(msg),
        onAiError: (err) => {
          console.error(err);
          if (!cancelled)
            setAiError(
              `No se pudo usar la IA, se muestran las piezas encontradas sin ella. Detalle: ${
                err instanceof Error ? err.message : String(err)
              }`,
            );
        },
      });
      if (cancelled) return;
      setBusy(false);
      setProgress('');
      setReviews(
        dets.map((det) => ({
          det, include: true, status: 'loading', candidates: [],
          partNum: '', name: '', colorId: det.color.id, quantity: 1, match: 'parecida',
        })),
      );
      await runLimited(
        dets.map((det) => async () => {
          try {
            const candidates = await identify(det.blob);
            if (cancelled) return;
            const top = candidates[0];
            update(det.id, {
              status: 'done', candidates,
              partNum: top?.id ?? '', name: top?.name ?? '', refImg: top?.imgUrl,
              match: top ? (top.score >= 0.85 ? 'exacta' : 'parecida') : 'sin_equivalente',
            });
          } catch {
            if (!cancelled) update(det.id, { status: 'error' });
          }
        }),
      );
    }, 150);
    return () => {
      cancelled = true;
      clearTimeout(t);
    };
  }, [img, threshold, ai]);

  function update(id: string, patch: Partial<Review>) {
    setReviews((rs) => rs.map((r) => (r.det.id === id ? { ...r, ...patch } : r)));
  }

  function pick(id: string, c: Candidate) {
    update(id, { partNum: c.id, name: c.name, refImg: c.imgUrl, match: c.score >= 0.85 ? 'exacta' : 'parecida' });
  }

  const chosen = reviews.filter((r) => r.include);

  async function save() {
    await addItems(
      chosen.map((r) => {
        const color = colorById(r.colorId)!;
        return {
          partNum: r.partNum.trim(),
          name: r.name.trim() || 'Pieza sin identificar',
          colorId: color.id,
          colorName: color.name,
          quantity: r.quantity,
          match: r.partNum.trim() ? r.match : 'sin_equivalente',
          thumb: r.det.thumb,
          refImg: r.refImg,
        };
      }),
    );
    rememberPhoto(hash);
    const total = chosen.reduce((s, r) => s + r.quantity, 0);
    setMessage(`Se agregaron ${total} piezas al inventario. Poné estas piezas en la caja de "ya catalogadas".`);
    setReviews([]);
    setImg(null);
    setImgUrl('');
    onSaved();
  }

  return (
    <div className="scan">
      <input
        ref={cameraRef} type="file" accept="image/*" capture="environment" hidden
        onChange={(e) => { onFile(e.target.files?.[0]); e.target.value = ''; }}
      />
      <input
        ref={galleryRef} type="file" accept="image/*" hidden
        onChange={(e) => { onFile(e.target.files?.[0]); e.target.value = ''; }}
      />
      <div className="pick">
        <button className="primary big" onClick={() => cameraRef.current?.click()}>
          📷 {img ? 'Otra foto' : 'Sacar foto'}
        </button>
        <button className="big" onClick={() => galleryRef.current?.click()}>
          🖼️ Elegir de la galería
        </button>
      </div>
      <label className="check">
        <input
          type="checkbox" checked={ai}
          onChange={(e) => {
            setAi(e.target.checked);
            localStorage.setItem('blocksfinder.ai', e.target.checked ? '1' : '0');
          }}
        />
        Separar con IA las piezas que se tocan (la primera vez baja el modelo de IA)
      </label>
      {!img && (
        <p className="hint">
          Poné las piezas separadas sobre un fondo liso, con buena luz, y que no se toquen entre sí.
        </p>
      )}
      {message && <p className="ok">{message}</p>}

      {img && (
        <>
          {dupWarning && (
            <p className="warn">Esta foto se parece mucho a una que ya cargaste. ¿Son las mismas piezas?</p>
          )}
          <div className="photo" style={{ aspectRatio: `${img.width} / ${img.height}` }}>
            <img src={imgUrl} alt="Foto de las piezas" />
            {reviews.map((r, i) => (
              <button
                key={r.det.id}
                className={`box ${r.include ? '' : 'off'}`}
                style={{
                  left: `${(r.det.box.x / img.width) * 100}%`,
                  top: `${(r.det.box.y / img.height) * 100}%`,
                  width: `${(r.det.box.w / img.width) * 100}%`,
                  height: `${(r.det.box.h / img.height) * 100}%`,
                }}
                onClick={() => update(r.det.id, { include: !r.include })}
              >
                <span>{i + 1}</span>
              </button>
            ))}
          </div>
          <label className="slider">
            Sensibilidad
            <input
              type="range" min={0} max={25} step={1} value={35 - threshold}
              onChange={(e) => setThreshold(35 - Number(e.target.value))}
            />
          </label>
          {busy && <p className="progress">{progress || 'Buscando piezas…'}</p>}
          {aiError && <p className="warn">{aiError}</p>}
          {!busy && (
            <p className="hint">
              {reviews.length} piezas encontradas. Tocá un recuadro para descartarlo. Si dos piezas quedaron en un
              mismo recuadro, separalas un poco y sacá otra foto.
            </p>
          )}

          <ul className="reviews">
            {reviews.map((r, i) => (
              <li key={r.det.id} className={r.include ? '' : 'off'}>
                <div className="thumbs">
                  <span className="num">{i + 1}</span>
                  <img src={r.det.thumb} alt="" />
                  {r.refImg && <img src={r.refImg} alt="Referencia LEGO" className="ref" />}
                </div>
                <div className="fields">
                  {r.status === 'loading' && <p className="hint">Identificando…</p>}
                  {r.status === 'error' && (
                    <p className="warn">No se pudo identificar. Completala a mano o dejala sin número.</p>
                  )}
                  {r.candidates.length > 1 && (
                    <select
                      value={r.partNum}
                      onChange={(e) => {
                        const c = r.candidates.find((c) => c.id === e.target.value);
                        if (c) pick(r.det.id, c);
                      }}
                    >
                      {r.candidates.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.id} · {c.name} ({Math.round(c.score * 100)}%)
                        </option>
                      ))}
                    </select>
                  )}
                  <div className="row">
                    <input
                      placeholder="Nº LEGO" value={r.partNum} className="part"
                      onChange={(e) => update(r.det.id, { partNum: e.target.value })}
                    />
                    <input
                      placeholder="Nombre" value={r.name}
                      onChange={(e) => update(r.det.id, { name: e.target.value })}
                    />
                  </div>
                  <div className="row">
                    <select
                      value={r.colorId}
                      onChange={(e) => update(r.det.id, { colorId: Number(e.target.value) })}
                    >
                      {COLORS.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                    </select>
                    <select value={r.match} onChange={(e) => update(r.det.id, { match: e.target.value as Match })}>
                      <option value="exacta">exacta</option>
                      <option value="parecida">parecida</option>
                      <option value="sin_equivalente">sin equivalente</option>
                    </select>
                    <input
                      type="number" min={1} value={r.quantity} className="qty"
                      onChange={(e) => update(r.det.id, { quantity: Math.max(1, Number(e.target.value) || 1) })}
                    />
                  </div>
                  <label className="check">
                    <input
                      type="checkbox" checked={r.include}
                      onChange={(e) => update(r.det.id, { include: e.target.checked })}
                    />
                    Incluir
                  </label>
                </div>
              </li>
            ))}
          </ul>
          {reviews.length > 0 && (
            <button className="primary big" onClick={save} disabled={chosen.length === 0}>
              Guardar {chosen.length} en el inventario
            </button>
          )}
        </>
      )}
    </div>
  );
}
