/** Maps a keydown to the bytes a terminal sends, or null when the browser should handle it. */
export interface KeyLike {
  key: string;
  ctrlKey: boolean;
  altKey: boolean;
  metaKey: boolean;
  shiftKey: boolean;
}

const NAMED: Record<string, string> = {
  Enter: '\r', Backspace: '\x7f', Tab: '\t', Escape: '\x1b',
  ArrowUp: '\x1b[A', ArrowDown: '\x1b[B', ArrowRight: '\x1b[C', ArrowLeft: '\x1b[D',
  Home: '\x1b[H', End: '\x1b[F', Delete: '\x1b[3~', Insert: '\x1b[2~', PageUp: '\x1b[5~', PageDown: '\x1b[6~',
  F1: '\x1bOP', F2: '\x1bOQ', F3: '\x1bOR', F4: '\x1bOS', F5: '\x1b[15~', F6: '\x1b[17~',
  F7: '\x1b[18~', F8: '\x1b[19~', F9: '\x1b[20~', F10: '\x1b[21~', F11: '\x1b[23~', F12: '\x1b[24~',
};

export function keyToBytes(e: KeyLike): string | null {
  if (e.metaKey) return null;
  if (e.key === 'Tab' && e.shiftKey) return '\x1b[Z';
  const named = NAMED[e.key];
  if (named !== undefined) return e.altKey ? `\x1b${named}` : named;
  if ([...e.key].length !== 1) return null; // Shift, Control, Dead, ...
  if (e.ctrlKey && !e.altKey) {
    const c = e.key.toLowerCase();
    if (c >= 'a' && c <= 'z') return String.fromCharCode(c.charCodeAt(0) - 96);
    const map: Record<string, string> = { '@': '\x00', '[': '\x1b', '\\': '\x1c', ']': '\x1d', '^': '\x1e', _: '\x1f', ' ': '\x00', '?': '\x7f' };
    return map[e.key] ?? null;
  }
  if (e.ctrlKey) return null;
  return e.altKey ? `\x1b${e.key}` : e.key;
}
