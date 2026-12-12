/** Terminal palette read from the design tokens (all 12 themes), for renderers that need
 *  concrete colors (a canvas/WebGL renderer such as xterm). The DOM renderer uses the same
 *  mapping through the `--tc-*` custom properties in terminal.module.css. */
export interface TermTheme {
  background: string;
  foreground: string;
  cursor: string;
  cursorAccent: string;
  selectionBackground: string;
  ansi: string[];
}

const ANSI_TOKENS = [
  '--surface-elevated', '--status-danger', '--status-ok', '--status-warn',
  '--text-secondary', '--text-muted', '--text-secondary', '--text-secondary',
  '--text-faint', '--status-danger', '--status-ok', '--status-warn',
  '--text-primary', '--text-secondary', '--text-primary', '--text-primary',
] as const;

export function readTermTheme(el: Element = document.documentElement): TermTheme {
  const cs = getComputedStyle(el);
  const v = (name: string) => cs.getPropertyValue(name).trim();
  return {
    background: v('--surface-inset'),
    foreground: v('--text-secondary'),
    cursor: v('--text-primary'),
    cursorAccent: v('--surface-inset'),
    selectionBackground: v('--selection'),
    ansi: ANSI_TOKENS.map(v),
  };
}
