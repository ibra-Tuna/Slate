import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import { startBoot } from './boot/boot';
import { prefetchPanelData } from './boot/preload';
import { bootstrap, hydrate } from './bootstrap';
import { recoverToNewSession } from './lib/projectActions';
import { ErrorBoundary } from './primitives/ErrorBoundary';
import { commands } from './shared/bindings';
import { flushPersistence } from './store/persistence';
import './design/index.css';

type BootWatchdog = { fail?: (reason: unknown) => void; ready?: () => void };
const watchdog = (window as unknown as { __slateBootWatchdog?: BootWatchdog }).__slateBootWatchdog;
const PRELOAD_RELOAD_KEY = 'slate.preloadReloaded';

const rootEl = document.getElementById('root');
if (!rootEl) throw new Error('#root missing from index.html');

function reportBootFailure(reason: unknown): void {
  const detail = reason instanceof Error ? reason.message : String(reason ?? 'Unknown startup error');
  void commands.appBootEvent('error', detail).catch(() => {});
}

// Starts the static boot overlay from index.html before the module graph resolves.
const boot = startBoot();
window.addEventListener('vite:preloadError', event => {
  // Reload at most once per app session; a persistent missing chunk must reach the error
  // boundary/diagnostics instead of looping forever.
  if (sessionStorage.getItem(PRELOAD_RELOAD_KEY)) return;
  event.preventDefault();
  sessionStorage.setItem(PRELOAD_RELOAD_KEY, '1');
  window.location.reload();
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

  const storePromise = bootstrap();
  const hydrationPromise = storePromise.then(store => hydrate(store));
  // Only settings/workspace hydration + the mounted shell gate visibility. Chunks and panel
  // data prefetch run after boot on idle so a slow disk/API never holds the overlay.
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
      void boot.done.then(() => {
        void commands.appBootEvent('ready', '').catch(() => {});
        const idle = (fn: () => void) => {
          const w = window as unknown as { requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number };
          if (typeof w.requestIdleCallback === 'function') w.requestIdleCallback(fn, { timeout: 3000 });
          else window.setTimeout(fn, 600);
        };
        idle(() => { void prefetchPanelData(store, hydration).catch(() => {}); });
      });
    } catch (err) {
      fail(err);
    }
  })();
}
