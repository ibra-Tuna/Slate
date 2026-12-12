import type { SliceCreator } from '../types';

/** An OpenAI-compatible (or Anthropic) cloud endpoint configured in this app. */
export interface CloudProvider {
  id: string;
  name: string;
  kind: 'openai' | 'anthropic';
  baseUrl: string;
  apiKey: string;
  models: string[];
}

export interface CloudSlice {
  cloud: { providers: CloudProvider[] };
  addCloudProvider: (preset?: Partial<CloudProvider>) => string;
  updateCloudProvider: (id: string, patch: Partial<Omit<CloudProvider, 'id'>>) => void;
  removeCloudProvider: (id: string) => void;
}

export const CLOUD_STORAGE_KEY = 'slate.cloud.providers';
const MODEL_PREFIX = 'cloud:';

let seq = 0;
export const newProviderId = () => `cp-${Date.now().toString(36)}-${(++seq).toString(36)}`;

/** A model id that can never collide with a local Ollama tag. */
export const cloudModelId = (providerId: string, model: string) => `${MODEL_PREFIX}${providerId}:${model}`;

export function parseCloudModel(id: string | null): { providerId: string; model: string } | null {
  if (!id || !id.startsWith(MODEL_PREFIX)) return null;
  const rest = id.slice(MODEL_PREFIX.length);
  const at = rest.indexOf(':');
  if (at <= 0) return null;
  return { providerId: rest.slice(0, at), model: rest.slice(at + 1) };
}

/** Display name for any model id (cloud ids are stored, not shown raw). */
export function modelLabel(st: { cloud: { providers: CloudProvider[] }; models: { name: string }[] }, id: string | null): string {
  const local = id && st.models.find(m => m.name === id);
  if (local) return local.name;
  const parsed = parseCloudModel(id);
  if (parsed) {
    const p = st.cloud.providers.find(x => x.id === parsed.providerId);
    return p ? `${p.name} · ${parsed.model}` : parsed.model;
  }
  return id ?? 'No model';
}

export function readCloudProviders(): CloudProvider[] {
  if (typeof localStorage === 'undefined') return [];
  try {
    const raw = localStorage.getItem(CLOUD_STORAGE_KEY);
    const list = raw ? (JSON.parse(raw) as unknown) : [];
    if (!Array.isArray(list)) return [];
    return list.filter((p): p is CloudProvider => !!p && typeof p === 'object'
      && typeof (p as CloudProvider).id === 'string'
      && typeof (p as CloudProvider).baseUrl === 'string'
      && Array.isArray((p as CloudProvider).models)).map(p => ({
        id: p.id,
        name: p.name || 'Cloud',
        kind: p.kind === 'anthropic' ? 'anthropic' : 'openai',
        baseUrl: p.baseUrl,
        apiKey: typeof p.apiKey === 'string' ? p.apiKey : '',
        models: p.models.filter((m): m is string => typeof m === 'string'),
      }));
  } catch {
    return [];
  }
}

const writeCloudProviders = (providers: CloudProvider[]) => {
  if (typeof localStorage === 'undefined') return;
  try { localStorage.setItem(CLOUD_STORAGE_KEY, JSON.stringify(providers)); } catch { /* private mode */ }
};

export const createCloudSlice: SliceCreator<CloudSlice> = (set, get) => ({
  cloud: { providers: readCloudProviders() },
  addCloudProvider: preset => {
    const provider: CloudProvider = {
      id: newProviderId(),
      name: preset?.name ?? 'OpenAI',
      kind: preset?.kind ?? 'openai',
      baseUrl: preset?.baseUrl ?? 'https://api.openai.com/v1',
      apiKey: '',
      models: preset?.models ?? ['gpt-4o-mini'],
    };
    set(s => {
      const providers = [...s.cloud.providers, provider];
      writeCloudProviders(providers);
      return { cloud: { ...s.cloud, providers } };
    });
    return provider.id;
  },
  updateCloudProvider: (id, patch) => set(s => {
    const providers = s.cloud.providers.map(p => (p.id === id ? { ...p, ...patch } : p));
    writeCloudProviders(providers);
    return { cloud: { ...s.cloud, providers } };
  }),
  removeCloudProvider: id => {
    set(s => {
      const providers = s.cloud.providers.filter(p => p.id !== id);
      writeCloudProviders(providers);
      return { cloud: { ...s.cloud, providers } };
    });
    // A cloud model id points at one provider; drop the default when that provider goes away.
    const current = get().settings.defaultModel;
    if (current && parseCloudModel(current)?.providerId === id) get().updateSettings({ defaultModel: null });
  },
});
