import { describe, expect, it, vi } from 'vitest';
import { parseColor, parseRgbTriplet, readThemePalette } from './palette';

const styleOf = (vars: Record<string, string>, color = ''): CSSStyleDeclaration =>
  ({ getPropertyValue: (name: string) => vars[name] ?? '', color }) as CSSStyleDeclaration;

describe('theme palette for canvas rendering', () => {
  it('parses hex, rgb() and comma-separated theme token triplets', () => {
    expect(parseColor('#FAFAFA')).toEqual([250, 250, 250]);
    expect(parseColor('#09090B')).toEqual([9, 9, 11]);
    expect(parseColor('#abc')).toEqual([170, 187, 204]);
    expect(parseColor('rgb(224, 242, 254)')).toEqual([224, 242, 254]);
    expect(parseColor('rgba(9, 9, 11, 0.5)')).toEqual([9, 9, 11]);
    expect(parseRgbTriplet('224, 242, 254')).toEqual([224, 242, 254]);
    expect(parseRgbTriplet('203 224 224')).toEqual([203, 224, 224]);
    expect(parseRgbTriplet('nope')).toBeNull();
  });

  it('resolves ink and muted from computed theme tokens for dark, light and a hue theme', () => {
    const spy = vi.spyOn(window, 'getComputedStyle');
    const root = document.documentElement;
    try {
      root.dataset.tone = 'dark';
      spy.mockReturnValue(styleOf({ '--ink-rgb': '250, 250, 250', '--muted-rgb': '63, 63, 70' }));
      expect(readThemePalette(root)).toEqual({ isDark: true, ink: [250, 250, 250], muted: [63, 63, 70] });

      root.dataset.tone = 'light';
      spy.mockReturnValue(styleOf({ '--ink': '#09090B', '--text-muted': '#525258' }));
      expect(readThemePalette(root)).toEqual({ isDark: false, ink: [9, 9, 11], muted: [82, 82, 88] });

      root.dataset.tone = 'dark';
      spy.mockReturnValue(styleOf({ '--ink-rgb': '203, 224, 224', '--muted-rgb': '42, 65, 70' }));
      expect(readThemePalette(root)).toEqual({ isDark: true, ink: [203, 224, 224], muted: [42, 65, 70] });
    } finally {
      delete root.dataset.tone;
    }
  });

});
