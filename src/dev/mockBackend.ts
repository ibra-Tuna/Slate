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
import type {
  AppSettings, AudioChunk, ChatRequest, CheckpointRecord, Conversation, ConversationSummary, FileNode, ModelCapabilities, ModelSummary,
  OllamaStreamChunk, ProjectTabState, RunningModel, VoiceDevice, VoiceEvent, VoiceOption, WorkspaceSnapshot,
} from '../shared/bindings';
import { defaultSettings } from '../store/defaults';
import { modelMockHandlers } from './mockModels';
import { approxTokens, planFor } from './mockStreams';

const details = (family: string, parameterSize: string) => ({ format: 'gguf', family, families: [family], parameterSize, quantizationLevel: 'Q4_K_M' });
const MODELS: ModelSummary[] = [
  { name: 'slate-unified', modifiedAt: '2026-12-28T10:00:00Z', sizeBytes: 3_383_000_000, details: details('qwen35', '4B') },
  { name: 'slate-router', modifiedAt: '2026-12-28T10:00:00Z', sizeBytes: 246_000_000, details: details('lfm2', '230M') },
];
const CAPS: Record<string, ModelCapabilities> = {
  'slate-unified': { name: 'slate-unified', capabilities: ['completion', 'thinking', 'tools', 'vision'], thinkingValues: [false, true], thinkingDefault: true, maxContextLength: 262144, fitContext: 16384, parameterSize: '4B', quantizationLevel: 'Q4_K_M' },
  'slate-router': { name: 'slate-router', capabilities: ['completion'], thinkingValues: [false], thinkingDefault: null, maxContextLength: 4096, fitContext: 4096, parameterSize: '230M', quantizationLevel: 'Q8_0' },
};
const RUNNING: RunningModel[] = [];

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
  if (prev && !prev.done) {
    // CODE-93: like the real core, a new stream for the same tab cancels the previous one.
    prev.timers.forEach(clearTimeout);
    prev.done = true;
    prev.reject({ kind: 'StreamAborted', message: 'Stream cancelled' });
  }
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

/** CODE-93: mirrors HttpEgress/validate_settings rules the real core enforces on settings. */
function validateMockSettings(s: AppSettings) {
  if (typeof s.maxToolSteps !== 'number' || !Number.isInteger(s.maxToolSteps) || s.maxToolSteps < 1 || s.maxToolSteps > 200) {
    throw { kind: 'Config', message: `max tool steps ${String(s.maxToolSteps)} is out of range (1-200)` };
  }
  if (typeof s.contextLength !== 'number' || !Number.isInteger(s.contextLength) || s.contextLength < 512 || s.contextLength > 1_048_576) {
    throw { kind: 'Config', message: `context length ${String(s.contextLength)} is out of range (512-1048576)` };
  }
  let url: URL;
  try {
    url = new URL(String(s.ollamaBaseUrl ?? '').trim());
  } catch {
    throw { kind: 'Config', message: 'Ollama address is not a valid URL' };
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw { kind: 'Config', message: `URL must be http or https: ${url.protocol}` };
  }
  if (url.search || url.hash) {
    throw { kind: 'Config', message: 'URL must not contain a query or fragment' };
  }
  const host = url.hostname.toLowerCase();
  const loopback = host === 'localhost' || host === '::1' || host === '[::1]' || /^127(?:\.\d{1,3}){3}$/.test(host);
  if (!loopback && !s.allowRemoteOllama) {
    throw { kind: 'PermissionDenied', message: `Ollama URL ${url.origin} is not on this machine; enable "Allow remote Ollama" in Settings to use it` };
  }
}

/* ---------------- in-memory workspace persistence (dev/e2e) ---------------- */
const clone = <T,>(v: T): T => JSON.parse(JSON.stringify(v)) as T;
let mockSettings: AppSettings = defaultSettings();
let mockTabs: ProjectTabState[] = [];
let mockActiveTabId: string | null = null;
let mockDrafts: Record<string, string> = {};
const mockConversations = new Map<string, Conversation>();
let mockTabSeq = 0;

function mockSummary(c: Conversation): ConversationSummary {
  const last = c.messages.at(-1);
  const text = last?.blocks.filter((b): b is { type: 'text'; id: string; content: string } => b.type === 'text').map(b => b.content).join(' ').trim() ?? '';
  return {
    id: c.id, tabId: c.tabId, title: c.title, updatedAt: c.updatedAt, pinned: c.pinned,
    preview: text.replace(/\s+/g, ' ').slice(0, 140), status: last ? (last.status === 'complete' ? null : last.status) : null,
  };
}
function mockConversationList(tabId?: string): ConversationSummary[] {
  return [...mockConversations.values()]
    .filter(c => !tabId || c.tabId === tabId)
    .map(mockSummary)
    .sort((a, b) => Number(b.pinned) - Number(a.pinned) || b.updatedAt.localeCompare(a.updatedAt) || a.id.localeCompare(b.id));
}
function mockWorkspace(): WorkspaceSnapshot {
  return clone({
    schemaVersion: 1, tabs: mockTabs, activeTabId: mockActiveTabId, settings: mockSettings,
    drafts: mockDrafts, conversations: mockConversationList(), unavailableTabs: [], notices: [],
  });
}

export const mockHandlers: Record<string, Handler> = {
  health_check: () => true,
  ollama_version_check: () => '0.13.2',
  get_settings: () => clone(mockSettings),
  load_workspace: () => mockWorkspace(),
  app_boot_event: () => null,
  home_folder: () => 'C:\\Users\\dev',
  free_gpu_memory: () => { const names = RUNNING.map(r => r.name); RUNNING.length = 0; return names; },
  reset_webview_cache: () => null,
  save_workspace: args => {
    const snap = (args.snapshot ?? {}) as WorkspaceSnapshot;
    mockTabs = clone(snap.tabs ?? []);
    mockActiveTabId = snap.activeTabId && mockTabs.some(t => t.id === snap.activeTabId) ? snap.activeTabId : (mockTabs[0]?.id ?? null);
    mockDrafts = clone(snap.drafts ?? {});
    return null;
  },
  update_settings: args => {
    const next = clone(args.settings as AppSettings);
    validateMockSettings(next);
    mockSettings = next;
    return null;
  },
  close_tab: args => {
    const id = String(args.tabId);
    mockTabs = mockTabs.filter(t => t.id !== id);
    delete mockDrafts[id];
    if (mockActiveTabId === id) mockActiveTabId = mockTabs[0]?.id ?? null;
    return null;
  },
  list_models: () => MODELS,
  show_model: args => CAPS[String(args.model)] ?? Promise.reject({ kind: 'ModelNotFound', message: `model "${String(args.model)}" not found` }),
  list_running_models: () => RUNNING,
  gpu_status: () => ({
    adapterName: 'Mock Radeon RX 7800', vendor: 'amd',
    vramTotalBytes: 8192 * 1024 * 1024, vramUsedBytes: 3412 * 1024 * 1024, vramFreeBytes: 4780 * 1024 * 1024,
    sharedMemoryBytes: null, source: 'dxgi', gpuOnly: true, ramFallbackAllowed: true, cpuFallbackAllowed: false,
    sampledAt: '2026-12-12T12:00:00Z', tenants: ['slate-unified'], lastSpill: null, ep: 'CUDA 12',
  }),
  unload_model: () => null,
  warm_models: () => {
    const warmed = MODELS.map(m => `model:${m.name}`);
    const delay = Number(localStorage.getItem('slate.mock.warmMs') ?? '0') || 0;
    if (localStorage.getItem('slate.mock.holdWarm') === '1') {
      return new Promise(resolve => {
        (window as unknown as { __slateMockResolveWarm?: () => void }).__slateMockResolveWarm = () => resolve(warmed);
      });
    }
    return delay > 0 ? new Promise(resolve => setTimeout(() => resolve(warmed), delay)) : warmed;
  },
  stream_chat: streamChat,
  abort_stream: abortStream,
  // Task 5.3: an in-memory stand-in for the OS keychain (dev only; cleared on reload).
  secret_set: args => { const v = String(args.secret ?? '').trim(); if (v) SECRETS.set(String(args.provider), v); else SECRETS.delete(String(args.provider)); return null; },
  secret_status: args => { const v = SECRETS.get(String(args.provider)); return v ? { stored: true, hint: v.slice(-4) } : { stored: false, hint: null }; },
  secret_delete: args => { SECRETS.delete(String(args.provider)); return null; },
  provider_models: args => {
    const base = String(args.baseUrl ?? '');
    const provider = String(args.provider ?? '');
    if (!SECRETS.has(provider)) throw { kind: 'Secret', message: 'no API key is saved for this provider; add one in Settings > Cloud' };
    if (base.includes('bad')) throw { kind: 'Secret', message: 'the provider rejected this API key' };
    if (base.includes('nolist')) throw { kind: 'Config', message: 'this endpoint has no model list; type model ids instead' };
    return ['openai/gpt-oss-20b', 'openai/gpt-oss-120b', 'qwen/qwen3.8-27b'];
  },
  provider_catalog: args => {
    const inputs = ((args.providers ?? []) as Array<{
      id: string; name: string; kind: 'openai' | 'anthropic'; baseUrl: string; models: string[]; discover?: boolean | null;
    }>);
    const known: Record<string, number> = {
      'gpt-4o': 128000, 'gpt-4o-mini': 128000,
      'claude-sonnet-4-5': 200000, 'claude-haiku-4-5': 200000,
      'openai/gpt-oss-20b': 131072,
      'openai/gpt-oss-120b': 131072, 'openai/gpt-oss-safeguard-20b': 131072,
      'qwen/qwen3.8-27b': 131072,
    };
    const local = {
      id: 'ollama', name: 'Ollama', kind: 'ollama' as const, baseUrl: 'http://localhost:11434',
      auth: 'none' as const, remote: false, local: true, enabled: true, hasKey: false, error: null,
      models: MODELS.map(m => {
        const caps = CAPS[m.name];
        const list = caps?.capabilities ?? ['completion'];
        return {
          id: m.name, providerModelId: m.name, displayName: m.name, providerId: 'ollama',
          contextMax: caps?.maxContextLength ?? null, maxInputTokens: caps?.maxContextLength ?? null, maxOutputTokens: null,
          capabilities: {
            completion: list.includes('completion'), tools: list.includes('tools'), vision: list.includes('vision'),
            thinking: list.includes('thinking'), embeddings: list.includes('embeddings'),
          },
          thinkingValues: caps?.thinkingValues ?? [], thinkingDefault: caps?.thinkingDefault ?? null,
          fitContext: caps?.fitContext ?? null, residency: null, metadataError: null,
        };
      }),
    };
    const providers = inputs.map(input => {
      const hasKey = SECRETS.has(input.id);
      let error: string | null = null;
      if (input.discover) {
        if (!hasKey) error = 'no API key is saved; add one in Settings > Cloud';
        else if (String(input.baseUrl).includes('bad')) error = 'the provider rejected this API key';
        else if (String(input.baseUrl).includes('nolist')) error = 'this endpoint has no model list; type model ids instead';
      }
      const ids = input.discover && hasKey && !error
        ? ['openai/gpt-oss-20b', 'openai/gpt-oss-120b', 'openai/gpt-oss-safeguard-20b', 'qwen/qwen3.8-27b']
        : input.models;
      return {
        id: input.id, name: input.name, kind: input.kind, baseUrl: input.baseUrl,
        auth: input.kind === 'anthropic' ? 'xApiKey' as const : 'bearer' as const,
        remote: true, local: false, enabled: hasKey && !error, hasKey, error,
        models: ids.map(id => ({
          id: `cloud:${input.id}:${id}`, providerModelId: id, displayName: id, providerId: input.id,
          contextMax: known[id] ?? null, maxInputTokens: known[id] ?? null, maxOutputTokens: null,
          capabilities: { completion: true, tools: true, vision: false, thinking: true, embeddings: false },
          thinkingValues: [false, true], thinkingDefault: null, fitContext: null, residency: null, metadataError: null,
        })),
      };
    });
    return { providers: [local, ...providers], diagnostics: [], generatedAt: new Date().toISOString() };
  },
  // list_skills is not built in the real core; practice mode omits it too (CODE-48).
  read_directory: () => TREE,
  conversation_list: args => clone(mockConversationList(String(args.tabId))),
  conversation_load: args => {
    const c = mockConversations.get(String(args.id));
    if (!c) return Promise.reject({ kind: 'Io', message: `conversation ${String(args.id)} not found` });
    return clone(c);
  },
  conversation_save: args => {
    const c = clone(args.conversation as Conversation);
    c.schemaVersion = 1;
    mockConversations.set(c.id, c);
    return null;
  },
  conversation_delete: args => { mockConversations.delete(String(args.id)); return null; },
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
mockHandlers.open_workspace_tab = args => {
  const root = String(args.path ?? '') || MOCK_ROOT;
  const existing = mockTabs.find(t => t.workspaceRoot === root);
  if (existing) { mockActiveTabId = existing.id; return clone(existing); }
  const tab: ProjectTabState = {
    id: `mock-tab-${++mockTabSeq}`, title: root.split(/[\\/]/).filter(Boolean).pop() ?? 'project', workspaceRoot: root,
    isWorktree: false, worktreeBranch: null, activeConversationId: null, openFilePath: null,
    rightDrawerTab: 'changes', bottomTerminalOpen: false,
  };
  mockTabs = [...mockTabs, tab];
  mockActiveTabId = tab.id;
  return clone(tab);
};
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
  send({ type: 'route', data: { route: 'codeEdit', source: 'heuristic', mode: 'auto', routerModel: null, executor: 'slate-unified', toolModel: null, toolMode: 'native', tools: true, thinking: 'off' } });
  send({ type: 'stream', data: { type: 'thinkingDelta', data: 'Read the component first, then rename the state.' } });
  await sleep(250);
  for (const tok of ["I'll ", 'rename ', 'the ', 'counter ', 'state ', 'in ', 'App.tsx.']) { if (dead()) return stop(); send({ type: 'stream', data: { type: 'textDelta', data: tok } }); await sleep(30); }
  const target = `${MOCK_ROOT}/src/App.tsx`;
  send({ type: 'toolCall', data: { callId: 'c1', name: 'read_file', argumentsJson: '{"path":"src/App.tsx"}', category: 'read', resolvedTarget: target, status: 'running' } });
  await sleep(200);
  send({ type: 'toolResult', data: { callId: 'c1', output: `${APP_BEFORE}\n`, isError: false, truncated: false } });
  if (dead()) return stop();
  send({ type: 'approvalRequired', data: { callId: 'c2', name: 'edit_file', category: 'edit', argumentsJson: '{"path":"src/App.tsx","old_string":"const [n, setN] = useState(0);","new_string":"const [count, setCount] = useState(0);\\nconst label = `Clicked ${count}`;"}', resolvedTarget: target, argv: null, tainted: false, replacesExisting: false } });
  send({ type: 'approvalRequired', data: { callId: 'c3', name: 'run_terminal_command', category: 'shell', argumentsJson: '{"argv":["npm","test","--","--run"]}', resolvedTarget: MOCK_ROOT, argv: ['npm', 'test', '--', '--run', 'src/App.test.tsx'], tainted: true, replacesExisting: false } });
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
  for (const tok of ['\n\nDone. ', 'Review the diff ', 'in the Review tab.']) { if (dead()) return stop(); send({ type: 'stream', data: { type: 'textDelta', data: tok } }); await sleep(30); }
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

/* ---------------- v0.5.1 support stand-ins (SURV-4, SURV-5, CODE-107) ---------------- */
const MOCK_ALWAYS: { tool: string; target: string }[] = [];
mockHandlers.list_always_approvals = () => MOCK_ALWAYS.map(a => ({ ...a }));
mockHandlers.remove_always_approval = args => {
  const i = MOCK_ALWAYS.findIndex(a => a.tool === String(args.tool) && a.target === String(args.target));
  if (i < 0) return false;
  MOCK_ALWAYS.splice(i, 1);
  return true;
};
mockHandlers.clear_always_approvals = () => { const n = MOCK_ALWAYS.length; MOCK_ALWAYS.length = 0; return n; };
mockHandlers.flush_done = () => null;
mockHandlers.prune_old_snapshots = () => ({ removedFiles: 0, freedBytes: 0 });
mockHandlers.checkpoint_usage = args => ({ count: MOCK_CHECKPOINTS.filter(c => c.tabId === String(args.tabId)).length, bytes: 0 });
mockHandlers.delete_old_checkpoints = args => {
  const tabId = String(args.tabId);
  const keep = Math.max(0, Number(args.keepLatest ?? 0));
  const mine = MOCK_CHECKPOINTS.filter(c => c.tabId === tabId);
  const remove = mine.slice(keep);
  for (const c of remove) MOCK_CHECKPOINTS.splice(MOCK_CHECKPOINTS.indexOf(c), 1);
  return { deleted: remove.length, kept: Math.min(mine.length, keep), freedBytes: 0 };
};
mockHandlers.open_data_folder = () => '/mock/slate-data';
mockHandlers.backup_data = args => ({ path: String(args.destPath ?? ''), files: mockConversations.size, bytes: 0 });
mockHandlers.restore_backup = () => ({ files: mockConversations.size, asidePath: '/mock/slate-data-aside', restartRequired: true });
mockHandlers.restart_app = () => null;
mockHandlers.cancel_compaction = () => null;
mockHandlers.compact_conversation = args => {
  const request = args.request as {
    model: string;
    entries?: Array<{ messageId: string; role: string; content: string }>;
  };
  const entries = request.entries ?? [];
  const cut = Math.max(1, entries.length - 2);
  if (entries.length <= 2) {
    return {
      summary: '', throughMessageId: '', summarizedMessages: 0, keptMessages: entries.length,
      tokensBefore: 0, tokensAfter: 0, model: request.model, inputBounded: false, summaryTruncated: false, changed: false,
    };
  }
  const summarized = entries.slice(0, cut);
  const summary = `Mock summary of ${cut} earlier messages: ${summarized.map(e => e.content.slice(0, 60)).join(' | ')}`.slice(0, 1200);
  return {
    summary,
    throughMessageId: entries[cut - 1]!.messageId,
    summarizedMessages: cut,
    keptMessages: entries.length - cut,
    tokensBefore: entries.reduce((n, e) => n + Math.ceil(e.content.length / 3.4), 0),
    tokensAfter: Math.ceil(summary.length / 3.4),
    model: request.model,
    inputBounded: false,
    summaryTruncated: false,
    changed: true,
  };
};
mockHandlers.check_for_update = () => ({
  currentVersion: '0.6.0', latestVersion: '0.6.0', updateAvailable: false,
  releaseUrl: 'https://github.com/ibra-Tuna/Slate/releases/latest', publishedAt: null, notes: null,
});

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

/* ---------------- voice (Session 7 backend surface, simulated for mock mode) ---------------- */
const MOCK_INPUTS: VoiceDevice[] = [
  { id: 'mock-mic-default', name: 'Mock microphone', kind: 'input', isDefault: true, channels: 1, sampleRate: 16000 },
];
const MOCK_OUTPUTS: VoiceDevice[] = [
  { id: 'mock-speaker-default', name: 'Mock speakers', kind: 'output', isDefault: true, channels: 2, sampleRate: 48000 },
];
const MOCK_VOICES: VoiceOption[] = [
  { id: 'tts-chatterbox-nano-v2', name: 'chatterbox-nano-v2', engine: 'chatterbox', language: 'en', sampleRate: 24000 },
];
let mockVoiceSeq = 0;
const mockVoiceSessions = new Map<string, (event: VoiceEvent) => void>();
function voiceChannelSender(channel: unknown) {
  const id = (channel as { id?: number } | null)?.id;
  const internals = (window as unknown as { __TAURI_INTERNALS__: { runCallback: (id: number, data: unknown) => void } }).__TAURI_INTERNALS__;
  let index = 0;
  return (event: VoiceEvent) => { if (typeof id === 'number') internals.runCallback(id, { index: index++, message: event }); };
}
mockHandlers.voice_list_input_devices = () => MOCK_INPUTS;
mockHandlers.voice_list_output_devices = () => MOCK_OUTPUTS;
mockHandlers.voice_list_voices = () => MOCK_VOICES;
mockHandlers.voice_start = args => {
  const id = `voice_mock_${++mockVoiceSeq}`;
  const send = voiceChannelSender(args.channel);
  mockVoiceSessions.set(id, send);
  setTimeout(() => {
    if (!mockVoiceSessions.has(id)) return;
    send({ type: 'state', data: 'listening' });
    send({ type: 'audioLevel', data: Array.from({ length: 24 }, (_, i) => 0.08 + 0.06 * Math.abs(Math.sin(i / 3))) });
  }, 0);
  return id;
};
mockHandlers.voice_stop = args => {
  const id = String(args.sessionId ?? '');
  const send = mockVoiceSessions.get(id);
  mockVoiceSessions.delete(id);
  send?.({ type: 'state', data: 'idle' });
  return null;
};
mockHandlers.voice_cancel = args => {
  mockVoiceSessions.get(String(args.sessionId ?? ''))?.({ type: 'state', data: 'listening' });
  return null;
};
mockHandlers.voice_set_mode = args => {
  const mode = String(args.mode ?? '').toLowerCase();
  mockVoiceSessions.get(String(args.sessionId ?? ''))?.({ type: 'state', data: mode === 'muted' ? 'idle' : 'listening' });
  return null;
};
mockHandlers.voice_set_gain = () => null;
mockHandlers.model_catalog = () => ({
  modelRoot: 'E:\\Local Models\\models',
  rootExists: true,
  errors: [],
  models: [
    {
      id: 'stt-parakeet-ultra', name: 'parakeet-ultra', engine: 'parakeetOnnx', roles: ['stt'],
      folder: 'E:\\Local Models\\models\\stt\\parakeet-ultra', files: [],
      capabilities: ['speech-to-text', 'english'], contextLength: null, sampleRate: 16000,
      license: 'CC-BY-4.0', attribution: 'NVIDIA Parakeet TDT / moondream Parakeet Ultra ONNX', status: 'ready', detail: null,
    },
    {
      id: 'tts-chatterbox-nano-v2', name: 'chatterbox-nano-v2', engine: 'chatterboxOnnx', roles: ['tts'],
      folder: 'E:\\Local Models\\models\\tts\\chatterbox-nano-v2', files: [],
      capabilities: ['text-to-speech', 'english', 'default-voice'], contextLength: null, sampleRate: 24000,
      license: 'MIT', attribution: 'ResembleAI Chatterbox Nano v2 ONNX (KitsuMate export)', status: 'ready', detail: null,
    },
  ],
});
mockHandlers.voice_speak = args => {
  const send = mockVoiceSessions.get(String(args.sessionId ?? ''));
  if (!send) return null;
  const pcm = new Int16Array(2400);
  for (let i = 0; i < pcm.length; i += 1) pcm[i] = Math.round(Math.sin((i / 24000) * Math.PI * 2 * 220) * 6000);
  let binary = '';
  for (const byte of new Uint8Array(pcm.buffer)) binary += String.fromCharCode(byte);
  const payload = btoa(binary);
  send({ type: 'state', data: 'talking' });
  setTimeout(() => {
    const chunk: AudioChunk = { seq: 0, pcmBase64: payload, sampleRate: 24000, channels: 1, isLast: true };
    send({ type: 'speechAudioChunk', data: chunk });
  }, 0);
  setTimeout(() => { send({ type: 'state', data: 'listening' }); }, 1200);
  return null;
};
