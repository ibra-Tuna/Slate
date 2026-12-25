import { useLayoutEffect, useRef } from 'react';

/**
 * Captures the focused element when `active` turns true and restores it when it turns false
 * (for surfaces that are not LayerStack layers). Layers get this from LayerStack.
 */
export function useFocusReturn(active: boolean) {
  const opener = useRef<HTMLElement | null>(null);
  useLayoutEffect(() => {
    if (!active) return;
    opener.current = document.activeElement as HTMLElement | null;
    return () => {
      const el = opener.current;
      opener.current = null;
      if (el && el.isConnected) el.focus({ preventScroll: true });
      else if (document.getElementById('composer-input')) document.getElementById('composer-input')!.focus({ preventScroll: true });
    };
  }, [active]);
}
