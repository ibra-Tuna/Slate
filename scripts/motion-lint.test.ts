// @vitest-environment node
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * Motion vocabulary (P6-A1): every transition and animation reads a token from `tokens.css`;
 * `motion.css` is the only file that turns them down or switches them off.
 */

/** CSS modules and global styles that ship in the app bundle (generated icon CSS excluded). */
function cssFiles(dir = 'src', out: string[] = []): string[] {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) {
      if (!p.startsWith(join('src', 'design', 'icons'))) cssFiles(p, out);
    } else if (p.endsWith('.css')) out.push(p);
  }
  return out;
}

const SHIPPED = cssFiles().filter(p => !p.endsWith('theme-wipe.css') && !p.endsWith('motion.css'));

/** `transition: …` / `animation: …` values, including shorthands split over lines. */
function motionValues(file: string): { value: string; where: string }[] {
  const text = readFileSync(file, 'utf8');
  const out: { value: string; where: string }[] = [];
  for (const m of text.matchAll(/\b(?:transition|animation)(?:-[a-z]+)?\s*:\s*([^;{}]+)/g)) {
    out.push({ value: m[1] ?? '', where: `${file}:${text.slice(0, m.index ?? 0).split('\n').length}` });
  }
  return out;
}

describe('motion vocabulary', () => {
  it('times every transition and animation with a --dur-* token', () => {
    const bad: string[] = [];
    for (const file of SHIPPED) {
      for (const { value, where } of motionValues(file)) {
        for (const time of value.matchAll(/(?:^|[^\w-])(\d*\.?\d+)(ms|s)\b/g)) {
          if (time[1] !== '0') bad.push(`${where} literal ${time[0].trim()}`);
        }
      }
    }
    expect(bad).toEqual([]);
  });

  it('names every easing (0s visibility switches stay linear)', () => {
    const bad: string[] = [];
    for (const file of SHIPPED) {
      for (const { value, where } of motionValues(file)) {
        const bare = value.replace(/var\(--[\w-]+\)/g, '');
        if (!/\b(ease|ease-in|ease-out|ease-in-out|linear|cubic-bezier|steps)\b/.test(bare)) continue;
        // The hold-to-confirm progress bar must reflect real hold time (CODE-95).
        if (/\bvisibility\b/.test(value) || /var\(--hold-ms\)/.test(value)) continue;
        bad.push(`${where} raw easing in "${value.trim()}"`);
      }
    }
    expect(bad).toEqual([]);
  });

  it('gives every infinite loop a token duration', () => {
    const bad: string[] = [];
    for (const file of SHIPPED) {
      for (const { value, where } of motionValues(file)) {
        if (/\binfinite\b/.test(value) && !/var\(--dur-/.test(value)) bad.push(where);
      }
    }
    expect(bad).toEqual([]);
  });

  it('pauses hidden windows and freezes reduced motion from the one place that may', () => {
    const css = readFileSync('src/design/motion.css', 'utf8');
    expect(css).toMatch(/html\[data-anim-paused\][^{]*\{[^}]*animation-play-state:\s*paused/);
    expect(css).toMatch(/html\[data-motion="reduce"\][^{]*\{[^}]*animation-duration:\s*1ms/);
    expect(css).toMatch(/html\[data-motion="reduce"\][^{]*\{[^}]*animation-iteration-count:\s*1/);
    expect(css).toMatch(/@media \(prefers-reduced-motion: reduce\)/);
  });
});
