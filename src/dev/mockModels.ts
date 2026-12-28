/**
 * Mock model management (Task 1.6): stateful list/running/pull/cancel/delete/unload over the real
 * `Channel<PullProgress>` contract. Overrides the static list_models/show_model/list_running_models
 * handlers in mockBackend.ts. Pulling "bad-model" fails with an Http error, "missing-model" with ModelNotFound.
 */
import type { ModelCapabilities, ModelSummary, PullProgress, RunningModel } from '../shared/bindings';

type Handler = (args: Record<string, unknown>) => unknown;
const d = (family: string, parameterSize: string) => ({ format: 'gguf', family, families: [family], parameterSize, quantizationLevel: 'Q4_K_M' });
const installed: ModelSummary[] = [
  { name: 'slate-unified', modifiedAt: '2026-12-28T10:00:00Z', sizeBytes: 3_383_000_000, details: d('qwen35', '4B') },
  { name: 'slate-router', modifiedAt: '2026-12-28T10:00:00Z', sizeBytes: 246_000_000, details: d('lfm2', '230M') },
];
const caps = (name: string, capabilities: string[], max: number, fit: number): ModelCapabilities =>
  ({ name, capabilities, thinkingValues: capabilities.includes('thinking') ? [false, true] : [false], thinkingDefault: capabilities.includes('thinking') ? true : null, maxContextLength: max, fitContext: fit, parameterSize: null, quantizationLevel: 'Q4_K_M' });
const capsByName: Record<string, ModelCapabilities> = {
  'slate-unified': caps('slate-unified', ['completion', 'thinking', 'tools', 'vision'], 262144, 16384),
  'slate-router': caps('slate-router', ['completion'], 4096, 4096),
};
let running: RunningModel[] = [
  { name: 'slate-unified', sizeBytes: 3_400_000_000, sizeVramBytes: 3_400_000_000, contextLength: 8192, expiresAt: '2026-12-12T12:00:00Z', fullyOnGpu: true, offloadBytes: 0, fitsVram: true },
];
const pulls = new Map<string, { timers: ReturnType<typeof setTimeout>[]; reject: (e: unknown) => void }>();

function send(channel: unknown, state: { i: number }, message: PullProgress) {
  const id = (channel as { id?: number } | null)?.id;
  const internals = (window as unknown as { __TAURI_INTERNALS__: { runCallback: (id: number, data: unknown) => void } }).__TAURI_INTERNALS__;
  if (typeof id === 'number') internals.runCallback(id, { index: state.i++, message });
}

function pull(args: Record<string, unknown>): Promise<null> {
  const model = String(args.model);
  const speed = Number(localStorage.getItem('slate.mock.speed') ?? '1') || 1;
  if (model === 'missing-model') return Promise.reject({ kind: 'ModelNotFound', message: 'pull model manifest: file does not exist' });
  const st = { i: 0 };
  const total = 1_000_000_000;
  return new Promise<null>((resolve, reject) => {
    const timers: ReturnType<typeof setTimeout>[] = [];
    pulls.set(model, { timers, reject });
    const steps = 10;
    for (let n = 1; n <= steps; n++) {
      timers.push(setTimeout(() => {
        if (model === 'bad-model' && n === 4) { pulls.delete(model); reject({ kind: 'Http', message: 'connection reset' }); return; }
        send(args.channel, st, { model, status: 'downloading', completed: (total / steps) * n, total, digest: 'sha256:mock' });
      }, 250 * n * speed));
    }
    timers.push(setTimeout(() => {
      pulls.delete(model);
      if (!installed.some(m => m.name === model)) {
        installed.push({ name: model, modifiedAt: new Date().toISOString(), sizeBytes: total, details: d('mock', '1B') });
        capsByName[model] = caps(model, ['completion', 'tools'], 32768, 8192);
      }
      send(args.channel, st, { model, status: 'success' });
      resolve(null);
    }, 250 * (steps + 1) * speed));
  });
}

export const modelMockHandlers: Record<string, Handler> = {
  list_models: () => installed.map(m => ({ ...m })),
  show_model: args => capsByName[String(args.model)] ?? Promise.reject({ kind: 'ModelNotFound', message: `model "${String(args.model)}" not found` }),
  list_running_models: () => running.map(r => ({ ...r })),
  unload_model: args => { running = running.filter(r => r.name !== String(args.model)); return null; },
  pull_model: pull,
  cancel_pull: args => {
    const p = pulls.get(String(args.model));
    if (p) { p.timers.forEach(clearTimeout); pulls.delete(String(args.model)); p.reject({ kind: 'StreamAborted', message: 'Pull cancelled' }); }
    return null;
  },
  delete_model: args => {
    const name = String(args.model);
    const i = installed.findIndex(m => m.name === name);
    if (i < 0) return Promise.reject({ kind: 'ModelNotFound', message: `model "${name}" not found` });
    installed.splice(i, 1);
    running = running.filter(r => r.name !== name);
    return null;
  },
  verify_model_manifest: () => new Promise(res => setTimeout(() => res([
    { path: "Qwen3.5-4B-Q4_K_M.gguf", expected: "a1".repeat(32), actual: "a1".repeat(32), state: "ok" },
    { path: "LFM2.5-230M-Q8_0.gguf", expected: "b2".repeat(32), actual: "c3".repeat(32), state: "mismatch" },
    { path: "mmproj-Qwen2.5-VL-3B-Q8_0.gguf", expected: "d4".repeat(32), actual: null, state: "missing" },
    { path: "notes.txt", expected: null, actual: null, state: "unlisted" },
  ]), 600)),
  ollama_version: () => '0.13.2',
};
