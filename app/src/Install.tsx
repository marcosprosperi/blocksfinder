import { useEffect, useState } from 'react';

interface BeforeInstallPromptEvent extends Event {
  prompt(): Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

const isStandalone = () =>
  window.matchMedia('(display-mode: standalone)').matches ||
  (navigator as Navigator & { standalone?: boolean }).standalone === true;

/** Botón "Instalar" en el encabezado y ayuda para cuando el navegador no ofrece instalar. */
export function useInstall() {
  const [prompt, setPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const [installed, setInstalled] = useState(isStandalone());
  const [help, setHelp] = useState(false);

  useEffect(() => {
    const onPrompt = (e: Event) => {
      e.preventDefault();
      setPrompt(e as BeforeInstallPromptEvent);
    };
    const onInstalled = () => setInstalled(true);
    window.addEventListener('beforeinstallprompt', onPrompt);
    window.addEventListener('appinstalled', onInstalled);
    return () => {
      window.removeEventListener('beforeinstallprompt', onPrompt);
      window.removeEventListener('appinstalled', onInstalled);
    };
  }, []);

  async function install() {
    if (prompt) {
      await prompt.prompt();
      const { outcome } = await prompt.userChoice;
      if (outcome === 'accepted') setInstalled(true);
      setPrompt(null);
    } else {
      setHelp((h) => !h);
    }
  }

  return { installed, install, help, closeHelp: () => setHelp(false) };
}

export function InstallHelp({ onClose }: { onClose: () => void }) {
  const ua = navigator.userAgent;
  const ios = /iPhone|iPad|iPod/.test(ua);
  const inApp = /FBAN|FBAV|Instagram|WhatsApp|Line\/|GSA\//.test(ua);
  return (
    <div className="install-help">
      {inApp ? (
        <p>
          Estás dentro de otra app (WhatsApp, Gmail, etc.) y desde ahí no se puede instalar. Abrí este link en{' '}
          {ios ? 'Safari' : 'Chrome'} (menú ⋮ o ⋯ → "Abrir en el navegador") y volvé a tocar "Instalar".
        </p>
      ) : ios ? (
        <p>
          En iPhone: abrila en <strong>Safari</strong>, tocá el botón <strong>Compartir</strong> (el cuadrado con la
          flecha) y elegí <strong>Agregar a inicio</strong>.
        </p>
      ) : (
        <p>
          En Android: abrila en <strong>Chrome</strong>, tocá el menú <strong>⋮</strong> y elegí{' '}
          <strong>Instalar app</strong> o <strong>Agregar a la pantalla principal</strong>. Si no aparece, recargá la
          página una vez y probá de nuevo.
        </p>
      )}
      <button onClick={onClose}>Entendido</button>
    </div>
  );
}
