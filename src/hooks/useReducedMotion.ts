import { useEffect, useState } from 'react';
import { THEME_CHANGE_EVENT } from '../design/applyAppearance';
import { prefersReducedMotion } from '../lib/motionPref';

/**
 * Tracks Slate's resolved motion setting (`html[data-motion]`) and the OS reduced-motion
 * query live, so canvas motion can swap to its static fallback immediately.
 */
export function useReducedMotion(): boolean {
  const [reduced, setReduced] = useState(prefersReducedMotion);
  useEffect(() => {
    const root = document.documentElement;
    const read = () => setReduced(prefersReducedMotion());
    const observer = typeof MutationObserver !== 'undefined' ? new MutationObserver(read) : null;
    observer?.observe(root, { attributes: true, attributeFilter: ['data-motion'] });
    const mq = typeof window.matchMedia === 'function' ? window.matchMedia('(prefers-reduced-motion: reduce)') : null;
    mq?.addEventListener?.('change', read);
    window.addEventListener(THEME_CHANGE_EVENT, read);
    return () => {
      observer?.disconnect();
      mq?.removeEventListener?.('change', read);
      window.removeEventListener(THEME_CHANGE_EVENT, read);
    };
  }, []);
  return reduced;
}
