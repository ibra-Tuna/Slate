import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import { BOOT, startBoot } from './boot/boot';
import { bootstrap, hydrate } from './bootstrap';
import './design/index.css';

const root = document.getElementById('root');
if (!root) throw new Error('#root missing from index.html');

// Starts the static boot overlay from index.html before the module graph resolves.
const boot = startBoot();

if (import.meta.env.MODE === 'mock' && location.hash === '#icons') {
  // Dev-only icon contact sheet; never part of a production build.
  boot.skip();
  void import('./dev/IconGallery').then(({ IconGallery }) => createRoot(root).render(<IconGallery />));
} else {
  // A render crash must not leave the static overlay up forever.
  window.addEventListener('error', e => { if (e.error) boot.fail(e.error); });
  window.addEventListener('unhandledrejection', e => boot.fail(e.reason));

  void bootstrap().then(store => {
    createRoot(root).render(
      <StrictMode>
        <App store={store} onShellReady={boot.shellReady} />
      </StrictMode>,
    );
    const hydration = hydrate(store);
    // Settings gate the shell; fonts and the daemon only advance the bar and may time out.
    boot.track('settings', hydration.settings, BOOT.settingsTimeout);
    boot.track('daemon', hydration.daemon, BOOT.daemonTimeout);
    boot.track('fonts', document.fonts?.ready ?? Promise.resolve(), BOOT.fontsTimeout);
  });
}
