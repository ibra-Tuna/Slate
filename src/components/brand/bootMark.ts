/**
 * Boot wordmark renderer. One canvas, one progress value: the six letters of "Slate."
 * complete in order as real boot progress goes 0 → 1. No timers or looping animation.
 */

import { buildWordPixels } from './glyphs';

export const BOOT_WORDMARK = buildWordPixels('slate.');

const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);
type RGB = [number, number, number];

function parseColor(value: string): RGB | null {
  const hex = value.trim().match(/^#([0-9a-f]{6})$/i);
  if (hex) {
    const n = parseInt(hex[1]!, 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  }
  const rgb = value.match(/rgba?\(\s*(\d+)[,\s]+(\d+)[,\s]+(\d+)/i);
  return rgb ? [Number(rgb[1]), Number(rgb[2]), Number(rgb[3])] : null;
}

/** Ink from the live theme, with fallbacks for the first frame before themes.css loads. */
export function bootPalette(): { isDark: boolean; ink: RGB } {
  const style = getComputedStyle(document.documentElement);
  const isDark = document.documentElement.dataset.tone !== 'light';
  const ink = parseColor(style.getPropertyValue('--ink')) ?? (isDark ? [250, 250, 250] : [24, 24, 27]);
  return { isDark, ink };
}

/**
 * Draws the six-letter wordmark for `progress` (0..1). Each letter owns a 1/6 slice:
 * S completes at 1/6, l at 2/6, … and the full stop at 6/6. At 0 nothing is drawn.
 */
export function drawBootProgress(
  ctx: CanvasRenderingContext2D,
  cw: number,
  ch: number,
  progress: number,
  palette: { ink: RGB },
) {
  const p = clamp01(progress);
  const u = Math.max(1, Math.floor(Math.min(cw / BOOT_WORDMARK.width, ch / BOOT_WORDMARK.height)));
  const logoW = BOOT_WORDMARK.width * u;
  const logoH = BOOT_WORDMARK.height * u;
  const ox = Math.floor((cw - logoW) / 2);
  const oy = Math.floor((ch - logoH) / 2);
  const [r, g, b] = palette.ink;
  for (const pixel of BOOT_WORDMARK.pixels) {
    const local = clamp01(p * 6 - pixel.letterIdx);
    if (local <= 0.001) continue;
    ctx.fillStyle = `rgba(${r},${g},${b},${local.toFixed(3)})`;
    ctx.fillRect(Math.round(ox + pixel.x * u), Math.round(oy + pixel.y * u), Math.ceil(u), Math.ceil(u));
  }
}
