import { commands, type ProjectTabState } from '../shared/bindings';
import type { AppStore } from '../store/createAppStore';
import { flushPersistence } from '../store/persistence';
import { useMainView } from '../components/settings/viewStore';
import { rememberProject } from './recentProjects';

/** Loads the conversation a reopened tab points at before the tab is shown (CODE-1). */
export async function loadTabConversation(
  store: AppStore,
  tab: ProjectTabState,
): Promise<{ tab: ProjectTabState; failed: boolean }> {
  const id = tab.activeConversationId;
  if (!id || store.getState().messages[id] !== undefined) return { tab, failed: false };
  const load = store.backend.loadConversation ?? ((cid: string) => commands.conversationLoad(cid));
  try {
    const conversation = await load(id);
    if (!conversation) throw new Error('conversation missing');
    store.getState().hydrateConversation({ ...conversation, tabId: tab.id });
    return { tab, failed: false };
  } catch {
    return { tab: { ...tab, activeConversationId: null }, failed: true };
  }
}

/** Opens `picked` (or asks for a folder) as a tab, never exposing an unloaded conversation id. */
export async function openProjectFolder(store: AppStore, picked?: string | null): Promise<ProjectTabState | null> {
  let path = picked;
  if (!path) {
    // Load the dialog plugin on demand so the entry bundle stays under its gzip budget.
    const { open } = await import('@tauri-apps/plugin-dialog');
    const chosen = await open({ directory: true, multiple: false });
    if (typeof chosen !== 'string') return null;
    path = chosen;
  }
  useMainView.getState().closeView();
  const opened = await commands.openWorkspaceTab(path);
  rememberProject(path);
  const state = store.getState();
  if (state.tabs.some(t => t.id === opened.id)) {
    state.setActiveTab(opened.id);
    return opened;
  }
  const { tab, failed } = await loadTabConversation(store, opened);
  if (failed) {
    store.getState().pushToast({ message: 'Could not load that conversation', tone: 'danger' });
  }
  state.addTab(tab);
  return tab;
}

/** Creates (or reuses an empty) conversation in the active tab and returns to the chat view. */
export function startNewSession(store: AppStore): string | null {
  const st = store.getState();
  if (!st.activeTabId) return null;
  useMainView.getState().closeView();
  st.newConversation(st.activeTabId);
  return store.getState().tabs.find(t => t.id === st.activeTabId)?.activeConversationId ?? null;
}

/** Last-resort recovery from the root error boundary: boot into a fresh session (SEC-4). */
export async function recoverToNewSession(store: AppStore): Promise<void> {
  try {
    store.getState().updateSettings({ ui: { startup: 'newSession' } });
    await store.getState().flushSettings();
  } catch { /* best effort */ }
  try { await flushPersistence(store, true); } catch { /* best effort */ }
  window.location.reload();
}
