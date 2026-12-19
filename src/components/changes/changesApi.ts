import { commands } from '../../shared/bindings';
import type { DiffHunk } from '../../shared/bindings';
import type { AppStore } from '../../store/createAppStore';

const message = (e: unknown) => (e && typeof e === 'object' && 'message' in e ? String((e as { message: unknown }).message) : 'Revert failed');
const changedLines = (h: DiffHunk) => h.lines.filter(l => l.kind === 'add' || l.kind === 'remove').length;
const linesLabel = (n: number) => `${n} changed ${n === 1 ? 'line' : 'lines'}`;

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

/** Destructive per-file revert: names the file and line count, then calls `revert_file`. */
export async function confirmRevertFile(store: AppStore, change: { id: string; filePath: string; hunks: readonly DiffHunk[] }): Promise<void> {
  const lines = change.hunks.reduce((n, h) => n + changedLines(h), 0);
  const ok = await store.getState().requestConfirm({
    title: `Revert ${change.filePath}?`,
    body: `This will discard the ${linesLabel(lines)} in ${change.filePath}. This cannot be undone.`,
    confirmLabel: 'Revert file',
    danger: true,
    hold: true,
  });
  if (ok) await revertChangeFile(store, change.id);
}

/** Destructive per-hunk revert: names the hunk and line count, then calls `revert_hunk`. */
export async function confirmRevertHunk(store: AppStore, change: { id: string; filePath: string; hunks: readonly DiffHunk[] }, index: number): Promise<void> {
  const hunk = change.hunks[index];
  if (!hunk) return;
  const lines = changedLines(hunk);
  const ok = await store.getState().requestConfirm({
    title: `Revert hunk ${index + 1} in ${change.filePath}?`,
    body: `This will discard the ${linesLabel(lines)} in hunk ${index + 1}. This cannot be undone.`,
    confirmLabel: 'Revert hunk',
    danger: true,
    hold: true,
  });
  if (ok) await revertChangeHunk(store, change.id, index);
}
