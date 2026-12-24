#!/usr/bin/env node
// Bundle size / chunking check (Task 0.1; extended by Task 4.6 for the release binary).
// Usage: node scripts/check-size.mjs [--binary <path-to-slate(.exe)>]
// Reads dist/assets after `vite build`; it checks real output, not vite config shape (GUI-9).
import { readdirSync, readFileSync, statSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';

const KB = 1024;
const MB = 1024 * KB;
const BUDGET = {
  entryGzip: 240 * KB, // initial JS the window needs before first paint (raised for boot preload)
  chunkGzip: 350 * KB, // any single lazy chunk
  binaryMin: 10 * MB, // slate.exe target 10-18 MB (ORT loaded dynamically)
  binaryMax: 18 * MB,
};

const assets = 'dist/assets';
const errors = [];
if (!existsSync(assets)) {
  console.error(`check-size: ${assets} missing; run \`npm run build\` first`);
  process.exit(1);
}

const files = readdirSync(assets).filter((f) => f.endsWith('.js') || f.endsWith('.css'));
const html = readFileSync('dist/index.html', 'utf8');
const rows = files.map((f) => {
  const buf = readFileSync(join(assets, f));
  return { f, raw: buf.length, gz: gzipSync(buf).length, entry: html.includes(`/assets/${f}`) };
});

for (const r of rows.sort((a, b) => b.gz - a.gz)) {
  console.log(`${r.entry ? '*' : ' '} ${r.f.padEnd(48)} ${(r.raw / KB).toFixed(1).padStart(8)} KB  gz ${(r.gz / KB).toFixed(1).padStart(7)} KB`);
}

const entryGz = rows.filter((r) => r.entry && r.f.endsWith('.js')).reduce((s, r) => s + r.gz, 0);
if (entryGz > BUDGET.entryGzip) errors.push(`entry JS gzip ${(entryGz / KB).toFixed(1)} KB > ${BUDGET.entryGzip / KB} KB`);
for (const r of rows) {
  if (r.f.endsWith('.js') && !r.entry && r.gz > BUDGET.chunkGzip) errors.push(`${r.f} gzip ${(r.gz / KB).toFixed(1)} KB > ${BUDGET.chunkGzip / KB} KB`);
}
// codeSplitting groups must produce a separate React vendor chunk.
if (!rows.some((r) => r.f.startsWith('vendor-react'))) errors.push('no vendor-react chunk: check build.rolldownOptions.output.codeSplitting');

const bi = process.argv.indexOf('--binary');
if (bi > 0) {
  const path = process.argv[bi + 1];
  if (!path || !existsSync(path)) errors.push(`binary not found: ${path}`);
  else {
    const size = statSync(path).size;
    console.log(`binary ${path}: ${(size / MB).toFixed(2)} MB`);
    if (size < BUDGET.binaryMin) errors.push(`binary ${(size / MB).toFixed(2)} MB < ${BUDGET.binaryMin / MB} MB`);
    if (size > BUDGET.binaryMax) errors.push(`binary ${(size / MB).toFixed(2)} MB > ${BUDGET.binaryMax / MB} MB`);
  }
}

if (errors.length) {
  for (const e of errors) console.error(`check-size: ${e}`);
  process.exit(1);
}
console.log(`check-size: ok (entry JS gzip ${(entryGz / KB).toFixed(1)} KB)`);
