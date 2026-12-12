import { useEffect } from 'react';
import { isTextField } from './useGlobalShortcuts';

/** True where the WebView's own context menu stays available (D-13). */
export function allowsNativeContextMenu(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false;
  if (isTextField(target)) return true;
  return !!target.closest('.xterm, [data-native-context-menu]');
}

/**
 * Suppresses the WebView default context menu except in text inputs and the terminal
 * (Decision D-13). Our own ContextMenus call preventDefault themselves and are unaffected.
 */
export function useSuppressNativeContextMenu() {
  useEffect(() => {
    const onMenu = (e: MouseEvent) => {
      if (!allowsNativeContextMenu(e.target)) e.preventDefault();
    };
    window.addEventListener('contextmenu', onMenu);
    return () => window.removeEventListener('contextmenu', onMenu);
  }, []);
}
