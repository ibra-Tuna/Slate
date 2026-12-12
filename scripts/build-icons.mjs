#!/usr/bin/env node
// Icon pipeline (Task 0.6, roadmap §5.10). Reads the vendored icon sources in `icons/src/`
// (rules: `icons/SPEC.md`) and generates:
//   src/design/icons/sprite.svg          every static icon as <symbol id="i-NAME">
//   index.html                           the sprite inlined once, between the icons:sprite markers
//   src/design/icons/names.ts            IconName / AnimatedIconName / PixelGlyphName unions + metadata
//   src/design/icons/generated/*.tsx     one React component per animated icon / pixel glyph (tree-shakable)
//   src/design/icons/generated/registry.ts   name -> component map used by <AnimatedIcon name>
//   src/design/icons/animated.css        every animated/pixel stylesheet, rewritten for Slate
//
// Usage: node scripts/build-icons.mjs          write the outputs
//        node scripts/build-icons.mjs --check  fail if any output is stale or a source breaks a rule
//
// Rewrites applied to icon CSS so it follows Slate's appearance store (§5.4):
//   html[data-reduce-motion="on"]             -> html[data-motion="reduce"]
//   @media (prefers-reduced-motion: reduce)   -> selectors scoped to html:not([data-motion="full"])
//   .si-NAME.si-hover (hover drop-ins)        -> .si-NAME:is(.si-hover, .si-play), so `play` works too
//   var(--amber|--red|--green, #hex)          -> var(--status-warn|--status-danger|--status-ok)
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SRC = path.join(ROOT, 'icons/src');
const OUT = path.join(ROOT, 'src/design/icons');
const GEN = path.join(OUT, 'generated');
const INDEX_HTML = path.join(ROOT, 'index.html');
const CHECK = process.argv.includes('--check');

const NAME_RE = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const TRIGGERS = new Set(['loop', 'hover', 'state', 'once']);
const ELEMENTS = new Set(['path', 'rect', 'circle', 'ellipse', 'line', 'polyline', 'polygon', 'g', 'mask', 'clipPath', 'defs']);
const MASK_COLORS = { '#fff': 'white', '#ffffff': 'white', '#000': 'black', '#000000': 'black' };
const errors = [];
const err = (file, msg) => errors.push(`${path.relative(ROOT, file)}: ${msg}`);

// ---------------------------------------------------------------------------------------------
// SVG parsing (the sources use a small, flat subset; see SPEC §1)

function parseSvgFile(file) {
  const text = fs.readFileSync(file, 'utf8')
    .replace(/<metadata>[\s\S]*?<\/metadata>/g, '')
    .replace(/<!--[\s\S]*?-->/g, '')
    .trim();
  const m = /^<svg\b([^>]*)>([\s\S]*)<\/svg>$/.exec(text);
  if (!m) { err(file, 'not a single <svg> root'); return null; }
  return { attrs: parseAttrs(m[1]), inner: m[2].trim() };
}

function parseAttrs(s) {
  const attrs = {};
  const re = /([\w:-]+)\s*=\s*"([^"]*)"/g;
  let m;
  while ((m = re.exec(s))) attrs[m[1]] = m[2];
  return attrs;
}

/** Tokenize inner markup into a tree of { tag, attrs, children }. */
function parseTree(inner, file) {
  const root = { tag: '#root', attrs: {}, children: [] };
  const stack = [root];
  const re = /<\s*(\/?)([a-zA-Z]+)([^>]*?)(\/?)\s*>|([^<]+)/g;
  let m;
  while ((m = re.exec(inner))) {
    if (m[5] !== undefined) {
      if (m[5].trim()) err(file, `text content is not allowed ("${m[5].trim().slice(0, 20)}")`);
      continue;
    }
    const [, close, tag, rawAttrs, selfClose] = m;
    if (close) {
      const top = stack.pop();
      if (!top || top.tag !== tag) { err(file, `mismatched </${tag}>`); return root; }
      continue;
    }
    if (!ELEMENTS.has(tag)) err(file, `element <${tag}> is not allowed`);
    const node = { tag, attrs: parseAttrs(rawAttrs), children: [] };
    stack[stack.length - 1].children.push(node);
    if (!selfClose) stack.push(node);
  }
  if (stack.length !== 1) err(file, 'unclosed element');
  return root;
}

function walkTree(node, fn) { fn(node); for (const c of node.children) walkTree(c, fn); }

function lintTree(tree, file, name) {
  walkTree(tree, n => {
    for (const [k, v] of Object.entries(n.attrs)) {
      if (k === 'id' && !v.startsWith(`si-${name}-`)) err(file, `id "${v}" must start with si-${name}-`);
      if (k === 'style') err(file, 'inline style is not allowed');
      if (k === 'stroke-width') err(file, 'stroke-width in source (use class="si-thin")');
      if (/^on/i.test(k)) err(file, `event handler attribute ${k}`);
      if (/javascript:/i.test(v)) err(file, 'javascript: URL');
      if (k === 'href' && !v.startsWith('#')) err(file, 'external href');
    }
  });
}

// ---------------------------------------------------------------------------------------------
// JSX emission

const ATTR_MAP = { class: 'className', 'xlink:href': 'href' };
const camel = k => ATTR_MAP[k] ?? (k.startsWith('data-') || k.startsWith('aria-') ? k : k.replace(/-([a-z])/g, (_, c) => c.toUpperCase()));
const jsString = s => JSON.stringify(s);

/** Ids are global in a page: every instance gets its own suffix (`uid` from React.useId). */
function attrValue(k, v) {
  if ((k === 'fill' || k === 'stroke') && MASK_COLORS[v.toLowerCase()]) return jsString(MASK_COLORS[v.toLowerCase()]);
  if ((k === 'fill' || k === 'stroke') && v.startsWith('#')) err('icons/src', `raw colour ${v} (masks may use white/black only)`);
  if (k === 'id') return `{${tpl(v)}}`;
  if (/url\(#si-/.test(v) || (k === 'href' && v.startsWith('#si-'))) {
    const parts = v.split(/(si-[\w-]+)/);
    const body = parts.map((p, i) => (i % 2 ? '${uid}' + p : p.replace(/[`\\$]/g, '\\$&'))).join('');
    return `{\`${body}\`}`;
  }
  return jsString(v);
}
const tpl = id => `\`\${uid}${id}\``;

function toJsx(node, indent) {
  const pad = '  '.repeat(indent);
  const attrs = Object.entries(node.attrs).map(([k, v]) => ` ${camel(k)}=${attrValue(k, v)}`).join('');
  if (!node.children.length) return `${pad}<${node.tag}${attrs} />`;
  return `${pad}<${node.tag}${attrs}>\n${node.children.map(c => toJsx(c, indent + 1)).join('\n')}\n${pad}</${node.tag}>`;
}

// ---------------------------------------------------------------------------------------------
// CSS

function stripCssComments(css) { return css.replace(/\/\*[\s\S]*?\*\//g, ''); }

/** Split a selector list on top-level commas. */
function splitSelectors(sel) {
  const out = [];
  let depth = 0, cur = '';
  for (const ch of sel) {
    if (ch === '(' || ch === '[') depth++;
    if (ch === ')' || ch === ']') depth--;
    if (ch === ',' && depth === 0) { out.push(cur.trim()); cur = ''; } else cur += ch;
  }
  if (cur.trim()) out.push(cur.trim());
  return out;
}

/** Find the matching close brace for the block opening at `open`. */
function blockEnd(css, open) {
  let depth = 0;
  for (let i = open; i < css.length; i++) {
    if (css[i] === '{') depth++;
    else if (css[i] === '}' && --depth === 0) return i;
  }
  return -1;
}

/** Prefix every rule inside `@media (prefers-reduced-motion: reduce)` with Slate's override. */
function scopeReducedMotionMedia(css) {
  let out = '';
  let i = 0;
  const re = /@media\s*\(\s*prefers-reduced-motion\s*:\s*reduce\s*\)\s*\{/g;
  let m;
  while ((m = re.exec(css))) {
    const open = m.index + m[0].length - 1;
    const close = blockEnd(css, open);
    if (close < 0) break;
    out += css.slice(i, open + 1);
    const inner = css.slice(open + 1, close);
    out += inner.replace(/([^{}]+)\{([^{}]*)\}/g, (_, sel, body) =>
      `\n  ${splitSelectors(sel).map(s => `html:not([data-motion="full"]) ${s}`).join(', ')} {${body}}`) + '\n';
    i = close;
    re.lastIndex = close;
  }
  return out + css.slice(i);
}

const TONE_VARS = { amber: '--status-warn', red: '--status-danger', green: '--status-ok', 'text-muted': '--text-muted' };

function rewriteCss(css, name, trigger, file) {
  let c = stripCssComments(css);
  if (/!important/.test(c)) err(file, '!important');
  if (/(^|[;{\s])d\s*:/.test(c)) err(file, 'CSS `d:` property (WebKit lacks it)');
  c = c.replace(/var\(--(amber|red|green|text-muted)\s*,\s*#[0-9a-fA-F]{3,8}\s*\)/g, (_, v) => `var(${TONE_VARS[v]})`);
  if (/#[0-9a-fA-F]{3,8}\b(?![\w-])/.test(c.replace(/url\(#[^)]*\)/g, ''))) err(file, 'raw hex colour');
  c = c.replace(/html\[data-reduce-motion="on"\]/g, 'html[data-motion="reduce"]');
  c = scopeReducedMotionMedia(c);
  // Reduced-motion rules must beat every animated rule (hover rules on :is(host):hover reach
  // (0,4,0)), so boost them with the root's own .si class.
  const nameRe = new RegExp(`\\.si-${name}(?![\\w-])`);
  c = c.replace(/([^{}]+)\{([^{}]*)\}/g, (all, sel, body) => (/data-motion/.test(sel)
    ? `${/^\s*/.exec(sel)[0]}${splitSelectors(sel).map(x => x.replace(nameRe, `.si-${name}.si.si.si`)).join(', ')} {${body}}`
    : all));
  if (trigger === 'hover') c = c.split(`.si-${name}.si-hover`).join(`.si-${name}:is(.si-hover, .si-play)`);
  if (!/html\[data-motion="reduce"\]/.test(c)) err(file, 'missing the reduced-motion block (SPEC §3.4)');
  for (const k of c.matchAll(/@keyframes\s+([\w-]+)/g)) if (!k[1].startsWith(`si-${name}-`)) err(file, `keyframes ${k[1]} must start with si-${name}-`);
  return c.replace(/\n{3,}/g, '\n\n').trim();
}

// ---------------------------------------------------------------------------------------------
// Read sources

const list = (dir, ext) => (fs.existsSync(dir) ? fs.readdirSync(dir).filter(f => f.endsWith(ext)).sort() : []);

const statics = [];
for (const f of list(path.join(SRC, 'static'), '.svg')) {
  const file = path.join(SRC, 'static', f);
  const name = f.slice(0, -4);
  if (!NAME_RE.test(name)) { err(file, 'bad file name'); continue; }
  const p = parseSvgFile(file);
  if (!p) continue;
  if (p.attrs.viewBox !== '0 0 24 24') err(file, 'viewBox must be "0 0 24 24"');
  const tree = parseTree(p.inner, file);
  lintTree(tree, file, name);
  const inner = p.inner.replace(/\s*\n\s*/g, '').replace(/(fill|stroke)="(#fff|#ffffff|#000|#000000)"/gi, (_, k, v) => `${k}="${MASK_COLORS[v.toLowerCase()]}"`);
  statics.push({ name, desc: p.attrs['data-desc'] ?? '', inner });
}

function readAnimated(kind) {
  const out = [];
  const dir = path.join(SRC, kind);
  for (const f of list(dir, '.svg')) {
    const file = path.join(dir, f);
    const name = f.slice(0, -4);
    if (!NAME_RE.test(name)) { err(file, 'bad file name'); continue; }
    const p = parseSvgFile(file);
    if (!p) continue;
    const pixel = kind === 'pixel';
    const viewBox = p.attrs.viewBox ?? '';
    if (!pixel && viewBox !== '0 0 24 24') err(file, 'viewBox must be "0 0 24 24"');
    if (pixel && !/^0 0 (\d+) \1$/.test(viewBox)) err(file, 'pixel viewBox must be "0 0 N N"');
    const trigger = p.attrs['data-trigger'];
    if (!TRIGGERS.has(trigger)) err(file, 'bad data-trigger');
    const states = (p.attrs['data-states'] ?? '').split(/\s+/).filter(Boolean);
    if (trigger === 'state' && states.length < 2) err(file, 'state icons need data-states');
    const tree = parseTree(p.inner, file);
    lintTree(tree, file, name);
    const cssFile = path.join(dir, `${name}.css`);
    if (!fs.existsSync(cssFile)) { err(file, `missing ${name}.css`); continue; }
    const css = rewriteCss(fs.readFileSync(cssFile, 'utf8'), name, trigger, cssFile);
    let usesIds = false;
    walkTree(tree, n => { if (n.attrs.id) usesIds = true; });
    out.push({
      name, kind, trigger, states, viewBox, tree, css, usesIds,
      desc: p.attrs['data-desc'] ?? '', use: p.attrs['data-use'] ?? '', replaces: p.attrs['data-replaces'] ?? '',
    });
  }
  return out;
}
const animated = [...readAnimated('animated'), ...readAnimated('pixel')].sort((a, b) => a.name.localeCompare(b.name));

const staticNames = new Set(statics.map(s => s.name));
const seen = new Set();
for (const a of animated) {
  if (seen.has(a.name)) err(path.join(SRC, a.kind, `${a.name}.svg`), 'duplicate animated name');
  seen.add(a.name);
  if (staticNames.has(a.name) && a.trigger !== 'hover') err(path.join(SRC, a.kind, `${a.name}.svg`), 'static name reused by a non-hover icon');
}

// ---------------------------------------------------------------------------------------------
// Emit

const HEADER = '// GENERATED by scripts/build-icons.mjs from icons/src. Do not edit by hand.\n';
const outputs = new Map();
const emit = (file, text) => outputs.set(file, text);

const spriteSvg = `<svg class="sprite" xmlns="http://www.w3.org/2000/svg" aria-hidden="true" width="0" height="0" focusable="false"><defs>${statics
  .map(s => `<symbol id="i-${s.name}" viewBox="0 0 24 24">${s.inner}</symbol>`).join('')}</defs></svg>`;
emit(path.join(OUT, 'sprite.svg'), `${spriteSvg}\n`);

const html = fs.readFileSync(INDEX_HTML, 'utf8');
const START = '<!-- icons:sprite (generated by scripts/build-icons.mjs) -->';
const END = '<!-- /icons:sprite -->';
const block = `${START}\n    ${spriteSvg}\n    ${END}`;
let nextHtml;
if (html.includes(START)) nextHtml = html.replace(new RegExp(`${START.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}[\\s\\S]*?${END}`), block);
else nextHtml = html.replace(/<body>\n/, `<body>\n    ${block}\n`);
emit(INDEX_HTML, nextHtml);

const typeOf = a => (a.trigger === 'state' ? a.states.map(s => jsString(s)).join(' | ') : 'never');
emit(path.join(OUT, 'names.ts'), `${HEADER}
/** Static icons in the sprite (\`<Icon name>\`). */
export const ICON_NAMES = [
${statics.map(s => `  ${jsString(s.name)},`).join('\n')}
] as const;
export type IconName = (typeof ICON_NAMES)[number];

/** Self-animating icons and pixel glyphs (\`<AnimatedIcon name>\`). */
export const ANIMATED_ICON_NAMES = [
${animated.map(a => `  ${jsString(a.name)},`).join('\n')}
] as const;
export type AnimatedIconName = (typeof ANIMATED_ICON_NAMES)[number];
export type PixelGlyphName = ${animated.filter(a => a.kind === 'pixel').map(a => jsString(a.name)).join(' | ')};
export type HoverIconName = ${animated.filter(a => a.trigger === 'hover').map(a => jsString(a.name)).join(' | ')};

/** States of each \`trigger: 'state'\` icon (first = default). Other icons take no state. */
export interface AnimatedIconStates {
${animated.map(a => `  ${jsString(a.name)}: ${typeOf(a)};`).join('\n')}
}

export type IconTrigger = 'loop' | 'hover' | 'state' | 'once';
export interface AnimatedIconMeta {
  kind: 'animated' | 'pixel';
  trigger: IconTrigger;
  states: readonly string[];
  viewBox: string;
  /** Static icon this can stand in for. */
  replaces: string;
  desc: string;
  use: string;
}
export const ANIMATED_META: Record<AnimatedIconName, AnimatedIconMeta> = {
${animated.map(a => `  ${jsString(a.name)}: { kind: ${jsString(a.kind)}, trigger: ${jsString(a.trigger)}, states: ${JSON.stringify(a.states)}, viewBox: ${jsString(a.viewBox)}, replaces: ${jsString(a.replaces)}, desc: ${jsString(a.desc)}, use: ${jsString(a.use)} },`).join('\n')}
};

/** Hover drop-ins: animated icons whose rest pose is the static icon of the same name. */
export const HOVER_ICON_NAMES: ReadonlySet<string> = new Set<HoverIconName>([${animated.filter(a => a.trigger === 'hover').map(a => jsString(a.name)).join(', ')}]);
`);

const compName = n => `Si${n.split('-').map(w => w[0].toUpperCase() + w.slice(1)).join('')}`;
for (const a of animated) {
  const body = a.tree.children.map(c => toJsx(c, 3)).join('\n');
  emit(path.join(GEN, `${a.name}.tsx`), `${HEADER}import type { IconBodyProps } from '../types';

/** ${a.desc.replace(/\*\//g, '* /')} */
export function ${compName(a.name)}(${a.usesIds ? '{ uid }: IconBodyProps' : '_: IconBodyProps'}) {
  return (
    <>
${body}
    </>
  );
}
`);
}
emit(path.join(GEN, 'registry.ts'), `${HEADER}import type { ComponentType } from 'react';
import type { AnimatedIconName } from '../names';
import type { IconBodyProps } from '../types';
${animated.map(a => `import { ${compName(a.name)} } from './${a.name}';`).join('\n')}

export const ICON_BODIES: Record<AnimatedIconName, ComponentType<IconBodyProps>> = {
${animated.map(a => `  ${jsString(a.name)}: ${compName(a.name)},`).join('\n')}
};
`);
emit(path.join(GEN, 'hover.ts'), `${HEADER}import type { ComponentType } from 'react';
import type { HoverIconName } from '../names';
import type { IconBodyProps } from '../types';
${animated.filter(a => a.trigger === 'hover').map(a => `import { ${compName(a.name)} } from './${a.name}';`).join('\n')}

/** Only the hover drop-ins, so \`<Icon animate>\` does not pull every animated icon. */
export const HOVER_BODIES: Record<HoverIconName, ComponentType<IconBodyProps>> = {
${animated.filter(a => a.trigger === 'hover').map(a => `  ${jsString(a.name)}: ${compName(a.name)},`).join('\n')}
};
`);

emit(path.join(OUT, 'animated.css'), `/* GENERATED by scripts/build-icons.mjs from icons/src/{animated,pixel}/*.css. Do not edit by hand.
   Reduced motion follows html[data-motion] (Slate's appearance store) and the OS setting unless data-motion="full". */
${animated.map(a => `\n/* ---- ${a.kind}/${a.name} (${a.trigger}) ---- */\n${a.css}\n`).join('')}`);

if (errors.length) {
  console.error(`build-icons: ${errors.length} error(s)\n  ${errors.join('\n  ')}`);
  process.exit(1);
}

// Stale generated components for icons that no longer exist
const expectedGen = new Set([...outputs.keys()].filter(f => f.startsWith(GEN)).map(f => path.basename(f)));
const staleGen = fs.existsSync(GEN) ? fs.readdirSync(GEN).filter(f => !expectedGen.has(f)) : [];

if (CHECK) {
  const read = f => fs.readFileSync(f, 'utf8').replace(/\r\n/g, '\n');
  const stale = [...outputs].filter(([f, t]) => !fs.existsSync(f) || read(f) !== t.replace(/\r\n/g, '\n')).map(([f]) => path.relative(ROOT, f));
  stale.push(...staleGen.map(f => path.relative(ROOT, path.join(GEN, f))));
  if (stale.length) {
    console.error(`build-icons --check: stale outputs, run \`node scripts/build-icons.mjs\`:\n  ${stale.join('\n  ')}`);
    process.exit(1);
  }
  console.log(`build-icons --check: ok (${statics.length} static, ${animated.length} animated/pixel)`);
} else {
  fs.mkdirSync(GEN, { recursive: true });
  for (const f of staleGen) fs.rmSync(path.join(GEN, f));
  for (const [f, t] of outputs) if (!fs.existsSync(f) || fs.readFileSync(f, 'utf8') !== t) fs.writeFileSync(f, t);
  console.log(`build-icons: ${statics.length} static, ${animated.filter(a => a.kind === 'animated').length} animated, ${animated.filter(a => a.kind === 'pixel').length} pixel`);
}
