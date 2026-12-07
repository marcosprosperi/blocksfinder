import { StrictMode, useCallback, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { listItems, type Item } from './db';
import Export from './Export';
import Inventory from './Inventory';
import Scan from './Scan';
import './styles.css';

type Tab = 'scan' | 'inventory' | 'export';

function App() {
  const [tab, setTab] = useState<Tab>('scan');
  const [items, setItems] = useState<Item[]>([]);
  const reload = useCallback(() => {
    listItems().then(setItems);
  }, []);
  useEffect(reload, [reload]);

  return (
    <>
      <header>
        <h1>Blocksfinder</h1>
      </header>
      <main>
        {tab === 'scan' && <Scan onSaved={reload} />}
        {tab === 'inventory' && <Inventory items={items} reload={reload} />}
        {tab === 'export' && <Export items={items} reload={reload} />}
      </main>
      <nav>
        <button className={tab === 'scan' ? 'active' : ''} onClick={() => setTab('scan')}>📷<span>Escanear</span></button>
        <button className={tab === 'inventory' ? 'active' : ''} onClick={() => setTab('inventory')}>📦<span>Inventario</span></button>
        <button className={tab === 'export' ? 'active' : ''} onClick={() => setTab('export')}>🧩<span>¿Qué armo?</span></button>
      </nav>
    </>
  );
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
