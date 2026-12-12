/** Platform facts the UI forks on (title bar insets, shortcut glyphs). */
export type Os = 'mac' | 'windows' | 'linux';

export function detectOs(nav: Pick<Navigator, 'userAgent'> | undefined = globalThis.navigator): Os {
  const ua = nav?.userAgent ?? '';
  if (/Mac|iPhone|iPad/i.test(ua)) return 'mac';
  if (/Win/i.test(ua)) return 'windows';
  return 'linux';
}

export const os: Os = detectOs();
export const isMac = os === 'mac';

/** True inside the Tauri webview (the IPC bridge is injected before any script runs). */
export function isTauri(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
}
