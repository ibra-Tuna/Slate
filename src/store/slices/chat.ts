import type { ChatMessage, Conversation, ConversationSummary } from '../../shared/bindings';
import { messageText, newId, nowIso } from '../../chat/messages';
import type { AppState, SliceCreator, StoreBackend } from '../types';

export interface ConversationMeta {
  id: string;
  tabId: string;
  title: string;
  createdAt: string;
  updatedAt: string;
  pinned: boolean;
}

/**
 * Messages by conversation (normalized, §5.13). Rust owns persistence (`conversation_save`,
 * Task 1.1); this slice is the in-memory view. Summaries for the threads pane live in the
 * workspace slice (`conversations`) and are kept in step here.
 */
export interface ChatSlice {
  messages: Record<string, ChatMessage[]>;
  convMeta: Record<string, ConversationMeta>;
  /** Active conversation of a tab, created on demand. */
  ensureConversation: (tabId: string) => string;
  /** Starts a fresh conversation in the tab and makes it active. Reuses an empty one. */
  newConversation: (tabId: string) => string;
  openConversation: (tabId: string, conversationId: string) => void;
  /** Replaces a conversation loaded from Rust (`conversation_load`). */
  hydrateConversation: (c: Conversation) => void;
  setMessages: (conversationId: string, messages: ChatMessage[]) => void;
  appendMessages: (conversationId: string, ...messages: ChatMessage[]) => void;
  patchMessage: (conversationId: string, messageId: string, fn: (m: ChatMessage) => ChatMessage) => void;
  renameConversation: (conversationId: string, title: string) => void;
  /** Pins or unpins a conversation in the threads list. */
  setPinned: (conversationId: string, pinned: boolean) => void;
  /** Deletes a conversation through `conversation_delete` and drops it from memory. */
  deleteConversation: (conversationId: string) => Promise<void>;
  /** Serializable conversation for `conversation_save`. */
  conversationOf: (conversationId: string) => Conversation | null;
  /** The user message open for inline editing (one at a time). */
  editingMessageId: string | null;
  setEditing: (messageId: string | null) => void;
}

export const EMPTY_MESSAGES: ChatMessage[] = [];

export const activeConversationId = (st: AppState, tabId?: string | null): string | null =>
  st.tabs.find(t => t.id === (tabId ?? st.activeTabId))?.activeConversationId ?? null;

export const messagesOf = (st: AppState, conversationId: string | null): ChatMessage[] =>
  (conversationId && st.messages[conversationId]) || EMPTY_MESSAGES;

function summaryOf(meta: ConversationMeta, messages: ChatMessage[]): ConversationSummary {
  const lastUser = [...messages].reverse().find(m => m.role === 'user');
  const preview = lastUser ? messageText(lastUser).replace(/\s+/g, ' ').slice(0, 120) : '';
  return { id: meta.id, tabId: meta.tabId, title: meta.title, updatedAt: meta.updatedAt, pinned: meta.pinned, preview, status: null };
}

export const createChatSlice = (backend: StoreBackend): SliceCreator<ChatSlice> => (set, get) => {
  /** Updates messages + meta + the workspace summary in one commit. */
  const writeConv = (conversationId: string, messages: ChatMessage[], metaPatch: Partial<ConversationMeta> = {}) => {
    const prev = get().convMeta[conversationId];
    if (!prev) return;
    const meta = { ...prev, ...metaPatch, updatedAt: nowIso() };
    const summary = summaryOf(meta, messages);
    const list = get().conversations;
    const has = list.some(c => c.id === conversationId);
    // A conversation shows in the threads list once it has a message.
    const conversations = messages.length === 0
      ? list.filter(c => c.id !== conversationId)
      : has ? list.map(c => (c.id === conversationId ? summary : c)) : [summary, ...list];
    set(s => ({
      messages: { ...s.messages, [conversationId]: messages },
      convMeta: { ...s.convMeta, [conversationId]: meta },
      conversations,
    }));
  };

  const create = (tabId: string): string => {
    const id = newId('c');
    const at = nowIso();
    set(s => ({
      convMeta: { ...s.convMeta, [id]: { id, tabId, title: 'New session', createdAt: at, updatedAt: at, pinned: false } },
      messages: { ...s.messages, [id]: [] },
      tabs: s.tabs.map(t => (t.id === tabId ? { ...t, activeConversationId: id } : t)),
    }));
    return id;
  };

  return {
    messages: {},
    convMeta: {},
    ensureConversation: tabId => {
      const cur = activeConversationId(get(), tabId);
      if (cur && get().convMeta[cur]) return cur;
      if (cur) {
        // Tab restored with a conversation id whose body is not loaded yet.
        const at = nowIso();
        set(s => ({
          convMeta: { ...s.convMeta, [cur]: { id: cur, tabId, title: 'New session', createdAt: at, updatedAt: at, pinned: false } },
          messages: { ...s.messages, [cur]: s.messages[cur] ?? [] },
        }));
        return cur;
      }
      return create(tabId);
    },
    newConversation: tabId => {
      const cur = activeConversationId(get(), tabId);
      if (cur && get().convMeta[cur] && messagesOf(get(), cur).length === 0) return cur;
      return create(tabId);
    },
    openConversation: (tabId, conversationId) => {
      set(s => ({ tabs: s.tabs.map(t => (t.id === tabId ? { ...t, activeConversationId: conversationId } : t)) }));
    },
    hydrateConversation: c => {
      set(s => ({
        messages: { ...s.messages, [c.id]: c.messages },
        convMeta: { ...s.convMeta, [c.id]: { id: c.id, tabId: c.tabId, title: c.title, createdAt: c.createdAt, updatedAt: c.updatedAt, pinned: c.pinned } },
      }));
    },
    setMessages: (conversationId, messages) => writeConv(conversationId, messages),
    appendMessages: (conversationId, ...msgs) => writeConv(conversationId, [...messagesOf(get(), conversationId), ...msgs]),
    patchMessage: (conversationId, messageId, fn) => {
      const list = messagesOf(get(), conversationId);
      const idx = list.findIndex(m => m.id === messageId);
      if (idx < 0) return;
      const next = fn(list[idx]!);
      if (next === list[idx]) return;
      const copy = list.slice();
      copy[idx] = next;
      // Streaming patches skip the summary rebuild (one cheap commit per frame).
      set(s => ({ messages: { ...s.messages, [conversationId]: copy } }));
    },
    renameConversation: (conversationId, title) => writeConv(conversationId, messagesOf(get(), conversationId), { title }),
    setPinned: (conversationId, pinned) => writeConv(conversationId, messagesOf(get(), conversationId), { pinned }),
    deleteConversation: async conversationId => {
      if (!get().convMeta[conversationId]) return;
      if (backend.deleteConversation) await backend.deleteConversation(conversationId);
      set(s => {
        const messages = { ...s.messages };
        delete messages[conversationId];
        const convMeta = { ...s.convMeta };
        delete convMeta[conversationId];
        return {
          messages,
          convMeta,
          conversations: s.conversations.filter(c => c.id !== conversationId),
          // Deleting the active session leaves the tab ready for a fresh one.
          tabs: s.tabs.map(t => (t.activeConversationId === conversationId ? { ...t, activeConversationId: null } : t)),
        };
      });
    },
    editingMessageId: null,
    setEditing: editingMessageId => set({ editingMessageId }),
    conversationOf: conversationId => {
      const meta = get().convMeta[conversationId];
      if (!meta) return null;
      return { schemaVersion: 1, ...meta, messages: messagesOf(get(), conversationId) };
    },
  };
};
