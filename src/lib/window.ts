import { isTauri } from './platform';

/** Window controls (§5.6 TitleBar). No-ops in a plain browser; IPC failures never surface as unhandled rejections. */
async function withWindow<T>(fn: (w: import('@tauri-apps/api/window').Window) => Promise<T>, fallback: T): Promise<T> {
  if (!isTauri()) return fallback;
  try {
    const { getCurrentWindow } = await import('@tauri-apps/api/window');
    return await fn(getCurrentWindow());
  } catch {
    return fallback;
  }
}

export const windowControls = {
  minimize: () => withWindow(w => w.minimize(), undefined),
  toggleMaximize: () => withWindow(w => w.toggleMaximize(), undefined),
  close: () => withWindow(w => w.close(), undefined),
  startDragging: () => withWindow(w => w.startDragging(), undefined),
  isMaximized: () => withWindow(w => w.isMaximized(), false),
  /** Returns a safe unlisten (never throws or rejects, even after the IPC bridge is gone). */
  onResized: (cb: () => void) =>
    withWindow(async w => {
      const un = await w.onResized(cb);
      return () => { void Promise.resolve().then(un).catch(() => {}); };
    }, null as null | (() => void)),
  /** Fullscreen through the DOM API (no extra window capability needed). */
  toggleFullscreen: async () => {
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else await document.documentElement.requestFullscreen();
    } catch {
      /* not allowed here */
    }
  },
};
