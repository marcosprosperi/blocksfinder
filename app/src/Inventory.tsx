import { useMemo, useState } from 'react';
import { COLORS, colorById } from './colors';
import { addItems, deleteItem, itemKey, putItem, type Item, type Match } from './db';

export default function Inventory({ items, reload }: { items: Item[]; reload: () => void }) {
  const [q, setQ] = useState('');
  const [editing, setEditing] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);

  const filtered = useMemo(() => {
    const s = q.trim().toLowerCase();
    if (!s) return items;
    return items.filter((it) =>
      [it.name, it.partNum, it.colorName, it.notes ?? ''].some((v) => v.toLowerCase().includes(s)),
    );
  }, [items, q]);

  const total = items.reduce((s, it) => s + it.quantity, 0);

  async function setQty(it: Item, quantity: number) {
    await putItem({ ...it, quantity: Math.max(0, quantity) });
    reload();
  }

  async function save(old: Item, changed: Item) {
    const key = itemKey(changed.partNum, changed.colorName, changed.name);
    if (key !== old.key) {
      // Cambió la pieza o el color: se mueve (y se suma si ya existía).
      await deleteItem(old.key);
      const { key: _k, updatedAt: _u, ...rest } = changed;
      await addItems([rest]);
    } else {
      await putItem(changed);
    }
    setEditing(null);
    reload();
  }

  async function remove(it: Item) {
    if (!confirm(`¿Borrar "${it.name}" (${it.colorName}) del inventario?`)) return;
    await deleteItem(it.key);
    reload();
  }

  return (
    <div className="inventory">
      <p className="summary">
        <strong>{items.length}</strong> tipos de pieza · <strong>{total}</strong> piezas en total
      </p>
      <input className="search" placeholder="Buscar por nombre, número o color" value={q} onChange={(e) => setQ(e.target.value)} />
      <button onClick={() => setAdding(!adding)}>{adding ? 'Cancelar' : '+ Agregar a mano'}</button>
      {adding && (
        <Editor
          item={{ key: '', partNum: '', name: '', colorId: 0, colorName: 'Negro', quantity: 1, match: 'exacta', updatedAt: 0 }}
          onSave={async (it) => {
            const { key: _k, updatedAt: _u, ...rest } = it;
            await addItems([rest]);
            setAdding(false);
            reload();
          }}
          onCancel={() => setAdding(false)}
        />
      )}

      {items.length === 0 && <p className="hint">Todavía no hay piezas. Empezá sacando una foto.</p>}
      <ul className="items">
        {filtered.map((it) => (
          <li key={it.key}>
            <div className="thumbs">
              {it.thumb && <img src={it.thumb} alt="" />}
              {it.refImg && <img src={it.refImg} alt="Referencia LEGO" className="ref" />}
              {!it.thumb && !it.refImg && <div className="noimg">?</div>}
            </div>
            <div className="info">
              <strong>{it.name}</strong>
              <span className="meta">
                <span className="swatch" style={{ background: colorById(it.colorId ?? -1)?.hex ?? '#ccc' }} />
                {it.colorName} · {it.partNum ? `LEGO ${it.partNum}` : 'sin número'} · {it.match}
              </span>
              {it.notes && <span className="meta">{it.notes}</span>}
              <div className="row">
                <button onClick={() => setQty(it, it.quantity - 1)}>−</button>
                <span className="qtyv">{it.quantity}</span>
                <button onClick={() => setQty(it, it.quantity + 1)}>+</button>
                <button onClick={() => setEditing(editing === it.key ? null : it.key)}>Editar</button>
                <button className="danger" onClick={() => remove(it)}>Borrar</button>
              </div>
              {editing === it.key && (
                <Editor item={it} onSave={(changed) => save(it, changed)} onCancel={() => setEditing(null)} />
              )}
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}

function Editor({ item, onSave, onCancel }: { item: Item; onSave: (it: Item) => void; onCancel: () => void }) {
  const [it, setIt] = useState(item);
  return (
    <div className="editor">
      <input placeholder="Nombre / descripción" value={it.name} onChange={(e) => setIt({ ...it, name: e.target.value })} />
      <input placeholder="Nº LEGO" value={it.partNum} onChange={(e) => setIt({ ...it, partNum: e.target.value })} />
      <div className="row">
        <select
          value={it.colorId ?? ''}
          onChange={(e) => {
            const c = colorById(Number(e.target.value))!;
            setIt({ ...it, colorId: c.id, colorName: c.name });
          }}
        >
          {it.colorId === null && <option value="">{it.colorName || 'Color'}</option>}
          {COLORS.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select>
        <select value={it.match} onChange={(e) => setIt({ ...it, match: e.target.value as Match })}>
          <option value="exacta">exacta</option>
          <option value="parecida">parecida</option>
          <option value="sin_equivalente">sin equivalente</option>
        </select>
        <input
          type="number" min={0} className="qty" value={it.quantity}
          onChange={(e) => setIt({ ...it, quantity: Math.max(0, Number(e.target.value) || 0) })}
        />
      </div>
      <input placeholder="Notas" value={it.notes ?? ''} onChange={(e) => setIt({ ...it, notes: e.target.value })} />
      <div className="row">
        <button className="primary" disabled={!it.name.trim() && !it.partNum.trim()} onClick={() => onSave(it)}>Guardar</button>
        <button onClick={onCancel}>Cancelar</button>
      </div>
    </div>
  );
}
