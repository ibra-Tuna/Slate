import { refreshModels } from './chat/models';
import { seedAppearanceFromMirror } from './hooks/useAppearance';
import { commands, type Conversation, type WorkspaceSnapshot } from './shared/bindings';
import { createAppStore, type AppStore } from './store/createAppStore';
import { attachPersistence, type PersistenceOptions } from './store/persistence';
import { summaryFromConversation } from './store/slices/chat';
import { makeTab } from './store/slices/workspace';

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
      // Errors must reach the settings slice so SURV-1/CODE-7 can show them and retry.
      persistSettings: async settings => { await commands.updateSettings(settings); },
      loadSettings: () => commands.getSettings(),
      persistWorkspace: async snapshot => { await commands.saveWorkspace(snapshot); },
      saveConversation: async conversation => { await commands.conversationSave(conversation); },
      loadConversation: id => commands.conversationLoad(id),
      openWorkspaceTab: path => commands.openWorkspaceTab(path),
      closeTab: async id => { await commands.closeTab(id); },
      secretSet: async (provider, secret, baseUrl) => { await commands.secretSet(provider, secret, baseUrl ?? ''); },
      secretStatus: (provider, baseUrl) => commands.secretStatus(provider, baseUrl ?? null),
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
  /** Settles when settings and any stored workspace are applied. Boot gates on this. */
  settings: Promise<void>;
  /** Settles when the Ollama probe answers or fails; boot prefetches it before clearing. */
  daemon: Promise<void>;
  /** Settles when cloud key statuses are refreshed; boot prefetches it before clearing. */
  cloud: Promise<void>;
}

export interface HydrateOptions {
  /** Persistence listener overrides for tests (default listens to blur/unload/FLUSH_REQUESTED). */
  persist?: PersistenceOptions;
}

/**
 * Applies `load_workspace`: settings, layout, drafts and either the saved workspace
 * (`ui.startup = restoreLast`) or one fresh tab with history kept (`newSession`). Active
 * conversation bodies load through `conversation_load` before the restored tabs are exposed so
 * no tab opens on an empty transcript.
 */
async function applyWorkspaceSnapshot(store: AppStore, snapshot: WorkspaceSnapshot): Promise<void> {
  store.getState().hydrateSettings(snapshot.settings);
  store.getState().hydrateLayout();
  for (const message of snapshot.notices ?? []) {
    store.getState().pushToast({ message, tone: 'danger', ms: 8000 });
    if (/read-?only/i.test(message)) {
      store.getState().setSaveIssue({ key: 'read-only', reason: message, readOnly: true });
    }
  }
  store.getState().hydrateDrafts(snapshot.drafts ?? {});
  const summaries = [...(snapshot.conversations ?? [])];

  if (store.getState().settings.ui.startup === 'newSession') {
    const tab = makeTab();
    store.getState().hydrateWorkspace({
      tabs: [tab], conversations: summaries, activeTabId: tab.id, unavailableTabs: [],
    });
    return;
  }

  const seen = new Set<string>();
  const tabs = (snapshot.tabs ?? []).map(t => makeTab(t)).filter(t => !seen.has(t.id) && seen.add(t.id));
  const activeIds = [...new Set(tabs.map(t => t.activeConversationId).filter((id): id is string => !!id))];
  const load = store.backend.loadConversation ?? ((id: string) => commands.conversationLoad(id));
  const loaded = new Map<string, Conversation>();
  await Promise.all(activeIds.map(async id => {
    try {
      const c = await load(id);
      if (c) loaded.set(id, c);
    } catch (e) {
      console.warn('conversation not restored', id, e);
    }
  }));

  let dropped = false;
  const restoredTabs = tabs.map(t => {
    if (t.activeConversationId && !loaded.has(t.activeConversationId)) {
      dropped = true;
      return { ...t, activeConversationId: null };
    }
    return t;
  });
  if (dropped) {
    store.getState().pushToast({
      message: 'A saved conversation could not be loaded, so its tab opened without it.',
      tone: 'danger', ms: 8000,
    });
  }

  const known = new Set(summaries.map(c => c.id));
  for (const c of loaded.values()) {
    store.getState().hydrateConversation(c);
    if (!known.has(c.id)) {
      summaries.push(summaryFromConversation(c));
      known.add(c.id);
    }
  }
  const activeTabId = snapshot.activeTabId && restoredTabs.some(t => t.id === snapshot.activeTabId)
    ? snapshot.activeTabId
    : null;
  const unavailableTabs = (snapshot.unavailableTabs ?? []).filter(id => restoredTabs.some(t => t.id === id));
  store.getState().hydrateWorkspace({
    tabs: restoredTabs, conversations: summaries, activeTabId, unavailableTabs,
  });
}

/** Backend hydration started alongside the hidden React shell; boot awaits the tracked parts. */
export function hydrate(store: AppStore, options: HydrateOptions = {}): Hydration {
  const settings = (async () => {
    try {
      // `load_workspace` is the canonical boot snapshot; `get_settings` is the fallback.
      // Settings arrive already migrated (v3) and are normalized again in the store, so old
      // files keep safe defaults for thinking/model roles/context safety/voice.
      await applyWorkspaceSnapshot(store, await commands.loadWorkspace());
    } catch {
      try {
        store.getState().hydrateSettings(await commands.getSettings());
        store.getState().hydrateLayout();
      } catch { /* defaults stand */ }
    } finally {
      if (store.getState().tabs.length === 0) store.getState().addTab({ title: 'New project' });
      attachPersistence(store, options.persist);
    }
  })();

  const cloud = Promise.allSettled([
    store.getState().migrateLegacyCloudKeys(),
    store.getState().refreshCloudKeys(),
  ]).then(() => undefined);
  const daemon = refreshModels(store);
  return { settings, daemon, cloud };
}
