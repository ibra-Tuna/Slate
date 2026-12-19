import type { AppStore } from '../store/createAppStore';

export interface DestructiveAction {
  /** Dialog title, e.g. "Delete “Refactor tokens”?" */
  title: string;
  body?: string;
  /** Verb for the confirm button / toast: "Delete", "Clear", "Rewind". Never "OK". */
  verb: string;
  /** Toast text after acting without a dialog, e.g. "Thread deleted". */
  doneMessage: string;
  run: () => void | Promise<void>;
  /** Without an undo the action always asks first. */
  undo?: () => void | Promise<void>;
  /**
   * Press-and-hold confirmation. Defaults to true for permanent verbs (Delete/Remove/Forget)
   * that have no undo; undo-capable and routine confirms stay click-based.
   */
  hold?: boolean;
}

const PERMANENT_VERB = /^(delete|remove|forget)\b/i;

/**
 * One helper for every destructive entry point (CHAT-13): with `ui.confirmDestructive` on
 * (or no undo available) it asks through the ConfirmDialog; otherwise it acts at once and
 * offers Undo in a toast. Resolves true when the action ran.
 */
export async function confirmOrUndo(store: AppStore, action: DestructiveAction): Promise<boolean> {
  const s = store.getState();
  if (s.settings.ui.confirmDestructive || !action.undo) {
    const hold = action.hold ?? (!action.undo && PERMANENT_VERB.test(action.verb));
    const ok = await s.requestConfirm({ title: action.title, body: action.body, confirmLabel: action.verb, danger: true, hold });
    if (!ok) return false;
    await action.run();
    return true;
  }
  await action.run();
  const undo = action.undo;
  store.getState().pushToast({ message: action.doneMessage, action: { label: 'Undo', run: () => void undo() } });
  return true;
}
