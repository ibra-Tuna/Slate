import { create } from 'zustand';
import { refreshModels } from '../../chat/models';
import { commands, type GpuStatus, type PullProgress, type RunningModel } from '../../shared/bindings';
import type { AppStore } from '../../store/createAppStore';
import { friendlyError, modelsApi, toView } from './api';

export interface PullState {
  status: string;
  completed: number | null;
  total: number | null;
  error?: string;
  cancelling?: boolean;
}

interface RuntimeState {
  running: RunningModel[];
  /** Device adapter telemetry (`gpu_status`), distinct from each model's VRAM bytes. */
  gpu: GpuStatus | null;
  /** Models with a delete/unload in flight. */
  busy: Record<string, 'delete' | 'unload'>;
  pulls: Record<string, PullState>;
  /** Last successful pull, consumed once by ModelsView for the button → progress → Done handoff. */
  lastDone: { model: string } | null;
  /** Plain-words failure of the last list/running/delete/unload call. */
  error: string | null;
  ollamaVersion: string | null;
  patch: (p: Partial<RuntimeState>) => void;
}

export const useModelsRuntime = create<RuntimeState>(set => ({
  running: [], gpu: null, busy: {}, pulls: {}, lastDone: null, error: null, ollamaVersion: null,
  patch: p => set(p),
}));
const rt = () => useModelsRuntime.getState();

export const percentOf = (p: PullState): number | null =>
  p.total && p.total > 0 && p.completed != null ? Math.min(100, Math.round((p.completed / p.total) * 100)) : null;

/** `name` or `name:tag`, no spaces; the daemon validates the rest. */
export function validModelName(raw: string): string | null {
  const n = raw.trim();
  return n && !/\s/.test(n) ? n : null;
}

export async function refreshRunning(): Promise<void> {
  try { rt().patch({ running: await commands.listRunningModels() }); } catch { rt().patch({ running: [] }); }
}

export async function refreshGpu(): Promise<void> {
  try { rt().patch({ gpu: await commands.gpuStatus() }); } catch { /* keep the previous sample */ }
}

export async function refreshOllamaVersion(): Promise<void> {
  try { rt().patch({ ollamaVersion: await modelsApi.ollamaVersion() }); } catch { rt().patch({ ollamaVersion: null }); }
}

export async function refreshAll(store: AppStore): Promise<void> {
  await Promise.all([refreshModels(store), refreshRunning(), refreshGpu(), refreshOllamaVersion()]);
}

const setPull = (model: string, next: PullState | null) => {
  const pulls = { ...rt().pulls };
  if (next) pulls[model] = next; else delete pulls[model];
  rt().patch({ pulls });
};

export async function pullModel(store: AppStore, raw: string): Promise<void> {
  const model = validModelName(raw);
  // A failed row may be retried; only a live download blocks the same name (CODE-89).
  const existing = model ? rt().pulls[model] : undefined;
  if (!model || (existing && !existing.error)) return;
  rt().patch({ lastDone: null });
  setPull(model, { status: 'Starting', completed: null, total: null });
  let failure: string | null = null;
  const onProgress = (p: PullProgress) => {
    if (p.error) { failure = friendlyError({ kind: 'Http', message: p.error }, `pull ${model}`); return; }
    const cur = rt().pulls[model];
    if (!cur) return;
    setPull(model, { ...cur, status: p.status, completed: p.completed ?? cur.completed, total: p.total ?? cur.total });
  };
  try {
    await modelsApi.pull(model, onProgress);
  } catch (err) {
    if (!rt().pulls[model]?.cancelling) failure = friendlyError(toView(err), `pull ${model}`);
  }
  const wasCancelled = !!rt().pulls[model]?.cancelling;
  if (failure) { setPull(model, { status: 'Failed', completed: null, total: null, error: failure }); return; }
  setPull(model, null);
  if (wasCancelled) return;
  rt().patch({ lastDone: { model } });
  store.getState().pushToast({ message: `${model} is installed`, tone: 'success' });
  await refreshAll(store);
}

export async function cancelPull(model: string): Promise<void> {
  const cur = rt().pulls[model];
  if (!cur) return;
  if (cur.error) { setPull(model, null); return; }
  setPull(model, { ...cur, cancelling: true, status: 'Cancelling' });
  try { await modelsApi.cancelPull(model); } catch { /* the pull call settles the row */ }
  // Rust cancels the stream; if the pull promise already settled, make sure the row is gone.
  setTimeout(() => { if (rt().pulls[model]?.cancelling) setPull(model, null); }, 500);
}

export async function deleteModel(store: AppStore, model: string): Promise<void> {
  const ok = await store.getState().requestConfirm({
    title: `Delete ${model}?`,
    body: 'The model files are removed from Ollama. You can pull or import it again later.',
    confirmLabel: 'Delete', danger: true, hold: true,
  });
  if (!ok) return;
  rt().patch({ busy: { ...rt().busy, [model]: 'delete' }, error: null });
  try {
    await modelsApi.deleteModel(model);
    const st = store.getState();
    if (st.settings.defaultModel === model) st.updateSettings({ defaultModel: null });
    st.clearTabModelsMatching(id => id === model);
    st.pushToast({ message: `${model} deleted` });
    await refreshAll(store);
  } catch (err) {
    rt().patch({ error: friendlyError(toView(err), `delete ${model}`) });
  } finally {
    const { [model]: _gone, ...rest } = rt().busy; void _gone;
    rt().patch({ busy: rest });
  }
}

export async function unloadModel(store: AppStore, model: string): Promise<void> {
  rt().patch({ busy: { ...rt().busy, [model]: 'unload' }, error: null });
  try {
    await commands.unloadModel(model);
    await Promise.all([refreshRunning(), refreshGpu()]);
    store.getState().pushToast({ message: `${model} unloaded from memory` });
  } catch (err) {
    rt().patch({ error: friendlyError(toView(err), `unload ${model}`) });
  } finally {
    const { [model]: _gone, ...rest } = rt().busy; void _gone;
    rt().patch({ busy: rest });
  }
}
