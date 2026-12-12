// @vitest-environment node
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';
import { checkTokens, themeTokens, THEME_IDS, type SourceFile } from './check-tokens.mjs';

const root = join(import.meta.dirname, '..');
function walk(dir: string, exts: string[], out: SourceFile[] = []): SourceFile[] {
  for (const n of readdirSync(dir)) {
    const p = join(dir, n);
    if (statSync(p).isDirectory()) walk(p, exts, out);
    else if (exts.some(e => n.endsWith(e)) && !/\.test\./.test(n)) out.push({ path: relative(root, p), text: readFileSync(p, 'utf8') });
  }
  return out;
}
const cssFiles = walk(join(root, 'src'), ['.css']);
const tsFiles = walk(join(root, 'src'), ['.ts', '.tsx']);
const themesFound = cssFiles.find(f => f.path.endsWith('themes.css'));
if (!themesFound) throw new Error('themes.css missing');
const themes: SourceFile = themesFound;

describe('check-tokens', () => {
  it('passes on the real sources, all 12 themes', () => {
    expect(checkTokens({ cssFiles, tsFiles })).toEqual([]);
    expect(Object.keys(themeTokens(themes.text).themes).sort()).toEqual([...THEME_IDS].sort());
  });

  it('every theme defines the full color contract', () => {
    const own = themeTokens(themes.text).themes;
    const required = ['--surface-rail', '--surface-inset', '--surface-sidebar', '--surface-canvas', '--surface-elevated',
      '--surface-hover', '--surface-active', '--bg-page', '--border-subtle', '--border-default', '--border-strong',
      '--text-primary', '--text-secondary', '--text-muted', '--text-faint', '--text-inverse', '--ink', '--ink-rgb',
      '--muted-rgb', '--status-ok', '--status-warn', '--status-danger', '--status-ok-soft', '--status-warn-soft',
      '--status-danger-soft', '--shadow-pop', '--shadow-modal', '--ambient', '--diff-add-bg', '--diff-del-bg',
      '--selection', '--scrollbar-thumb'];
    for (const id of THEME_IDS) for (const t of required) expect(own[id]?.[t], `${id} ${t}`).toBeDefined();
  });

  it('fails on a raw #fff in a CSS module', () => {
    const errs = checkTokens({ cssFiles: [...cssFiles, { path: 'src/x/Bad.module.css', text: '.a { color: #fff; }' }], tsFiles });
    expect(errs.some(e => e.includes('Bad.module.css') && e.includes('raw hex'))).toBe(true);
  });

  it('fails on rgba() in a CSS module', () => {
    const errs = checkTokens({ cssFiles: [...cssFiles, { path: 'src/x/Bad.module.css', text: '.a { background: rgba(0,0,0,.5); }' }], tsFiles });
    expect(errs.some(e => e.includes('raw rgb'))).toBe(true);
  });

  it('fails on an undefined var(--x)', () => {
    const errs = checkTokens({ cssFiles: [...cssFiles, { path: 'src/x/Bad.module.css', text: '.a { color: var(--x); }' }], tsFiles });
    expect(errs.some(e => e.includes('var(--x) is never defined'))).toBe(true);
  });

  it('fails on a raw z-index', () => {
    const errs = checkTokens({ cssFiles: [...cssFiles, { path: 'src/x/Bad.module.css', text: '.a { z-index: 5; }' }], tsFiles });
    expect(errs.some(e => e.includes('z-index must be var(--z-*)'))).toBe(true);
  });

  it('fails on a raw font-size and on !important outside motion.css', () => {
    const errs = checkTokens({ cssFiles: [...cssFiles, { path: 'src/x/Bad.module.css', text: '.a { font-size: 9px; color: var(--ink) !important; }' }], tsFiles });
    expect(errs.some(e => e.includes('font-size must be'))).toBe(true);
    expect(errs.some(e => e.includes('!important'))).toBe(true);
  });

  it('fails when a neutral theme token has chroma ≥ 0.01', () => {
    const tinted = themes.text.replace('--surface-canvas: #101013;', '--surface-canvas: #101028;');
    const errs = checkTokens({ cssFiles: cssFiles.map(f => (f === themes ? { ...f, text: tinted } : f)), tsFiles });
    expect(errs.some(e => e.startsWith('theme dark: --surface-canvas') && e.includes('chroma'))).toBe(true);
  });

  it('fails when a text tier drops below 4.5:1', () => {
    const dim = themes.text.replace('--text-faint: #929398;', '--text-faint: #45454A;');
    const errs = checkTokens({ cssFiles: cssFiles.map(f => (f === themes ? { ...f, text: dim } : f)), tsFiles });
    expect(errs.some(e => e.includes('theme dark: --text-faint on --surface-canvas'))).toBe(true);
  });

  it('fails on inline style colors in TSX', () => {
    const errs = checkTokens({ cssFiles, tsFiles: [...tsFiles, { path: 'src/X.tsx', text: '<div style={{ color: "red" }} />' }] });
    expect(errs.some(e => e.includes('inline style "color"'))).toBe(true);
  });
});
