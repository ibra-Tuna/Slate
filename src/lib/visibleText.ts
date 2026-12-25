/**
 * Makes invisible / direction-changing Unicode characters visible so approval cards, diffs,
 * file trees and previews cannot disguise a command or file name (SEC-14).
 */
const HIDDEN_RANGES: [number, number][] = [
  [0x200b, 0x200f], // zero-width space/joiners + LRM/RLM
  [0x202a, 0x202e], // bidi embedding/override/isolate controls
  [0x2060, 0x2069], // word joiner, invisible operators, bidi isolates
  [0x3164, 0x3164], // Hangul filler
  [0xfeff, 0xfeff], // BOM / zero-width no-break space
];

function isHidden(code: number): boolean {
  if (HIDDEN_RANGES.some(([lo, hi]) => code >= lo && code <= hi)) return true;
  // C0 controls except tab/newline/carriage return, and DEL.
  return (code < 0x20 && code !== 0x09 && code !== 0x0a && code !== 0x0d) || code === 0x7f;
}

export function hasHiddenChars(value: string): boolean {
  for (const ch of value) if (isHidden(ch.codePointAt(0)!)) return true;
  return false;
}

export function revealHiddenChars(value: string): string {
  let out = '';
  for (const ch of value) {
    const code = ch.codePointAt(0)!;
    if (isHidden(code)) out += `[U+${code.toString(16).toUpperCase().padStart(4, '0')}]`;
    else out += ch;
  }
  return out;
}
