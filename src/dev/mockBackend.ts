/**
 * Mock backend for `vite --mode mock` and Playwright (§5.13). Implements the generated
 * `commands` surface over Tauri's IPC mock so the app runs in a plain browser. Loaded only
 * when `import.meta.env.MODE === 'mock'` (tree-shaken from production builds).
 *
 * Chat: `stream_chat` replays canned flows (src/dev/mockStreams.ts) over the real
 * `Channel<OllamaStreamChunk>` contract; `abort_stream` cancels and rejects the pending
 * `stream_chat` with `StreamAborted`, like the Rust bridge (Task 1.3).
 */
import { mockIPC, mockWindows } from '@tauri-apps/api/mocks';
import type { CheckpointRecord, ChatRequest, FileNode, ModelCapabilities, ModelSummary, OllamaStreamChunk, RunningModel, SkillInfo } from '../shared/bindings';
import { defaultSettings } from '../store/defaults';
import { modelMockHandlers } from './mockModels';
import { approxTokens, planFor } from './mockStreams';

const details = (family: string, parameterSize: string) => ({ format: 'gguf', family, families: [family], parameterSize, quantizationLevel: 'Q4_K_M' });
const MODELS: ModelSummary[] = [
  { name: 'slate-chat', modifiedAt: '2026-11-29T10:00:00Z', sizeBytes: 2_710_000_000, details: details('qwen35', '4B') },
  { name: 'slate-vision', modifiedAt: '2026-11-29T10:00:00Z', sizeBytes: 1_930_000_000, details: details('qwen25vl', '3B') },
];
const CAPS: Record<string, ModelCapabilities> = {
  'slate-chat': { name: 'slate-chat', capabilities: ['completion', 'thinking', 'tools'], thinkingValues: [false, true], thinkingDefault: true, maxContextLength: 262144, fitContext: 16384, parameterSize: '4B', quantizationLevel: 'Q4_K_M' },
  'slate-vision': { name: 'slate-vision', capabilities: ['completion', 'vision'], thinkingValues: [false], thinkingDefault: null, maxContextLength: 128000, fitContext: 8192, parameterSize: '3B', quantizationLevel: 'Q4_K_M' },
};
const RUNNING: RunningModel[] = [];

const SKILLS: SkillInfo[] = [
  { name: 'review', description: 'Review the current diff', path: 'skills/review/SKILL.md', enabled: true, contentHash: 'r1', frontmatter: {} },
  { name: 'refactor', description: 'Restructure without behavior change', path: 'skills/refactor/SKILL.md', enabled: true, contentHash: 'r2', frontmatter: {} },
  { name: 'tokens', description: 'Normalize the design tokens', path: 'skills/tokens/SKILL.md', enabled: true, contentHash: 'r3', frontmatter: {} },
  { name: 'test', description: 'Run and repair the test suite', path: 'skills/test/SKILL.md', enabled: true, contentHash: 'r4', frontmatter: {} },
  { name: 'draft', description: 'Disabled example skill', path: 'skills/draft/SKILL.md', enabled: false, contentHash: 'r5', frontmatter: {} },
];

const f = (path: string): FileNode => ({ path, name: path.split('/').pop()!, isDir: false, children: null });
const TREE: FileNode[] = [
  { path: 'src', name: 'src', isDir: true, children: [
    { path: 'src/design', name: 'design', isDir: true, children: [f('src/design/tokens.css'), f('src/design/themes.css'), f('src/design/motion.css'), f('src/design/applyAppearance.ts')] },
    { path: 'src/components/chat', name: 'chat', isDir: true, children: [f('src/components/chat/ChatStage.tsx'), f('src/components/chat/MessageList.tsx'), f('src/components/chat/PromptCapsule.tsx')] },
    f('src/App.tsx'), f('src/main.tsx'),
  ] },
  f('package.json'), f('README.md'), f('vite.config.ts'),
];

type Handler = (args: Record<string, unknown>) => unknown;

/* ---------------- streaming over Channel<OllamaStreamChunk> ---------------- */

interface ActiveStream { timers: ReturnType<typeof setTimeout>[]; reject: (e: unknown) => void; done: boolean }
const active = new Map<string, ActiveStream>();

function channelSender(channel: unknown): (chunk: OllamaStreamChunk) => void {
  const id = (channel as { id?: number } | null)?.id;
  const internals = (window as unknown as { __TAURI_INTERNALS__: { runCallback: (id: number, data: unknown) => void } }).__TAURI_INTERNALS__;
  let index = 0;
  return chunk => { if (typeof id === 'number') internals.runCallback(id, { index: index++, message: chunk }); };
}

function streamChat(args: Record<string, unknown>): Promise<null> {
  const req = args.request as ChatRequest;
  const send = channelSender(args.channel);
  const prev = active.get(req.tabId);
  if (prev && !prev.done) return Promise.reject({ kind: 'Busy', message: 'A reply is already streaming in this tab' });
  const plan = planFor(req);
  const speed = Number(localStorage.getItem('slate.mock.speed') ?? '1') || 1;
  return new Promise<null>((resolve, reject) => {
    const s: ActiveStream = { timers: [], reject, done: false };
    active.set(req.tabId, s);
    let t = 0;
    const at = (ms: number, fn: () => void) => { t += ms * speed; s.timers.push(setTimeout(fn, t)); };
    const started = performance.now();
    at(plan.thinkMs, () => {});
    plan.thinking.forEach(piece => at(90, () => send({ type: 'thinkingDelta', data: piece })));
    if (plan.error) {
      const err = plan.error;
      at(300, () => { s.done = true; send({ type: 'error', data: err }); resolve(null); });
      return;
    }
    plan.tokens.forEach(tok => at(plan.tokenMs, () => send({ type: 'textDelta', data: tok })));
    at(40, () => {
      s.done = true;
      const evalCount = plan.tokens.length;
      const prompt = req.messages.reduce((n, m) => n + approxTokens(m.content), 0) + 900;
      const evalNs = Math.max(1, Math.round((performance.now() - started) * 1e6 * 0.8));
      send({ type: 'done', data: { promptEvalCount: prompt, promptEvalCachedCount: Math.round(prompt * 0.7), evalCount, totalDurationNs: evalNs + 120e6, evalDurationNs: evalNs } });
      resolve(null);
    });
  });
}

function abortStream(args: Record<string, unknown>) {
  const tabId = String(args.tabId);
  const s = active.get(tabId);
  if (s && !s.done) {
    s.timers.forEach(clearTimeout);
    s.done = true;
    s.reject({ kind: 'StreamAborted', message: 'Stream cancelled' });
  }
  active.delete(tabId);
  return null;
}

const SECRETS = new Map<string, string>();

export const mockHandlers: Record<string, Handler> = {
  health_check: () => true,
  get_settings: () => defaultSettings(),
  // Empty tabs: the App keeps the tab it already created. Settings are the real defaults.
  load_workspace: () => ({ schemaVersion: 1, tabs: [], settings: defaultSettings(), drafts: {}, conversations: [], notices: [] }),
  update_settings: () => null,
  list_models: () => MODELS,
  show_model: args => CAPS[String(args.model)] ?? Promise.reject({ kind: 'ModelNotFound', message: `model "${String(args.model)}" not found` }),
  list_running_models: () => RUNNING,
  gpu_status: () => ({ budgetMib: 8192, usedMib: 3412, tenants: ['slate-chat'], lastSpill: null, ep: 'CUDA 12' }),
  unload_model: () => null,
  stream_chat: streamChat,
  abort_stream: abortStream,
  // Task 5.3: an in-memory stand-in for the OS keychain (dev only; cleared on reload).
  secret_set: args => { const v = String(args.secret ?? '').trim(); if (v) SECRETS.set(String(args.provider), v); else SECRETS.delete(String(args.provider)); return null; },
  secret_status: args => { const v = SECRETS.get(String(args.provider)); return v ? { stored: true, hint: v.slice(-4) } : { stored: false, hint: null }; },
  secret_delete: args => { SECRETS.delete(String(args.provider)); return null; },
  provider_models: args => {
    const base = String(args.baseUrl ?? '');
    if (base.includes('bad')) throw { kind: 'Secret', message: 'the provider rejected this API key' };
    if (base.includes('nolist')) throw { kind: 'Config', message: 'this endpoint has no model list; type model ids instead' };
    return ['openai/gpt-oss-20b', 'openai/gpt-oss-120b', 'qwen/qwen3.8-27b'];
  },
  list_skills: () => SKILLS,
  read_directory: () => TREE,
  conversation_save: () => null,
  attachment_put: args => { const n = Math.random().toString(36).slice(2, 8); return { id: `att_mock_${n}`, fileName: `upload-${n}`, mimeType: 'application/octet-stream', relativePath: `attachments/${n}`, sizeBytes: (args as unknown as { byteLength?: number }).byteLength ?? 0 }; },
  remove_attachment: () => null,
  // window plugin calls from the title bar
  'plugin:window|minimize': () => null,
  'plugin:window|toggle_maximize': () => null,
  'plugin:window|close': () => null,
  'plugin:window|is_maximized': () => false,
  'plugin:window|start_dragging': () => null,
  'plugin:event|listen': () => 0,
  'plugin:event|unlisten': () => null,
  ...modelMockHandlers,
};

export function installMockBackend(extra: Record<string, Handler> = {}) {
  mockWindows('main');
  const handlers = { ...mockHandlers, ...extra };
  mockIPC((cmd, payload) => {
    const h = handlers[cmd];
    if (!h) return Promise.reject({ kind: 'Internal', message: `mock backend: ${cmd} not implemented` });
    return h((payload ?? {}) as Record<string, unknown>);
  }, { shouldMockEvents: true });
}

/* ---------------- Task 2.1: lazy file tree (appended) ---------------- */

const MOCK_ROOT = '/home/dev/slate-demo';
function mockListDir(path: string): FileNode[] {
  // E2E can ask for a wide folder without a real workspace: localStorage `slate.mock.tree` = N.
  const many = Number(localStorage.getItem('slate.mock.tree') ?? '0');
  if (many > 0 && path === '') {
    const ext = ['ts', 'tsx', 'css', 'md', 'json'];
    return Array.from({ length: many }, (_, i) => f(`file-${String(i).padStart(4, '0')}.${ext[i % ext.length]}`));
  }
  const walk = (nodes: FileNode[], prefix: string): FileNode[] | null => {
    if (prefix === path) return nodes;
    for (const n of nodes) {
      if (n.isDir && n.children && (path === n.path || path.startsWith(`${n.path}/`))) return walk(n.children, n.path);
    }
    return null;
  };
  const found = walk(TREE, '') ?? [];
  // Depth 1: folders come back unloaded, like the Rust listing.
  return found.map(n => ({ ...n, children: null }));
}
mockHandlers.read_directory = args => mockListDir(String(args.path ?? ''));
mockHandlers['plugin:dialog|open'] = () => MOCK_ROOT;
mockHandlers.open_workspace_tab = () => ({
  id: 'mock-tab-1', title: 'slate-demo', workspaceRoot: MOCK_ROOT, isWorktree: false, worktreeBranch: null,
  activeConversationId: null, openFilePath: null, rightDrawerTab: 'changes', bottomTerminalOpen: false,
});
mockHandlers.watch_workspace = () => null;
mockHandlers.unwatch_workspace = () => null;

/* ---------------- Task 2.5: file preview (appended) ---------------- */

const MOCK_SVG = 'data:image/svg+xml;utf8,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="320" height="200"><rect width="320" height="200" fill="#888"/><circle cx="160" cy="100" r="50" fill="#ddd"/></svg>');
const MOCK_FILES: Record<string, string> = {
  'README.md': '# slate-demo\n\nA **local-first** workspace.\n\n- read-only preview\n- line numbers\n\n```ts\nconst x = 1;\n```\n',
  'package.json': '{\n  "name": "slate-demo",\n  "version": "0.1.0",\n  "private": true\n}\n',
  'vite.config.ts': "import { defineConfig } from 'vite';\n\n// config\nexport default defineConfig({\n  server: { port: 1420 },\n});\n",
  'src/App.tsx': "import { useState } from 'react';\n\nexport function App() {\n  const [n, setN] = useState(0);\n  return <button onClick={() => setN(n + 1)}>{n}</button>;\n}\n",
  'src/main.tsx': "import { createRoot } from 'react-dom/client';\nimport { App } from './App';\n\ncreateRoot(document.getElementById('root')!).render(<App />);\n",
};
mockHandlers.read_file = args => {
  const path = String(args.path ?? '');
  if (path.endsWith('.bin')) return { path, content: '', startLine: 1, totalLines: 0, truncated: false, binary: true };
  if (path === 'big.log') {
    const content = Array.from({ length: 500 }, (_, i) => `line ${i + 1}`).join('\n');
    return { path, content, startLine: 1, totalLines: 20000, truncated: true, binary: false };
  }
  const content = MOCK_FILES[path];
  if (content === undefined) return Promise.reject({ kind: 'NotFound', message: `${path}: no such file` });
  return { path, content, startLine: 1, totalLines: content.split('\n').length - 1, truncated: false, binary: false };
};
mockHandlers.attachment_url = () => MOCK_SVG;
TREE.push(
  { path: 'attachments', name: 'attachments', isDir: true, children: [f('attachments/sample.svg')] },
  f('big.log'), f('blob.bin'),
);

/* ---------------- Task 3.1 / 3.3: simulated agent run + changes (appended) ---------------- */

import type { AgentEvent, ApprovalDecision, FileChangeRecord } from '../shared/bindings';

let changeSeq = 0;
const MOCK_CHANGES: FileChangeRecord[] = [];
const waiting = new Map<string, (d: ApprovalDecision) => void>();
const cancelled = new Set<string>();

function agentSender(channel: unknown): (ev: AgentEvent) => void {
  const id = (channel as { id?: number } | null)?.id;
  const internals = (window as unknown as { __TAURI_INTERNALS__: { runCallback: (id: number, data: unknown) => void } }).__TAURI_INTERNALS__;
  let index = 0;
  return ev => { if (typeof id === 'number') internals.runCallback(id, { index: index++, message: ev }); };
}

const sleep = (ms: number) => new Promise<void>(r => setTimeout(r, ms * (Number(localStorage.getItem('slate.mock.speed') ?? '1') || 1)));
const ask = (runId: string, callId: string) => new Promise<ApprovalDecision>(r => waiting.set(`${runId}:${callId}`, r));

const APP_BEFORE = "export function App() {\n  const [n, setN] = useState(0);\n  return <button onClick={() => setN(n + 1)}>{n}</button>;\n}";
function mockEditRecord(tabId: string, conversationId: string): FileChangeRecord {
  return {
    id: `chg_mock_${++changeSeq}`, tabId, conversationId, filePath: 'src/App.tsx', snapshotPath: 'snapshots/mock', preEditHash: 'abc123', timestamp: new Date().toISOString(),
    hunks: [
      { oldStart: 3, oldLines: 3, newStart: 3, newLines: 4, lines: [
        { kind: 'context', text: 'export function App() {' },
        { kind: 'remove', text: '  const [n, setN] = useState(0);' },
        { kind: 'add', text: '  const [count, setCount] = useState(0);' },
        { kind: 'add', text: '  const label = `Clicked ${count}`;' },
        { kind: 'context', text: '  return <button' },
      ] },
      { oldStart: 9, oldLines: 2, newStart: 10, newLines: 2, lines: [
        { kind: 'remove', text: "  onClick={() => setN(n + 1)}>{n}</button>;" },
        { kind: 'add', text: '  onClick={() => setCount(count + 1)}>{label}</button>;' },
      ] },
    ],
  };
}

async function runScript(runId: string, req: { tabId: string; conversationId: string; userMessage: { content: string } }, send: (ev: AgentEvent) => void) {
  const dead = () => cancelled.has(runId);
  const stop = () => { send({ type: 'finished', data: { status: 'stopped', usage: null } }); };
  send({ type: 'stream', data: { type: 'thinkingDelta', data: 'Read the component first, then rename the state.' } });
  await sleep(250);
  for (const tok of ["I'll ", 'rename ', 'the ', 'counter ', 'state ', 'in ', 'App.tsx.']) { if (dead()) return stop(); send({ type: 'stream', data: { type: 'textDelta', data: tok } }); await sleep(30); }
  const target = `${MOCK_ROOT}/src/App.tsx`;
  send({ type: 'toolCall', data: { callId: 'c1', name: 'read_file', argumentsJson: '{"path":"src/App.tsx"}', category: 'read', resolvedTarget: target, status: 'running' } });
  await sleep(200);
  send({ type: 'toolResult', data: { callId: 'c1', output: `${APP_BEFORE}\n`, isError: false, truncated: false } });
  if (dead()) return stop();
  send({ type: 'approvalRequired', data: { callId: 'c2', name: 'edit_file', category: 'edit', argumentsJson: '{"path":"src/App.tsx","target":"useState(0)","replacement":"useState(0)"}', resolvedTarget: target, argv: null, tainted: false } });
  send({ type: 'approvalRequired', data: { callId: 'c3', name: 'run_terminal_command', category: 'shell', argumentsJson: '{"argv":["npm","test","--","--run"]}', resolvedTarget: MOCK_ROOT, argv: ['npm', 'test', '--', '--run', 'src/App.test.tsx'], tainted: true } });
  const [d2, d3] = await Promise.all([ask(runId, 'c2'), ask(runId, 'c3')]);
  if (dead()) return stop();
  if (d2 === 'deny') {
    send({ type: 'toolCall', data: { callId: 'c2', name: 'edit_file', argumentsJson: '{}', category: 'edit', resolvedTarget: target, status: 'denied' } });
    send({ type: 'toolResult', data: { callId: 'c2', output: 'The user denied this edit.', isError: true, truncated: false } });
  } else {
    send({ type: 'toolCall', data: { callId: 'c2', name: 'edit_file', argumentsJson: '{}', category: 'edit', resolvedTarget: target, status: 'running' } });
    await sleep(200);
    const rec = mockEditRecord(req.tabId, req.conversationId);
    MOCK_CHANGES.push(rec);
    send({ type: 'fileChanged', data: rec });
    send({ type: 'toolResult', data: { callId: 'c2', output: 'Edited src/App.tsx (2 hunks).', isError: false, truncated: false } });
  }
  if (d3 === 'deny') {
    send({ type: 'toolCall', data: { callId: 'c3', name: 'run_terminal_command', argumentsJson: '{}', category: 'shell', resolvedTarget: MOCK_ROOT, status: 'denied' } });
    send({ type: 'toolResult', data: { callId: 'c3', output: 'The user denied this command.', isError: true, truncated: false } });
  } else {
    send({ type: 'toolCall', data: { callId: 'c3', name: 'run_terminal_command', argumentsJson: '{}', category: 'shell', resolvedTarget: MOCK_ROOT, status: 'running' } });
    await sleep(250);
    send({ type: 'toolResult', data: { callId: 'c3', output: 'Tests  1 passed (1)\n', isError: false, truncated: false } });
  }
  for (const tok of ['\n\nDone. ', 'Review the diff ', 'in the Changes tab.']) { if (dead()) return stop(); send({ type: 'stream', data: { type: 'textDelta', data: tok } }); await sleep(30); }
  send({ type: 'finished', data: { status: 'complete', usage: { promptEvalCount: 900, promptEvalCachedCount: 0, evalCount: 60, totalDurationNs: 2e9, evalDurationNs: 1e9 } } });
}

mockHandlers.agent_run = args => {
  const req = args.request as { tabId: string; conversationId: string; userMessage: { content: string } };
  const send = agentSender(args.channel);
  const runId = `run_mock_${Math.random().toString(36).slice(2, 8)}`;
  void runScript(runId, req, send);
  return runId;
};
mockHandlers.agent_abort = args => {
  const runId = String(args.runId);
  cancelled.add(runId);
  for (const [k, r] of waiting) if (k.startsWith(`${runId}:`)) { waiting.delete(k); r('deny'); }
  return null;
};
mockHandlers.agent_resolve_approval = args => {
  const k = `${String(args.runId)}:${String(args.callId)}`;
  waiting.get(k)?.(args.decision as ApprovalDecision);
  waiting.delete(k);
  return null;
};
mockHandlers.list_changes = () => MOCK_CHANGES.map(c => ({ ...c }));
mockHandlers.revert_file = args => {
  const i = MOCK_CHANGES.findIndex(c => c.id === String(args.changeId));
  if (i >= 0) MOCK_CHANGES.splice(i, 1);
  return null;
};
mockHandlers.revert_hunk = args => {
  const c = MOCK_CHANGES.find(x => x.id === String(args.changeId));
  if (c) { c.hunks = c.hunks.filter((_, i) => i !== Number(args.hunkIndex)); if (!c.hunks.length) MOCK_CHANGES.splice(MOCK_CHANGES.indexOf(c), 1); }
  return null;
};
mockHandlers.revert_session = () => { MOCK_CHANGES.length = 0; return null; };

/* ---------------- checkpoints / History (Tasks 3.5, 3.6) ---------------- */
const MOCK_CHECKPOINTS: CheckpointRecord[] = [
  { id: 'cp3', tabId: '', commitSha: 'c3', treeSha: 't3', refName: 'refs/slate/cp3', createdAt: '2026-12-12T09:40:00Z', label: 'before agent run', isPreRestore: false },
  { id: 'cp2', tabId: '', commitSha: 'c2', treeSha: 't2', refName: 'refs/slate/cp2', createdAt: '2026-12-12T09:10:00Z', label: 'pre-restore', isPreRestore: true },
  { id: 'cp1', tabId: '', commitSha: 'c1', treeSha: 't1', refName: 'refs/slate/cp1', createdAt: '2026-12-11T17:02:00Z', label: 'Manual checkpoint', isPreRestore: false },
];
let mockCpSeq = 3;
mockHandlers.git_status = () => ({ isRepo: !new URLSearchParams(window.location.search).has('nogit'), branch: 'main', changedFiles: ['src/App.tsx'] });
mockHandlers.list_checkpoints = args => MOCK_CHECKPOINTS.map(c => ({ ...c, tabId: String(args.tabId) }));
mockHandlers.create_checkpoint = args => {
  const rec: CheckpointRecord = { id: `cp${++mockCpSeq}`, tabId: String(args.tabId), commitSha: `c${mockCpSeq}`, treeSha: `t${mockCpSeq}`, refName: `refs/slate/cp${mockCpSeq}`, createdAt: new Date().toISOString(), label: String(args.label), isPreRestore: false };
  MOCK_CHECKPOINTS.unshift(rec);
  return rec;
};
mockHandlers.restore_checkpoint = args => {
  if (!MOCK_CHECKPOINTS.some(c => c.id === String(args.checkpointId))) throw { kind: 'Conflict', message: 'unknown checkpoint' };
  const rec: CheckpointRecord = { id: `cp${++mockCpSeq}`, tabId: String(args.tabId), commitSha: `c${mockCpSeq}`, treeSha: `t${mockCpSeq}`, refName: `refs/slate/cp${mockCpSeq}`, createdAt: new Date().toISOString(), label: 'pre-restore', isPreRestore: true };
  MOCK_CHECKPOINTS.unshift(rec);
  return rec;
};
