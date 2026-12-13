// @vitest-environment node
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ANIMATED_ICON_NAMES, ANIMATED_META, ICON_NAMES } from '../src/design/icons/names';

/**
 * Icon matrix (P6-A2): the sprite is the vendored design set, so it is not trimmed here.
 * What the app owns is that every name it names exists, and that every animated icon's
 * static rest pose still exists. TypeScript types the props; this catches string maps and
 * anything that slips through a cast. The counts land in docs/UI-REVAMP.md §4.
 */

const STATIC = new Set<string>(ICON_NAMES);
const ANIMATED = new Set<string>(ANIMATED_ICON_NAMES);

function sourceFiles(dir = 'src', out: string[] = []): string[] {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) {
      if (p.startsWith(join('src', 'design', 'icons')) || p === join('src', 'dev')) continue;
      sourceFiles(p, out);
    } else if (p.endsWith('.tsx') || p.endsWith('.ts')) {
      if (!p.endsWith('.test.ts') && !p.endsWith('.test.tsx')) out.push(p);
    }
  }
  return out;
}

/** Literal icon references: `<Icon name="x">`, `icon="x"`, `{ icon: 'x' }`, `<use href="#i-x">`. */
function iconRefs(): Map<string, string> {
  const refs = new Map<string, string>();
  const add = (name: string, where: string) => { if (!refs.has(name)) refs.set(name, where); };
  for (const file of sourceFiles()) {
    readFileSync(file, 'utf8').split(/\r?\n/).forEach((line: string, i: number) => {
      const where = `${file}:${i + 1}`;
      for (const m of line.matchAll(/\b(?:name|icon|glyph)\s*=\s*\{?\s*'([a-z0-9-]+)'/g)) add(m[1] ?? '', where);
      for (const m of line.matchAll(/\bicon\s*:\s*'([a-z0-9-]+)'/g)) add(m[1] ?? '', where);
      for (const m of line.matchAll(/#i-([a-z0-9-]+)/g)) add(m[1] ?? '', where);
    });
  }
  return refs;
}

describe('icon matrix', () => {
  it('every literal icon reference names a real static or animated icon', () => {
    const missing: string[] = [];
    for (const [name, where] of iconRefs()) {
      if (!STATIC.has(name) && !ANIMATED.has(name)) missing.push(`${where}: ${name}`);
    }
    expect(missing).toEqual([]);
  });

  it('every animated icon has a static rest pose when it names one', () => {
    const dangling: string[] = [];
    for (const [name, meta] of Object.entries(ANIMATED_META)) {
      if (meta.replaces && !STATIC.has(meta.replaces)) dangling.push(`${name} -> ${meta.replaces}`);
    }
    expect(dangling).toEqual([]);
  });

  it('keeps the two sets populated, so a name can never fall through both', () => {
    expect(ANIMATED.size).toBeGreaterThan(50);
    expect(STATIC.size).toBeGreaterThan(50);
  });
});
