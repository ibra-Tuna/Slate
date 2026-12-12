import { isTauri } from './platform';

/** Window controls (§5.6 TitleBar). No-ops in a plain browser (mock mode, tests). */
async function win() {
  if (!isTauri()) return null;
  const { getCurrentWindow } = await import('@tauri-apps/api/window');
  return getCurrentWindow();
}
export const windowControls = {
  minimize: async () => (await win())?.minimize(),
  toggleMaximize: async () => (await win())?.toggleMaximize(),
  close: async () => (await win())?.close(),
  startDragging: async () => (await win())?.startDragging(),
  isMaximized: async () => (await (await win())?.isMaximized()) ?? false,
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
