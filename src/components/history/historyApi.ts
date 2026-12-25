import { commands } from '../../shared/bindings';
import type { CheckpointRecord } from '../../shared/bindings';
import type { AppStore } from '../../store/createAppStore';
import { refreshChanges } from '../changes/changesApi';

/** Plain-words text for a Git/checkpoint failure (never a raw error code). */
export function gitErrorText(e: unknown, fallback: string): string {
  const kind = e && typeof e === 'object' && 'kind' in e ? String((e as { kind: unknown }).kind) : '';
  if (kind === 'NotAGitRepo') return 'This folder is not a Git repository, so checkpoints are not available here.';
  if (kind === 'Conflict') return 'Files changed while Slate was working, so nothing was restored. Try again in a moment.';
  if (kind === 'Busy') return 'Slate is still working on this folder. Try again when it finishes.';
  return e && typeof e === 'object' && 'message' in e ? String((e as { message: unknown }).message) : fallback;
}

export async function loadCheckpoints(tabId: string): Promise<CheckpointRecord[]> {
  // Rust already returns newest first; sorting ISO strings breaks when clocks change (CODE-80).
  return commands.listCheckpoints(tabId);
}

/** Saves a checkpoint of the working tree now. Returns it, or null after showing an error toast. */
export async function saveCheckpoint(store: AppStore, tabId: string, label: string): Promise<CheckpointRecord | null> {
  try {
    const rec = await commands.createCheckpoint(tabId, label);
    store.getState().pushToast({ message: 'Checkpoint saved', tone: 'success' });
    return rec;
  } catch (e) {
    store.getState().pushToast({ message: gitErrorText(e, 'Could not save a checkpoint'), tone: 'danger' });
    return null;
  }
}

/**
 * Restores `cp` after the user confirmed. The backend saves a safety checkpoint first and returns
 * it; the toast's Undo restores that one. Undo is offered once (the undo itself gets no Undo).
 */
export async function restoreWithUndo(store: AppStore, tabId: string, cp: CheckpointRecord, onDone: () => void): Promise<boolean> {
  try {
    const outcome = await commands.restoreCheckpoint(tabId, cp.id);
    const safety = outcome?.safety ?? (outcome as unknown as CheckpointRecord);
    if (outcome?.rolledBack) {
      store.getState().pushToast({ message: `Restore "${cp.label}" failed and was rolled back.`, tone: 'danger' });
      void refreshChanges(store, tabId);
      return false;
    }
    void refreshChanges(store, tabId);
    onDone();
    const detail = `${outcome?.restoredCount ?? 0} ${(outcome?.restoredCount ?? 0) === 1 ? 'file' : 'files'} restored${(outcome?.skippedFiles?.length ?? 0) ? `; ${outcome!.skippedFiles.length} LFS-tracked skipped` : ''}`;
    store.getState().pushToast({
      message: `Restored "${cp.label}" (${detail})`,
      tone: 'success',
      action: {
        label: 'Undo',
        run: () => {
          void commands.restoreCheckpoint(tabId, safety.id).then(() => {
            void refreshChanges(store, tabId);
            onDone();
            store.getState().pushToast({ message: 'Restore undone', tone: 'success' });
          }).catch(e => store.getState().pushToast({ message: gitErrorText(e, 'Could not undo the restore'), tone: 'danger' }));
        },
      },
    });
    return true;
  } catch (e) {
    store.getState().pushToast({ message: gitErrorText(e, 'Could not restore that checkpoint'), tone: 'danger' });
    return false;
  }
}

/** Best-effort checkpoint (safety copy before a destructive action). Never throws. */
export async function createCheckpointQuiet(tabId: string, label: string): Promise<CheckpointRecord | null> {
  try { return await commands.createCheckpoint(tabId, label); } catch { return null; }
}
