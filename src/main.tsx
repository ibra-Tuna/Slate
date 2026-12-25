import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import { startBoot } from './boot/boot';
import { prefetchPanelData, preloadChunks } from './boot/preload';
import { bootstrap, hydrate } from './bootstrap';
import { recoverToNewSession } from './lib/projectActions';
import { ErrorBoundary } from './primitives/ErrorBoundary';
import { flushPersistence } from './store/persistence';
import './design/index.css';

const rootEl = document.getElementById('root');
if (!rootEl) throw new Error('#root missing from index.html');

/** Static icon sprite is inline in index.html; resolve once its symbols exist. */
function iconsReady(): Promise<void> {
  return new Promise(resolve => {
    if (document.querySelector('.sprite symbol')) { resolve(); return; }
    let frames = 0;
    const tick = () => {
      if (document.querySelector('.sprite symbol') || frames++ > 60) resolve();
      else requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
}

// Starts the static boot overlay from index.html before the module graph resolves.
const boot = startBoot();

if (import.meta.env.MODE === 'mock' && location.hash === '#icons') {
  // Dev-only icon contact sheet; never part of a production build.
  document.getElementById('slate-boot')?.remove();
  document.getElementById('slate-titlebar')?.remove();
  document.documentElement.dataset.boot = 'ready';
  rootEl.removeAttribute('inert');
  void import('./dev/IconGallery').then(({ IconGallery }) => createRoot(rootEl).render(<IconGallery />));
} else {
  // The React shell mounts hidden/inert until boot reaches 100%, then TitleBar swaps in.
  rootEl.setAttribute('inert', '');
  window.addEventListener('error', e => { if (e.error) boot.fail(e.error); });
  window.addEventListener('unhandledrejection', e => boot.fail(e.reason));

  boot.track('fonts', document.fonts?.ready ?? Promise.resolve());
  boot.track('icons', iconsReady());
  boot.track('chunks', preloadChunks());

  const storePromise = bootstrap();
  const hydrationPromise = storePromise.then(store => hydrate(store));
  boot.track('bootstrap', hydrationPromise.then(h => h.settings));

  void (async () => {
    try {
      const store = await storePromise;
      const hydration = await hydrationPromise;
      createRoot(rootEl).render(
        <StrictMode>
          <ErrorBoundary
            variant="app"
            onReload={async () => { try { await flushPersistence(store, true); } catch { /* reload */ } window.location.reload(); }}
            onStartNewSession={() => recoverToNewSession(store)}
          >
            <App store={store} onShellReady={boot.shellReady} />
          </ErrorBoundary>
        </StrictMode>,
      );
      boot.track('prefetch', prefetchPanelData(store, hydration));
    } catch (err) {
      boot.fail(err);
    }
  })();
}
