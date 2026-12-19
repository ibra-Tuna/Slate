import { useLayoutEffect, useRef, useState } from 'react';

/** Keeps a docked panel mounted for its 200ms exit animation; reduced motion closes at once. */
export function usePanelClosing(open: boolean, docked: boolean): boolean {
  const prev = useRef(open);
  const [closing, setClosing] = useState(false);
  // Layout effect: a passive effect would let the panel paint hidden for one frame before the
  // exit animation starts, which makes the centre snap out and back in.
  useLayoutEffect(() => {
    const was = prev.current;
    prev.current = open;
    if (open) { setClosing(false); return; }
    if (!was || !docked) return;
    if (document.documentElement.dataset.motion === 'reduce') return;
    setClosing(true);
    const timer = window.setTimeout(() => setClosing(false), 200);
    return () => window.clearTimeout(timer);
  }, [open, docked]);
  return closing && !open;
}
