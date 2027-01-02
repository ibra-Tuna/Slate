#!/usr/bin/env node
// Generates THIRD-PARTY-NOTICES.txt (DATA-3): the third-party licence and attribution
// file shipped beside slate.exe by the Windows installer.
//
// Sources:
//   - npm packages resolved in package-lock.json (name, version, licence and licence text)
//   - Rust packages resolved by `cargo metadata` for src-tauri and installer
//   - Hand-written entries for components that are not ordinary packages: the Inter
//     font, ONNX Runtime, Microsoft DirectML and the embedded default reference voice.
//
// Usage: node scripts/generate-notices.mjs
// Re-run after changing dependencies and commit the regenerated THIRD-PARTY-NOTICES.txt.
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(fileURLToPath(new URL('..', import.meta.url)));
const OUTPUT = join(root, 'THIRD-PARTY-NOTICES.txt');
const LICENSE_FILE = /^(licen[cs]e|copying|notice)([-._].*)?$/i;
const MAX_TEXT_BYTES = 256 * 1024;

const cleanText = (text) =>
  text
    .replace(/\r\n/g, '\n')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

function readLicenseText(dir) {
  if (!dir || !existsSync(dir)) return '';
  let entries;
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return '';
  }
  const candidates = entries
    .filter((e) => e.isFile() && LICENSE_FILE.test(e.name))
    .map((e) => join(dir, e.name))
    .filter((p) => {
      try {
        const s = statSync(p);
        return s.size > 20 && s.size <= MAX_TEXT_BYTES;
      } catch {
        return false;
      }
    })
    .sort((a, b) => {
      const al = /licen[cs]e/i.test(a) ? 0 : 1;
      const bl = /licen[cs]e/i.test(b) ? 0 : 1;
      return al - bl || a.localeCompare(b);
    });
  for (const p of candidates) {
    try {
      const text = cleanText(readFileSync(p, 'utf8'));
      if (text && /\b(copyright|license|licence|permission|granted|redistribution)\b/i.test(text)) {
        return text;
      }
    } catch {
      /* try the next candidate */
    }
  }
  return '';
}

function normalizeLicense(value) {
  if (value == null) return '';
  if (typeof value === 'string') return value.trim();
  if (typeof value === 'object' && typeof value.type === 'string') return value.type.trim();
  return '';
}

const packages = [];
const seen = new Set();

function addPackage(ecosystem, name, version, license, repository, text) {
  const key = `${ecosystem}:${name}@${version}`;
  if (seen.has(key)) return;
  seen.add(key);
  packages.push({ ecosystem, name, version, license: normalizeLicense(license), repository: repository || '', text });
}

// --- npm -------------------------------------------------------------------------------
const lock = JSON.parse(readFileSync(join(root, 'package-lock.json'), 'utf8'));
for (const [key, meta] of Object.entries(lock.packages ?? {})) {
  if (!key.startsWith('node_modules/')) continue;
  const dir = join(root, key);
  let pj = null;
  try {
    pj = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'));
  } catch {
    pj = null;
  }
  if (!pj) continue;
  const name = pj.name || meta.name || key.slice(key.lastIndexOf('node_modules/') + 'node_modules/'.length);
  const version = pj.version || meta.version || '';
  const license = normalizeLicense(pj.license ?? meta.license);
  const repository =
    typeof pj.repository === 'string'
      ? pj.repository
      : pj.repository && typeof pj.repository.url === 'string'
        ? pj.repository.url
        : meta.resolved || '';
  addPackage('npm', name, version, license, repository, readLicenseText(dir));
}

// --- Rust (src-tauri + installer) --------------------------------------------------------
function cargoPackages(manifest) {
  let raw;
  try {
    raw = execFileSync('cargo', ['metadata', '--format-version', '1', '--manifest-path', manifest], {
      cwd: root,
      encoding: 'utf8',
      maxBuffer: 256 * 1024 * 1024,
      stdio: ['ignore', 'pipe', 'ignore'],
    });
  } catch (err) {
    console.warn(`generate-notices: cargo metadata failed for ${manifest}: ${err.message}`);
    return [];
  }
  return JSON.parse(raw).packages ?? [];
}

for (const manifest of ['src-tauri/Cargo.toml', 'installer/Cargo.toml']) {
  for (const pkg of cargoPackages(manifest)) {
    // Local workspace crates are Slate itself, not third-party packages. Vendored third-party
    // crates under src-tauri/vendor (Slate's chatterbox-rs patch) keep their upstream licence.
    const dir = pkg.manifest_path ? join(pkg.manifest_path, '..') : '';
    const vendored = dir.replaceAll('\\', '/').includes('/src-tauri/vendor/');
    if (!pkg.source && !vendored) continue;
    const repo = pkg.repository || pkg.homepage || (vendored ? 'vendored; see src-tauri/vendor/ and SLATE-PATCH.md' : '');
    addPackage('cargo', pkg.name, pkg.version, pkg.license, repo, readLicenseText(dir));
  }
}

// --- group package lists by licence text -------------------------------------------------
const textGroups = new Map(); // hash -> { text, packages: [] }
const noText = [];
for (const pkg of packages) {
  if (!pkg.text) {
    noText.push(pkg);
    continue;
  }
  const hash = createHash('sha256').update(pkg.text).digest('hex');
  if (!textGroups.has(hash)) textGroups.set(hash, { text: pkg.text, packages: [] });
  textGroups.get(hash).packages.push(pkg);
}

const byName = (a, b) =>
  a.name.localeCompare(b.name) || (a.version || '').localeCompare(b.version || '');

const lines = [];
const rule = '='.repeat(80);
const sub = '-'.repeat(80);

lines.push('SLATE — THIRD-PARTY NOTICES');
lines.push(rule);
lines.push('');
lines.push('Slate is licensed under the MIT License. The full text of Slate\'s licence is in');
lines.push('the LICENSE file installed beside slate.exe and in the repository root.');
lines.push('');
lines.push('Slate includes the third-party software listed below. Each component remains the');
lines.push('property of its respective authors and is used under the licence shown. Where a');
lines.push('package ships its licence text, that text is reproduced in full (repeated identical');
lines.push('texts are printed once with every package that uses them).');
lines.push('');
lines.push(`Generated by scripts/generate-notices.mjs from package-lock.json and cargo metadata.`);
lines.push(`Components listed: ${packages.length} packages (${packages.filter((p) => p.ecosystem === 'npm').length} npm, ${packages.filter((p) => p.ecosystem === 'cargo').length} Rust).`);
lines.push('');
lines.push(sub);
lines.push('1. COMPONENTS NOT COVERED BY PACKAGE LICENCE FILES');
lines.push(sub);
lines.push('');

lines.push('Inter typeface (variable font)');
lines.push('  Files:     @fontsource-variable/inter (bundled web font)');
lines.push('  Licence:   SIL Open Font License, Version 1.1 (OFL-1.1)');
lines.push('  Source:    https://github.com/rsms/inter');
lines.push('  Copyright: Copyright (c) 2016 The Inter Project Authors');
lines.push('  The OFL-1.1 text from the @fontsource-variable/inter package is included below.');
lines.push('');

lines.push('ONNX Runtime');
lines.push('  Files:     onnxruntime / ort-sys native runtime used for local voice inference');
lines.push('  Licence:   MIT License');
lines.push('  Source:    https://github.com/microsoft/onnxruntime');
lines.push('  Copyright: Copyright (c) Microsoft Corporation. All rights reserved.');
lines.push('');
lines.push('  MIT License');
lines.push('');
lines.push('  Permission is hereby granted, free of charge, to any person obtaining a copy of');
lines.push('  this software and associated documentation files (the "Software"), to deal in');
lines.push('  the Software without restriction, including without limitation the rights to');
lines.push('  use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of');
lines.push('  the Software, and to permit persons to whom the Software is furnished to do so,');
lines.push('  subject to the following conditions:');
lines.push('');
lines.push('  The above copyright notice and this permission notice shall be included in all');
lines.push('  copies or substantial portions of the Software.');
lines.push('');
lines.push('  THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR');
lines.push('  IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS');
lines.push('  FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR');
lines.push('  COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER');
lines.push('  IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN');
lines.push('  CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.');
lines.push('');

lines.push('Microsoft DirectML (DirectML.dll)');
lines.push('  Files:     DirectML.dll, installed beside slate.exe and loaded for local ONNX voice');
lines.push('  Licence:   Microsoft software licence terms for the DirectML redistributable.');
lines.push('             DirectML is proprietary Microsoft software, not open source.');
lines.push('  Source:    https://github.com/microsoft/DirectML');
lines.push('  Terms:     https://github.com/microsoft/DirectML/blob/master/LICENSE');
lines.push('  Review:    Passing DirectML.dll on with the installer should be reviewed against');
lines.push('             Microsoft\'s current redistribution terms (audit DATA-3, step 5).');
lines.push('');

lines.push('Default reference voice (default_voice.wav)');
lines.push('  Licence:   MIT License');
lines.push('  Source:    https://huggingface.co/onnx-community/chatterbox-ONNX');
lines.push('             (revision 3cab09af388d3f02bba43443fce88c1f4525ac43)');
lines.push('  SHA-256:   3ebc531cdaba358a327099c1c4f0448026719957bcf4d8e9868767f227e02f4e');
lines.push('');
const voiceNotice = join(root, 'src-tauri/assets/voice/NOTICE.md');
if (existsSync(voiceNotice)) {
  for (const line of cleanText(readFileSync(voiceNotice, 'utf8')).split('\n')) {
    lines.push(`  ${line}`);
  }
  lines.push('');
}
lines.push('');

lines.push(sub);
lines.push('2. THIRD-PARTY PACKAGES WITH LICENCE TEXTS');
lines.push(sub);
lines.push('');

const sortedGroups = [...textGroups.values()].sort((a, b) => {
  const an = a.packages.slice().sort(byName)[0]?.name ?? '';
  const bn = b.packages.slice().sort(byName)[0]?.name ?? '';
  return an.localeCompare(bn);
});
for (const group of sortedGroups) {
  const list = group.packages.slice().sort(byName);
  lines.push(rule);
  lines.push(`Packages (${list.length}):`);
  for (const p of list) {
    const lic = p.license ? ` — ${p.license}` : '';
    const repo = p.repository ? ` — ${p.repository}` : '';
    lines.push(`  - [${p.ecosystem}] ${p.name} ${p.version}${lic}${repo}`);
  }
  lines.push(rule);
  lines.push('');
  lines.push(group.text);
  lines.push('');
  lines.push('');
}

lines.push(sub);
lines.push('3. PACKAGES WITHOUT A BUNDLED LICENCE TEXT');
lines.push(sub);
lines.push('');
lines.push('These packages declare a licence but do not ship a standalone licence file in');
lines.push('node_modules or the Cargo registry checkout. Their package metadata names the');
lines.push('licence identifier and repository below.');
lines.push('');
for (const p of noText.slice().sort(byName)) {
  const lic = p.license || 'licence not declared in package metadata';
  const repo = p.repository ? ` (${p.repository})` : '';
  lines.push(`  - [${p.ecosystem}] ${p.name} ${p.version} — ${lic}${repo}`);
}
lines.push('');
lines.push(rule);
lines.push('End of THIRD-PARTY NOTICES');
lines.push('');

const output = lines.join('\n');
writeFileSync(OUTPUT, output, 'utf8');
console.log(
  `generate-notices: wrote ${OUTPUT} (${output.length} bytes, ${packages.length} packages, ${textGroups.size} distinct licence texts, ${noText.length} without a bundled text)`,
);
