import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import { startBoot } from './boot/boot';
import { MODEL_WARM_TIMEOUT_MS, prefetchPanelData, preloadChunks, warmBootModels } from './boot/preload';
import { bootstrap, hydrate } from './bootstrap';
import { recoverToNewSession } from './lib/projectActions';
import { ErrorBoundary } from './primitives/ErrorBoundary';
import { commands } from './shared/bindings';
import { flushPersistence } from './store/persistence';
import './design/index.css';

type BootWatchdog = { fail?: (reason: unknown) => void; ready?: () => void; extend?: (ms: number) => void };
const watchdog = (window as unknown as { __slateBootWatchdog?: BootWatchdog }).__slateBootWatchdog;
const PRELOAD_RELOAD_KEY = 'slate.preloadReloaded';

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

function reportBootFailure(reason: unknown): void {
  const detail = reason instanceof Error ? reason.message : String(reason ?? 'Unknown startup error');
  void commands.appBootEvent('error', detail).catch(() => {});
}

// Starts the static boot overlay from index.html before the module graph resolves.
const boot = startBoot();
window.addEventListener('vite:preloadError', event => {
  // Reload at most once per app session; a persistent missing chunk reaches the boot failure UI
  // instead of looping forever.
  event.preventDefault();
  if (!sessionStorage.getItem(PRELOAD_RELOAD_KEY)) {
    sessionStorage.setItem(PRELOAD_RELOAD_KEY, '1');
    window.location.reload();
    return;
  }
  const err = new Error('A code chunk failed to load after an update. Reload Slate to try again.');
  boot.fail(err);
  watchdog?.fail?.(err);
});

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
  let bootFailureReported = false;
  const fail = (reason: unknown) => {
    // Runtime errors after a successful boot must not overwrite the ready startup marker.
    if (bootFailureReported || document.documentElement.dataset.boot === 'ready') return;
    bootFailureReported = true;
    boot.fail(reason);
    watchdog?.fail?.(reason);
    reportBootFailure(reason);
  };
  window.addEventListener('error', e => { if (e.error) fail(e.error); });
  window.addEventListener('unhandledrejection', e => fail(e.reason));

  // Show the hidden Tauri window as soon as the static boot overlay is in the DOM. This module
  // runs after the overlay markup, so don't wait for rAF/timers (hidden WebView2 throttles them).
  // If the module graph fails before this, Rust's short fallback timer shows the watchdog UI.
  void commands.appBootEvent('painted', '').catch(() => {});

  // The loading screen is the real loading experience: fonts, icons, bootstrap, every child
  // chunk and the panel data all settle before the overlay clears.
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
      // The loading screen is the real loading experience: fonts, icons, bootstrap, every child
      // chunk, panel data and local model warm-up all settle before the overlay clears.
      // Model loads have their own bounded timeout, so extend the pre-module watchdog only once
      // hydration has settled and the warm-up actually starts.
      const modelsPromise = warmBootModels(store, hydration);
      boot.setStatus('Warming local models\u2026');
      watchdog?.extend?.(MODEL_WARM_TIMEOUT_MS + 60_000);
      boot.track('models', modelsPromise.finally(() => {
        boot.setStatus('Starting Slate\u2026');
        watchdog?.extend?.(60_000);
      }));
      boot.track('prefetch', prefetchPanelData(store));
      void boot.done.then(() => {
        sessionStorage.removeItem(PRELOAD_RELOAD_KEY);
        void commands.appBootEvent('ready', '').catch(() => {});
      });
    } catch (err) {
      fail(err);
    }
  })();
}
