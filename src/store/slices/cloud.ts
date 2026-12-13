import type { SecretStatus } from '../../shared/bindings';
import type { StoreBackend, SliceCreator } from '../types';

/** An OpenAI-compatible (or Anthropic) cloud endpoint configured in this app. */
export interface CloudProvider {
  id: string;
  name: string;
  kind: 'openai' | 'anthropic';
  baseUrl: string;
  models: string[];
  /** Derived from `secret_status`; the key itself lives in the OS keychain. */
  hasKey: boolean;
  /** Last four characters of the stored key, for recognition only. */
  hint: string | null;
}

export interface CloudSlice {
  cloud: { providers: CloudProvider[] };
  addCloudProvider: (preset?: Partial<CloudProvider>) => string;
  updateCloudProvider: (id: string, patch: Partial<Omit<CloudProvider, 'id'>>) => void;
  removeCloudProvider: (id: string) => void;
  /** Stores the key in the OS keychain; an empty value deletes it. */
  setCloudKey: (id: string, secret: string) => Promise<void>;
  /** Re-reads `secret_status` for every provider. */
  refreshCloudKeys: () => Promise<void>;
  /** Moves keys from the old localStorage schema into the keychain, once. */
  migrateLegacyCloudKeys: () => Promise<void>;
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
    return p ? `${p.name} \u00b7 ${parsed.model}` : parsed.model;
  }
  return id ?? 'No model';
}

interface StoredProvider {
  id: string;
  name: string;
  kind: 'openai' | 'anthropic';
  baseUrl: string;
  models: string[];
  /** Only present in the pre-keychain schema; migrated on start and then stripped. */
  apiKey?: string;
}

function normalize(raw: unknown): StoredProvider | null {
  if (!raw || typeof raw !== 'object') return null;
  const p = raw as StoredProvider;
  if (typeof p.id !== 'string' || typeof p.baseUrl !== 'string' || !Array.isArray(p.models)) return null;
  return {
    id: p.id,
    name: typeof p.name === 'string' && p.name ? p.name : 'Cloud',
    kind: p.kind === 'anthropic' ? 'anthropic' : 'openai',
    baseUrl: p.baseUrl,
    models: p.models.filter((m): m is string => typeof m === 'string'),
    apiKey: typeof p.apiKey === 'string' ? p.apiKey : undefined,
  };
}

/** Reads the config and separates any keys left by the old localStorage schema. */
export function readCloudProviders(): { providers: CloudProvider[]; legacyKeys: { id: string; secret: string }[] } {
  const empty = { providers: [] as CloudProvider[], legacyKeys: [] as { id: string; secret: string }[] };
  if (typeof localStorage === 'undefined') return empty;
  try {
    const raw = localStorage.getItem(CLOUD_STORAGE_KEY);
    const list = raw ? (JSON.parse(raw) as unknown) : [];
    if (!Array.isArray(list)) return empty;
    const stored = list.map(normalize).filter((p): p is StoredProvider => !!p);
    const legacyKeys = stored
      .filter(p => !!p.apiKey?.trim())
      .map(p => ({ id: p.id, secret: p.apiKey!.trim() }));
    return {
      providers: stored.map(p => ({ id: p.id, name: p.name, kind: p.kind, baseUrl: p.baseUrl, models: p.models, hasKey: false, hint: null })),
      legacyKeys,
    };
  } catch {
    return empty;
  }
}

/** Persists config only: keys are never written here. */
const writeCloudProviders = (providers: CloudProvider[]) => {
  if (typeof localStorage === 'undefined') return;
  const stored: StoredProvider[] = providers.map(({ id, name, kind, baseUrl, models }) => ({ id, name, kind, baseUrl, models }));
  try { localStorage.setItem(CLOUD_STORAGE_KEY, JSON.stringify(stored)); } catch { /* private mode */ }
};

const applyStatus = (p: CloudProvider, s: SecretStatus): CloudProvider => ({ ...p, hasKey: s.stored, hint: s.stored ? (s.hint ?? null) : null });

export const createCloudSlice = (backend: StoreBackend): SliceCreator<CloudSlice> => (set, get) => {
  const loaded = readCloudProviders();
  let legacyKeys = loaded.legacyKeys;

  return {
    cloud: { providers: loaded.providers },
    addCloudProvider: preset => {
      const provider: CloudProvider = {
        id: newProviderId(),
        name: preset?.name ?? 'OpenAI',
        kind: preset?.kind ?? 'openai',
        baseUrl: preset?.baseUrl ?? 'https://api.openai.com/v1',
        models: preset?.models ?? ['gpt-4o-mini'],
        hasKey: false,
        hint: null,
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
      void Promise.resolve(backend.secretDelete?.(id)).catch(() => {});
      // A cloud model id points at one provider; drop the default when that provider goes away.
      const current = get().settings.defaultModel;
      if (current && parseCloudModel(current)?.providerId === id) get().updateSettings({ defaultModel: null });
    },
    setCloudKey: async (id, secret) => {
      const value = secret.trim();
      if (backend.secretSet) {
        await backend.secretSet(id, value);
        await get().refreshCloudKeys();
        return;
      }
      // No backend (tests): keep the chip honest without pretending a key exists on disk.
      set(s => ({
        cloud: {
          ...s.cloud,
          providers: s.cloud.providers.map(p => (p.id === id ? { ...p, hasKey: !!value, hint: value ? value.slice(-4) : null } : p)),
        },
      }));
    },
    refreshCloudKeys: async () => {
      if (!backend.secretStatus) return;
      const providers = get().cloud.providers;
      const statuses = await Promise.all(providers.map(async p => {
        try { return { id: p.id, status: await backend.secretStatus!(p.id) }; } catch { return { id: p.id, status: { stored: false, hint: null } }; }
      }));
      set(s => ({
        cloud: {
          ...s.cloud,
          providers: s.cloud.providers.map(p => {
            const found = statuses.find(x => x.id === p.id);
            return found ? applyStatus(p, found.status) : p;
          }),
        },
      }));
    },
    migrateLegacyCloudKeys: async () => {
      const keys = legacyKeys;
      if (!keys.length || !backend.secretSet) return;
      let failed = false;
      for (const key of keys) {
        try { await backend.secretSet(key.id, key.secret); } catch { failed = true; }
      }
      // Only drop the old copy once every key is safely in the keychain; a failed migration
      // leaves the old value in place so the next launch can retry it.
      if (!failed) {
        legacyKeys = [];
        writeCloudProviders(get().cloud.providers);
      }
      await get().refreshCloudKeys();
    },
  };
};
