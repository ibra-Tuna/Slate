#!/usr/bin/env node
// Secret scanner for Slate. Blocks API keys, tokens, certificates and signing secrets from
// being committed or shipped. Run as a pre-commit hook (`--staged`) and in CI (`--all`).
//
// Never print a matched secret value in full: findings show only the rule, path and a redacted
// preview. Known fake fixtures in tests are allowlisted by exact value.
//
// CODE-100: every non-binary text file is scanned (not only a list of extensions), tracked key
// and certificate files are reported by name alone even when their contents look harmless, and
// a failing `git diff` aborts the scan instead of silently reporting success.
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const args = new Set(process.argv.slice(2));
const staged = args.has('--staged');
const all = args.has('--all') || !staged;

// Skip generated/vendor/local trees. Binary files are skipped by linesFromFile (NUL byte).
const SKIP_PATH = /^(node_modules|dist|dist-ssr|coverage|playwright-report|test-results|blob-report|src-tauri\/target|installer\/target|graphify-out|opencode|ref|\.git|\.opencode\/skills)\//;
const SKIP_FILE = /(^|\/)(Cargo\.lock|package-lock\.json|pnpm-lock\.yaml|yarn\.lock|bun\.lockb)$/; // still scanned via package manifests
const KEY_FILE_EXT = /\.(pem|key|pfx|p12)$/i;

// Exact fake values used in unit tests; matched lines containing one of these are skipped.
const FAKE_FIXTURES = [
  'ghp_abcdefghijklmnopqrstuvwxyz0123',
  'AKIAABCDEFGHIJKLMNOP',
  'sk-proj-ABCDEFGHIJKLMNOPQRSTUV',
  'sk-ant-test-not-a-real-key',
  'sk-test-not-a-real-key',
];

const RULES = [
  { id: 'openai-key', re: /\bsk-(?:ant-|or-)?[A-Za-z0-9_-]{20,}\b/g },
  { id: 'groq-key', re: /\bgsk_[A-Za-z0-9]{20,}\b/g },
  { id: 'xai-key', re: /\bxai-[A-Za-z0-9_-]{20,}\b/g },
  { id: 'github-token', re: /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}\b/g },
  { id: 'github-pat', re: /\bgithub_pat_[A-Za-z0-9_]{20,}\b/g },
  { id: 'aws-access-key', re: /\bAKIA[0-9A-Z]{16}\b/g },
  { id: 'private-key-block', re: /-----BEGIN (?:[A-Z ]+ )?PRIVATE KEY-----/g },
  { id: 'bearer-token', re: /Authorization\s*:\s*Bearer\s+[A-Za-z0-9._~+/-]{20,}/gi },
  { id: 'cert-secret', re: /\b(?:WINDOWS_CERT_PFX_BASE64|WINDOWS_CERT_PASSWORD|SLATE_CERT_PASSWORD)\s*[:=]\s*['"]?[^\s'"]{4,}/g },
  { id: 'provider-key-assignment', re: /\b(?:OPENAI_API_KEY|ANTHROPIC_API_KEY|GROQ_API_KEY|OPENROUTER_API_KEY|XAI_API_KEY|OLLAMA_API_KEY)\s*[:=]\s*['"]?[A-Za-z0-9._-]{16,}/g },
];

export const redact = value => `${value.slice(0, 6)}...[redacted ${value.length} chars]`;
export const isFake = line => FAKE_FIXTURES.some(f => line.includes(f));
export const looksBinary = buf => buf.includes(0);
export const isKeyFilePath = file => KEY_FILE_EXT.test(file);

export function linesFromFile(path) {
  let buf;
  try { buf = readFileSync(path); } catch { return []; }
  if (looksBinary(buf)) return [];
  return buf.toString('utf8').split(/\r?\n/).map((text, i) => ({ text, line: i + 1 }));
}

export function linesFromStagedDiff() {
  let diff;
  try {
    diff = execFileSync('git', [
      'diff', '--cached', '--unified=0', '--no-color', '--diff-filter=ACMR',
      '--no-ext-diff', '--src-prefix=a/', '--dst-prefix=b/',
    ], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] });
  } catch (err) {
    const detail = String(err?.stderr ?? err?.message ?? err).trim().split(/\r?\n/)[0] || 'git diff failed';
    throw new Error(`staged secret scan could not read git diff (${detail}); commit blocked`);
  }
  const out = [];
  let file = null;
  let line = 0;
  for (const raw of diff.split(/\r?\n/)) {
    if (raw.startsWith('+++ b/')) { file = raw.slice(6); line = 0; continue; }
    if (raw.startsWith('+++ /dev/null')) { file = null; continue; }
    if (!file || file.startsWith('/')) continue;
    if (raw.startsWith('@@')) {
      const m = /\+(\d+)/.exec(raw);
      line = m ? Number(m[1]) : 0;
      continue;
    }
    if (raw.startsWith('+') && !raw.startsWith('+++')) {
      out.push({ file, line, text: raw.slice(1) });
      line += 1;
    }
  }
  return out;
}

function gitFiles(extraArgs) {
  try {
    return execFileSync('git', ['ls-files', '-z', ...extraArgs], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
      .split('\0')
      .filter(Boolean);
  } catch {
    return [];
  }
}

/** CODE-100: tracked key/certificate files are reported by file name alone. */
function keyFileFindings(files) {
  const findings = [];
  for (const file of files) {
    if (isKeyFilePath(file)) {
      findings.push({ file, line: 0, rule: 'key-file', preview: '(key or certificate file reported by name only)' });
    }
  }
  return findings;
}

export function collectStaged() {
  const candidates = linesFromStagedDiff();
  const untracked = gitFiles(['--others', '--exclude-standard']);
  for (const file of untracked) {
    if (SKIP_PATH.test(file) || SKIP_FILE.test(file)) continue;
    try { if (statSync(file).size > 2 * 1024 * 1024) continue; } catch { continue; }
    for (const l of linesFromFile(file)) candidates.push({ file, ...l });
  }
  const keyFiles = keyFileFindings(gitFiles(['--cached']));
  return { candidates, keyFiles };
}

export function collectAll() {
  // Tracked files plus untracked, non-ignored files (so local --all before staging catches them).
  const tracked = [...new Set(gitFiles(['--cached', '--others', '--exclude-standard']))];
  const candidates = [];
  for (const file of tracked) {
    if (!existsSync(file) || SKIP_PATH.test(file) || SKIP_FILE.test(file)) continue;
    try { if (statSync(file).size > 2 * 1024 * 1024) continue; } catch { continue; }
    for (const l of linesFromFile(file)) candidates.push({ file, ...l });
  }
  const keyFiles = keyFileFindings(tracked);
  return { candidates, keyFiles };
}

export function scanEntries(entries) {
  const findings = [];
  for (const { file, line, text } of entries) {
    if (isFake(text)) continue;
    for (const rule of RULES) {
      rule.re.lastIndex = 0;
      let m;
      while ((m = rule.re.exec(text))) {
        findings.push({ file, line, rule: rule.id, preview: redact(m[0]) });
      }
    }
  }
  return findings;
}

function main() {
  let collected;
  try {
    collected = staged ? collectStaged() : collectAll();
  } catch (err) {
    console.error(`Secret scan failed: ${err.message}`);
    process.exit(1);
  }
  const findings = [...scanEntries(collected.candidates), ...collected.keyFiles];
  if (findings.length) {
    console.error(`Secret scan failed: ${findings.length} potential secret(s) found.`);
    for (const f of findings.slice(0, 50)) console.error(`  ${f.file}:${f.line} [${f.rule}] ${f.preview}`);
    if (findings.length > 50) console.error(`  ... and ${findings.length - 50} more`);
    console.error('Remove the secret, rotate it if it was ever real, and stage the removal. Never paste real keys into issues, PRs, logs or commits.');
    process.exit(1);
  }
  console.log(`secret-scan: ok (${staged ? 'staged changes + untracked text files' : 'tracked + untracked text files'})`);
}

const entry = process.argv[1] ? pathToFileURL(resolve(process.argv[1])).href : '';
if (entry && import.meta.url === entry) main();
