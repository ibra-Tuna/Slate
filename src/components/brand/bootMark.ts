/**
 * Boot wordmark renderer. One canvas, one progress value: the six letters of "Slate."
 * complete in order as real boot progress goes 0 → 1. No timers or looping animation.
 */

interface Pixel {
  x: number;
  y: number;
  letterIdx: number;
  isDot: boolean;
}

interface LetterBound { ch: string; letterIdx: number; x0: number; width: number }

const GLYPHS: Record<string, number[][]> = {
  s: [[0, 1, 1, 1], [1, 0, 0, 0], [1, 1, 1, 1], [0, 0, 0, 1], [1, 1, 1, 1]],
  l: [[1], [1], [1], [1], [1]],
  a: [[1, 1, 1, 0], [0, 0, 0, 1], [1, 1, 1, 1], [1, 0, 0, 1], [1, 1, 1, 0]],
  t: [[1, 0, 0], [1, 0, 0], [1, 1, 1], [1, 0, 0], [0, 1, 1]],
  e: [[1, 1, 1, 0], [1, 0, 0, 1], [1, 1, 1, 1], [1, 0, 0, 0], [0, 1, 1, 1]],
  '.': [[0], [0], [0], [0], [1]],
};

function buildWordPixels(chars: string[]) {
  const pixels: Pixel[] = [];
  const letterBounds: LetterBound[] = [];
  let cursorX = 0;
  chars.forEach((ch, letterIdx) => {
    const mat = GLYPHS[ch]!;
    const w = mat[0]!.length;
    letterBounds.push({ ch, letterIdx, x0: cursorX, width: w });
    for (let row = 0; row < mat.length; row++) {
      for (let col = 0; col < w; col++) {
        if (mat[row]![col] !== 1) continue;
        pixels.push({ x: cursorX + col, y: row, letterIdx, isDot: ch === '.' });
      }
    }
    cursorX += w + 1;
  });
  return { pixels, width: cursorX - 1, height: 5, letterBounds };
}

export const BOOT_WORDMARK = buildWordPixels(['s', 'l', 'a', 't', 'e', '.']);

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
