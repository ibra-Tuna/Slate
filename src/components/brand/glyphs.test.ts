import { describe, expect, it } from 'vitest';
import { BOOT_WORDMARK } from './bootMark';
import { buildWordPixels } from './glyphs';

describe('buildWordPixels', () => {
  it('exposes letter, local coordinates, char and dot metadata', () => {
    const word = buildWordPixels('slate.');
    expect(word.width).toBe(22);
    expect(word.height).toBe(5);
    expect(word.pixels).toHaveLength(53);
    expect(word.letterBounds.map(b => b.ch).join('')).toBe('slate.');
    const dot = word.pixels.find(p => p.isDot)!;
    expect(dot).toMatchObject({ x: 21, y: 4, letterIdx: 5, localX: 0, localY: 4, ch: '.', isDot: true });
    const first = word.pixels[0]!;
    expect(first).toMatchObject({ x: 1, y: 0, letterIdx: 0, localX: 1, localY: 0, ch: 's', isDot: false });
  });

  it('keeps the monogram at 6x5 with the dot on column 5', () => {
    const mono = buildWordPixels('s.');
    expect(mono.width).toBe(6);
    expect(mono.pixels.find(p => p.isDot)).toMatchObject({ x: 5, y: 4, letterIdx: 1, localX: 0, localY: 4 });
    expect(mono.letterBounds).toEqual([
      { ch: 's', letterIdx: 0, x0: 0, width: 4 },
      { ch: '.', letterIdx: 1, x0: 5, width: 1 },
    ]);
  });

  it('is the single glyph source for the boot wordmark', () => {
    expect(BOOT_WORDMARK).toEqual(buildWordPixels('slate.'));
  });

  it('throws for unknown glyphs', () => {
    expect(() => buildWordPixels('z')).toThrow(/no glyph/);
  });
});
