import { mkdirSync } from 'node:fs';
import { join } from 'node:path';

/**
 * Screenshot captures are review artifacts, not committed pixel baselines: they land under
 * `test-results/shots` (git-ignored) by default. Point `SLATE_SHOTS_DIR` at `docs/screenshots`
 * (with `SLATE_GALLERY=1`) to regenerate the committed 1600×900 gallery via gallery.spec.ts.
 */
export const SHOTS_DIR = process.env.SLATE_SHOTS_DIR ?? join('test-results', 'shots');

export function shotPath(name: string): string {
  mkdirSync(SHOTS_DIR, { recursive: true });
  return join(SHOTS_DIR, `${name}.png`);
}
