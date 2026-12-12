import { commands } from './shared/bindings';
import { seedAppearanceFromMirror } from './hooks/useAppearance';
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
  const store = createAppStore();
  seedAppearanceFromMirror(store);
  return store;
}

/** Fire-and-forget backend probes after first render. */
export function hydrate(_store: AppStore) {
  commands.healthCheck().catch(() => false);
}
