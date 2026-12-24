/** Stable fallback used across thread surfaces when a conversation has no title yet. */
export const SESSION_TITLE_FALLBACK = 'New session';
/** Deterministic single-line display cap; CSS ellipsis still handles narrower containers. */
export const DISPLAY_TITLE_MAX = 72;

/** Collapse whitespace/newlines so titles are always one clean line. */
export function singleLineTitle(raw: string | null | undefined, fallback = SESSION_TITLE_FALLBACK): string {
  const clean = (raw ?? '').replace(/\s+/g, ' ').trim();
  return clean || fallback;
}

/** Normalize + deterministically truncate for dense chrome; pair with the full title as a tooltip. */
export function displayTitle(raw: string | null | undefined, fallback = SESSION_TITLE_FALLBACK, maxChars = DISPLAY_TITLE_MAX): string {
  const full = singleLineTitle(raw, fallback);
  const glyphs = Array.from(full);
  if (glyphs.length <= maxChars) return full;
  return `${glyphs.slice(0, Math.max(1, maxChars - 1)).join('').trimEnd()}…`;
}
