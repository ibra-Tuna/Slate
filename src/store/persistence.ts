import type { WorkspaceSnapshot } from '../shared/bindings';
import { isTauri } from '../lib/platform';
import type { AppStore } from './createAppStore';
import type { AppState, StoreBackend } from './types';

/** Debounce for `save_workspace` (tabs, active tab and drafts). */
export const AUTOSAVE_DELAY_MS = 400;
/** Debounce for conversation file writes triggered by store mutations. */
export const CONVERSATION_AUTOSAVE_DELAY_MS = 500;
/** Must match `WORKSPACE_SCHEMA_VERSION` in `src-tauri/src/models.rs`. */
const WORKSPACE_SCHEMA_VERSION = 1;

export interface PersistenceOptions {
  delayMs?: number;
  conversationDelayMs?: number;
  /** Listen for window blur/visibility/unload and Tauri `FLUSH_REQUESTED`/blur events. */
  listen?: boolean;
}

export interface PersistenceController {
  /** Flush tabs/drafts/activeTabId now (`force` writes even when nothing changed). */
  flushWorkspace(force?: boolean): Promise<void>;
  /** Flush pending debounced conversation writes now (`force` also writes in-flight streams). */
  flushConversations(force?: boolean): Promise<void>;
  /** Flush a pending debounced settings write now. */
  flushSettings(): Promise<void>;
  /** Flush settings, conversations and workspace (close/blur hook). */
  flushAll(force?: boolean): Promise<void>;
  /** Write one conversation immediately, serialized behind earlier writes for its id. */
  saveConversationNow(id: string): Promise<void>;
  /** Resolve once any queued/in-flight save chain for this conversation has settled. */
  waitForConversation(id: string): Promise<void>;
  dispose(): void;
}

const controllers = new WeakMap<AppStore, PersistenceController>();
const controllersByBackend = new WeakMap<StoreBackend, PersistenceController>();

/** CODE-63: a queued follow-up is saved with the draft in restoreQueued's order (queued first). */
function savedDraftOf(c: AppState['composers'][string] | undefined): string {
  if (!c) return '';
  return [c.queued?.text, c.draft].filter(Boolean).join('\n\n');
}

function draftSignature(composers: AppState['composers']): string {
  return Object.entries(composers)
    .map(([id, c]) => [id, savedDraftOf(c)] as const)
    .filter(([, value]) => value.length > 0)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([id, value]) => `${id}\u0000${value}`)
    .join('\u0001');
}

function snapshotOf(st: AppState): WorkspaceSnapshot {
  const drafts: Record<string, string> = {};
  for (const [tabId, composer] of Object.entries(st.composers)) {
    const text = savedDraftOf(composer);
    if (text.length > 0) drafts[tabId] = text;
  }
  const snapshot = {
    schemaVersion: WORKSPACE_SCHEMA_VERSION,
    tabs: st.tabs,
    activeTabId: st.activeTabId,
    settings: st.settings,
    drafts,
    conversations: st.conversations,
    // Preserve missing-folder markers so the recovery banner survives a restart.
    unavailableTabs: Object.keys(st.unavailableTabs),
    notices: [],
  };
  return snapshot;
}

function conversationStreaming(st: AppState, conversationId: string): boolean {
  for (const stream of Object.values(st.streams)) {
    if (stream.conversationId === conversationId && (stream.status === 'streaming' || stream.status === 'stopping')) return true;
  }
  return false;
}

/**
 * Auto-save subscriber (no server): tabs, active tab, drafts, conversations, and the
 * `FLUSH_REQUESTED` / blur close hooks. Settings keep their own 300 ms debounce in the
 * settings slice; `flushAll` flushes that pending write too.
 */
export function attachPersistence(store: AppStore, options: PersistenceOptions = {}): PersistenceController {
  const existing = controllers.get(store);
  if (existing) return existing;

  const backend = store.backend;
  const delay = options.delayMs ?? backend.persistWorkspaceDelayMs ?? AUTOSAVE_DELAY_MS;
  const conversationDelay = options.conversationDelayMs ?? CONVERSATION_AUTOSAVE_DELAY_MS;
  let disposed = false;

  let workspaceTimer: ReturnType<typeof setTimeout> | null = null;
  let workspaceDirty = false;
  let workspaceChain: Promise<void> = Promise.resolve();

  let conversationTimer: ReturnType<typeof setTimeout> | null = null;
  const pendingConversations = new Set<string>();
  /** Conversations changed while streaming; saved on a forced close/blur flush. */
  const streamingDirty = new Set<string>();
  const conversationChains = new Map<string, Promise<void>>();
  /** SURV-2: running answers are also written at most every 5 s so a crash keeps their text. */
  const STREAM_SAVE_INTERVAL_MS = 5000;
  const lastStreamSaveAt = new Map<string, number>();
  const streamSaveTimers = new Map<string, ReturnType<typeof setTimeout>>();
  const clearStreamSaveTimer = (id: string) => {
    const timer = streamSaveTimers.get(id);
    if (timer) clearTimeout(timer);
    streamSaveTimers.delete(id);
  };
  /** Failure banner/retry state per save channel (SURV-1). */
  const failureTimers = new Map<string, ReturnType<typeof setTimeout>>();
  const failureAttempts = new Map<string, number>();
  const RETRY_DELAYS_MS = [5000, 15000, 60000];
  const reasonOf = (e: unknown) => {
    if (e && typeof e === 'object' && 'message' in e) return String((e as { message: unknown }).message);
    return typeof e === 'string' ? e : 'Unknown save error';
  };
  const isReadOnlyError = (e: unknown) => {
    const err = e as { kind?: unknown; message?: unknown } | null;
    return err?.kind === 'Migration' || /read-?only|newer version/i.test(String(err?.message ?? ''));
  };
  const clearFailureTimer = (key: string) => {
    const timer = failureTimers.get(key);
    if (timer) clearTimeout(timer);
    failureTimers.delete(key);
  };
  const clearSaveFailure = (key: string) => {
    clearFailureTimer(key);
    failureAttempts.delete(key);
    if (store.getState().saveIssue?.key === key) store.getState().setSaveIssue(null);
  };
  const reportSaveFailure = (key: string, error: unknown, retry: () => Promise<void>) => {
    const reason = reasonOf(error);
    const readOnly = isReadOnlyError(error);
    store.getState().setSaveIssue({ key, reason, readOnly, retry: readOnly ? undefined : retry });
    if (disposed || readOnly || failureTimers.has(key)) return;
    const attempt = failureAttempts.get(key) ?? 0;
    const delay = RETRY_DELAYS_MS[Math.min(attempt, RETRY_DELAYS_MS.length - 1)]!;
    failureAttempts.set(key, attempt + 1);
    const timer = setTimeout(() => {
      failureTimers.delete(key);
      if (!disposed) void retry();
    }, delay);
    failureTimers.set(key, timer);
  };
  const manualRetry = (key: string, retry: () => Promise<void>) => {
    clearFailureTimer(key);
    return retry();
  };

  const flushWorkspace = (force = false): Promise<void> => {
    if (workspaceTimer) {
      clearTimeout(workspaceTimer);
      workspaceTimer = null;
    }
    if ((!workspaceDirty && !force) || !backend.persistWorkspace) {
      if (!force) workspaceDirty = false;
      return workspaceChain;
    }
    workspaceDirty = false;
    const persist = backend.persistWorkspace;
    const snapshot = snapshotOf(store.getState());
    const run = async () => {
      if (disposed) return;
      try {
        await persist(snapshot);
        clearSaveFailure('workspace');
      } catch (e) {
        console.warn('workspace not saved', e);
        const retry = () => manualRetry('workspace', () => { workspaceDirty = true; return flushWorkspace(false); });
        workspaceDirty = true;
        reportSaveFailure('workspace', e, retry);
      }
    };
    workspaceChain = workspaceChain.then(run, run);
    return workspaceChain;
  };

  const scheduleWorkspace = () => {
    workspaceDirty = true;
    if (workspaceTimer) clearTimeout(workspaceTimer);
    workspaceTimer = setTimeout(() => {
      workspaceTimer = null;
      void flushWorkspace(false);
    }, delay);
  };

  const saveConversationNow = (id: string): Promise<void> => {
    pendingConversations.delete(id);
    streamingDirty.delete(id);
    const save = backend.saveConversation;
    if (!save) return Promise.resolve();
    const prev = conversationChains.get(id) ?? Promise.resolve();
    const next = prev.catch(() => {}).then(async () => {
      // Frozen/disposed (backup restore) or deleted: never write after the freeze.
      if (disposed) return;
      // Read the latest state inside the chain: if the conversation was deleted while an
      // earlier save was queued, never resurrect it from a stale capture.
      const st = store.getState();
      const conversation = st.conversationOf(id);
      if (!conversation) return;
      // SURV-2: while a reply is still streaming write a copy whose running message is marked
      // stopped (not a new status), leaving the on-screen message untouched. The settle save
      // later writes the final status.
      let toSave = conversation;
      if (conversationStreaming(st, id)) {
        const running = new Set<string>();
        for (const stream of Object.values(st.streams)) {
          if (stream.conversationId === id && (stream.status === 'streaming' || stream.status === 'stopping') && stream.messageId) {
            running.add(stream.messageId);
          }
        }
        if (running.size > 0) {
          toSave = {
            ...conversation,
            messages: conversation.messages.map(m => (running.has(m.id) ? { ...m, status: 'stopped' as const } : m)),
          };
        }
      }
      try {
        await save(toSave);
        clearSaveFailure(`conversation:${id}`);
      } catch (e) {
        console.warn('conversation not saved', e);
        pendingConversations.add(id);
        const key = `conversation:${id}`;
        reportSaveFailure(key, e, () => manualRetry(key, () => saveConversationNow(id)));
      }
    });
    conversationChains.set(id, next);
    void next.finally(() => {
      if (conversationChains.get(id) === next) conversationChains.delete(id);
    });
    return next;
  };

  const scheduleStreamingSave = (id: string) => {
    if (streamSaveTimers.has(id) || disposed) return;
    const wait = Math.max(0, STREAM_SAVE_INTERVAL_MS - (Date.now() - (lastStreamSaveAt.get(id) ?? 0)));
    const timer = setTimeout(() => {
      streamSaveTimers.delete(id);
      if (disposed) return;
      lastStreamSaveAt.set(id, Date.now());
      const st = store.getState();
      if (!st.convMeta[id]) return;
      if (conversationStreaming(st, id)) {
        pendingConversations.delete(id);
        void saveConversationNow(id);
      } else {
        streamingDirty.delete(id);
        pendingConversations.add(id);
        scheduleConversationFlush();
      }
    }, wait);
    streamSaveTimers.set(id, timer);
  };

  const scheduleConversationFlush = () => {
    if (conversationTimer || pendingConversations.size === 0) return;
    conversationTimer = setTimeout(() => {
      conversationTimer = null;
      void flushConversations();
    }, conversationDelay);
  };

  const flushConversations = (force = false): Promise<void> => {
    if (conversationTimer) {
      clearTimeout(conversationTimer);
      conversationTimer = null;
    }
    if (force) {
      for (const id of streamingDirty) pendingConversations.add(id);
      streamingDirty.clear();
    }
    const st = store.getState();
    const ids = [...pendingConversations];
    pendingConversations.clear();
    const writes: Promise<void>[] = [];
    for (const id of ids) {
      if (!st.convMeta[id]) continue;
      // Streaming updates are not written mid-flight; the turn settle saves the final reply.
      if (!force && conversationStreaming(st, id)) {
        pendingConversations.add(id);
        continue;
      }
      writes.push(saveConversationNow(id));
    }
    if (pendingConversations.size) scheduleConversationFlush();
    return Promise.all(writes).then(() => undefined);
  };

  const markConversationsChanged = (prev: Record<string, unknown>, next: Record<string, unknown>) => {
    const ids = new Set<string>();
    for (const id of new Set([...Object.keys(prev), ...Object.keys(next)])) {
      if (prev[id] !== next[id]) ids.add(id);
    }
    if (ids.size === 0) return;
    const st = store.getState();
    for (const id of ids) {
      const conversation = st.conversationOf(id);
      if (!conversation || conversation.messages.length === 0) {
        pendingConversations.delete(id);
        streamingDirty.delete(id);
        clearStreamSaveTimer(id);
        lastStreamSaveAt.delete(id);
        continue;
      }
      if (conversationStreaming(st, id)) {
        streamingDirty.add(id);
        // SURV-2: throttle running-answer saves to one every 5 s while it streams.
        scheduleStreamingSave(id);
        continue;
      }
      clearStreamSaveTimer(id);
      lastStreamSaveAt.delete(id);
      pendingConversations.add(id);
    }
    if (pendingConversations.size) scheduleConversationFlush();
  };

  const flushSettings = () => store.getState().flushSettings();

  // Settings and conversation writes finish before the final save_workspace wakes Tauri's
  // close wait (Rust closes as soon as `save_workspace` notifies it).
  const flushAll = async (force = false): Promise<void> => {
    await flushSettings();
    await flushConversations(force);
    await flushWorkspace(force);
  };

  let prevTabs = store.getState().tabs;
  let prevDraftSig = draftSignature(store.getState().composers);

  const handleTabs = (tabs: AppState['tabs']) => {
    const prev = prevTabs;
    prevTabs = tabs;
    if (prev === tabs) return;
    const nextById = new Map(tabs.map(t => [t.id, t]));
    const prevById = new Map(prev.map(t => [t.id, t]));
    const removed = prev.filter(t => !nextById.has(t.id)).map(t => t.id);
    let conversationSwitched = false;
    for (const t of tabs) {
      const old = prevById.get(t.id);
      if (old && old.activeConversationId !== t.activeConversationId) {
        conversationSwitched = true;
        break;
      }
    }
    workspaceDirty = true;
    if (removed.length > 0) {
      if (workspaceTimer) {
        clearTimeout(workspaceTimer);
        workspaceTimer = null;
      }
      const close = backend.closeTab;
      void Promise.all(removed.map(id =>
        Promise.resolve().then(() => close?.(id)).catch(e => console.warn('tab not closed', e))))
        .then(() => flushWorkspace(true));
      return;
    }
    if (conversationSwitched) {
      void flushWorkspace(false);
      return;
    }
    scheduleWorkspace();
  };

  const cleanups: (() => void)[] = [];
  const unsubTabs = store.subscribe(s => s.tabs, handleTabs);
  const unsubActiveTab = store.subscribe(s => s.activeTabId, (next, prev) => {
    if (next !== prev) scheduleWorkspace();
  });
  const unsubComposers = store.subscribe(s => s.composers, composers => {
    const sig = draftSignature(composers);
    if (sig === prevDraftSig) return;
    prevDraftSig = sig;
    scheduleWorkspace();
  });
  const unsubMessages = store.subscribe(s => s.messages, (next, prev) => markConversationsChanged(prev, next));
  const unsubConvMeta = store.subscribe(s => s.convMeta, (next, prev) => markConversationsChanged(prev, next));
  // Accepting a compaction summary (or clearing one) must persist with the conversation.
  const unsubCompactions = store.subscribe(
    s => s.compactions,
    (next, prev) => markConversationsChanged(prev as Record<string, unknown>, next as Record<string, unknown>),
  );
  cleanups.push(unsubTabs, unsubActiveTab, unsubComposers, unsubMessages, unsubConvMeta, unsubCompactions);

  if (options.listen !== false && typeof window !== 'undefined') {
    const onBlur = () => { void flushAll(false); };
    const onUnload = () => { void flushAll(true); };
    const onVisibility = () => { if (document.visibilityState === 'hidden') void flushAll(false); };
    window.addEventListener('blur', onBlur);
    window.addEventListener('beforeunload', onUnload);
    window.addEventListener('pagehide', onUnload);
    document.addEventListener('visibilitychange', onVisibility);
    cleanups.push(
      () => window.removeEventListener('blur', onBlur),
      () => window.removeEventListener('beforeunload', onUnload),
      () => window.removeEventListener('pagehide', onUnload),
      () => document.removeEventListener('visibilitychange', onVisibility),
    );
    if (isTauri()) {
      void import('@tauri-apps/api/event').then(({ listen }) => {
        if (disposed) return;
        Promise.all([
          listen('FLUSH_REQUESTED', () => { void flushAll(true); }),
          listen('tauri://blur', () => { void flushAll(false); }),
        ]).then(unlisteners => {
          const remove = () => {
            for (const fn of unlisteners) {
              try { if (typeof fn === 'function') fn(); } catch { /* bridge gone */ }
            }
          };
          if (disposed) remove();
          else cleanups.push(remove);
        }, () => {});
      }, () => {});
    }
  }

  const controller: PersistenceController = {
    flushWorkspace,
    flushConversations,
    flushSettings,
    flushAll,
    saveConversationNow,
    waitForConversation: id => conversationChains.get(id) ?? Promise.resolve(),
    dispose: () => {
      if (disposed) return;
      disposed = true;
      if (workspaceTimer) clearTimeout(workspaceTimer);
      if (conversationTimer) clearTimeout(conversationTimer);
      for (const timer of streamSaveTimers.values()) clearTimeout(timer);
      streamSaveTimers.clear();
      lastStreamSaveAt.clear();
      for (const timer of failureTimers.values()) clearTimeout(timer);
      failureTimers.clear();
      for (const fn of cleanups.splice(0)) fn();
      controllers.delete(store);
      controllersByBackend.delete(backend);
    },
  };
  controllers.set(store, controller);
  controllersByBackend.set(backend, controller);
  return controller;
}

export function persistenceFor(store: AppStore): PersistenceController | null {
  return controllers.get(store) ?? null;
}

/**
 * Stops every pending autosave/unload flush without writing anything. Used right after a backup
 * restore so restarting the app cannot overwrite the restored data with the old in-memory state.
 */
export function freezePersistence(store: AppStore): void {
  controllers.get(store)?.dispose();
  const backend = store.backend;
  backend.persistSettings = undefined;
  backend.saveConversation = undefined;
  backend.persistWorkspace = undefined;
  backend.closeTab = undefined;
  backend.deleteConversation = undefined;
}

/** Flush pending workspace/settings/conversation saves (used by send and close hooks). */
export function flushPersistence(store: AppStore, force = false): Promise<void> {
  const controller = controllers.get(store);
  return controller ? controller.flushAll(force) : Promise.resolve();
}

/** Wait for any queued conversation save chain to settle (used before deleting a file). */
export function waitForBackendConversationSave(backend: StoreBackend, conversationId: string): Promise<void> {
  const controller = controllersByBackend.get(backend);
  return controller ? controller.waitForConversation(conversationId) : Promise.resolve();
}

/** Save one conversation immediately when persistence is attached, else through the backend. */
export function persistConversation(store: AppStore, conversationId: string): Promise<void> {
  const controller = controllers.get(store);
  if (controller) return controller.saveConversationNow(conversationId);
  const save = store.backend.saveConversation;
  const conversation = store.getState().conversationOf(conversationId);
  if (!conversation || !save) return Promise.resolve();
  return Promise.resolve().then(() => save(conversation)).then(() => undefined, e => { console.warn('conversation not saved', e); });
}
