/**
 * Tiny decoupled event seam: the chat slice reports when a conversation is deleted, and the lazily
 * loaded voice runtime decides whether that conversation owned the live voice session.
 */
type ConversationRemovedListener = (conversationId: string) => void;
type TabReplacedListener = (oldId: string, newId: string) => void;

const listeners = new Set<ConversationRemovedListener>();
const tabListeners = new Set<TabReplacedListener>();

export function onVoiceConversationRemoved(listener: ConversationRemovedListener): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function notifyVoiceConversationRemoved(conversationId: string): void {
  for (const listener of [...listeners]) listener(conversationId);
}

export function onVoiceTabReplaced(listener: TabReplacedListener): () => void {
  tabListeners.add(listener);
  return () => { tabListeners.delete(listener); };
}

export function notifyVoiceTabReplaced(oldId: string, newId: string): void {
  for (const listener of [...tabListeners]) listener(oldId, newId);
}
