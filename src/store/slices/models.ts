import type { AppErrorView, ModelCapabilities, ModelSummary } from '../../shared/bindings';
import { cloudTargetFor } from '../../chat/cloudTarget';
import type { AppState, SliceCreator } from '../types';

/**
 * Minimal models view the chat needs (Task 1.4): installed models, cached capabilities and
 * daemon health. Task 1.6 extends it with running models and pulls.
 */
export interface ModelsSlice {
  models: ModelSummary[];
  capabilities: Record<string, ModelCapabilities>;
  health: 'unknown' | 'ok' | 'down';
  /** True while `list_models` is in flight. */
  modelsLoading: boolean;
  /** Last `list_models` failure (kind drives the first-run copy). */
  modelsError: AppErrorView | null;
  /** DRILL-1: message when the local Ollama daemon is older than the supported minimum. */
  ollamaVersionError: string | null;
  setModels: (models: ModelSummary[]) => void;
  setCapabilities: (caps: ModelCapabilities) => void;
  setHealth: (h: ModelsSlice['health']) => void;
  setOllamaVersionError: (message: string | null) => void;
  setModelsStatus: (patch: { loading?: boolean; error?: AppErrorView | null }) => void;
}

/** The model a new reply uses: a valid active-tab override, else the saved default, else the first installed model. */
export const activeModelOf = (st: AppState): string | null => {
  const override = st.activeTabId ? st.tabModels?.[st.activeTabId] : undefined;
  if (override) {
    if (st.models.some(m => m.name === override)) return override;
    const cloud = cloudTargetFor(st.cloud.providers, override);
    if (cloud && cloud.provider.models.includes(cloud.model)) return override;
  }
  return st.settings.defaultModel ?? st.models[0]?.name ?? null;
};

export const modelSupports = (st: AppState, model: string | null, cap: string): boolean | null => {
  if (!model) return null;
  const c = st.capabilities[model];
  return c ? c.capabilities.includes(cap) : null;
};

export const createModelsSlice: SliceCreator<ModelsSlice> = set => ({
  models: [],
  capabilities: {},
  health: 'unknown',
  modelsLoading: false,
  modelsError: null,
  ollamaVersionError: null,
  setModels: models => set({ models }),
  setCapabilities: caps => set(s => ({ capabilities: { ...s.capabilities, [caps.name]: caps } })),
  setHealth: health => set({ health }),
  setOllamaVersionError: message => set({ ollamaVersionError: message }),
  setModelsStatus: ({ loading, error }) => set(s => ({
    modelsLoading: loading ?? s.modelsLoading,
    modelsError: error === undefined ? s.modelsError : error,
  })),
});
