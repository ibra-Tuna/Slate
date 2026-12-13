import { refreshModels } from './chat/models';
import { seedAppearanceFromMirror } from './hooks/useAppearance';
import { commands } from './shared/bindings';
import { createAppStore, type AppStore } from './store/createAppStore';

/**
 * Startup (§5.13 INIT): the appearance mirror is already on <html> (public/appearance-mirror.js),
 * the shell renders from defaults, then backend data hydrates the stores. `load_workspace`
 * arrives with Task 1.1; until then only the daemon health is probed.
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

/** Fire-and-forget backend probes after first render. */
export function hydrate(store: AppStore) {
  void commands.getSettings().then(s => store.getState().hydrateSettings(s)).catch(() => undefined);
  void store.getState().migrateLegacyCloudKeys().catch(() => undefined);
  void store.getState().refreshCloudKeys().catch(() => undefined);
  void refreshModels(store);
}
