// @vitest-environment node
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { ANIMATED_ICON_NAMES, ANIMATED_META, ICON_NAMES } from '../src/design/icons/names';
import { ROADMAP_ICON_SET } from '../src/design/icons/roadmap';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const read = (p: string) => readFileSync(`${ROOT}${p}`, 'utf8');
const sprite = read('src/design/icons/sprite.svg');
const css = read('src/design/icons/animated.css');
const indexHtml = read('index.html');

describe('icon pipeline (scripts/build-icons.mjs)', () => {
  it('every IconName exists in the sprite, and the sprite has nothing else', () => {
    const ids = [...sprite.matchAll(/<symbol id="i-([\w-]+)"/g)].map(m => m[1]);
    expect(new Set(ids)).toEqual(new Set(ICON_NAMES));
  });

  it('inlines the sprite exactly once in index.html', () => {
    expect(indexHtml.split('<svg class="sprite"').length - 1).toBe(1);
    expect(indexHtml).toContain(sprite.trim());
  });

  it('every name in the upstream manifest resolves', () => {
    const manifest = JSON.parse(read('icons/manifest.upstream.json')) as Record<'static' | 'animated' | 'pixel', { name: string }[]>;
    const statics = new Set<string>(ICON_NAMES);
    const animated = new Set<string>(ANIMATED_ICON_NAMES);
    expect(manifest.static.length).toBeGreaterThan(100);
    for (const i of manifest.static) expect(statics.has(i.name), i.name).toBe(true);
    for (const i of [...manifest.animated, ...manifest.pixel]) expect(animated.has(i.name), i.name).toBe(true);
  });

  it('every §5.10 animated icon exists with its trigger', () => {
    for (const [roadmap, { name, trigger }] of Object.entries(ROADMAP_ICON_SET)) {
      expect(ANIMATED_META[name], roadmap).toBeDefined();
      expect(ANIMATED_META[name].trigger, roadmap).toBe(trigger);
    }
  });

  it('generated outputs are up to date (build-icons --check)', () => {
    expect(() => execFileSync('node', ['scripts/build-icons.mjs', '--check'], { cwd: ROOT, stdio: 'pipe' })).not.toThrow();
  });

  it('generated components never use innerHTML', () => {
    expect(read('src/design/icons/Icon.tsx')).not.toContain('dangerouslySetInnerHTML');
    expect(read('src/design/icons/AnimatedIcon.tsx')).not.toContain('dangerouslySetInnerHTML');
    expect(read('src/design/icons/generated/theme-toggle.tsx')).not.toContain('dangerouslySetInnerHTML');
  });
});

describe('animated.css', () => {
  it('has no CSS `d:` property (WebKit gap) and no !important', () => {
    expect(css).not.toMatch(/(^|[;{\s])d\s*:/);
    expect(css).not.toContain('!important');
  });

  it('freezes every animated icon under data-motion="reduce" and the OS setting', () => {
    for (const name of ANIMATED_ICON_NAMES) {
      const scoped = new RegExp(`html\\[data-motion="reduce"\\] \\.si-${name}\\.si\\.si\\.si[^{]*\\{[^}]*animation: none`);
      const os = new RegExp(`html:not\\(\\[data-motion="full"\\]\\) \\.si-${name}\\.si\\.si\\.si[^{]*\\{[^}]*animation: none`);
      expect(css, name).toMatch(scoped);
      expect(css, name).toMatch(os);
    }
  });

  it('lets hover drop-ins be played on demand', () => {
    expect(css).toContain('.si-refresh:is(.si-hover, .si-play)');
  });
});
