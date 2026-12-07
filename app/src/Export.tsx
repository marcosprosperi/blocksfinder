import { useRef, useState } from 'react';
import { download, fromCatalogCsv, toCatalogCsv, toRebrickableCsv } from './csv';
import { addItems, type Item } from './db';

export default function Export({ items, reload }: { items: Item[]; reload: () => void }) {
  const fileRef = useRef<HTMLInputElement>(null);
  const [msg, setMsg] = useState('');

  function exportRebrickable() {
    const { csv, skipped } = toRebrickableCsv(items);
    download('blocksfinder-rebrickable.csv', csv);
    setMsg(skipped ? `${skipped} tipos de pieza quedaron afuera por no tener número LEGO o color.` : '');
  }

  async function importCatalog(file: File | undefined) {
    if (!file) return;
    const rows = fromCatalogCsv(await file.text()).filter((r) => r.quantity > 0);
    await addItems(rows);
    reload();
    setMsg(`Se importaron ${rows.length} tipos de pieza (las filas sin cantidad se saltean).`);
  }

  return (
    <div className="export">
      <section>
        <h2>¿Qué puedo armar?</h2>
        <p>
          Descargá tu inventario en formato Rebrickable. En <a href="https://rebrickable.com" target="_blank" rel="noreferrer">rebrickable.com</a>{' '}
          (cuenta gratis) creá una lista de piezas (<em>Part Lists</em>), importá este archivo y
          después usá la función <em>Build</em> para ver qué sets y modelos podés armar y qué te falta.
        </p>
        <button className="primary" onClick={exportRebrickable} disabled={!items.length}>
          Descargar para Rebrickable
        </button>
      </section>
      <section>
        <h2>Copia del catálogo</h2>
        <p>Mismo formato que <code>catalogo.csv</code> del repo, para guardar una copia o editar en una planilla.</p>
        <button onClick={() => download('catalogo.csv', toCatalogCsv(items))} disabled={!items.length}>
          Descargar catalogo.csv
        </button>
      </section>
      <section>
        <h2>Importar</h2>
        <p>Sumá al inventario las piezas de un <code>catalogo.csv</code>.</p>
        <input ref={fileRef} type="file" accept=".csv,text/csv" hidden onChange={(e) => { importCatalog(e.target.files?.[0]); e.target.value = ''; }} />
        <button onClick={() => fileRef.current?.click()}>Importar catalogo.csv</button>
      </section>
      {msg && <p className="ok">{msg}</p>}
    </div>
  );
}
