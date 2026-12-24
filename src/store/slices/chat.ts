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
  openConversation: (tabId: string, conversationId: string) => void | Promise<void>;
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

/** Summary row for a conversation loaded from disk. */
export function summaryFromConversation(c: Conversation): ConversationSummary {
  return summaryOf(
    { id: c.id, tabId: c.tabId, title: c.title, createdAt: c.createdAt, updatedAt: c.updatedAt, pinned: c.pinned },
    c.messages,
  );
}

export const createChatSlice = (backend: StoreBackend): SliceCreator<ChatSlice> => (set, get) => {
  const openSeq = new Map<string, number>();
  const metaChains = new Map<string, Promise<void>>();
  /** Updates the summary row for a conversation whose body is not hydrated in memory. */
  const patchSummary = (conversationId: string, patch: Partial<ConversationSummary>) => {
    set(s => ({ conversations: s.conversations.map(c => (c.id === conversationId ? { ...c, ...patch } : c)) }));
  };
  /** Persists title/pin changes for a restored summary by loading, patching and saving it. */
  const updateStoredMeta = (conversationId: string) => {
    const load = backend.loadConversation;
    const save = backend.saveConversation;
    if (!load || !save) return;
    const prev = metaChains.get(conversationId) ?? Promise.resolve();
    const next = prev.catch(() => {}).then(async () => {
      // Read current summary inside the serialized chain so two rapid edits (pin then rename)
      // both persist instead of racing on a stale loaded snapshot.
      const summary = get().conversations.find(c => c.id === conversationId);
      if (!summary) return;
      const c = await load(conversationId);
      await save({ ...c, title: summary.title, pinned: summary.pinned, updatedAt: summary.updatedAt });
    }).catch(e => {
      console.warn('conversation metadata not saved', e);
      get().pushToast({ message: 'Could not save that conversation change', tone: 'danger' });
    });
    metaChains.set(conversationId, next);
    void next.finally(() => {
      if (metaChains.get(conversationId) === next) metaChains.delete(conversationId);
    });
  };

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
        const summary = get().conversations.find(c => c.id === cur);
        set(s => ({
          convMeta: { ...s.convMeta, [cur]: { id: cur, tabId, title: summary?.title ?? 'New session', createdAt: at, updatedAt: summary?.updatedAt ?? at, pinned: summary?.pinned ?? false } },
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
      const target = get().tabs.some(t => t.id === tabId) ? tabId : get().activeTabId;
      if (!target) return;
      const seq = (openSeq.get(target) ?? 0) + 1;
      openSeq.set(target, seq);
      const activate = () => {
        if (openSeq.get(target) !== seq) return;
        set(s => {
          const meta = s.convMeta[conversationId];
          const reparent = meta && meta.tabId !== target;
          return {
            tabs: s.tabs.map(t => (t.id === target ? { ...t, activeConversationId: conversationId } : t)),
            ...(reparent ? {
              convMeta: { ...s.convMeta, [conversationId]: { ...meta, tabId: target } },
              conversations: s.conversations.map(c => (c.id === conversationId ? { ...c, tabId: target } : c)),
            } : {}),
          };
        });
      };
      if (get().messages[conversationId] !== undefined || !backend.loadConversation) {
        activate();
        return;
      }
      return backend.loadConversation(conversationId).then(
        c => {
          if (openSeq.get(target) !== seq) return;
          get().hydrateConversation(c);
          activate();
        },
        () => {
          if (openSeq.get(target) !== seq) return;
          get().pushToast({ message: 'Could not load that conversation', tone: 'danger' });
        },
      );
    },
    hydrateConversation: c => {
      const meta: ConversationMeta = { id: c.id, tabId: c.tabId, title: c.title, createdAt: c.createdAt, updatedAt: c.updatedAt, pinned: c.pinned };
      const summary = summaryOf(meta, c.messages);
      set(s => ({
        messages: { ...s.messages, [c.id]: c.messages },
        convMeta: { ...s.convMeta, [c.id]: meta },
        conversations: c.messages.length === 0
          ? s.conversations.filter(x => x.id !== c.id)
          : s.conversations.some(x => x.id === c.id)
            ? s.conversations.map(x => (x.id === c.id ? { ...x, tabId: c.tabId, title: c.title, updatedAt: c.updatedAt, pinned: c.pinned, preview: summary.preview } : x))
            : [summary, ...s.conversations],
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
    renameConversation: (conversationId, title) => {
      if (get().convMeta[conversationId]) {
        writeConv(conversationId, messagesOf(get(), conversationId), { title });
      } else if (get().conversations.some(c => c.id === conversationId)) {
        const updatedAt = nowIso();
        patchSummary(conversationId, { title, updatedAt });
        updateStoredMeta(conversationId);
      }
    },
    setPinned: (conversationId, pinned) => {
      if (get().convMeta[conversationId]) {
        writeConv(conversationId, messagesOf(get(), conversationId), { pinned });
      } else if (get().conversations.some(c => c.id === conversationId)) {
        const updatedAt = nowIso();
        patchSummary(conversationId, { pinned, updatedAt });
        updateStoredMeta(conversationId);
      }
    },
    deleteConversation: async conversationId => {
      const known = !!get().convMeta[conversationId] || get().conversations.some(c => c.id === conversationId);
      if (!known) return;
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
