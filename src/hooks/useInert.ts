import { useLayoutEffect, type RefObject } from 'react';

/**
 * Sets `inert` on the given elements while `active` (§5.9 #3/#4): collapsed panels and
 * everything under a non-native modal layer leave the Tab order and the a11y tree.
 */
export function useInert(active: boolean, refs: ReadonlyArray<RefObject<HTMLElement | null>>) {
  useLayoutEffect(() => {
    if (!active) return;
    const els = refs.map(r => r.current).filter((e): e is HTMLElement => !!e);
    const prev = els.map(e => e.inert);
    els.forEach(e => (e.inert = true));
    return () => els.forEach((e, i) => (e.inert = prev[i] ?? false));
    // refs are stable objects
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active]);
}
