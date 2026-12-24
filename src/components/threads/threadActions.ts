import type { AppStore } from '../../store/createAppStore';
import { singleLineTitle } from '../../lib/sessionTitle';
import { chatControllerFor } from '../../chat/chatController';
import { isBusy, streamOf } from '../../store/slices/stream';
import { composerOf } from '../../store/slices/composer';

/** Confirms and deletes one conversation through `conversation_delete` (idempotent). */
export async function deleteConversationWithConfirm(store: AppStore, id: string, title: string): Promise<boolean> {
  const label = singleLineTitle(title);
  const ok = await store.getState().requestConfirm({
    title: `Delete "${label}"?`,
    body: 'The conversation and its messages are removed from this computer. This cannot be undone.',
    confirmLabel: 'Delete',
    danger: true,
    hold: true,
  });
  if (!ok) return false;
  try {
    const st = store.getState();
    const summary = st.conversations.find(c => c.id === id);
    const tabId = summary?.tabId;
    if (tabId && streamOf(st, tabId).conversationId === id && isBusy(streamOf(st, tabId))) {
      chatControllerFor(store).stop(tabId);
    }
    if (tabId && composerOf(st, tabId).queued?.conversationId === id) {
      chatControllerFor(store).restoreQueued(tabId);
    }
    await store.getState().deleteConversation(id);
    store.getState().pushToast({ message: `Deleted "${label}"`, tone: 'success' });
    return true;
  } catch (e) {
    const message = e && typeof e === 'object' && 'message' in e ? String((e as { message: unknown }).message) : 'Could not delete that conversation';
    store.getState().pushToast({ message, tone: 'danger' });
    return false;
  }
}
