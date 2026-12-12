#!/usr/bin/env node
// check-tokens — roadmap §5.2.3. Dependency-free implementation of the five rules:
//  1. lint: no raw colors outside themes.css; no !important outside motion.css;
//     z-index only var(--z-*); font-size only var(--fs-*)
//  2. every var(--x) without a fallback has a definition
//  3. WCAG contrast per theme (text tiers, status glyphs, inverse text, focus ring)
//  4. neutral themes (dark, light, oled): every color token has OKLCH chroma < 0.01, except --status-*
//  5. no inline style colors in .tsx
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative, basename, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseColor, colorsIn, over, contrast, toOklch } from './lib/color.mjs';

export const NEUTRAL_THEMES = ['dark', 'light', 'oled'];
export const THEME_IDS = ['dark', 'oled', 'nocturne', 'moss', 'dusk', 'espresso', 'nord', 'oceanic', 'light', 'sand', 'mist', 'lavender'];
const LIGHT_TONE = new Set(['light', 'sand', 'mist', 'lavender']);
/** Defined at runtime by libraries or by our own JS (style.setProperty / inline style). */
const RUNTIME_VAR_PREFIXES = ['--radix-'];

export const stripComments = css => css.replace(/\/\*[\s\S]*?\*\//g, m => m.replace(/[^\n]/g, ' '));
const lineOf = (text, index) => text.slice(0, index).split('\n').length;

function declarations(css) {
  const out = [];
  const re = /(--[\w-]+|[a-zA-Z-]+)\s*:\s*([^;{}]+?)\s*(?=[;}])/g;
  let m;
  while ((m = re.exec(css))) {
    // skip selector pseudo-classes that happen to look like declarations
    const before = css.slice(Math.max(0, m.index - 1), m.index);
    if (before && /[\w-]/.test(before)) continue;
    out.push({ prop: m[1], value: m[2], index: m.index });
  }
  return out;
}

/** Rule 1 + collect definitions/usages. */
export function lintCss(files) {
  const errors = [];
  const defined = new Set();
  const used = [];
  for (const { path, text } of files) {
    const css = stripComments(text);
    const name = basename(path);
    const isThemes = name === 'themes.css';
    const isMotion = name === 'motion.css';
    for (const d of declarations(css)) {
      const where = `${path}:${lineOf(css, d.index)}`;
      if (d.prop.startsWith('--')) defined.add(d.prop);
      if (!isThemes) {
        if (/#[0-9a-fA-F]{3,8}\b/.test(d.value)) errors.push(`${where} raw hex color in "${d.prop}: ${d.value}" (use a token)`);
        if (/\b(rgba?|hsla?)\(/.test(d.value)) errors.push(`${where} raw rgb()/hsl() in "${d.prop}: ${d.value}" (use a token or color-mix)`);
      }
      if (/!important/.test(d.value) && !isMotion) errors.push(`${where} !important outside motion.css ("${d.prop}")`);
      if (d.prop === 'z-index' && !/^var\(--z-[\w-]+\)$/.test(d.value.trim())) errors.push(`${where} z-index must be var(--z-*), got "${d.value}"`);
      if (d.prop === 'font-size' && !/^(var\(--fs-[\w-]+\)|inherit|calc\(.*var\(--fs-[\w-]+\).*\))$/.test(d.value.trim())) errors.push(`${where} font-size must be var(--fs-*), got "${d.value}"`);
      const varRe = /var\(\s*(--[\w-]+)\s*(,)?/g;
      let v;
      while ((v = varRe.exec(d.value))) if (!v[2]) used.push({ name: v[1], where });
    }
  }
  return { errors, defined, used };
}

/** Rule 2. */
export function undefinedVars(used, defined) {
  const errors = [];
  for (const u of used) {
    if (defined.has(u.name) || RUNTIME_VAR_PREFIXES.some(p => u.name.startsWith(p))) continue;
    errors.push(`${u.where} var(${u.name}) is never defined`);
  }
  return errors;
}

/** Parse themes.css into a resolved token map per theme. */
export function themeTokens(themesCss) {
  const css = stripComments(themesCss);
  const base = {}, lightShared = {}, perTheme = Object.fromEntries(THEME_IDS.map(t => [t, {}]));
  const blockRe = /([^{}]+)\{([^{}]*)\}/g;
  let m;
  while ((m = blockRe.exec(css))) {
    const sel = m[1].trim();
    const decls = Object.fromEntries(declarations(m[2] + ';').filter(d => d.prop.startsWith('--')).map(d => [d.prop, d.value.trim()]));
    if (sel.includes(':root')) Object.assign(base, decls);
    else if (/data-tone="light"/.test(sel)) Object.assign(lightShared, decls);
    else {
      const t = sel.match(/data-theme="([\w-]+)"/);
      if (t && perTheme[t[1]]) Object.assign(perTheme[t[1]], decls);
    }
  }
  const out = {};
  for (const id of THEME_IDS) out[id] = { ...base, ...(LIGHT_TONE.has(id) ? lightShared : {}), ...perTheme[id] };
  return { themes: out, own: perTheme, base, lightShared };
}

function resolve(tokens, value, depth = 0) {
  if (depth > 8) return value;
  return value.replace(/var\(\s*(--[\w-]+)\s*(?:,\s*([^)]*))?\)/g, (_, name, fb) =>
    tokens[name] !== undefined ? resolve(tokens, tokens[name], depth + 1) : (fb ?? ''));
}
const colorOf = (tokens, name) => (tokens[name] === undefined ? null : parseColor(resolve(tokens, tokens[name])));

export const CONTRAST_RULES = [
  ...['--text-primary', '--text-secondary', '--text-muted'].flatMap(fg =>
    ['--surface-canvas', '--surface-sidebar', '--surface-elevated'].map(bg => ({ fg, bg, min: 4.5 }))),
  { fg: '--text-faint', bg: '--surface-sidebar', min: 4.5 },
  { fg: '--text-faint', bg: '--surface-canvas', min: 4.5 },
  { fg: '--status-ok', bg: '--surface-canvas', min: 3 },
  { fg: '--status-warn', bg: '--surface-canvas', min: 3 },
  { fg: '--status-danger', bg: '--surface-canvas', min: 3 },
  { fg: '--text-inverse', bg: '--ink', min: 4.5 },
  { fg: '--focus-ring', bg: '--surface-canvas', min: 3 },
];

/** Rule 3. */
export function contrastErrors(themes) {
  const errors = [];
  for (const [id, tokens] of Object.entries(themes)) {
    for (const r of CONTRAST_RULES) {
      const fg = colorOf(tokens, r.fg), bg = colorOf(tokens, r.bg);
      if (!fg || !bg) { errors.push(`theme ${id}: cannot resolve ${r.fg} or ${r.bg}`); continue; }
      const ratio = contrast(over(fg, bg), bg);
      if (ratio + 1e-9 < r.min) errors.push(`theme ${id}: ${r.fg} on ${r.bg} is ${ratio.toFixed(2)}:1 (needs ${r.min}:1)`);
    }
  }
  return errors;
}

/** Rule 4. */
export function chromaErrors(themes, neutral = NEUTRAL_THEMES, limit = 0.01) {
  const errors = [];
  for (const id of neutral) {
    const tokens = themes[id];
    if (!tokens) continue;
    for (const [name, raw] of Object.entries(tokens)) {
      if (name.startsWith('--status-')) continue;
      for (const { text, color } of colorsIn(resolve(tokens, raw))) {
        const { C } = toOklch(color);
        if (C >= limit) errors.push(`theme ${id}: ${name} uses ${text} with OKLCH chroma ${C.toFixed(4)} (neutral themes need < ${limit})`);
      }
    }
  }
  return errors;
}

/** Rule 5. */
export function inlineStyleErrors(tsxFiles) {
  const errors = [];
  const re = /style=\{\{[^}]*\b(color|background|backgroundColor|borderColor|fill|stroke)\s*:/g;
  for (const { path, text } of tsxFiles) {
    let m;
    while ((m = re.exec(text))) errors.push(`${path}:${lineOf(text, m.index)} inline style "${m[1]}" (use tokens/CSS modules)`);
  }
  return errors;
}

/** Vars set from TSX/TS (style={{'--x': …}} or setProperty('--x')) count as defined. */
export function runtimeDefinedVars(tsFiles) {
  const set = new Set();
  for (const { text } of tsFiles) for (const m of text.matchAll(/['"`](--[\w-]+)['"`]\s*[:,]/g)) set.add(m[1]);
  return set;
}

export function checkTokens({ cssFiles, tsFiles = [] }) {
  const lint = lintCss(cssFiles);
  for (const v of runtimeDefinedVars(tsFiles)) lint.defined.add(v);
  const themesFile = cssFiles.find(f => basename(f.path) === 'themes.css');
  const errors = [...lint.errors, ...undefinedVars(lint.used, lint.defined)];
  if (themesFile) {
    const { themes } = themeTokens(themesFile.text);
    errors.push(...contrastErrors(themes), ...chromaErrors(themes));
  } else errors.push('themes.css not found');
  errors.push(...inlineStyleErrors(tsFiles.filter(f => f.path.endsWith('.tsx'))));
  return errors;
}

function walk(dir, exts, out = []) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) { if (name !== 'node_modules') walk(p, exts, out); }
    else if (exts.some(e => name.endsWith(e)) && !/\.test\.tsx?$/.test(name)) out.push(p);
  }
  return out;
}

const isMain = process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1];
if (isMain) {
  const root = join(dirname(fileURLToPath(import.meta.url)), '..');
  const src = join(root, 'src');
  const read = p => ({ path: relative(root, p), text: readFileSync(p, 'utf8') });
  const cssFiles = walk(src, ['.css']).map(read);
  const tsFiles = walk(src, ['.ts', '.tsx']).map(read);
  const errors = checkTokens({ cssFiles, tsFiles });
  if (errors.length) {
    console.error(`check-tokens: ${errors.length} problem(s)\n` + errors.map(e => '  ✗ ' + e).join('\n'));
    process.exit(1);
  }
  console.log(`check-tokens: ok (${cssFiles.length} css files, ${THEME_IDS.length} themes)`);
}
