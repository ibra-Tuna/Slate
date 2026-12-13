import { commands } from '../../shared/bindings';
import type { AppStore } from '../../store/createAppStore';

const message = (e: unknown) => (e && typeof e === 'object' && 'message' in e ? String((e as { message: unknown }).message) : 'Revert failed');

/** Re-reads open changes for a tab. Returns false when the command failed (the view keeps its data). */
export async function refreshChanges(store: AppStore, tabId: string): Promise<boolean> {
  try {
    store.getState().setChanges(tabId, await commands.listChanges(tabId, null));
    return true;
  } catch {
    return false;
  }
}

async function run(store: AppStore, fn: (tabId: string) => Promise<unknown>, done: string): Promise<boolean> {
  const tabId = store.getState().activeTabId;
  if (!tabId) return false;
  try {
    await fn(tabId);
    await refreshChanges(store, tabId);
    store.getState().pushToast({ message: done, tone: 'success' });
    return true;
  } catch (e) {
    const conflict = e && typeof e === 'object' && (e as { kind?: string }).kind === 'Conflict';
    await refreshChanges(store, tabId);
    store.getState().pushToast({ message: conflict ? 'File changed since the edit, nothing was reverted' : message(e), tone: 'danger' });
    return false;
  }
}

export const revertChangeFile = (store: AppStore, changeId: string) => run(store, t => commands.revertFile(t, changeId), 'File reverted');
export const revertChangeHunk = (store: AppStore, changeId: string, hunkIndex: number) => run(store, t => commands.revertHunk(t, changeId, hunkIndex), 'Hunk reverted');
export const revertAllChanges = (store: AppStore, conversationId: string) => run(store, t => commands.revertSession(t, conversationId), 'All changes reverted');
