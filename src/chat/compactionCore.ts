import { commands, type ChatMessage, type ConversationCompaction } from '../shared/bindings';
import type { AppStore } from '../store/createAppStore';
import { persistConversation } from '../store/persistence';

/**
 * Tiny synchronous/core helpers for compaction that stay in the entry bundle. The heavier
 * summarizer orchestration (`compaction.ts`) is loaded on demand when a turn settles near the
 * budget, when `/compact` runs, or when the banner requests an action.
 */

export function compactedMessages(
  messages: readonly ChatMessage[],
  compaction: ConversationCompaction | null | undefined,
): { messages: ChatMessage[]; compaction: ConversationCompaction | null } {
  if (!compaction || !compaction.summary.trim()) return { messages: messages.slice(), compaction: null };
  const idx = messages.findIndex(m => m.id === compaction.throughMessageId);
  if (idx < 0) return { messages: messages.slice(), compaction: null };
  return { messages: messages.slice(idx + 1), compaction };
}

export function compactionContextOf(
  messages: readonly ChatMessage[],
  compaction: ConversationCompaction | null | undefined,
): { summary: string } | null {
  const resolved = compactedMessages(messages, compaction);
  return resolved.compaction ? { summary: resolved.compaction.summary } : null;
}

export interface CompactionRunEntry {
  cancelled: boolean;
  promise: Promise<boolean>;
}

const activeRuns = new WeakMap<AppStore, Map<string, CompactionRunEntry>>();

export function compactionRunsOf(store: AppStore): Map<string, CompactionRunEntry> {
  let map = activeRuns.get(store);
  if (!map) {
    map = new Map();
    activeRuns.set(store, map);
  }
  return map;
}

/** Cancels an in-flight compaction for the tab (user Cancel or a new send taking priority). */
export function cancelCompaction(store: AppStore, tabId: string): void {
  const map = compactionRunsOf(store);
  const entry = map.get(tabId);
  if (!entry) return;
  entry.cancelled = true;
  map.delete(tabId);
  store.getState().setCompactionRun(tabId, null);
  void commands.cancelCompaction(tabId).catch(() => {});
}

/** Loads the summarizer and compacts the tab's active conversation. */
export function runCompaction(store: AppStore, tabId: string, source: 'auto' | 'manual'): Promise<boolean> {
  return import('./compaction')
    .then(module => module.compactConversation(store, tabId, { source }))
    .catch(() => {
      store.getState().pushToast({
        message: 'Could not load the context compactor. Your conversation is unchanged.',
        tone: 'danger',
      });
      return false;
    });
}

/** Defers the auto-compaction worker until it is actually needed. */
export function scheduleAutoCompaction(store: AppStore, tabId: string, conversationId?: string | null): void {
  void import('./compaction')
    .then(module => module.scheduleAutoCompactionNow(store, tabId, conversationId))
    .catch(() => {});
}

export function clearCompaction(store: AppStore, conversationId: string): void {
  store.getState().setCompaction(conversationId, null);
  void persistConversation(store, conversationId);
}
