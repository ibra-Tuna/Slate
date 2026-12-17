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
      deleteConversation: async id => { await commands.conversationDelete(id); },
    },
  });
  if (import.meta.env.MODE === 'mock') {
    // E2E perf/seed hook. The mock branch is dead code in a production build.
    (window as unknown as { __slateStore?: AppStore }).__slateStore = store;
  }
  seedAppearanceFromMirror(store);
  return store;
}

export interface Hydration {
  /** Settles when settings (and any stored workspace) are applied. Boot gates on this. */
  settings: Promise<void>;
  /** Settles when the Ollama probe answers or fails; boot prefetches it before clearing. */
  daemon: Promise<void>;
  /** Settles when cloud key statuses are refreshed; boot prefetches it before clearing. */
  cloud: Promise<void>;
}

/** Backend hydration started alongside the hidden React shell; boot awaits the tracked parts. */
export function hydrate(store: AppStore): Hydration {
  const settings = (async () => {
    try {
      // `load_workspace` is the canonical boot snapshot; `get_settings` is the fallback.
      // Tabs and conversations are not hydrated yet: their message bodies need
      // `conversation_load`, so restoring a tab now would open an empty transcript.
      // That restore lands with the chat phase (UI-REVAMP P3).
      const snapshot = await commands.loadWorkspace();
      store.getState().hydrateSettings(snapshot.settings);
      store.getState().hydrateLayout();
      for (const message of snapshot.notices) {
        store.getState().pushToast({ message, tone: 'danger', ms: 8000 });
      }
    } catch {
      try {
        store.getState().hydrateSettings(await commands.getSettings());
        store.getState().hydrateLayout();
      } catch { /* defaults stand */ }
    }
  })();

  const cloud = Promise.allSettled([
    store.getState().migrateLegacyCloudKeys(),
    store.getState().refreshCloudKeys(),
  ]).then(() => undefined);
  const daemon = refreshModels(store);
  return { settings, daemon, cloud };
}
