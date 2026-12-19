const normalize = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

/**
 * Forgiving subsequence matcher: case/diacritic-insensitive, every query char must appear in
 * order (spaces are ignored so "tgl insp" finds "Toggle inspector"). Higher score = better;
 * substring, prefix and word-start hits weigh more, gaps cost.
 */
export function fuzzyScore(query: string, text: string): number | null {
  const q = normalize(query).trim();
  if (!q) return 0;
  const t = normalize(text);
  if (t.includes(q)) return 1000 - t.indexOf(q) * 2 + (t.startsWith(q) ? 200 : 0);
  let score = 0, ti = 0, last = -1;
  for (const ch of q) {
    if (ch === ' ') continue;
    const at = t.indexOf(ch, ti);
    if (at < 0) return null;
    const wordStart = at === 0 || /[\s:/._-]/.test(t[at - 1]!);
    score += wordStart ? 12 : 4;
    if (last >= 0) score -= Math.min(8, at - last - 1);
    last = at;
    ti = at + 1;
  }
  return score;
}
