import { describe, expect, it, vi } from 'vitest';
import type { Channel } from '@tauri-apps/api/core';
import type { AgentEvent, ChatRequest, OllamaStreamChunk, TokenUsage } from '../shared/bindings';
import { createAppStore } from '../store/createAppStore';
import { activeConversationId, messagesOf } from '../store/slices/chat';
import { activeModelOf } from '../store/slices/models';
import { composerOf } from '../store/slices/composer';
import { streamOf } from '../store/slices/stream';
import { createChatController } from './chatController';
import { setPlanModeForTab } from './planMode';
import { setAgentDeps } from '../agent/agentClient';
import { createStreamController } from './streamController';
import { messageText } from './messages';

const usage = (evalCount: number): TokenUsage => ({ promptEvalCount: 10, promptEvalCachedCount: 4, evalCount, totalDurationNs: 2e9, evalDurationNs: 1e9 });

function harness() {
  const store = createAppStore();
  const tabId = store.getState().addTab({ title: 'T' });
  store.getState().setModels([{ name: 'qwen3:4b', modifiedAt: '', sizeBytes: 1, details: { families: [] } }]);
  const frames: (() => void)[] = [];
  const scheduler = { request: (cb: () => void) => frames.push(cb), cancel: () => {} };
  const tick = () => { const f = frames.splice(0); f.forEach(cb => cb()); };
  let channel: { onmessage: (c: OllamaStreamChunk) => void } | null = null;
  let finish!: () => void;
  let fail!: (e: unknown) => void;
  const requests: ChatRequest[] = [];
  const abortStream = vi.fn(async () => null);
  const ctl = createChatController(store, {
    scheduler,
    makeChannel: () => ({ onmessage: () => {} }) as unknown as Channel<OllamaStreamChunk>,
    streamChat: (req, ch) => {
      requests.push(req);
      channel = ch as unknown as { onmessage: (c: OllamaStreamChunk) => void };
      return new Promise((res, rej) => { finish = () => res(null); fail = rej; });
    },
    abortStream,
    queueDelayMs: 0,
  });
  const emit = (...chunks: OllamaStreamChunk[]) => chunks.forEach(c => channel!.onmessage(c));
  const msgs = () => messagesOf(store.getState(), activeConversationId(store.getState(), tabId));
  return { store, tabId, ctl, emit, tick, msgs, requests, abortStream, finish: () => finish(), fail: (e: unknown) => fail(e) };
}

describe('streamController (STREAM-1)', () => {
  it('300 deltas in one frame → exactly one commit', () => {
    const frames: (() => void)[] = [];
    const commit = vi.fn();
    const c = createStreamController(commit, { request: cb => frames.push(cb), cancel: () => {} });
    for (let i = 0; i < 300; i++) c.push({ type: 'textDelta', data: 'x' });
    expect(commit).not.toHaveBeenCalled();
    frames.forEach(f => f());
    expect(commit).toHaveBeenCalledTimes(1);
    expect(commit.mock.calls[0]![0]).toHaveLength(300);
  });

  it('300 deltas through the controller cause one store update', () => {
    const h = harness();
    h.ctl.send(h.tabId, { text: 'hi' });
    const listener = vi.fn();
    const unsub = h.store.subscribe(listener);
    for (let i = 0; i < 300; i++) h.emit({ type: 'textDelta', data: 'w ' });
    h.tick();
    unsub();
    expect(listener).toHaveBeenCalledTimes(1);
    expect(messageText(h.msgs()[1]!)).toHaveLength(599);
  });

  it('Done replaces tokenUsage instead of summing', () => {
    const h = harness();
    h.ctl.send(h.tabId, { text: 'one' });
    h.emit({ type: 'textDelta', data: 'a' }, { type: 'done', data: usage(5) });
    h.ctl.regenerate(h.tabId, h.msgs()[1]!.id);
    h.emit({ type: 'textDelta', data: 'b' }, { type: 'done', data: usage(7) });
    expect(h.msgs()[1]!.tokenUsage!.evalCount).toBe(7);
  });
});

describe('chat controller', () => {
  it('streams thinking then text into one assistant message (VIS-3) and settles', () => {
    const h = harness();
    expect(h.ctl.send(h.tabId, { text: 'Explain' })).toBe('sent');
    expect(h.msgs()).toHaveLength(2);
    expect(streamOf(h.store.getState(), h.tabId).status).toBe('streaming');
    h.emit({ type: 'thinkingDelta', data: 'Let me ' }, { type: 'thinkingDelta', data: 'think.' });
    h.tick();
    const live = h.msgs()[1]!;
    expect(live.blocks).toHaveLength(1);
    expect(live.blocks[0]).toMatchObject({ type: 'thinking', content: 'Let me think.', isComplete: false });
    h.emit({ type: 'textDelta', data: 'Answer' });
    h.tick();
    expect(h.msgs()[1]!.blocks[0]).toMatchObject({ type: 'thinking', isComplete: true });
    expect(h.msgs()).toHaveLength(2);
    h.emit({ type: 'done', data: usage(9) });
    expect(streamOf(h.store.getState(), h.tabId).status).toBe('idle');
    expect(h.msgs()[1]).toMatchObject({ status: 'complete', model: 'qwen3:4b' });
    expect(h.requests[0]!.messages.map(m => m.role)).toEqual(['user']);
    // Default is explicit off so "yo" does not trigger slow model-default thinking.
    expect(h.requests[0]!.think).toBe('off');
  });

  it('adds the compact no-emoji voice guidance only to voice-sourced turns', () => {
    const typed = harness();
    typed.ctl.send(typed.tabId, { text: 'Explain' });
    expect(typed.requests[0]!.messages[0]!.content).toBe('Explain');
    expect(typed.msgs()[0]!.blocks[0]).toMatchObject({ type: 'text', content: 'Explain' });

    const voice = harness();
    voice.ctl.send(voice.tabId, { text: 'What changed?', source: 'voice' });
    const sent = voice.requests[0]!.messages.at(-1)!.content;
    expect(sent).toContain('What changed?');
    expect(sent).toContain('Voice mode:');
    expect(sent).toContain('Never use emojis');
    expect(voice.msgs()[0]!.blocks[0]).toMatchObject({ type: 'text', content: 'What changed?' });
  });

  it('thinking stays safe when a legacy settings file hydrates thinkingSetting: null', () => {
    const h = harness();
    h.store.getState().hydrateSettings({ ...h.store.getState().settings, thinkingSetting: null });
    expect(h.ctl.send(h.tabId, { text: 'yo' })).toBe('sent');
    expect(h.requests[0]!.think).toBe('off');
    h.store.getState().updateSettings({ thinkingSetting: 'default' });
    h.emit({ type: 'done', data: usage(1) });
    h.ctl.send(h.tabId, { text: 'next' });
    expect(h.requests[1]!.think).toBe('default');
  });

  it('STREAM-2: Error(kind) → status error with the error view', () => {
    const h = harness();
    h.ctl.send(h.tabId, { text: 'x' });
    h.emit({ type: 'error', data: { kind: 'ModelNotFound', message: 'model "x" not found' } });
    expect(h.msgs()[1]).toMatchObject({ status: 'error', error: { kind: 'ModelNotFound' } });
    expect(streamOf(h.store.getState(), h.tabId).status).toBe('idle');
  });

  it('STREAM-2: stop → partial reply kept, status stopped, abort_stream called', () => {
    const h = harness();
    h.ctl.send(h.tabId, { text: 'x' });
    h.emit({ type: 'textDelta', data: 'partial' });
    h.tick();
    h.ctl.stop(h.tabId);
    expect(h.abortStream).toHaveBeenCalledWith(h.tabId);
    expect(h.msgs()[1]).toMatchObject({ status: 'stopped' });
    expect(messageText(h.msgs()[1]!)).toBe('partial');
    // Late chunks from the aborted run are ignored.
    h.emit({ type: 'textDelta', data: ' more' });
    h.tick();
    expect(messageText(h.msgs()[1]!)).toBe('partial');
  });

  it('a rejected StreamAborted promise marks the reply stopped', async () => {
    const h = harness();
    h.ctl.send(h.tabId, { text: 'x' });
    h.fail({ kind: 'StreamAborted', message: 'cancelled' });
    await Promise.resolve(); await Promise.resolve();
    expect(h.msgs()[1]!.status).toBe('stopped');
  });

  it('CHAT-8: Enter while streaming queues, the queue sends on Done', async () => {
    vi.useFakeTimers();
    try {
      const h = harness();
      h.ctl.send(h.tabId, { text: 'first' });
      h.store.getState().setDraft(h.tabId, 'follow up');
      expect(h.ctl.send(h.tabId)).toBe('queued');
      expect(h.abortStream).not.toHaveBeenCalled();
      expect(composerOf(h.store.getState(), h.tabId).queued?.text).toBe('follow up');
      expect(composerOf(h.store.getState(), h.tabId).draft).toBe('');
      h.emit({ type: 'done', data: usage(1) });
      vi.runAllTimers();
      expect(h.msgs().filter(m => m.role === 'user').map(messageText)).toEqual(['first', 'follow up']);
      expect(composerOf(h.store.getState(), h.tabId).queued).toBeNull();
    } finally { vi.useRealTimers(); }
  });

  it('non-image file attachments are not sent as image inputs and stay visible on the prompt', () => {
    const h = harness();
    const attachments = [{
      localId: 'local-1', fileName: 'notes.pdf', mimeType: 'application/pdf', sizeBytes: 10,
      kind: 'file' as const, status: 'ready' as const, attachmentId: 'att-file',
    }];
    expect(h.ctl.send(h.tabId, { text: 'summarize', attachments })).toBe('sent');
    expect(h.requests[0]!.messages[0]!.images).toEqual([]);
    expect(h.requests[0]!.messages[0]!.content).toContain('notes.pdf');
    expect(h.msgs()[0]!.blocks.some(b => b.type === 'imageAttachment' && b.mimeType === 'application/pdf')).toBe(true);
    expect(h.msgs()[0]!.attachmentIds).toEqual([]);
  });

  it('CHAT-8: Stop hands the queued message back to the composer', () => {
    const h = harness();
    h.ctl.send(h.tabId, { text: 'first' });
    h.ctl.send(h.tabId, { text: 'later' });
    h.ctl.stop(h.tabId);
    expect(composerOf(h.store.getState(), h.tabId).queued).toBeNull();
    expect(composerOf(h.store.getState(), h.tabId).draft).toBe('later');
  });

  it('CHAT-14: attachments alone can be sent', () => {
    const h = harness();
    const r = h.ctl.send(h.tabId, { text: '', attachments: [{ localId: 'l1', fileName: 'a.png', mimeType: 'image/png', sizeBytes: 3, kind: 'image', status: 'ready' }] });
    expect(r).toBe('sent');
    expect(h.msgs()[0]!.blocks[0]).toMatchObject({ type: 'imageAttachment', fileName: 'a.png' });
    expect(h.ctl.send(h.tabId, { text: '  ', attachments: [] })).toBe('empty');
  });

  it('starts an agent run for a non-tool chat model when a manual tool role is configured', async () => {
    const h = harness();
    h.store.setState(s => ({ tabs: s.tabs.map(t => (t.id === h.tabId ? { ...t, workspaceRoot: '/ws' } : t)) }));
    h.store.getState().setCapabilities({
      name: 'qwen3:4b', capabilities: ['completion'], thinkingValues: [], thinkingDefault: null,
      maxContextLength: 8192, fitContext: null, parameterSize: null, quantizationLevel: null,
    });
    h.store.getState().updateSettings({
      modelRoles: { mode: 'manual', chat: null, tool: 'slate-tool', router: null, vision: null, embeddings: null },
    });
    const run = vi.fn(async () => 'run-role');
    setAgentDeps({
      makeChannel: () => ({ onmessage: () => {} }) as unknown as Channel<AgentEvent>,
      run, cancel: vi.fn(async () => null),
    });
    try {
      expect(h.ctl.send(h.tabId, { text: 'read a file' })).toBe('sent');
      expect(run).toHaveBeenCalledTimes(1);
      const req = (run.mock.calls[0] as unknown as [{ model: string }])[0];
      expect(req.model).toBe('qwen3:4b');
    } finally {
      setAgentDeps(null);
    }
  });

  it('allows image attachments through a manual vision role', () => {
    const h = harness();
    h.store.getState().setCapabilities({
      name: 'qwen3:4b', capabilities: ['completion'], thinkingValues: [], thinkingDefault: null,
      maxContextLength: 8192, fitContext: null, parameterSize: null, quantizationLevel: null,
    });
    h.store.getState().updateSettings({
      modelRoles: { mode: 'manual', chat: null, tool: null, router: null, vision: 'slate-vision', embeddings: null },
    });
    const r = h.ctl.send(h.tabId, { text: '', attachments: [{ localId: 'l1', fileName: 'a.png', mimeType: 'image/png', sizeBytes: 3, kind: 'image', status: 'ready' }] });
    expect(r).toBe('sent');
    expect(h.requests[0]!.messages.at(-1)!.images).toEqual(['l1']);
  });

  it('CHAT-11: regenerate keeps v1 and adds v2; switching restores each', () => {
    const h = harness();
    h.ctl.send(h.tabId, { text: 'q' });
    h.emit({ type: 'textDelta', data: 'v1' }, { type: 'done', data: usage(1) });
    const id = h.msgs()[1]!.id;
    h.ctl.regenerate(h.tabId, id);
    h.emit({ type: 'textDelta', data: 'v2' }, { type: 'done', data: usage(2) });
    const m = h.msgs()[1]!;
    expect(m.variants).toHaveLength(2);
    expect(m.activeVariant).toBe(1);
    expect(messageText(m)).toBe('v2');
    h.ctl.selectVariant(h.tabId, id, 0);
    expect(messageText(h.msgs()[1]!)).toBe('v1');
    h.ctl.selectVariant(h.tabId, id, 1);
    expect(messageText(h.msgs()[1]!)).toBe('v2');
  });

  it('Try again after an error replaces the failed reply (failed replies are not versions)', () => {
    const h = harness();
    h.ctl.send(h.tabId, { text: 'q' });
    h.emit({ type: 'error', data: { kind: 'OllamaUnavailable', message: 'down' } });
    h.ctl.regenerate(h.tabId, h.msgs()[1]!.id);
    h.emit({ type: 'textDelta', data: 'ok' }, { type: 'done', data: usage(1) });
    expect(h.msgs()[1]!.variants).toEqual([]);
    expect(h.msgs()[1]!.status).toBe('complete');
  });

  it('Continue appends to a stopped reply and sends the partial as history', () => {
    const h = harness();
    h.ctl.send(h.tabId, { text: 'q' });
    h.emit({ type: 'textDelta', data: 'Hello' });
    h.tick();
    h.ctl.stop(h.tabId);
    h.ctl.continueReply(h.tabId, h.msgs()[1]!.id);
    expect(h.requests[1]!.messages.map(m => m.role)).toEqual(['user', 'assistant']);
    h.emit({ type: 'textDelta', data: ' world' }, { type: 'done', data: usage(1) });
    expect(messageText(h.msgs()[1]!)).toBe('Hello world');
    expect(h.msgs()[1]!.status).toBe('complete');
  });

  it('CHAT-12: rewind removes only later turns (undo toast when confirm is off)', async () => {
    const h = harness();
    h.store.getState().updateSettings({ ui: { confirmDestructive: false } });
    for (const t of ['a', 'b']) { h.ctl.send(h.tabId, { text: t }); h.emit({ type: 'done', data: usage(1) }); }
    expect(h.msgs()).toHaveLength(4);
    const ok = await h.ctl.rewind(h.tabId, h.msgs()[1]!.id);
    expect(ok).toBe(true);
    expect(h.msgs().map(messageText)).toEqual(['a', '']);
    const toast = h.store.getState().toasts[0]!;
    expect(toast.action?.label).toBe('Undo');
    toast.action!.run();
    expect(h.msgs()).toHaveLength(4);
  });

  it('CHAT-13: rewind asks first when confirmDestructive is on', async () => {
    const h = harness();
    for (const t of ['a', 'b']) { h.ctl.send(h.tabId, { text: t }); h.emit({ type: 'done', data: usage(1) }); }
    const p = h.ctl.rewind(h.tabId, h.msgs()[1]!.id);
    expect(h.store.getState().confirmRequest?.confirmLabel).toBe('Rewind');
    h.store.getState().settleConfirm(false);
    expect(await p).toBe(false);
    expect(h.msgs()).toHaveLength(4);
  });

  it('edit & resend keeps the old branch as a prompt version', () => {
    const h = harness();
    h.ctl.send(h.tabId, { text: 'old' });
    h.emit({ type: 'textDelta', data: 'r1' }, { type: 'done', data: usage(1) });
    const uid = h.msgs()[0]!.id;
    h.ctl.editAndResend(h.tabId, uid, 'new');
    h.emit({ type: 'textDelta', data: 'r2' }, { type: 'done', data: usage(1) });
    expect(h.msgs().map(messageText)).toEqual(['new', 'r2']);
    h.ctl.selectVariant(h.tabId, uid, 0);
    expect(h.msgs().map(messageText)).toEqual(['old', 'r1']);
  });

  it('the thread title comes from the first prompt and the summary lists it', () => {
    const h = harness();
    h.ctl.send(h.tabId, { text: 'Refactor the design tokens please' });
    const conv = activeConversationId(h.store.getState(), h.tabId)!;
    expect(h.store.getState().convMeta[conv]!.title).toBe('Refactor the design tokens please');
    expect(h.store.getState().conversations[0]).toMatchObject({ id: conv, title: 'Refactor the design tokens please' });
  });

  it('/plan toggles read-only Plan mode without sending a model turn', () => {
    const h = harness();
    h.store.getState().setDraft(h.tabId, '/plan');
    expect(h.ctl.send(h.tabId)).toBe('sent');
    expect(h.store.getState().planModeTabs[h.tabId]).toBe(true);
    expect(composerOf(h.store.getState(), h.tabId).draft).toBe('');
    expect(h.requests).toHaveLength(0);
    h.store.getState().setDraft(h.tabId, '/plan');
    h.ctl.send(h.tabId);
    expect(h.store.getState().planModeTabs[h.tabId]).toBeUndefined();
  });

  it('/compact summarizes older messages without deleting the full history', async () => {
    const { waitFor } = await import('@testing-library/react');
    const { mockBackend } = await import('../test/ipc');
    mockBackend({
      compact_conversation: args => {
        const req = args.request as { model: string; entries: Array<{ messageId: string; content: string }> };
        const cut = Math.max(1, req.entries.length - 2);
        return {
          summary: `Mock summary of ${cut} earlier messages`,
          throughMessageId: req.entries[cut - 1]!.messageId,
          summarizedMessages: cut,
          keptMessages: req.entries.length - cut,
          tokensBefore: 100,
          tokensAfter: 30,
          model: req.model,
          inputBounded: false,
          summaryTruncated: false,
          changed: true,
        };
      },
    });
    const h = harness();
    for (let i = 0; i < 5; i++) {
      h.ctl.send(h.tabId, { text: `turn ${i}` });
      h.emit({ type: 'done', data: usage(1) });
    }
    expect(h.msgs()).toHaveLength(10);
    h.store.getState().setDraft(h.tabId, '/compact');
    expect(h.ctl.send(h.tabId)).toBe('sent');
    await waitFor(() => {
      const cid = activeConversationId(h.store.getState(), h.tabId)!;
      expect(h.store.getState().compactions[cid]).toBeDefined();
    });
    const cid = activeConversationId(h.store.getState(), h.tabId)!;
    // Full history stays in the conversation; only the request view is compacted.
    expect(h.msgs()).toHaveLength(10);
    expect(messageText(h.msgs()[0]!)).toContain('turn 0');
    expect(h.store.getState().compactions[cid]!.summary).toContain('Mock summary');
    expect(h.store.getState().toasts.some(t => t.message.includes('Context compacted'))).toBe(true);
    // The next request carries the summary and only the messages after the cutoff.
    h.ctl.send(h.tabId, { text: 'after compact' });
    const req = h.requests[h.requests.length - 1]!;
    expect(req.compaction?.summary).toContain('Mock summary');
    expect(req.messages.some(m => m.content.includes('turn 0'))).toBe(false);
    expect(req.messages[req.messages.length - 1]!.content).toContain('after compact');
  });

  it('slash commands with trailing text are sent as normal prompts; /init refuses in Plan mode', () => {
    const h = harness();
    expect(h.ctl.send(h.tabId, { text: '/plan refactor the parser' })).toBe('sent');
    expect(h.store.getState().planModeTabs[h.tabId]).toBeUndefined();
    expect(h.requests).toHaveLength(1);
    h.store.getState().setPlanMode(h.tabId, true);
    h.store.getState().setDraft(h.tabId, '/init');
    const before = h.requests.length;
    expect(h.ctl.send(h.tabId)).toBe('sent');
    expect(h.requests).toHaveLength(before);
    expect(h.store.getState().toasts[0]!.message).toContain('Turn off Plan mode');
  });

  it('enabling Plan mode denies pending approvals for the tab', async () => {
    const h = harness();
    const respond = vi.fn(async () => null);
    setAgentDeps({ respond });
    try {
      h.store.getState().addApproval({
        runId: 'r1', callId: 'c1', tabId: h.tabId, conversationId: 'conv', toolName: 'edit_file',
        category: 'edit', argumentsJson: '{}', resolvedTarget: null, argv: null, tainted: false, requestedAt: 1,
      });
      setPlanModeForTab(h.store, h.tabId, true);
      await Promise.resolve();
      expect(h.store.getState().approvals).toHaveLength(0);
      expect(respond).toHaveBeenCalledWith('r1', 'c1', 'deny');
    } finally {
      setAgentDeps(null);
    }
  });

  it('/model switches only this tab and /review opens the Review pane', () => {
    const h = harness();
    h.store.getState().setModels([
      { name: 'qwen3:4b', modifiedAt: '', sizeBytes: 1, details: { families: [] } },
      { name: 'slate-vision', modifiedAt: '', sizeBytes: 1, details: { families: [] } },
    ]);
    h.store.getState().setDraft(h.tabId, '/model slate-vision');
    expect(h.ctl.send(h.tabId)).toBe('sent');
    expect(activeModelOf(h.store.getState())).toBe('slate-vision');
    expect(h.store.getState().settings.defaultModel).toBeNull();
    h.store.getState().setViewportWidth(1440);
    h.store.getState().setDraft(h.tabId, '/review');
    expect(h.ctl.send(h.tabId)).toBe('sent');
    expect(h.store.getState().tabs.find(t => t.id === h.tabId)!.rightDrawerTab).toBe('changes');
    expect(h.store.getState().settings.ui.inspectorOpen).toBe(true);
  });
});
