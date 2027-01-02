import { commands, type ChatMessage, type Conversation, type ConversationCompaction, type ConversationSummary } from '../../shared/bindings';
import { messageText, newId, nowIso } from '../../chat/messages';
import { notifyVoiceConversationRemoved } from '../../voice/voiceOwnerEvents';
import { useVoiceStore } from '../../voice/voiceStore';
import { waitForBackendConversationSave } from '../persistence';
import type { AppState, SliceCreator, StoreBackend } from '../types';
import { makeTab } from './workspace';

/** FEAT-2: optional workspace folder is stored with a conversation when the core schema has it. */
export type ConversationWithRoot = Conversation & { workspaceRoot?: string | null };
export type SummaryWithRoot = ConversationSummary & { workspaceRoot?: string | null };

export interface ConversationMeta {
  id: string;
  tabId: string;
  title: string;
  createdAt: string;
  updatedAt: string;
  pinned: boolean;
  /** Project folder this thread belongs to, so a closed-project thread can reopen it (FEAT-2). */
  workspaceRoot?: string | null;
}

/**
 * Messages by conversation (normalized, §5.13). Rust owns persistence (`conversation_save`,
 * Task 1.1); this slice is the in-memory view. Summaries for the threads pane live in the
 * workspace slice (`conversations`) and are kept in step here.
 */
/** Ephemeral state of an in-flight/failed compaction for one tab (not persisted). */
export interface CompactionRun {
  conversationId: string;
  source: 'auto' | 'manual';
  status: 'running' | 'error';
  error?: string | null;
}

export interface ChatSlice {
  messages: Record<string, ChatMessage[]>;
  convMeta: Record<string, ConversationMeta>;
  /** Model-request compaction summaries by conversation id; full message history is untouched. */
  compactions: Record<string, ConversationCompaction>;
  /** In-flight/failed compaction UI state by tab id. */
  compactionRuns: Record<string, CompactionRun>;
  setCompaction: (conversationId: string, compaction: ConversationCompaction | null) => void;
  setCompactionRun: (tabId: string, run: CompactionRun | null) => void;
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

/** Maximum conversation bodies kept hydrated in memory (LRU; streaming/active are protected). */
export const MAX_HYDRATED_CONVERSATIONS = 4;
export const HYDRATED_LIMITS: Record<string, number> = { low: 2, balanced: 4, keep: 8 };

export function maxHydratedConversations(profile: string | undefined): number {
  return HYDRATED_LIMITS[profile ?? ''] ?? MAX_HYDRATED_CONVERSATIONS;
}

export const activeConversationId = (st: AppState, tabId?: string | null): string | null =>
  st.tabs.find(t => t.id === (tabId ?? st.activeTabId))?.activeConversationId ?? null;

export const messagesOf = (st: AppState, conversationId: string | null): ChatMessage[] =>
  (conversationId && st.messages[conversationId]) || EMPTY_MESSAGES;

function summaryOf(meta: ConversationMeta, messages: ChatMessage[]): SummaryWithRoot {
  const lastUser = [...messages].reverse().find(m => m.role === 'user');
  const preview = lastUser ? messageText(lastUser).replace(/\s+/g, ' ').slice(0, 120) : '';
  return { id: meta.id, tabId: meta.tabId, title: meta.title, updatedAt: meta.updatedAt, pinned: meta.pinned, preview, status: null, workspaceRoot: meta.workspaceRoot ?? null };
}

/** Summary row for a conversation loaded from disk. */
export function summaryFromConversation(c: Conversation): ConversationSummary {
  const root = (c as ConversationWithRoot).workspaceRoot ?? null;
  return summaryOf(
    { id: c.id, tabId: c.tabId, title: c.title, createdAt: c.createdAt, updatedAt: c.updatedAt, pinned: c.pinned, workspaceRoot: root },
    c.messages,
  );
}

export const createChatSlice = (backend: StoreBackend): SliceCreator<ChatSlice> => (set, get) => {
  const openSeq = new Map<string, number>();
  /** Latest open-conversation request per tab; creating a new thread invalidates older loads. */
  const tabOpenSeq = new Map<string, number>();
  const invalidateTabOpens = (tabId: string) => {
    tabOpenSeq.set(tabId, (tabOpenSeq.get(tabId) ?? 0) + 1);
  };
  const metaChains = new Map<string, Promise<void>>();
  /** Loaded-from-disk conversation bodies, least recently used first. */
  const hydratedOrder: string[] = [];
  /** Recent writes stay protected until the debounced save has captured them. */
  const RECENT_WRITE_GRACE_MS = 10_000;
  const recentlyWritten = (st: AppState, id: string) => {
    const at = Date.parse(st.convMeta[id]?.updatedAt ?? '');
    return Number.isFinite(at) && Date.now() - at < RECENT_WRITE_GRACE_MS;
  };
  const touchHydrated = (id: string) => {
    const idx = hydratedOrder.indexOf(id);
    if (idx >= 0) hydratedOrder.splice(idx, 1);
    hydratedOrder.push(id);
  };
  const evictInactiveBodies = () => {
    const st = get();
    // Drop stale ids (deleted or not hydrated) before counting against the LRU budget.
    const live = hydratedOrder.filter(id => st.messages[id] !== undefined);
    if (live.length !== hydratedOrder.length) hydratedOrder.splice(0, hydratedOrder.length, ...live);
    const limit = maxHydratedConversations(st.settings.memoryProfile);
    if (hydratedOrder.length <= limit) return;
    const active = activeConversationId(st);
    const protectedIds = new Set<string>();
    if (active) protectedIds.add(active);
    const voice = useVoiceStore.getState();
    if (!voice.dictating && voice.ownerConversationId && (voice.open || voice.sessionId)) {
      // A live voice session's conversation must stay hydrated even if the reader is browsing
      // another tab; losing it would make the next spoken turn bind to a fresh empty thread.
      protectedIds.add(voice.ownerConversationId);
    }
    for (const stream of Object.values(st.streams)) {
      if ((stream.status === 'streaming' || stream.status === 'stopping') && stream.conversationId) {
        protectedIds.add(stream.conversationId);
      }
    }
    const drop: string[] = [];
    const keep: string[] = [];
    for (const id of hydratedOrder) {
      if (hydratedOrder.length - drop.length <= limit) keep.push(id);
      else if (protectedIds.has(id) || recentlyWritten(st, id)) keep.push(id);
      else drop.push(id);
    }
    if (!drop.length) return;
    hydratedOrder.splice(0, hydratedOrder.length, ...keep);
    set(s => {
      const messages = { ...s.messages };
      const convMeta = { ...s.convMeta };
      const compactions = { ...s.compactions };
      for (const id of drop) {
        delete messages[id];
        delete convMeta[id];
        // The summary is persisted with the conversation; it is reloaded when hydrated again.
        delete compactions[id];
      }
      return { messages, convMeta, compactions };
    });
  };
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
      const summary = get().conversations.find(c => c.id === conversationId) as SummaryWithRoot | undefined;
      if (!summary) return;
      const c = await load(conversationId);
      const root = summary.workspaceRoot ?? (c as ConversationWithRoot).workspaceRoot ?? null;
      const payload: ConversationWithRoot = { ...c, title: summary.title, pinned: summary.pinned, updatedAt: summary.updatedAt, workspaceRoot: root };
      await save(payload);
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
    // A compaction is only valid while its cutoff message still exists in the history.
    const existingCompaction = get().compactions[conversationId];
    const keepCompaction = existingCompaction && messages.some(m => m.id === existingCompaction.throughMessageId);
    const compactions = existingCompaction && !keepCompaction
      ? (() => {
        const copy = { ...get().compactions };
        delete copy[conversationId];
        return copy;
      })()
      : undefined;
    set(s => ({
      messages: { ...s.messages, [conversationId]: messages },
      convMeta: { ...s.convMeta, [conversationId]: meta },
      conversations,
      ...(compactions ? { compactions } : {}),
    }));
    // Do not evict here: callers save right after setMessages, and a just-written body must
    // stay alive until the save has captured it. Eviction runs on open/create/hydrate instead.
    touchHydrated(conversationId);
  };

  const create = (tabId: string): string => {
    invalidateTabOpens(tabId);
    const id = newId('c');
    const at = nowIso();
    const workspaceRoot = get().tabs.find(t => t.id === tabId)?.workspaceRoot || null;
    set(s => ({
      convMeta: { ...s.convMeta, [id]: { id, tabId, title: 'New session', createdAt: at, updatedAt: at, pinned: false, workspaceRoot } },
      messages: { ...s.messages, [id]: [] },
      tabs: s.tabs.map(t => (t.id === tabId ? { ...t, activeConversationId: id } : t)),
    }));
    touchHydrated(id);
    evictInactiveBodies();
    return id;
  };

  return {
    messages: {},
    convMeta: {},
    compactions: {},
    compactionRuns: {},
    setCompaction: (conversationId, compaction) => set(s => {
      const compactions = { ...s.compactions };
      if (compaction) compactions[conversationId] = compaction;
      else delete compactions[conversationId];
      return { compactions };
    }),
    setCompactionRun: (tabId, run) => set(s => {
      const compactionRuns = { ...s.compactionRuns };
      if (run) compactionRuns[tabId] = run;
      else delete compactionRuns[tabId];
      return { compactionRuns };
    }),
    ensureConversation: tabId => {
      const cur = activeConversationId(get(), tabId);
      if (cur && get().convMeta[cur]) return cur;
      // The tab points at an id whose body was never loaded: create a fresh conversation
      // instead of hydrating an empty one under the old id, which would overwrite its file (CODE-1).
      return create(tabId);
    },
    newConversation: tabId => {
      const cur = activeConversationId(get(), tabId);
      if (cur && get().convMeta[cur] && messagesOf(get(), cur).length === 0) return cur;
      return create(tabId);
    },
    openConversation: (tabId, conversationId) => {
      const seq = (openSeq.get(conversationId) ?? 0) + 1;
      openSeq.set(conversationId, seq);
      const tabSeq = (tabOpenSeq.get(tabId) ?? 0) + 1;
      tabOpenSeq.set(tabId, tabSeq);
      const stale = () => openSeq.get(conversationId) !== seq || (tabOpenSeq.get(tabId) ?? 0) !== tabSeq;
      // FEAT-2: if the thread's project tab is gone, reopen its folder (open_workspace_tab) and
      // open the thread there. A missing folder gets a rootless tab marked unavailable instead
      // of silently attaching the thread to whatever project is in front.
      const ensureTarget = async (): Promise<string | null> => {
        const st = get();
        if (st.tabs.some(t => t.id === tabId)) return tabId;
        const meta = st.convMeta[conversationId];
        const summary = st.conversations.find(c => c.id === conversationId) as SummaryWithRoot | undefined;
        const root = meta?.workspaceRoot ?? summary?.workspaceRoot ?? '';
        if (root) {
          const existing = get().tabs.find(t => t.workspaceRoot === root);
          if (existing) { set({ activeTabId: existing.id }); return existing.id; }
          try {
            const open = backend.openWorkspaceTab ?? commands.openWorkspaceTab;
            const opened = await open(root);
            if (stale()) return null;
            const cur = get().tabs.find(t => t.id === opened.id);
            if (cur) { set({ activeTabId: cur.id }); return cur.id; }
            const tab = makeTab({ ...opened, activeConversationId: null });
            set(s => ({ tabs: [...s.tabs, tab], activeTabId: tab.id }));
            return tab.id;
          } catch {
            if (stale()) return null;
            const name = root.split(/[\\/]/).filter(Boolean).pop() || 'Missing project';
            const tab = makeTab({ title: name, workspaceRoot: root });
            set(s => ({ tabs: [...s.tabs, tab], activeTabId: tab.id, unavailableTabs: { ...s.unavailableTabs, [tab.id]: root } }));
            get().pushToast({
              message: `The project folder for this thread is missing (${root}). It is open without its folder; use Files to locate the folder.`,
              tone: 'danger', ms: 8000,
            });
            return tab.id;
          }
        }
        // Legacy thread without a recorded folder: never hijack an unrelated project tab.
        const tab = makeTab();
        set(s => ({ tabs: [...s.tabs, tab], activeTabId: tab.id }));
        return tab.id;
      };
      const activate = async () => {
        const target = await ensureTarget();
        if (!target || stale()) return;
        set(s => {
          const meta = s.convMeta[conversationId];
          const reparent = meta && meta.tabId !== target;
          return {
            activeTabId: target,
            tabs: s.tabs.map(t => (t.id === target ? { ...t, activeConversationId: conversationId } : t)),
            ...(reparent && meta ? {
              convMeta: { ...s.convMeta, [conversationId]: { ...meta, tabId: target } },
              conversations: s.conversations.map(c => (c.id === conversationId ? { ...c, tabId: target } : c)),
            } : {}),
          };
        });
      };
      if (get().messages[conversationId] !== undefined || !backend.loadConversation) {
        if (get().messages[conversationId] !== undefined) {
          touchHydrated(conversationId);
          evictInactiveBodies();
        }
        return activate();
      }
      const load = backend.loadConversation;
      return load(conversationId).then(
        c => {
          if (stale()) return;
          get().hydrateConversation(c);
          return activate();
        },
        () => {
          if (stale()) return;
          // A missing/unreadable body must not leave the tab stuck on a dead conversation id.
          const st = get();
          if (st.tabs.some(t => t.id === tabId && t.activeConversationId === conversationId)) {
            set(s => ({ tabs: s.tabs.map(t => (t.id === tabId ? { ...t, activeConversationId: null } : t)) }));
          }
          get().pushToast({ message: 'Could not load that conversation', tone: 'danger' });
        },
      );
    },
    hydrateConversation: c => {
      const st = get();
      const existing = st.convMeta[c.id];
      const root = (c as ConversationWithRoot).workspaceRoot
        ?? existing?.workspaceRoot
        ?? (st.tabs.find(t => t.id === c.tabId)?.workspaceRoot || null);
      const meta: ConversationMeta = { id: c.id, tabId: c.tabId, title: c.title, createdAt: c.createdAt, updatedAt: c.updatedAt, pinned: c.pinned, workspaceRoot: root || null };
      const summary = summaryOf(meta, c.messages);
      set(s => {
        const compactions = { ...s.compactions };
        if (c.compaction) compactions[c.id] = c.compaction;
        else delete compactions[c.id];
        return {
          messages: { ...s.messages, [c.id]: c.messages },
          convMeta: { ...s.convMeta, [c.id]: meta },
          compactions,
          conversations: c.messages.length === 0
            ? s.conversations.filter(x => x.id !== c.id)
            : s.conversations.some(x => x.id === c.id)
              ? s.conversations.map(x => (x.id === c.id ? { ...x, tabId: c.tabId, title: c.title, updatedAt: c.updatedAt, pinned: c.pinned, preview: summary.preview, workspaceRoot: root || null } : x))
              : [summary, ...s.conversations],
        };
      });
      touchHydrated(c.id);
      evictInactiveBodies();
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
      // Let an in-flight save finish before deleting so it cannot recreate the file afterwards.
      await waitForBackendConversationSave(backend, conversationId);
      if (backend.deleteConversation) await backend.deleteConversation(conversationId);
      const idx = hydratedOrder.indexOf(conversationId);
      if (idx >= 0) hydratedOrder.splice(idx, 1);
      set(s => {
        const messages = { ...s.messages };
        delete messages[conversationId];
        const convMeta = { ...s.convMeta };
        delete convMeta[conversationId];
        const compactions = { ...s.compactions };
        delete compactions[conversationId];
        return {
          messages,
          convMeta,
          compactions,
          conversations: s.conversations.filter(c => c.id !== conversationId),
          // Deleting the active session leaves the tab ready for a fresh one.
          tabs: s.tabs.map(t => (t.activeConversationId === conversationId ? { ...t, activeConversationId: null } : t)),
        };
      });
      notifyVoiceConversationRemoved(conversationId);
    },
    editingMessageId: null,
    setEditing: editingMessageId => set({ editingMessageId }),
    conversationOf: conversationId => {
      const meta = get().convMeta[conversationId];
      if (!meta) return null;
      return {
        schemaVersion: 1,
        ...meta,
        compaction: get().compactions[conversationId] ?? null,
        messages: messagesOf(get(), conversationId),
      };
    },
  };
};
