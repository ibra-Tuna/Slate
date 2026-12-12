import type { ModelCapabilities, ModelSummary } from '../../shared/bindings';
import type { AppState, SliceCreator } from '../types';

/**
 * Minimal models view the chat needs (Task 1.4): installed models, cached capabilities and
 * daemon health. Task 1.6 extends it with running models and pulls.
 */
export interface ModelsSlice {
  models: ModelSummary[];
  capabilities: Record<string, ModelCapabilities>;
  health: 'unknown' | 'ok' | 'down';
  setModels: (models: ModelSummary[]) => void;
  setCapabilities: (caps: ModelCapabilities) => void;
  setHealth: (h: ModelsSlice['health']) => void;
}

/** The model a new reply uses: the saved default, else the first installed model (SET-3). */
export const activeModelOf = (st: AppState): string | null => st.settings.defaultModel ?? st.models[0]?.name ?? null;

export const modelSupports = (st: AppState, model: string | null, cap: string): boolean | null => {
  if (!model) return null;
  const c = st.capabilities[model];
  return c ? c.capabilities.includes(cap) : null;
};

export const createModelsSlice: SliceCreator<ModelsSlice> = set => ({
  models: [],
  capabilities: {},
  health: 'unknown',
  setModels: models => set({ models }),
  setCapabilities: caps => set(s => ({ capabilities: { ...s.capabilities, [caps.name]: caps } })),
  setHealth: health => set({ health }),
});
