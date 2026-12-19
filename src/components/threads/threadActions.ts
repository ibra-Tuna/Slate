import type { AppStore } from '../../store/createAppStore';

/** Confirms and deletes one conversation through `conversation_delete` (idempotent). */
export async function deleteConversationWithConfirm(store: AppStore, id: string, title: string): Promise<boolean> {
  const ok = await store.getState().requestConfirm({
    title: `Delete "${title}"?`,
    body: 'The conversation and its messages are removed from this computer. This cannot be undone.',
    confirmLabel: 'Delete',
    danger: true,
    hold: true,
  });
  if (!ok) return false;
  try {
    await store.getState().deleteConversation(id);
    store.getState().pushToast({ message: `Deleted "${title}"`, tone: 'success' });
    return true;
  } catch (e) {
    const message = e && typeof e === 'object' && 'message' in e ? String((e as { message: unknown }).message) : 'Could not delete that conversation';
    store.getState().pushToast({ message, tone: 'danger' });
    return false;
  }
}
