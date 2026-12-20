/**
 * Dot-matrix pixel font for the "slate." wordmark (ported from the Slate demo's generator).
 * 5 rows; 1 = lit pixel. Letters are separated by one empty column.
 *
 * One glyph source for the static Wordmark/BrandMark, the boot renderer and the monogram
 * motion renderer (`buildWordPixels`).
 */
const GLYPHS: Record<string, number[][]> = {
  s: [[0, 1, 1, 1], [1, 0, 0, 0], [1, 1, 1, 1], [0, 0, 0, 1], [1, 1, 1, 1]],
  l: [[1], [1], [1], [1], [1]],
  a: [[1, 1, 1, 0], [0, 0, 0, 1], [1, 1, 1, 1], [1, 0, 0, 1], [1, 1, 1, 0]],
  t: [[1, 0, 0], [1, 0, 0], [1, 1, 1], [1, 0, 0], [0, 1, 1]],
  e: [[1, 1, 1, 0], [1, 0, 0, 1], [1, 1, 1, 1], [1, 0, 0, 0], [0, 1, 1, 1]],
  '.': [[0], [0], [0], [0], [1]],
};

export interface Pixel {
  /** Wordmark-grid column. */
  x: number;
  /** Wordmark-grid row (0..4). */
  y: number;
  /** Index of the letter in the built word. */
  letterIdx: number;
  /** Column within this letter's glyph matrix. */
  localX: number;
  /** Row within this letter's glyph matrix. */
  localY: number;
  /** Character this pixel belongs to ('s', 'l', 'a', 't', 'e', '.'). */
  ch: string;
  isDot: boolean;
}

export interface LetterBound {
  ch: string;
  letterIdx: number;
  x0: number;
  width: number;
}

export interface PixelWord {
  pixels: Pixel[];
  width: number;
  height: number;
  letterBounds: LetterBound[];
}

export function buildWordPixels(text: string): PixelWord {
  const pixels: Pixel[] = [];
  const letterBounds: LetterBound[] = [];
  let cursor = 0;
  [...text].forEach((ch, letterIdx) => {
    const mat = GLYPHS[ch];
    if (!mat) throw new Error(`no glyph for "${ch}"`);
    const w = mat[0]!.length;
    letterBounds.push({ ch, letterIdx, x0: cursor, width: w });
    mat.forEach((row, localY) => row.forEach((on, localX) => {
      if (on) pixels.push({ x: cursor + localX, y: localY, letterIdx, localX, localY, ch, isDot: ch === '.' });
    }));
    cursor += w + 1;
  });
  return { pixels, width: cursor - 1, height: 5, letterBounds };
}
