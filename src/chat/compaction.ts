import {
  commands, type ChatMessage, type CompactionEntry, type ConversationCompaction, type MessageBlock,
} from '../shared/bindings';
import type { AppStore } from '../store/createAppStore';
import { activeConversationId, messagesOf } from '../store/slices/chat';
import { isBusy, streamOf } from '../store/slices/stream';
import { persistConversation } from '../store/persistence';
import { activeModelOf } from '../store/slices/models';
import { parseCloudModel } from '../store/slices/cloud';
import { useVoiceStore } from '../voice/voiceStore';
import { resolveContextCap } from './telemetry';
import { cancelCompaction, compactionRunsOf, compactedMessages, type CompactionRunEntry } from './compactionCore';
export { cancelCompaction, clearCompaction, compactedMessages, compactionContextOf } from './compactionCore';

/**
 * Context compaction manager. When a conversation approaches the model's effective history
 * budget, older messages are summarized into a persisted `ConversationCompaction`; the full
 * message list stays untouched for the user. The request builder sends only the summary plus
 * messages after the cutoff, with the summary wrapped as untrusted reference data.
 */

/** Conservative prefix costs matching Rust `history_budget` (system prompt / tool schemas). */
const PLAIN_PREFIX_TOKENS = 650;
const TOOLS_PREFIX_TOKENS = 2300;
/** Auto-compact when the estimated request history crosses this fraction of the budget. */
const AUTO_COMPACT_RATIO = 0.78;
/** Minimum spacing between auto attempts for an unchanged conversation (avoid repeated calls). */
const AUTO_RETRY_MS = 30_000;

/** Estimated tokens for text without an exact tokenizer (mirrors `estimate_text_tokens`). */
export function estimateTextTokens(text: string): number {
  if (!text) return 0;
  let ascii = 0;
  let other = 0;
  for (const ch of text) {
    if (ch.codePointAt(0)! < 128) ascii += 1;
    else other += 1;
  }
  return Math.max(1, Math.ceil(ascii / 3.4) + other);
}

function clip(text: string, max: number): string {
  return text.length <= max ? text : `${text.slice(0, max)}…`;
}

/** Flattens one visible message into text for summarization (tool calls, results and paths kept). */
function messageParts(blocks: readonly MessageBlock[]): string {
  const parts: string[] = [];
  for (const block of blocks) {
    switch (block.type) {
      case 'text':
        if (block.content.trim()) parts.push(block.content.trim());
        break;
      case 'imageAttachment':
        parts.push(`[attachment: ${block.fileName} (${block.mimeType})]`);
        break;
      case 'toolCall':
        parts.push(`[tool call ${block.name}] ${clip(block.argumentsJson, 500)}`);
        break;
      case 'toolResult':
        parts.push(`[tool result${block.isError ? ' (error)' : ''}] ${clip(block.output, 1400)}`);
        break;
      case 'fileDiff':
        parts.push(`[file changed: ${block.filePath}]`);
        break;
      case 'thinking':
        break;
    }
  }
  return parts.join('\n').trim();
}

/** One entry per non-empty chat message, in order, for the Rust compaction command. */
export function toCompactionEntries(messages: readonly ChatMessage[]): CompactionEntry[] {
  const entries: CompactionEntry[] = [];
  for (const message of messages) {
    const content = messageParts(message.blocks);
    if (!content) continue;
    entries.push({
      messageId: message.id,
      role: message.role === 'user' ? 'user' : 'assistant',
      content,
    });
  }
  return entries;
}

function modelForTab(store: AppStore, tabId: string): string | null {
  const st = store.getState();
  const override = st.tabModels?.[tabId];
  if (override) {
    if (st.models.some(m => m.name === override)) return override;
    if (parseCloudModel(override)) return override;
  }
  return activeModelOf({ ...st, activeTabId: tabId });
}

function effectiveBudget(st: import('../store/types').AppState, tabId: string, model: string): { budget: number; usesTools: boolean } {
  const caps = st.capabilities[model];
  const safety = st.settings.contextSafety;
  const cap = resolveContextCap({
    requested: st.settings.contextLength,
    modelMax: caps?.maxContextLength ?? null,
    fit: st.settings.autoFitContext ? caps?.fitContext ?? null : null,
    reserveTokens: safety?.reserveTokens,
  });
  const tab = st.tabs.find(t => t.id === tabId);
  const usesTools = !!tab?.workspaceRoot && (caps?.capabilities.includes('tools') ?? false);
  const prefix = usesTools ? TOOLS_PREFIX_TOKENS : PLAIN_PREFIX_TOKENS;
  const budget = Math.max(256, Math.floor(cap.effective - prefix - cap.effective / 4));
  return { budget, usesTools };
}

function estimateSentTokens(messages: readonly ChatMessage[], compaction: ConversationCompaction | null): number {
  const { messages: kept, compaction: live } = compactedMessages(messages, compaction);
  const entries = toCompactionEntries(kept);
  const summaryTokens = live ? estimateTextTokens(live.summary) + 80 : 0;
  return summaryTokens + entries.reduce((sum, entry) => sum + estimateTextTokens(entry.content) + 8, 0);
}

/** True when the next request would approach/exceed the effective history budget. */
export function needsAutoCompaction(store: AppStore, tabId: string, conversationId: string): boolean {
  const st = store.getState();
  if (isBusy(streamOf(st, tabId))) return false;
  const model = modelForTab(store, tabId);
  if (!model || parseCloudModel(model)) return false;
  const messages = messagesOf(st, conversationId);
  if (messages.length < 4) return false;
  const existing = st.compactions[conversationId] ?? null;
  if (existing && !messages.some(m => m.id === existing.throughMessageId)) return false;
  const { budget } = effectiveBudget(st, tabId, model);
  const sent = estimateSentTokens(messages, existing);
  if (sent < budget * AUTO_COMPACT_RATIO) return false;
  // Don't loop right after a compaction if nothing changed.
  const lastAuto = autoAttempts.get(conversationId);
  if (lastAuto && lastAuto.count === messages.length && Date.now() - lastAuto.at < AUTO_RETRY_MS) return false;
  return true;
}

type CompactionError = { kind?: unknown; message?: unknown } | string | null;

function errorText(error: CompactionError, fallback: string): string {
  if (typeof error === 'string' && error.trim()) return error.trim();
  if (error && typeof error === 'object' && typeof error.message === 'string' && error.message.trim()) return error.message.trim();
  return fallback;
}

function isAborted(error: CompactionError): boolean {
  if (error && typeof error === 'object') {
    return error.kind === 'StreamAborted' || /cancelled|aborted/i.test(String(error.message ?? ''));
  }
  return typeof error === 'string' && /cancelled|aborted/i.test(error);
}

type RunEntry = CompactionRunEntry;

const autoTimers = new WeakMap<AppStore, Map<string, ReturnType<typeof setTimeout>>>();
const autoAttempts = new Map<string, { at: number; count: number }>();

/** True while a compaction request is running for the tab (UI uses this to show Cancel). */
export function isCompacting(store: AppStore, tabId: string): boolean {
  return compactionRunsOf(store).has(tabId);
}

export interface CompactOptions {
  source: 'auto' | 'manual';
  /** Conversation evaluated when an automatic timer was armed; prevents compacting the wrong chat. */
  conversationId?: string | null;
}

/**
 * Summarizes older messages for `tabId`'s active conversation. Never deletes messages; on
 * success stores the summary and persists the conversation, on failure leaves everything intact.
 */
export function compactConversation(store: AppStore, tabId: string, options: CompactOptions): Promise<boolean> {
  const map = compactionRunsOf(store);
  const existingRun = map.get(tabId);
  if (existingRun && !existingRun.cancelled) return existingRun.promise;
  const st = store.getState();
  const activeId = activeConversationId(st, tabId);
  if (options.conversationId && options.conversationId !== activeId) return Promise.resolve(false);
  const conversationId = options.conversationId ?? activeId;
  const source = options.source;
  if (!conversationId) {
    if (source === 'manual') st.pushToast({ message: 'Nothing to compact yet.', tone: 'neutral' });
    return Promise.resolve(false);
  }
  const messages = messagesOf(st, conversationId);
  const model = modelForTab(store, tabId);
  if (!model) {
    if (source === 'manual') st.pushToast({ message: 'Select a model before compacting context.', tone: 'neutral' });
    return Promise.resolve(false);
  }
  if (parseCloudModel(model)) {
    if (source === 'manual') {
      st.pushToast({
        message: 'Context compaction is available for local models in this build. Cloud models keep their own server-side context handling.',
        tone: 'neutral',
        ms: 7000,
      });
    }
    return Promise.resolve(false);
  }
  if (messages.length < 2) {
    if (source === 'manual') st.pushToast({ message: 'Nothing to compact yet.', tone: 'neutral' });
    return Promise.resolve(false);
  }
  autoAttempts.set(conversationId, { at: Date.now(), count: messages.length });
  const existing = st.compactions[conversationId] && messages.some(m => m.id === st.compactions[conversationId]!.throughMessageId)
    ? st.compactions[conversationId]!
    : null;
  const { usesTools, budget } = effectiveBudget(st, tabId, model);
  const sentBefore = estimateSentTokens(messages, existing);
  // Manual compaction still runs when the thread is only moderately full; auto only near budget.
  if (source === 'auto' && sentBefore < budget * 0.6) return Promise.resolve(false);

  st.setCompactionRun(tabId, { conversationId, source, status: 'running' });
  const entry: RunEntry = { cancelled: false, promise: Promise.resolve(false) };
  map.set(tabId, entry);
  const entries = toCompactionEntries(messages);
  if (entries.length < 2) {
    map.delete(tabId);
    st.setCompactionRun(tabId, null);
    if (source === 'manual') st.pushToast({ message: 'Nothing to compact yet.', tone: 'neutral' });
    return Promise.resolve(false);
  }
  entry.promise = (async () => {
    try {
      const result = await commands.compactConversation({
        tabId,
        conversationId,
        model,
        contextLength: st.settings.contextLength,
        source,
        usesTools,
        existingSummary: existing?.summary ?? null,
        existingThroughMessageId: existing?.throughMessageId ?? null,
        entries,
      });
      if (entry.cancelled || map.get(tabId) !== entry) return false;
      const cur = store.getState();
      if (!cur.convMeta[conversationId] && !cur.conversations.some(c => c.id === conversationId)) return false;
      if (!result.changed) {
        if (source === 'manual') cur.pushToast({ message: 'Nothing new to compact yet.', tone: 'neutral' });
        return false;
      }
      const currentMessages = messagesOf(cur, conversationId);
      if (!currentMessages.some(m => m.id === result.throughMessageId)) {
        cur.pushToast({
          message: 'Compaction finished but the conversation changed meanwhile, so it was not applied. Try again.',
          tone: 'danger',
          ms: 8000,
        });
        return false;
      }
      const record: ConversationCompaction = {
        summary: result.summary,
        throughMessageId: result.throughMessageId,
        summarizedMessages: result.summarizedMessages,
        createdAt: new Date().toISOString(),
        model: result.model,
        source,
      };
      cur.setCompaction(conversationId, record);
      void persistConversation(store, conversationId);
      const shortened = result.inputBounded || result.summaryTruncated;
      cur.pushToast({
        message: `Context compacted: ${result.summarizedMessages} earlier ${result.summarizedMessages === 1 ? 'message' : 'messages'} summarized${shortened ? ' (input or summary was shortened to fit)' : ''}. Full history is kept; inspect the summary from the banner above the chat.`,
        tone: 'neutral',
        ms: 7000,
      });
      return true;
    } catch (error) {
      if (entry.cancelled || map.get(tabId) !== entry) return false;
      if (isAborted(error as CompactionError)) {
        if (source === 'manual') store.getState().pushToast({ message: 'Context compaction cancelled. The conversation is unchanged.', tone: 'neutral' });
        return false;
      }
      const message = errorText(error as CompactionError, 'the summarizer failed');
      store.getState().pushToast({
        message: `Could not compact context: ${message}. Your conversation is unchanged; older turns may still be left out of the model request if it exceeds the context window.`,
        tone: 'danger',
        ms: 9000,
      });
      return false;
    } finally {
      const isCurrentRun = map.get(tabId) === entry;
      if (isCurrentRun) map.delete(tabId);
      if (isCurrentRun && store.getState().compactionRuns[tabId]?.conversationId === conversationId) {
        store.getState().setCompactionRun(tabId, null);
      }
    }
  })();
  return entry.promise;
}

/** Schedules an automatic compaction after a turn settles when the chat is near its budget. */
export function scheduleAutoCompactionNow(store: AppStore, tabId: string, conversationId?: string | null): void {
  let timers = autoTimers.get(store);
  if (!timers) {
    timers = new Map();
    autoTimers.set(store, timers);
  }
  const previous = timers.get(tabId);
  if (previous) clearTimeout(previous);
  const evaluate = () => {
    const st = store.getState();
    const cid = conversationId ?? activeConversationId(st, tabId);
    if (!cid || !messagesOf(st, cid).length || isBusy(streamOf(st, tabId))) return;
    if (compactionRunsOf(store).has(tabId)) return;
    // Never compete with a live voice session on the limited GPU; retry shortly so the turn is
    // compacted once voice mode closes instead of losing the trigger for the whole session.
    const voice = useVoiceStore.getState();
    if (voice.open || voice.dictating || voice.status === 'starting') {
      const retry = setTimeout(() => {
        timers!.delete(tabId);
        evaluate();
      }, 1500);
      timers!.set(tabId, retry);
      return;
    }
    if (!needsAutoCompaction(store, tabId, cid)) return;
    void compactConversation(store, tabId, { source: 'auto', conversationId: cid });
  };
  const timer = setTimeout(() => {
    timers!.delete(tabId);
    evaluate();
  }, 350);
  timers.set(tabId, timer);
}

/** Cancels pending auto timers for one tab (tab closed). */
export function cancelScheduledCompaction(store: AppStore, tabId: string): void {
  const timers = autoTimers.get(store);
  const timer = timers?.get(tabId);
  if (timer) clearTimeout(timer);
  timers?.delete(tabId);
  cancelCompaction(store, tabId);
}
