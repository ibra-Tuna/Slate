import { refreshModels } from './chat/models';
import { seedAppearanceFromMirror } from './hooks/useAppearance';
import { commands } from './shared/bindings';
import { createAppStore, type AppStore } from './store/createAppStore';

/**
 * Startup (§5.13 INIT): the appearance mirror is already on <html> (public/appearance-mirror.js),
 * the shell renders from defaults, then backend data hydrates the stores. Boot gates only on
 * settings; daemon health and cloud keys degrade in place (UI-CONTRACT §7).
 */
export async function bootstrap(): Promise<AppStore> {
  if (import.meta.env.MODE === 'mock') {
    const { installMockBackend } = await import('./dev/mockBackend');
    installMockBackend();
  }
  const store = createAppStore({
    backend: {
      persistSettings: async settings => {
        try { await commands.updateSettings(settings); } catch (e) { console.warn('settings not saved', e); }
      },
      secretSet: async (provider, secret) => { await commands.secretSet(provider, secret); },
      secretStatus: provider => commands.secretStatus(provider),
      secretDelete: async provider => { await commands.secretDelete(provider); },
      providerModels: (provider, kind, baseUrl) => commands.providerModels(provider, kind, baseUrl),
    },
  });
  seedAppearanceFromMirror(store);
  return store;
}

export interface Hydration {
  /** Settles when settings (and any stored workspace) are applied. Boot gates on this. */
  settings: Promise<void>;
  /** Settles when the Ollama probe answers or fails; never blocks the shell. */
  daemon: Promise<void>;
}

/** Fire-and-forget backend hydration after first render. */
export function hydrate(store: AppStore): Hydration {
  const settings = (async () => {
    try {
      // `load_workspace` is the single snapshot the store is built for (Task 1.1);
      // `get_settings` is the fallback when the workspace store is unavailable.
      const snapshot = await commands.loadWorkspace();
      if (snapshot.tabs.length) store.getState().hydrateWorkspace(snapshot);
      store.getState().hydrateSettings(snapshot.settings);
      for (const message of snapshot.notices) {
        store.getState().pushToast({ message, tone: 'danger', ms: 8000 });
      }
    } catch {
      try { store.getState().hydrateSettings(await commands.getSettings()); } catch { /* defaults stand */ }
    }
  })();

  void store.getState().migrateLegacyCloudKeys().catch(() => undefined);
  void store.getState().refreshCloudKeys().catch(() => undefined);
  const daemon = refreshModels(store);
  return { settings, daemon };
}
