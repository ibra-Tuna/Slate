/**
 * Dot-matrix pixel font for the "karen." wordmark (D-12, ported from Slate's generator).
 * 5 rows; 1 = lit pixel. Letters are separated by one empty column.
 */
const GLYPHS: Record<string, number[][]> = {
  k: [[1, 0, 0, 1], [1, 0, 1, 0], [1, 1, 0, 0], [1, 0, 1, 0], [1, 0, 0, 1]],
  a: [[1, 1, 1, 0], [0, 0, 0, 1], [1, 1, 1, 1], [1, 0, 0, 1], [1, 1, 1, 0]],
  r: [[1, 0, 1, 1], [1, 1, 0, 0], [1, 0, 0, 0], [1, 0, 0, 0], [1, 0, 0, 0]],
  e: [[1, 1, 1, 0], [1, 0, 0, 1], [1, 1, 1, 1], [1, 0, 0, 0], [0, 1, 1, 1]],
  n: [[1, 1, 1, 0], [1, 0, 0, 1], [1, 0, 0, 1], [1, 0, 0, 1], [1, 0, 0, 1]],
  '.': [[0], [0], [0], [0], [1]],
};

export interface Pixel { x: number; y: number; letter: number; isDot: boolean }
export interface PixelWord { pixels: Pixel[]; width: number; height: number }

export function buildWordPixels(text: string): PixelWord {
  const pixels: Pixel[] = [];
  let cursor = 0;
  [...text].forEach((ch, letter) => {
    const mat = GLYPHS[ch];
    if (!mat) throw new Error(`no glyph for "${ch}"`);
    const w = mat[0]!.length;
    mat.forEach((row, y) => row.forEach((on, col) => {
      if (on) pixels.push({ x: cursor + col, y, letter, isDot: ch === '.' });
    }));
    cursor += w + 1;
  });
  return { pixels, width: cursor - 1, height: 5 };
}
