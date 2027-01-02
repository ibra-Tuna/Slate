import { waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { OllamaStreamChunk, VoiceEvent } from '../shared/bindings';
import { createAppStore } from '../store/createAppStore';
import { activeConversationId, messagesOf } from '../store/slices/chat';
import { emitToChannel, mockBackend } from '../test/ipc';
import { interruptVoice, openVoiceStage, resetVoiceRuntime } from './voiceRuntime';
import { moveVoiceHere, openVoiceStage as openVoiceStageAction, resumeVoice, toggleDictation } from './voiceActions';
import { useVoiceStore } from './voiceStore';

const DONE: OllamaStreamChunk = { type: 'done', data: { promptEvalCount: 1, evalCount: 1, totalDurationNs: 1, evalDurationNs: 1 } };

function voiceEmitter(channel: unknown) {
  const id = (channel as { id?: number } | null)?.id;
  const internals = (window as unknown as { __TAURI_INTERNALS__: { runCallback: (id: number, data: unknown) => void } }).__TAURI_INTERNALS__;
  let index = 0;
  return (events: VoiceEvent[]) => {
    for (const message of events) {
      if (typeof id === 'number') internals.runCallback(id, { index: index++, message });
    }
  };
}
const emitters = new WeakMap<object, (events: VoiceEvent[]) => void>();
const emitVoice = (channel: unknown, events: VoiceEvent[]) => {
  const key = channel as object;
  let send = emitters.get(key);
  if (!send) {
    send = voiceEmitter(channel);
    emitters.set(key, send);
  }
  send(events);
};

function setup(handlers: Parameters<typeof mockBackend>[0] = {}) {
  let channel: unknown = null;
  const requests: Array<{ tabId: string; conversationId: string }> = [];
  const channels: Array<{ tabId: string; channel: unknown }> = [];
  const customStream = handlers.stream_chat;
  const calls = mockBackend({
    voice_start: args => { channel = args.channel; return 'voice-1'; },
    voice_stop: () => null,
    voice_cancel: () => null,
    voice_set_mode: () => null,
    voice_speak: () => null,
    voice_set_gain: () => null,
    abort_stream: () => null,
    ...handlers,
    stream_chat: args => {
      const req = args.request as { tabId: string; conversationId: string };
      requests.push(req);
      channels.push({ tabId: req.tabId, channel: args.channel });
      if (customStream) return customStream(args);
      // Default: reply immediately.
      emitToChannel(args.channel, [{ type: 'textDelta', data: 'Hello from Slate' }, DONE]);
      return null;
    },
  });
  const store = createAppStore();
  const tabA = store.getState().addTab({ title: 'A' });
  const tabB = store.getState().addTab({ title: 'B' });
  store.getState().setActiveTab(tabA);
  store.getState().setModels([{ name: 'qwen3:4b', modifiedAt: '', sizeBytes: 1, details: { families: [] } }]);
  return { calls, store, tabA, tabB, channel: () => channel, requests, channels };
}

beforeEach(() => { resetVoiceRuntime(); });
afterEach(() => { resetVoiceRuntime(); });

describe('voice session ownership', () => {
  it('keeps transcripts and speech with the owning tab/conversation across tab switches', async () => {
    const { calls, store, tabA, tabB, channel, requests } = setup();
    openVoiceStage(store);
    await waitFor(() => expect(useVoiceStore.getState().sessionId).toBe('voice-1'));
    expect(useVoiceStore.getState().ownerTabId).toBe(tabA);

    emitVoice(channel(), [{ type: 'transcriptFinal', data: 'first request' }]);
    await waitFor(() => expect(requests).toHaveLength(1));
    expect(requests[0]!.tabId).toBe(tabA);
    const convA = activeConversationId(store.getState(), tabA)!;
    await waitFor(() => expect(messagesOf(store.getState(), convA)).toHaveLength(2));
    await waitFor(() => expect(calls.some(c => c.cmd === 'voice_speak')).toBe(true));
    // Simulate the backend finishing playback (talking -> listening) before the next turn.
    emitVoice(channel(), [{ type: 'state', data: 'talking' }, { type: 'state', data: 'listening' }]);
    expect(messagesOf(store.getState(), activeConversationId(store.getState(), tabB))).toHaveLength(0);

    // Switch to tab B and speak again: it must still go to tab A's conversation.
    store.getState().setActiveTab(tabB);
    emitVoice(channel(), [{ type: 'transcriptFinal', data: 'second request' }]);
    await waitFor(() => expect(requests).toHaveLength(2));
    expect(requests[1]!.tabId).toBe(tabA);
    expect(requests[1]!.conversationId).toBe(convA);
    await waitFor(() => expect(messagesOf(store.getState(), convA)).toHaveLength(4));
    expect(useVoiceStore.getState().ownerConversationId).toBe(convA);
    expect(messagesOf(store.getState(), activeConversationId(store.getState(), tabB) ?? '')).toHaveLength(0);
  });

  it('never auto-speaks replies from another tab or conversation', async () => {
    const { calls, store, tabA, tabB, channel, channels } = setup();
    openVoiceStage(store);
    await waitFor(() => expect(useVoiceStore.getState().sessionId).toBe('voice-1'));
    emitVoice(channel(), [{ type: 'transcriptFinal', data: 'owner hello' }]);
    await waitFor(() => expect(channels.length).toBe(1));
    const convA = activeConversationId(store.getState(), tabA)!;
    await waitFor(() => expect(messagesOf(store.getState(), convA)).toHaveLength(2));
    const speaksAfterOwner = calls.filter(c => c.cmd === 'voice_speak').length;
    expect(speaksAfterOwner).toBe(1);

    // A typed run in tab B finishes while voice is live in tab A: no speech, no lastReply change.
    store.getState().setActiveTab(tabB);
    const before = useVoiceStore.getState().lastReply;
    store.getState().setDraft(tabB, 'typed in B');
    const { chatControllerFor } = await import('../chat/chatController');
    const replyTabB = chatControllerFor(store).send(tabB, { text: 'typed in B' });
    expect(replyTabB).toBe('sent');
    const entry = channels.find(c => c.tabId === tabB)!;
    emitToChannel(entry.channel, [{ type: 'textDelta', data: 'B reply' }, DONE]);
    await waitFor(() => expect(messagesOf(store.getState(), activeConversationId(store.getState(), tabB) ?? '')).toHaveLength(2));
    expect(calls.filter(c => c.cmd === 'voice_speak')).toHaveLength(1);
    expect(useVoiceStore.getState().lastReply).toBe(before);
  });

  it('interrupts the owner conversation, not an unrelated run in the active tab', async () => {
    const { calls, store, tabA, tabB, channel, channels } = setup({
      stream_chat: () => new Promise<null>(() => { /* held open until stopped */ }),
    });
    openVoiceStage(store);
    await waitFor(() => expect(useVoiceStore.getState().sessionId).toBe('voice-1'));
    emitVoice(channel(), [{ type: 'transcriptFinal', data: 'owner question' }]);
    await waitFor(() => expect(channels.some(c => c.tabId === tabA)).toBe(true));

    // Switch to tab B and start an unrelated typed run there.
    store.getState().setActiveTab(tabB);
    const { chatControllerFor } = await import('../chat/chatController');
    chatControllerFor(store).send(tabB, { text: 'unrelated B work' });
    await waitFor(() => expect(channels.some(c => c.tabId === tabB)).toBe(true));
    calls.length = 0;

    await interruptVoice(store);
    expect(calls.some(c => c.cmd === 'voice_cancel' && c.args.sessionId === 'voice-1')).toBe(true);
    expect(calls.some(c => c.cmd === 'abort_stream' && c.args.tabId === tabA)).toBe(true);
    expect(calls.some(c => c.cmd === 'abort_stream' && c.args.tabId === tabB)).toBe(false);
    // The unrelated tab keeps its stream; the owner's reply is stopped.
    const convA = activeConversationId(store.getState(), tabA)!;
    await waitFor(() => expect(messagesOf(store.getState(), convA)[1]?.status).toBe('stopped'));
    expect(store.getState().streams[tabB]?.status).toBe('streaming');
  });

  it('suppresses auto-speak when the reader switched away from the owner conversation', async () => {
    const { calls, store, tabA, channel, channels } = setup({
      stream_chat: () => new Promise<null>(() => { /* held open */ }),
    });
    openVoiceStage(store);
    await waitFor(() => expect(useVoiceStore.getState().sessionId).toBe('voice-1'));
    emitVoice(channel(), [{ type: 'transcriptFinal', data: 'question in chat one' }]);
    await waitFor(() => expect(channels).toHaveLength(1));
    const conv1 = activeConversationId(store.getState(), tabA)!;

    // Switch to a new conversation in the same tab while the reply is still streaming.
    store.getState().newConversation(tabA);
    expect(activeConversationId(store.getState(), tabA)).not.toBe(conv1);
    emitToChannel(channels[0]!.channel, [{ type: 'textDelta', data: 'Old reply for chat one' }, DONE]);
    await waitFor(() => expect(messagesOf(store.getState(), conv1)[1]?.status).toBe('complete'));
    expect(calls.some(c => c.cmd === 'voice_speak')).toBe(false);
    expect(useVoiceStore.getState().lastReply).toBe('');
  });

  it('ends the session with an explanation when the owner tab or conversation closes', async () => {
    const { calls, store, tabA, tabB, channel } = setup();
    openVoiceStage(store);
    await waitFor(() => expect(useVoiceStore.getState().sessionId).toBe('voice-1'));
    store.getState().closeTab(tabA);
    await waitFor(() => expect(useVoiceStore.getState().open).toBe(false));
    expect(calls.some(c => c.cmd === 'voice_stop' && c.args.sessionId === 'voice-1')).toBe(true);
    expect(store.getState().toasts.some(t => t.message.includes('Voice ended because its chat tab was closed'))).toBe(true);
    expect(store.getState().activeTabId).toBe(tabB);

    // Conversation deletion while voice is bound to it ends the session too.
    resetVoiceRuntime();
    calls.length = 0;
    openVoiceStage(store);
    await waitFor(() => expect(useVoiceStore.getState().sessionId).toBe('voice-1'));
    emitVoice(channel(), [{ type: 'transcriptFinal', data: 'bind to this chat' }]);
    await waitFor(() => expect(useVoiceStore.getState().ownerConversationId).not.toBeNull());
    const convId = useVoiceStore.getState().ownerConversationId!;
    await store.getState().deleteConversation(convId);
    await waitFor(() => expect(useVoiceStore.getState().open).toBe(false));
    expect(store.getState().toasts.some(t => t.message.includes('Voice ended because its conversation was closed'))).toBe(true);
  });

  it('moves voice ownership explicitly to the current chat', async () => {
    const { store, tabA, tabB, channel, requests } = setup();
    openVoiceStage(store);
    await waitFor(() => expect(useVoiceStore.getState().sessionId).toBe('voice-1'));
    emitVoice(channel(), [{ type: 'transcriptFinal', data: 'in A' }]);
    await waitFor(() => expect(requests).toHaveLength(1));
    const convA = activeConversationId(store.getState(), tabA)!;

    store.getState().setActiveTab(tabB);
    moveVoiceHere(store);
    await waitFor(() => expect(useVoiceStore.getState().ownerTabId).toBe(tabB));
    emitVoice(channel(), [{ type: 'transcriptFinal', data: 'in B' }]);
    await waitFor(() => expect(requests).toHaveLength(2));
    expect(requests[1]!.tabId).toBe(tabB);
    expect(requests[1]!.conversationId).not.toBe(convA);
    expect(messagesOf(store.getState(), activeConversationId(store.getState(), tabB) ?? '')).toHaveLength(2);
  });

  it('auto-speaks a regenerated reply for the same message id', async () => {
    const { calls, store, tabA, channel } = setup();
    openVoiceStage(store);
    await waitFor(() => expect(useVoiceStore.getState().sessionId).toBe('voice-1'));
    emitVoice(channel(), [{ type: 'transcriptFinal', data: 'first question' }]);
    await waitFor(() => expect(calls.filter(c => c.cmd === 'voice_speak')).toHaveLength(1));
    emitVoice(channel(), [{ type: 'state', data: 'talking' }, { type: 'state', data: 'listening' }]);
    const convA = activeConversationId(store.getState(), tabA)!;
    const reply = messagesOf(store.getState(), convA).find(m => m.role === 'assistant')!;
    const { chatControllerFor } = await import('../chat/chatController');
    await chatControllerFor(store).regenerate(tabA, reply.id);
    await waitFor(() => expect(calls.filter(c => c.cmd === 'voice_speak')).toHaveLength(2));
    expect(messagesOf(store.getState(), convA).filter(m => m.role === 'assistant')).toHaveLength(1);
  });

  it('opening voice mode from Settings never silently retargets a live session owner', async () => {
    const { store, tabA, tabB, channel } = setup();
    openVoiceStage(store);
    await waitFor(() => expect(useVoiceStore.getState().sessionId).toBe('voice-1'));
    emitVoice(channel(), [{ type: 'transcriptFinal', data: 'bind owner A' }]);
    await waitFor(() => expect(useVoiceStore.getState().ownerConversationId).not.toBeNull());
    const convA = useVoiceStore.getState().ownerConversationId;
    store.getState().setActiveTab(tabB);
    openVoiceStageAction(store);
    await waitFor(() => expect(useVoiceStore.getState().open).toBe(true));
    expect(useVoiceStore.getState().ownerTabId).toBe(tabA);
    expect(useVoiceStore.getState().ownerConversationId).toBe(convA);
  });

  it('Ctrl+M / Use voice from another tab returns to the owner before resuming the mic', async () => {
    const { calls, store, tabA, tabB, channel } = setup({ voice_set_mode: () => null });
    openVoiceStage(store);
    await waitFor(() => expect(useVoiceStore.getState().sessionId).toBe('voice-1'));
    store.getState().updateSettings({ voice: { pushToTalk: false } });
    // Type instead (mutes) while on A, then switch to B.
    useVoiceStore.setState({ typing: true, muted: true, backendState: 'idle' });
    store.getState().setActiveTab(tabB);
    calls.length = 0;
    resumeVoice(store);
    await waitFor(() => expect(store.getState().activeTabId).toBe(tabA));
    await waitFor(() => expect(calls.some(c => c.cmd === 'voice_set_mode' && c.args.mode === 'handsFree')).toBe(true));
    expect(useVoiceStore.getState().typing).toBe(false);
    expect(useVoiceStore.getState().muted).toBe(false);
    void channel;
  });

  it('a suppressed reply can be spoken again after Regenerate', async () => {
    let streamCalls = 0;
    const { calls, store, tabA, channel, channels } = setup({
      stream_chat: args => {
        streamCalls += 1;
        if (streamCalls === 1) return new Promise<null>(() => { /* held open */ });
        emitToChannel(args.channel, [{ type: 'textDelta', data: 'regenerated answer' }, DONE]);
        return null;
      },
    });
    openVoiceStage(store);
    await waitFor(() => expect(useVoiceStore.getState().sessionId).toBe('voice-1'));
    emitVoice(channel(), [{ type: 'transcriptFinal', data: 'first question' }]);
    await waitFor(() => expect(channels).toHaveLength(1));
    const convA = activeConversationId(store.getState(), tabA)!;
    emitVoice(channel(), [{ type: 'bargeIn' } as unknown as VoiceEvent]);
    await waitFor(() => expect(store.getState().streams[tabA]?.status ?? 'idle').not.toBe('streaming'));
    const reply = messagesOf(store.getState(), convA).find(m => m.role === 'assistant')!;
    const { chatControllerFor } = await import('../chat/chatController');
    await chatControllerFor(store).regenerate(tabA, reply.id);
    await waitFor(() => expect(calls.filter(c => c.cmd === 'voice_speak')).toHaveLength(1));
    expect(messagesOf(store.getState(), convA).filter(m => m.role === 'assistant')).toHaveLength(1);
  });

  it('keeps the voice owner conversation hydrated when other tabs cycle threads', async () => {
    const { store, tabB, channel } = setup();
    store.getState().updateSettings({ memoryProfile: 'low' });
    openVoiceStage(store);
    await waitFor(() => expect(useVoiceStore.getState().sessionId).toBe('voice-1'));
    emitVoice(channel(), [{ type: 'transcriptFinal', data: 'owner prompt' }]);
    await waitFor(() => expect(useVoiceStore.getState().ownerConversationId).not.toBeNull());
    const convA = useVoiceStore.getState().ownerConversationId!;
    // Age every conversation past the 10 s recent-write grace, then cycle threads in tab B.
    const old = new Date(Date.now() - 60_000).toISOString();
    store.setState(s => ({
      convMeta: Object.fromEntries(Object.entries(s.convMeta).map(([id, meta]) => [id, { ...meta, updatedAt: old }])),
    }));
    store.getState().setActiveTab(tabB);
    for (let i = 0; i < 5; i += 1) {
      store.getState().ensureConversation(tabB);
      store.getState().newConversation(tabB);
    }
    expect(store.getState().messages[convA]).toBeDefined();
    expect(store.getState().convMeta[convA]).toBeDefined();
  });

  it('keeps dictation bound when a tab is replaced (folder repair/relocate)', async () => {
    const { store, tabA, channel } = setup();
    toggleDictation(store);
    await waitFor(() => expect(useVoiceStore.getState().sessionId).toBe('voice-1'));
    const prev = store.getState().tabs.find(t => t.id === tabA)!;
    store.getState().replaceTab(tabA, { ...prev, id: 'tab-relocated', workspaceRoot: 'C:\\relocated' });
    await waitFor(() => expect(useVoiceStore.getState().ownerTabId).toBe('tab-relocated'));
    emitVoice(channel(), [{ type: 'transcriptFinal', data: 'still dictating' }]);
    expect(store.getState().composers['tab-relocated']?.draft).toBe('still dictating');
    expect(useVoiceStore.getState().dictating).toBe(true);
  });

  it('ignores delayed speech chunks after an interrupt and guards the TTS synthesis window', async () => {
    const { calls, store, channel } = setup();
    openVoiceStage(store);
    await waitFor(() => expect(useVoiceStore.getState().sessionId).toBe('voice-1'));
    // Speaking starts on voice_speak, before the first audio chunk: a transcript in that
    // window is Slate's own speech/echo and must be ignored.
    emitVoice(channel(), [{ type: 'transcriptFinal', data: 'trigger a reply' }]);
    await waitFor(() => expect(calls.some(c => c.cmd === 'voice_speak')).toBe(true));
    const requestsBefore = calls.filter(c => c.cmd === 'stream_chat').length;
    emitVoice(channel(), [{ type: 'transcriptFinal', data: 'own reply echo' }]);
    expect(calls.filter(c => c.cmd === 'stream_chat')).toHaveLength(requestsBefore);

    const pcm = new Int16Array(480).fill(4000);
    const b64 = btoa(String.fromCharCode(...new Uint8Array(pcm.buffer)));
    emitVoice(channel(), [{ type: 'speechAudioChunk', data: { seq: 0, pcmBase64: b64, sampleRate: 24000, channels: 1, isLast: false } }]);
    expect(useVoiceStore.getState().playbackActive).toBe(true);
    await interruptVoice(store);
    expect(useVoiceStore.getState().playbackActive).toBe(false);
    // A late chunk from the interrupted utterance must not resurrect the talking visual.
    emitVoice(channel(), [{ type: 'speechAudioChunk', data: { seq: 1, pcmBase64: b64, sampleRate: 24000, channels: 1, isLast: true } }]);
    expect(useVoiceStore.getState().playbackActive).toBe(false);
  });
});
