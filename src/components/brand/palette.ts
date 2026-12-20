/**
 * Canvas palette resolved from the live theme tokens (`themes.css`) so the brand mark follows
 * all 12 themes. Readers stay independent of the static theme table: change `data-theme` and
 * the computed custom properties update.
 */
export type RGB = [number, number, number];

export interface ThemePalette {
  isDark: boolean;
  ink: RGB;
  muted: RGB;
}

/** Safe fallbacks for the first frame before themes.css has painted (mirror dark/light tokens). */
const FALLBACK: Record<'dark' | 'light', { ink: RGB; muted: RGB }> = {
  dark: { ink: [250, 250, 250], muted: [63, 63, 70] },
  light: { ink: [9, 9, 11], muted: [212, 212, 216] },
};

export function parseRgbTriplet(value: string): RGB | null {
  const parts = value.trim().split(/[,\s]+/).filter(Boolean).map(Number);
  return parts.length === 3 && parts.every(Number.isFinite)
    ? [parts[0]!, parts[1]!, parts[2]!]
    : null;
}

export function parseColor(value: string): RGB | null {
  const trimmed = value.trim();
  const hex = trimmed.match(/^#([0-9a-f]{6}|[0-9a-f]{3})$/i);
  if (hex) {
    const h = hex[1]!.length === 3 ? [...hex[1]!].map(c => c + c).join('') : hex[1]!;
    const n = parseInt(h, 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  }
  const rgb = trimmed.match(/rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)/i);
  return rgb ? [Number(rgb[1]), Number(rgb[2]), Number(rgb[3])] : null;
}

export function readThemePalette(root: HTMLElement = document.documentElement): ThemePalette {
  const style = getComputedStyle(root);
  const isDark = root.dataset.tone !== 'light';
  const fallback = FALLBACK[isDark ? 'dark' : 'light'];
  const ink = parseRgbTriplet(style.getPropertyValue('--ink-rgb'))
    ?? parseColor(style.getPropertyValue('--ink'))
    ?? fallback.ink;
  const muted = parseRgbTriplet(style.getPropertyValue('--muted-rgb'))
    ?? parseColor(style.getPropertyValue('--text-muted'))
    ?? fallback.muted;
  return { isDark, ink, muted };
}
