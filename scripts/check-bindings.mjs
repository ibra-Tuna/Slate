#!/usr/bin/env node
// Bindings check (Task 0.2). Run after `cargo test --test bindings`, which regenerates
// src/shared/bindings.ts. Fails when:
//  - a contract marker is missing (types, the Channel<T> parameter, u64 as number),
//  - a generated command is not in the build-time allowlist (src-tauri/src/allowlist.rs),
//  - an allowlisted command is not built/exported (no unused grants),
//  - capabilities/main.json and the allowlist disagree,
//  - the regenerated file differs from the committed one (drift).
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';

const FILE = 'src/shared/bindings.ts';
const errors = [];

if (!existsSync(FILE)) {
  console.error(`check-bindings: ${FILE} missing; run \`cargo test --manifest-path src-tauri/Cargo.toml --test bindings\``);
  process.exit(1);
}
const ts = readFileSync(FILE, 'utf8');

const required = [
  'export type OllamaStreamChunk',
  'export type AgentEvent',
  'export type AppError',
  'export type AppSettings',
  'export type WorkspaceSnapshot',
  'export type ChatMessage',
  'export type MessageBlock',
  'Channel<OllamaStreamChunk>',
  'sizeVramBytes: number',
  'totalDurationNs: number',
];
for (const needle of required) if (!ts.includes(needle)) errors.push(`missing \`${needle}\``);
if (/\bbigint\b/.test(ts)) errors.push('found `bigint`: u64 fields must export as number (roadmap §1)');
if (/_Serialize\b|_Deserialize\b/.test(ts)) errors.push('found phased `_Serialize`/`_Deserialize` types; keep disable_serde_phases()');

// Commands exposed by the bindings must be allowlisted and granted to the main window.
const allowlist = [...readFileSync('src-tauri/src/allowlist.rs', 'utf8').matchAll(/^\s*"([a-z0-9_]+)",/gm)].map((m) => m[1]);
const generated = [...ts.matchAll(/__TAURI_INVOKE<[^>]*>\("([a-z0-9_]+)"/g)].map((m) => m[1]);
for (const cmd of generated) if (!allowlist.includes(cmd)) errors.push(`command \`${cmd}\` is not in src-tauri/src/allowlist.rs`);
// PROM-10: the allowlist must only name commands that actually exist (no unused grants).
for (const cmd of allowlist) if (!generated.includes(cmd)) errors.push(`allowlisted command \`${cmd}\` is not exported by the bindings (not built)`);

const forbidden = ['write_file', 'edit_file', 'mcp_call_tool', 'secret_get', 'start_preview_server'];
for (const cmd of forbidden) {
  if (allowlist.includes(cmd) || generated.includes(cmd)) errors.push(`command \`${cmd}\` must never be in the IPC surface (§4.1)`);
}

const caps = JSON.parse(readFileSync('src-tauri/capabilities/main.json', 'utf8'));
const granted = new Set(caps.permissions.filter((p) => typeof p === 'string' && p.startsWith('allow-')).map((p) => p.slice(6)));
const expected = new Set(allowlist.map((c) => c.replaceAll('_', '-')));
for (const c of expected) if (!granted.has(c)) errors.push(`capabilities/main.json lacks \`allow-${c}\``);
for (const c of granted) if (!expected.has(c)) errors.push(`capabilities/main.json grants \`allow-${c}\`, which is not allowlisted`);
if (JSON.stringify(caps.windows) !== JSON.stringify(['main'])) errors.push('capabilities/main.json must target only the `main` window');

if (errors.length) {
  for (const e of errors) console.error(`check-bindings: ${e}`);
  process.exit(1);
}

// Drift: the regenerated file must match what is committed.
try {
  execFileSync('git', ['diff', '--exit-code', '--', FILE], { stdio: 'inherit' });
  const untracked = execFileSync('git', ['ls-files', '--others', '--exclude-standard', '--', FILE]).toString().trim();
  if (untracked) throw new Error('untracked');
} catch {
  console.error(`check-bindings: ${FILE} drifted from the Rust contract; commit the regenerated file`);
  process.exit(1);
}
console.log(`check-bindings: ok (${generated.length} commands exported, ${allowlist.length} allowlisted)`);
