import { StrictMode, useCallback, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { listItems, type Item } from './db';
import Export from './Export';
import { InstallHelp, useInstall } from './Install';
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
  const { installed, install, help, closeHelp } = useInstall();

  return (
    <>
      <header>
        <h1>Blocksfinder</h1>
        {!installed && (
          <button className="install" onClick={install}>
            Instalar
          </button>
        )}
      </header>
      <main>
        {help && <InstallHelp onClose={closeHelp} />}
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

if ('serviceWorker' in navigator && import.meta.env.PROD) {
  navigator.serviceWorker.register('/sw.js').catch((e) => console.error('Service worker:', e));
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
