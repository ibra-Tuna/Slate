import { waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { CompactionResult } from '../shared/bindings';
import { createAppStore } from '../store/createAppStore';
import { messagesOf } from '../store/slices/chat';
import { makeAssistantMessage, makeUserMessage } from './messages';
import {
  cancelCompaction, compactConversation, compactedMessages, compactionContextOf, estimateTextTokens,
  needsAutoCompaction, scheduleAutoCompactionNow, toCompactionEntries,
} from './compaction';
import { mockBackend } from '../test/ipc';
import { useVoiceStore } from '../voice/voiceStore';

function conversationHarness() {
  const store = createAppStore();
  const tabId = store.getState().addTab({ title: 'T' });
  store.getState().setModels([{ name: 'slate-unified', modifiedAt: '', sizeBytes: 1, details: { families: [] } }]);
  store.getState().setCapabilities({
    name: 'slate-unified', capabilities: ['completion', 'tools'], thinkingValues: [],
    thinkingDefault: null, maxContextLength: 32768, fitContext: 8192, parameterSize: null, quantizationLevel: null,
  });
  const conversationId = store.getState().ensureConversation(tabId);
  const messages = [];
  for (let i = 0; i < 6; i += 1) {
    const u = makeUserMessage(`turn ${i} question`);
    const a = makeAssistantMessage('slate-unified');
    a.blocks = [{ type: 'text', id: `b-a-${i}`, content: `turn ${i} answer with a file path src/app${i}.ts` }];
    messages.push(u, a);
  }
  store.getState().setMessages(conversationId, messages);
  return { store, tabId, conversationId, messages };
}

const resultFor = (entries: Array<{ messageId: string }>, over: Partial<CompactionResult> = {}): CompactionResult => {
  const cut = Math.max(1, entries.length - 2);
  return {
    summary: 'Goals: finish the release. Decisions: keep history.',
    throughMessageId: entries[cut - 1]!.messageId,
    summarizedMessages: cut,
    keptMessages: entries.length - cut,
    tokensBefore: 900,
    tokensAfter: 120,
    model: 'slate-unified',
    inputBounded: false,
    summaryTruncated: false,
    changed: true,
    ...over,
  };
};

afterEach(() => { vi.useRealTimers(); });

describe('context compaction helpers', () => {
  it('flattens tool calls, results, file paths and attachments for the summarizer', () => {
    const m = makeAssistantMessage('m');
    m.blocks = [
      { type: 'text', id: 't', content: 'Checking the release files.' },
      { type: 'toolCall', id: 'c', callId: 'k', name: 'read_file', argumentsJson: '{"path":"src/App.tsx"}', status: 'completed', category: 'read', resolvedTarget: null },
      { type: 'toolResult', id: 'r', callId: 'k', output: 'export const App = () => null;', isError: false, truncated: false },
      { type: 'fileDiff', id: 'd', changeId: 'ch1', filePath: 'src/App.tsx', preEditHash: 'h', hunks: [] },
      { type: 'imageAttachment', id: 'i', attachmentId: 'a1', fileName: 'shot.png', mimeType: 'image/png' },
    ];
    const entries = toCompactionEntries([makeUserMessage('fix it'), m]);
    expect(entries).toHaveLength(2);
    expect(entries[0]!.role).toBe('user');
    const content = entries[1]!.content;
    expect(content).toContain('read_file');
    expect(content).toContain('src/App.tsx');
    expect(content).toContain('export const App');
    expect(content).toContain('shot.png');
  });

  it('cuts requests after the compaction cutoff and falls back safely when the cutoff is stale', () => {
    const a = makeUserMessage('a');
    const b = makeAssistantMessage('m');
    const c = makeUserMessage('c');
    const compaction = {
      summary: 'earlier summary', throughMessageId: a.id, summarizedMessages: 1,
      createdAt: '2026-12-01T00:00:00Z', model: 'm', source: 'auto',
    };
    const kept = compactedMessages([a, b, c], compaction);
    expect(kept.messages.map(m => m.id)).toEqual([b.id, c.id]);
    expect(compactionContextOf([a, b, c], compaction)).toEqual({ summary: 'earlier summary' });
    const stale = compactedMessages([b, c], compaction);
    expect(stale.messages).toHaveLength(2);
    expect(stale.compaction).toBeNull();
    expect(compactionContextOf([b, c], compaction)).toBeNull();
  });

  it('estimates tokens conservatively for prose and non-ASCII and flags long chats', () => {
    expect(estimateTextTokens('')).toBe(0);
    expect(estimateTextTokens('hello world')).toBeGreaterThanOrEqual(3);
    expect(estimateTextTokens('你好世界'.repeat(50))).toBeGreaterThanOrEqual(200);

    const { store, tabId, conversationId } = conversationHarness();
    expect(needsAutoCompaction(store, tabId, conversationId)).toBe(false);
    const big = [];
    for (let i = 0; i < 12; i += 1) {
      const u = makeUserMessage(`question ${i} ${'context detail '.repeat(60)}`);
      const a = makeAssistantMessage('slate-unified');
      a.blocks = [{ type: 'text', id: `b${i}`, content: `answer ${i} ${'more details '.repeat(60)}` }];
      big.push(u, a);
    }
    store.getState().setMessages(conversationId, big);
    expect(needsAutoCompaction(store, tabId, conversationId)).toBe(true);
  });
});

describe('compaction execution', () => {
  it('stores a summary while preserving the full message history', async () => {
    const calls = mockBackend({
      compact_conversation: args => resultFor((args.request as { entries: Array<{ messageId: string }> }).entries),
    });
    const { store, tabId, conversationId, messages } = conversationHarness();
    const ok = await compactConversation(store, tabId, { source: 'manual' });
    expect(ok).toBe(true);
    const saved = store.getState().compactions[conversationId]!;
    expect(saved.summary).toContain('Goals: finish the release');
    expect(saved.source).toBe('manual');
    expect(messagesOf(store.getState(), conversationId)).toHaveLength(messages.length);
    expect(store.getState().conversationOf(conversationId)?.compaction?.summary).toContain('Goals');
    expect(calls.some(c => c.cmd === 'compact_conversation')).toBe(true);
    expect(store.getState().toasts.some(t => t.message.includes('Context compacted'))).toBe(true);
    expect(store.getState().compactionRuns[tabId]).toBeUndefined();
  });

  it('cancels an in-flight compaction without applying its result', async () => {
    let resolveRequest!: (result: CompactionResult) => void;
    const calls = mockBackend({
      compact_conversation: args => new Promise<CompactionResult>(resolve => {
        resolveRequest = resolve;
        void args;
      }),
      cancel_compaction: () => null,
    });
    const { store, tabId, conversationId } = conversationHarness();
    const pending = compactConversation(store, tabId, { source: 'manual' });
    await waitFor(() => expect(store.getState().compactionRuns[tabId]?.status).toBe('running'));
    cancelCompaction(store, tabId);
    expect(calls.some(c => c.cmd === 'cancel_compaction' && c.args.tabId === tabId)).toBe(true);
    expect(store.getState().compactionRuns[tabId]).toBeUndefined();
    const entries = toCompactionEntries(messagesOf(store.getState(), conversationId));
    resolveRequest(resultFor(entries));
    expect(await pending).toBe(false);
    expect(store.getState().compactions[conversationId]).toBeUndefined();
  });

  it('keeps the previous state and explains failures', async () => {
    mockBackend({ compact_conversation: () => Promise.reject({ kind: 'Config', message: 'summarizer offline' }) });
    const { store, tabId, conversationId, messages } = conversationHarness();
    const ok = await compactConversation(store, tabId, { source: 'manual' });
    expect(ok).toBe(false);
    expect(store.getState().compactions[conversationId]).toBeUndefined();
    expect(messagesOf(store.getState(), conversationId)).toHaveLength(messages.length);
    const toast = store.getState().toasts.find(t => t.tone === 'danger');
    expect(toast?.message).toContain('Could not compact context');
    expect(toast?.message).toContain('summarizer offline');
    expect(store.getState().compactionRuns[tabId]).toBeUndefined();
  });

  it('drops a compaction whose cutoff message was removed from the history', () => {
    const { store, conversationId, messages } = conversationHarness();
    store.getState().setCompaction(conversationId, {
      summary: 'old', throughMessageId: messages[2]!.id, summarizedMessages: 3,
      createdAt: '2026-12-01T00:00:00Z', model: 'slate-unified', source: 'manual',
    });
    store.getState().setMessages(conversationId, messages.slice(3));
    expect(store.getState().compactions[conversationId]).toBeUndefined();
    expect(store.getState().conversationOf(conversationId)?.compaction).toBeNull();
  });

  it('cancel then restart keeps the newer run visible when the cancelled one settles', async () => {
    const resolvers: Array<(result: CompactionResult) => void> = [];
    mockBackend({
      compact_conversation: args => new Promise<CompactionResult>(resolve => {
        resolvers.push(resolve);
        void args;
      }),
      cancel_compaction: () => null,
    });
    const { store, tabId, conversationId } = conversationHarness();
    const first = compactConversation(store, tabId, { source: 'manual' });
    await waitFor(() => expect(resolvers).toHaveLength(1));
    cancelCompaction(store, tabId);
    const second = compactConversation(store, tabId, { source: 'manual' });
    await waitFor(() => expect(resolvers).toHaveLength(2));
    expect(store.getState().compactionRuns[tabId]?.status).toBe('running');
    const entries = toCompactionEntries(messagesOf(store.getState(), conversationId));
    resolvers[0]!(resultFor(entries));
    expect(await first).toBe(false);
    // The cancelled run's finally must not clear the still-running replacement.
    expect(store.getState().compactionRuns[tabId]?.status).toBe('running');
    resolvers[1]!(resultFor(entries));
    expect(await second).toBe(true);
    expect(store.getState().compactions[conversationId]?.summary).toContain('Goals');
    expect(store.getState().compactionRuns[tabId]).toBeUndefined();
  });

  it('auto compaction never compacts a different conversation after a switch', async () => {
    vi.useFakeTimers();
    const calls = mockBackend({
      compact_conversation: args => resultFor((args.request as { entries: Array<{ messageId: string }> }).entries),
    });
    const { store, tabId, conversationId } = conversationHarness();
    const big = [];
    for (let i = 0; i < 12; i += 1) {
      const u = makeUserMessage(`question ${i} ${'context detail '.repeat(60)}`);
      const a = makeAssistantMessage('slate-unified');
      a.blocks = [{ type: 'text', id: `b${i}`, content: `answer ${i} ${'more details '.repeat(60)}` }];
      big.push(u, a);
    }
    store.getState().setMessages(conversationId, big);
    const other = store.getState().newConversation(tabId);
    scheduleAutoCompactionNow(store, tabId, conversationId);
    await vi.advanceTimersByTimeAsync(400);
    expect(calls.some(c => c.cmd === 'compact_conversation')).toBe(false);
    expect(store.getState().compactions[conversationId]).toBeUndefined();
    expect(store.getState().compactions[other]).toBeUndefined();
  });

  it('defers auto compaction while voice is open, then retries after it closes', async () => {
    vi.useFakeTimers();
    const calls = mockBackend({
      compact_conversation: args => resultFor((args.request as { entries: Array<{ messageId: string }> }).entries),
    });
    const { store, tabId, conversationId } = conversationHarness();
    const big = [];
    for (let i = 0; i < 12; i += 1) {
      const u = makeUserMessage(`question ${i} ${'context detail '.repeat(60)}`);
      const a = makeAssistantMessage('slate-unified');
      a.blocks = [{ type: 'text', id: `b${i}`, content: `answer ${i} ${'more details '.repeat(60)}` }];
      big.push(u, a);
    }
    store.getState().setMessages(conversationId, big);
    useVoiceStore.setState({ open: true, status: 'live', sessionId: 'voice-1' });
    try {
      scheduleAutoCompactionNow(store, tabId, conversationId);
      await vi.advanceTimersByTimeAsync(400);
      expect(calls.some(c => c.cmd === 'compact_conversation')).toBe(false);
      useVoiceStore.setState({ open: false, status: 'closed', sessionId: null });
      await vi.advanceTimersByTimeAsync(1600);
      await Promise.resolve();
      expect(calls.some(c => c.cmd === 'compact_conversation')).toBe(true);
    } finally {
      useVoiceStore.setState({ open: false, status: 'closed', sessionId: null });
    }
  });

  it('refuses cloud models with a clear explanation instead of calling the local summarizer', async () => {
    const calls = mockBackend({});
    const { store, tabId } = conversationHarness();
    store.getState().setTabModel(tabId, 'cloud:openai:gpt-4o-mini');
    const ok = await compactConversation(store, tabId, { source: 'manual' });
    expect(ok).toBe(false);
    expect(calls.some(c => c.cmd === 'compact_conversation')).toBe(false);
    expect(store.getState().toasts.some(t => t.message.includes('local models'))).toBe(true);
  });
});
