import { isTauri } from './platform';

const SAFE = /^(https?:|mailto:)/i;

/**
 * Opens a link from model output outside the app (§5.6 Text): http(s) and mailto go to the
 * system opener; any other scheme is refused (model text is untrusted).
 */
export async function openExternal(href: string): Promise<boolean> {
  if (!SAFE.test(href.trim())) return false;
  if (isTauri()) {
    const { openUrl } = await import('@tauri-apps/plugin-opener');
    await openUrl(href);
  } else {
    window.open(href, '_blank', 'noopener,noreferrer');
  }
  return true;
}
