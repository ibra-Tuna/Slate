/**
 * Reads Slate's resolved motion preference (`<html data-motion>`), falling back to the OS
 * `prefers-reduced-motion` query when the appearance layer has not written the attribute yet.
 */
export function prefersReducedMotion(): boolean {
  if (typeof document === 'undefined') return false;
  const mode = document.documentElement.dataset.motion;
  if (mode === 'reduce') return true;
  if (mode === 'full') return false;
  return typeof window !== 'undefined'
    && typeof window.matchMedia === 'function'
    && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}
