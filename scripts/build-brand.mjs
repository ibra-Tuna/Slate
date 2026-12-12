// Generates brand assets (SVG + PNG), installer icons (PNG/ICO/ICNS) and the README banner.
// Node only. Needs playwright-core and Chrome: PW=/root/pw/node_modules/playwright-core CHROME=/usr/bin/google-chrome node scripts/build-brand.mjs
import { writeFileSync, mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PW ?? 'playwright-core');

// Same glyph table as src/components/brand/glyphs.ts.
const GLYPHS = {
  s: [[0,1,1,1],[1,0,0,0],[1,1,1,1],[0,0,0,1],[1,1,1,1]],
  l: [[1],[1],[1],[1],[1]],
  a: [[1,1,1,0],[0,0,0,1],[1,1,1,1],[1,0,0,1],[1,1,1,0]],
  t: [[1,0,0],[1,0,0],[1,1,1],[1,0,0],[0,1,1]],
  e: [[1,1,1,0],[1,0,0,1],[1,1,1,1],[1,0,0,0],[0,1,1,1]],
  '.': [[0],[0],[0],[0],[1]],
};
function word(text) {
  const px = []; let c = 0;
  for (const ch of text) {
    const m = GLYPHS[ch];
    m.forEach((row, y) => row.forEach((on, x) => on && px.push({ x: c + x, y })));
    c += m[0].length + 1;
  }
  return { px, w: c - 1, h: 5 };
}
const MONO = word('s.'), WORD = word('slate.');
const rects = (w, ox, oy, u, fill) => {
  const b = 0.06 * u;
  return w.px.map(p => `<rect x="${(ox + p.x * u - b).toFixed(2)}" y="${(oy + p.y * u - b).toFixed(2)}" width="${(u + 2 * b).toFixed(2)}" height="${(u + 2 * b).toFixed(2)}" fill="${fill}"/>`).join('');
};
const INK = { dark: '#FAFAFA', light: '#09090B' };

function squircle(size, inset, n = 5, steps = 120) {
  const half = size / 2 - inset, pts = [];
  for (let i = 0; i < steps; i++) {
    const t = (i / steps) * Math.PI * 2, c = Math.cos(t), s = Math.sin(t);
    pts.push(`${(size / 2 + Math.sign(c) * half * Math.abs(c) ** (2 / n)).toFixed(2)},${(size / 2 + Math.sign(s) * half * Math.abs(s) ** (2 / n)).toFixed(2)}`);
  }
  return `M ${pts.join(' L ')} Z`;
}

// Mark only (transparent), for the given ground tone.
const markSvg = tone => {
  const u = 10, pad = 10;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${MONO.w * u + pad * 2} ${MONO.h * u + pad * 2}" role="img" aria-label="Slate"><title>Slate</title>${rects(MONO, pad, pad, u, INK[tone])}</svg>\n`;
};
// Full tile: squircle ground + monogram (the installer icon).
const tileSvg = (tone = 'dark') => {
  const bg = tone === 'dark' ? ['#101013', '#070709', '#2A2A2F'] : ['#FFFFFF', '#F4F4F5', '#D4D4D8'];
  const u = 9.2, ox = (100 - MONO.w * u) / 2 + 0.6, oy = (100 - MONO.h * u) / 2;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" role="img" aria-label="Slate"><title>Slate</title><path d="${squircle(100, 1.2)}" fill="${bg[1]}"/><path d="${squircle(100, 2.6)}" fill="${bg[0]}" stroke="${bg[2]}" stroke-width="0.6"/>${rects(MONO, ox, oy, u, INK[tone])}</svg>\n`;
};
const wordSvg = tone => {
  const u = 10, pad = 10;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${WORD.w * u + pad * 2} ${WORD.h * u + pad * 2}" role="img" aria-label="slate."><title>slate.</title>${rects(WORD, pad, pad, u, INK[tone])}</svg>\n`;
};
// Banner 1600x500: dark ground, dot-matrix field, wordmark, tagline.
const bannerSvg = () => {
  const W = 1600, H = 500, g = 24;
  let dots = '';
  for (let y = g / 2; y < H; y += g) for (let x = g / 2; x < W; x += g) {
    const d = Math.hypot(x - 1250, y - 250) / 700; // fades out toward the left
    const o = Math.max(0, 0.22 - d * 0.2);
    if (o > 0.015) dots += `<rect x="${x - 1.5}" y="${y - 1.5}" width="3" height="3" fill="#FAFAFA" opacity="${o.toFixed(3)}"/>`;
  }
  const u = 16, ww = WORD.w * u, ox = 120, oy = 150;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" role="img" aria-label="Slate - A local-first AI coding workspace"><title>Slate</title>
<rect width="${W}" height="${H}" fill="#070709"/><rect x="0.5" y="0.5" width="${W - 1}" height="${H - 1}" fill="none" stroke="#2A2A2F"/>
<g>${dots}</g>
${rects(WORD, ox, oy, u, '#FAFAFA')}
<text x="${ox}" y="${oy + 5 * u + 64}" font-family="Inter, 'Segoe UI', Helvetica, Arial, sans-serif" font-size="30" fill="#A1A1A7" letter-spacing="0.4">A local-first AI coding workspace</text>
<text x="${ox}" y="${oy + 5 * u + 108}" font-family="'JetBrains Mono', Consolas, monospace" font-size="18" fill="#929398">Ollama chat  /  agent approvals  /  checkpoints  /  diff review</text>
</svg>\n`;
};

const out = (p, s) => { mkdirSync(dirname(resolve(root, p)), { recursive: true }); writeFileSync(resolve(root, p), s); };
out('assets/logo/slate-logo.svg', tileSvg('dark'));
out('assets/logo/slate-logo-light.svg', tileSvg('light'));
out('assets/logo/slate-mark-on-dark.svg', markSvg('dark'));
out('assets/logo/slate-mark-on-light.svg', markSvg('light'));
out('assets/logo/slate-wordmark.svg', wordSvg('dark'));
out('assets/logo/slate-wordmark-light.svg', wordSvg('light'));
out('assets/banner/slate-banner.svg', bannerSvg());

const browser = await chromium.launch({ executablePath: process.env.CHROME ?? '/usr/bin/google-chrome', args: ['--no-sandbox'] });
const page = await browser.newPage();
async function png(svg, w, h) {
  await page.setViewportSize({ width: w, height: h });
  await page.setContent(`<html><body style="margin:0;background:transparent">${svg.replace('<svg ', `<svg style="display:block;width:${w}px;height:${h}px" `)}</body></html>`);
  return page.screenshot({ omitBackground: true, clip: { x: 0, y: 0, width: w, height: h } });
}
const tile = tileSvg('dark');
for (const s of [512, 1024]) {
  out(`assets/logo/slate-logo-${s}.png`, await png(tile, s, s));
  out(`assets/logo/slate-logo-light-${s}.png`, await png(tileSvg('light'), s, s));
}
const wr = WORD.w + 2, wh = WORD.h + 2;
for (const s of [512, 1024]) {
  out(`assets/logo/slate-wordmark-${s}.png`, await png(wordSvg('dark'), s, Math.round(s * wh / wr)));
  out(`assets/logo/slate-wordmark-light-${s}.png`, await png(wordSvg('light'), s, Math.round(s * wh / wr)));
}
out('assets/banner/slate-banner.png', await png(bannerSvg(), 1600, 500));

// Installer icons.
const cfg = {
  'src-tauri/icons/32x32.png': 32, 'src-tauri/icons/128x128.png': 128, 'src-tauri/icons/128x128@2x.png': 256, 'src-tauri/icons/icon.png': 512,
  'src-tauri/icons/StoreLogo.png': 50,
};
for (const n of [30, 44, 71, 89, 107, 142, 150, 284, 310]) cfg[`src-tauri/icons/Square${n}x${n}Logo.png`] = n;
for (const [p, s] of Object.entries(cfg)) out(p, await png(tile, s, s));

const icoSizes = [16, 24, 32, 48, 64, 128, 256];
const bufs = [];
for (const s of icoSizes) bufs.push(await png(tile, s, s));
const head = Buffer.alloc(6); head.writeUInt16LE(1, 2); head.writeUInt16LE(icoSizes.length, 4);
let off = 6 + 16 * icoSizes.length;
const dir = icoSizes.map((s, i) => {
  const e = Buffer.alloc(16);
  e[0] = s === 256 ? 0 : s; e[1] = s === 256 ? 0 : s; e.writeUInt16LE(1, 4); e.writeUInt16LE(32, 6);
  e.writeUInt32LE(bufs[i].length, 8); e.writeUInt32LE(off, 12); off += bufs[i].length; return e;
});
out('src-tauri/icons/icon.ico', Buffer.concat([head, ...dir, ...bufs]));

const icnsTypes = [['icp4', 16], ['icp5', 32], ['icp6', 64], ['ic07', 128], ['ic08', 256], ['ic09', 512], ['ic10', 1024]];
const chunks = [];
for (const [t, s] of icnsTypes) {
  const d = await png(tile, s, s), h = Buffer.alloc(8);
  h.write(t, 0, 'ascii'); h.writeUInt32BE(d.length + 8, 4); chunks.push(h, d);
}
const body = Buffer.concat(chunks), ih = Buffer.alloc(8);
ih.write('icns', 0, 'ascii'); ih.writeUInt32BE(body.length + 8, 4);
out('src-tauri/icons/icon.icns', Buffer.concat([ih, body]));
await browser.close();
console.log('brand assets written');
