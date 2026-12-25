import { commands } from '../../shared/bindings';
import type { DiffHunk, FileChangeRecord } from '../../shared/bindings';
import type { AppStore } from '../../store/createAppStore';
import { createCheckpointQuiet } from '../history/historyApi';

const message = (e: unknown) => (e && typeof e === 'object' && 'message' in e ? String((e as { message: unknown }).message) : 'Revert failed');
const changedLines = (h: DiffHunk, reverted?: boolean) => reverted ? 0 : h.lines.filter(l => l.kind === 'add' || l.kind === 'remove').length;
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

async function ensureCheckpoint(store: AppStore, label: string): Promise<string | null> {
  const tabId = store.getState().activeTabId;
  if (!tabId) return null;
  const safety = await createCheckpointQuiet(tabId, label).catch(() => null);
  if (!safety) {
    store.getState().pushToast({ message: 'Could not save a safety checkpoint, so nothing was reverted.', tone: 'danger' });
    return null;
  }
  return tabId;
}

function conflictCopy(e: unknown, hasNewer = false): string {
  const conflict = e && typeof e === 'object' && (e as { kind?: string }).kind === 'Conflict';
  if (hasNewer) return 'Newer edits to this file come first; revert the newest edit first';
  return conflict ? 'File changed since the edit, nothing was reverted' : message(e);
}

async function run(store: AppStore, fn: (tabId: string) => Promise<unknown>, done: string, hasNewer = false): Promise<boolean> {
  const tabId = store.getState().activeTabId;
  if (!tabId) return false;
  try {
    await fn(tabId);
    await refreshChanges(store, tabId);
    store.getState().pushToast({ message: done, tone: 'success' });
    return true;
  } catch (e) {
    await refreshChanges(store, tabId);
    store.getState().pushToast({ message: conflictCopy(e, hasNewer), tone: 'danger' });
    return false;
  }
}

export const revertChangeFile = (store: AppStore, changeId: string) => run(store, t => commands.revertFile(t, changeId), 'File reverted');
export const revertChangeHunk = (store: AppStore, changeId: string, hunkIndex: number) => run(store, t => commands.revertHunk(t, changeId, hunkIndex), 'Hunk reverted');
export const revertAllChanges = (store: AppStore, conversationId: string) => run(store, t => commands.revertSession(t, conversationId), 'All changes reverted');

/** Describes a proposed revert without changing anything (used by the confirmation dialogs). */
function linesOfChange(change: { hunks: readonly DiffHunk[]; revertedHunks?: readonly boolean[] | null }): number {
  return change.hunks.reduce((n, h, i) => n + changedLines(h, change.revertedHunks?.[i]), 0);
}

/** Destructive per-file revert: names the file and line count, saves a safety checkpoint first (UI-34). */
export async function confirmRevertFile(store: AppStore, change: { id: string; filePath: string; hunks: readonly DiffHunk[]; revertedHunks?: readonly boolean[] | null }): Promise<void> {
  const lines = linesOfChange(change);
  const ok = await store.getState().requestConfirm({
    title: `Revert ${change.filePath}?`,
    body: `This will discard the ${linesLabel(lines)} in ${change.filePath}. Slate saves a checkpoint first, so you can restore it from History.`,
    confirmLabel: 'Revert file',
    danger: true,
    hold: true,
  });
  if (!ok) return;
  const tabId = await ensureCheckpoint(store, 'before revert file');
  if (!tabId) return;
  await revertChangeFile(store, change.id);
}

/** Reverts every edit of one file, newest first, under one safety checkpoint (CODE-70, UI-34). */
export async function confirmRevertGroup(store: AppStore, filePath: string, changes: readonly Pick<FileChangeRecord, 'id' | 'hunks' | 'revertedHunks'>[]): Promise<void> {
  const lines = changes.reduce((n, c) => n + linesOfChange(c), 0);
  const ok = await store.getState().requestConfirm({
    title: `Revert ${filePath}?`,
    body: `This will discard the ${linesLabel(lines)} in ${filePath} across ${changes.length} ${changes.length === 1 ? 'edit' : 'edits'}. Slate saves a checkpoint first, so you can restore it from History.`,
    confirmLabel: 'Revert file',
    danger: true,
    hold: true,
  });
  if (!ok) return;
  const tabId = await ensureCheckpoint(store, 'before revert file');
  if (!tabId) return;
  // `changes` arrive newest first so each whole-file revert matches the recorded state.
  for (let i = 0; i < changes.length; i++) {
    try {
      await commands.revertFile(tabId, changes[i]!.id);
    } catch (e) {
      await refreshChanges(store, tabId);
      store.getState().pushToast({
        message: `${i > 0 ? `${i} of ${changes.length} edits were reverted; ` : ''}${message(e)}`,
        tone: 'danger',
      });
      return;
    }
  }
  await refreshChanges(store, tabId);
  store.getState().pushToast({ message: 'File reverted', tone: 'success' });
}

/** Reverts only the listed changes (scope "Last turn"), newest first (UI-2). */
export async function revertTurnChanges(store: AppStore, changes: readonly Pick<FileChangeRecord, 'id' | 'filePath' | 'hunks' | 'revertedHunks'>[], conversationId: string): Promise<void> {
  const tabId = store.getState().activeTabId;
  if (!tabId) return;
  const ordered = [...changes].reverse();
  let done = 0;
  try {
    for (const c of ordered) {
      await commands.revertFile(tabId, c.id);
      done += 1;
    }
    await refreshChanges(store, tabId);
    store.getState().pushToast({ message: `Last turn reverted (${done} ${done === 1 ? 'edit' : 'edits'})`, tone: 'success' });
  } catch (e) {
    await refreshChanges(store, tabId);
    // Re-read the remaining open changes: report exactly what was done.
    const left = store.getState().changes[tabId]?.filter(c => c.conversationId === conversationId).length ?? 0;
    store.getState().pushToast({
      message: done > 0
        ? `Reverted ${done} of ${ordered.length} edits from the last turn; ${left} open remain (${message(e)})`
        : `Nothing was reverted in the last turn: ${message(e)}`,
      tone: 'danger',
    });
  }
}

/** Destructive per-hunk revert: names the hunk and line count, saves a safety checkpoint first (UI-34). */
export async function confirmRevertHunk(store: AppStore, change: { id: string; filePath: string; hunks: readonly DiffHunk[] }, index: number): Promise<void> {
  const hunk = change.hunks[index];
  if (!hunk) return;
  const lines = changedLines(hunk);
  const ok = await store.getState().requestConfirm({
    title: `Revert hunk ${index + 1} in ${change.filePath}?`,
    body: `This will discard the ${linesLabel(lines)} in hunk ${index + 1}. Slate saves a checkpoint first, so you can restore it from History.`,
    confirmLabel: 'Revert hunk',
    danger: true,
    hold: true,
  });
  if (!ok) return;
  const tabId = await ensureCheckpoint(store, 'before revert hunk');
  if (!tabId) return;
  await revertChangeHunk(store, change.id, index);
}
