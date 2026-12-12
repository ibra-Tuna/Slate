/**
 * Stroke is drawn in 24-unit space, so small icons get a heavier stroke to stay ~1px on screen
 * (optical compensation, §5.10). Base: --icon-stroke 1.6 at 16px.
 */
const STROKE: Record<number, number> = { 10: 2.15, 11: 2.05, 12: 1.95, 13: 1.85, 14: 1.75, 16: 1.6, 18: 1.58, 20: 1.55, 24: 1.5, 32: 1.4, 40: 1.38, 48: 1.35, 64: 1.3 };

const KEYS = Object.keys(STROKE).map(Number);

export function iconStroke(size: number): number {
  const exact = STROKE[size];
  if (exact !== undefined) return exact;
  const lo = KEYS.filter(k => k <= size).pop() ?? 10;
  const hi = KEYS.find(k => k >= size) ?? 64;
  const a = STROKE[lo] ?? 1.6, b = STROKE[hi] ?? 1.6;
  if (lo === hi) return a;
  return +(a + ((b - a) * (size - lo)) / (hi - lo)).toFixed(3);
}

/** Inline size + stroke for an icon root. */
export function iconStyle(size: number): Record<string, string | number> {
  return { width: size, height: size, '--icon-stroke': iconStroke(size), '--icon-scale': +(size / 24).toFixed(4) };
}

export const cx = (...parts: (string | false | null | undefined)[]) => parts.filter(Boolean).join(' ');
