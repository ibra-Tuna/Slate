import { isTauri } from './platform';

const MIN_ZOOM = 0.5;
const MAX_ZOOM = 3;
const STEP = 1.1;

let zoomLevel = 1;

/** UI-18: zoom the whole webview. Falls back to CSS zoom when the Tauri capability is absent. */
export async function setZoomLevel(next: number): Promise<void> {
  const z = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, Math.round(next * 100) / 100));
  zoomLevel = z;
  if (isTauri()) {
    try {
      const { getCurrentWebview } = await import('@tauri-apps/api/webview');
      await getCurrentWebview().setZoom(z);
      document.documentElement.style.zoom = '';
      return;
    } catch {
      /* capability absent: use the CSS fallback below */
    }
  }
  document.documentElement.style.zoom = z === 1 ? '' : String(z);
}

export const zoomLevelNow = () => zoomLevel;
export const zoomIn = () => setZoomLevel(zoomLevel * STEP);
export const zoomOut = () => setZoomLevel(zoomLevel / STEP);
export const zoomReset = () => setZoomLevel(1);
