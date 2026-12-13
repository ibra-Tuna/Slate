/**
 * The prototype's boot wordmark renderer, trimmed to the two presets the splash uses:
 * `glitch` (cipher decode) for the intro and `ripple` (ambient wave) for the loading loop.
 * Grid geometry matches the brand wordmark so the canvas reads as the same logo.
 */

interface Pixel {
  x: number;
  y: number;
  ch: string;
  letterIdx: number;
  localX: number;
  localY: number;
  seed: number;
  seed2: number;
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
        const gx = cursorX + col;
        const seed = Math.abs(Math.sin((gx + 1) * 12.9898 + (row + 1) * 78.233) * 43758.5453) % 1;
        const seed2 = Math.abs(Math.sin((gx + 3) * 39.346 + (row + 2) * 11.135) * 24634.6345) % 1;
        pixels.push({ x: gx, y: row, ch, letterIdx, localX: col, localY: row, seed, seed2, isDot: ch === '.' });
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

/** Ink and a quiet muted tone derived from the live theme, so the logo matches every palette. */
export function bootPalette(): { isDark: boolean; ink: RGB; muted: RGB } {
  const style = getComputedStyle(document.documentElement);
  const isDark = document.documentElement.dataset.tone !== 'light';
  // Themes.css may not be applied yet on the very first frame; the fallbacks follow the
  // mirror's data-tone so a light theme never flashes dark ink.
  const ink = parseColor(style.getPropertyValue('--ink')) ?? (isDark ? [250, 250, 250] : [24, 24, 27]);
  const bg = parseColor(style.getPropertyValue('--bg-page')) ?? (isDark ? [9, 9, 11] : [244, 244, 245]);
  const muted: RGB = [0, 1, 2].map(i => Math.round(bg[i]! + (ink[i]! - bg[i]!) * 0.2)) as RGB;
  return { isDark, ink, muted };
}

/** Draws one boot frame. `t` is seconds since the splash appeared. */
export function drawBootFrame(
  ctx: CanvasRenderingContext2D,
  cw: number,
  ch: number,
  t: number,
  palette: { isDark: boolean; ink: RGB; muted: RGB },
  preset: 'glitch' | 'ripple',
) {
  const { ink, muted } = palette;
  // The canvas fills the viewport; cap the logo so it reads as a mark, not a billboard.
  const maxW = Math.min(cw * 0.78, 560);
  const maxH = Math.min(ch * 0.52, 190);
  const u = Math.max(4, Math.floor(Math.min(maxW / BOOT_WORDMARK.width, maxH / BOOT_WORDMARK.height)));
  const logoW = BOOT_WORDMARK.width * u;
  const logoH = BOOT_WORDMARK.height * u;
  const ox = Math.floor((cw - logoW) / 2);
  const oy = Math.floor((ch - logoH) / 2);
  const fillPixel = (x: number, y: number, sizeX: number, sizeY: number, alpha = 1, lum = 1) => {
    if (alpha <= 0.01) return;
    const [r, g, b] = [0, 1, 2].map(i => Math.round(muted[i]! + (ink[i]! - muted[i]!) * lum)) as RGB;
    ctx.fillStyle = `rgba(${r},${g},${b},${clamp01(alpha).toFixed(3)})`;
    ctx.fillRect(Math.round(x), Math.round(y), Math.ceil(sizeX), Math.ceil(sizeY));
  };

  if (preset === 'glitch') {
    const frameTick = Math.floor(t * 24);
    BOOT_WORDMARK.letterBounds.forEach(lb => {
      const lockTime = 0.45 + lb.letterIdx * 0.22;
      if (t < lockTime && t > 0.08) {
        for (let r = 0; r < 5; r++) {
          for (let c = 0; c < lb.width; c++) {
            const hash = Math.abs(Math.sin((lb.x0 + c + 1) * 19.1 + (r + 1) * 41.7 + frameTick * 3.7)) % 1;
            if (hash > 0.52) fillPixel(ox + (lb.x0 + c) * u, oy + r * u, u, u, 0.32 + hash * 0.45, 0.25 + hash * 0.5);
          }
        }
      }
    });
    BOOT_WORDMARK.pixels.forEach(p => {
      const lockTime = 0.45 + p.letterIdx * 0.22;
      if (t >= lockTime) {
        const flash = t - lockTime < 0.07;
        fillPixel(ox + p.x * u + (flash ? (p.seed > 0.5 ? 2 : -2) : 0), oy + p.y * u, u, u, 1, 1);
      }
    });
    return;
  }

  const wavePos = ((t * 11) % (BOOT_WORDMARK.width + 14)) - 7;
  BOOT_WORDMARK.pixels.forEach(p => {
    const dist = Math.abs(p.x - wavePos);
    const influence = Math.exp(-(dist * dist) / 9);
    const lift = -influence * u * 0.55;
    const lum = 0.55 + 0.45 * influence;
    const dotPulse = p.isDot ? 0.65 + 0.35 * Math.sin(t * 4.5) : 1;
    fillPixel(ox + p.x * u, oy + p.y * u + lift, u, u, 0.72 + 0.28 * influence * dotPulse, lum);
  });
}

/** Static end-state used when motion is reduced. */
export function drawBootStill(ctx: CanvasRenderingContext2D, cw: number, ch: number, palette: { isDark: boolean; ink: RGB; muted: RGB }) {
  drawBootFrame(ctx, cw, ch, 4, palette, 'ripple');
}
