/**
 * Tiny decoupled event seam: the chat slice reports when a conversation is deleted, and the lazily
 * loaded voice runtime decides whether that conversation owned the live voice session.
 */
type ConversationRemovedListener = (conversationId: string) => void;

const listeners = new Set<ConversationRemovedListener>();

export function onVoiceConversationRemoved(listener: ConversationRemovedListener): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function notifyVoiceConversationRemoved(conversationId: string): void {
  for (const listener of [...listeners]) listener(conversationId);
}
