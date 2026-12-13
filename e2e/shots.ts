import { mkdirSync } from 'node:fs';
import { join } from 'node:path';

/**
 * Screenshot captures are review artifacts, not committed baselines: they land under
 * `test-results/shots` (git-ignored) and never overwrite `docs/screenshots`, which stays the
 * 0.1-era before record. Point `SLATE_SHOTS_DIR` anywhere to keep a named set.
 */
export const SHOTS_DIR = process.env.SLATE_SHOTS_DIR ?? join('test-results', 'shots');

export function shotPath(name: string): string {
  mkdirSync(SHOTS_DIR, { recursive: true });
  return join(SHOTS_DIR, `${name}.png`);
}
