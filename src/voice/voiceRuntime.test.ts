import { act, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { AudioChunk, VoiceEvent } from '../shared/bindings';
import { createAppStore } from '../store/createAppStore';
import { emitToChannel, mockBackend } from '../test/ipc';
import {
  beginPushToTalk, closeVoiceStage, endPushToTalk, interruptVoice, openVoiceStage, resetVoiceRuntime,
  setVoiceMuted,
} from './voiceRuntime';
import { toggleDictation } from './voiceActions';
import { resolveVoiceVisualState, useVoiceStore, voiceLevels } from './voiceStore';

const DONE = { type: 'done', data: { promptEvalCount: 1, evalCount: 1, totalDurationNs: 1, evalDurationNs: 1 } };
const base64Pcm = (samples: Int16Array): string => {
  let binary = '';
  for (const byte of new Uint8Array(samples.buffer)) binary += String.fromCharCode(byte);
  return btoa(binary);
};

/** Channel mock that keeps Tauri's monotonic message index across multiple emissions. */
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

function setup(handlers: Parameters<typeof mockBackend>[0] = {}) {
  let channel: unknown = null;
  const calls = mockBackend({
    voice_start: args => { channel = args.channel; return 'voice-1'; },
    voice_stop: () => null,
    voice_cancel: () => null,
    voice_set_mode: () => null,
    voice_speak: () => null,
    voice_set_gain: () => null,
    ...handlers,
  });
  const store = createAppStore();
  store.getState().addTab({ title: 'T' });
  store.getState().setModels([{ name: 'slate-chat', modifiedAt: '', sizeBytes: 1, details: { families: [] } }]);
  return { calls, store, channel: () => channel };
}

const emitters = new WeakMap<object, (events: VoiceEvent[]) => void>();
const emit = (channel: unknown, events: VoiceEvent[]) => {
  const key = channel as object;
  let send = emitters.get(key);
  if (!send) {
    send = voiceEmitter(channel);
    emitters.set(key, send);
  }
  send(events);
};

beforeEach(() => {
  resetVoiceRuntime();
});

afterEach(() => {
  resetVoiceRuntime();
});

describe('voice runtime', () => {
  it('starts with persisted VoicePrefs, streams levels, and stops cleanly', async () => {
    const { calls, store, channel } = setup();
    store.getState().updateSettings({
      voice: { sttModel: 'parakeet-ultra', micGain: 1.5, vadSensitivity: 0.7, voiceId: 'chatterbox-nano-v2', inputDeviceId: 'mic-1' },
    });
    openVoiceStage(store);
    await waitFor(() => expect(useVoiceStore.getState().sessionId).toBe('voice-1'));
    expect(useVoiceStore.getState().open).toBe(true);

    const start = calls.find(c => c.cmd === 'voice_start')!;
    expect(start.args.request).toEqual({
      sttEngine: 'parakeet', sttModel: 'parakeet-ultra', ttsEngine: 'chatterbox', voiceId: 'chatterbox-nano-v2',
      inputDeviceId: 'mic-1', outputDeviceId: null, micGain: 1.5, vadEnabled: true, vadSensitivity: 0.7,
      autoSpeak: true,
    });

    const levels = Array.from({ length: 24 }, (_, i) => (i === 0 ? 0.8 : 0.2));
    emit(channel(), [{ type: 'state', data: 'listening' }, { type: 'audioLevel', data: levels }]);
    expect(useVoiceStore.getState().backendState).toBe('listening');
    expect(voiceLevels.mic[0]).toBeCloseTo(0.8, 5);
    expect(
      resolveVoiceVisualState({ ...useVoiceStore.getState(), chatBusy: false }),
    ).toBe('listening');

    emit(channel(), [{ type: 'state', data: 'thinking' }, { type: 'transcriptionDelta', data: 'hel' }]);
    expect(useVoiceStore.getState().backendState).toBe('thinking');
    expect(useVoiceStore.getState().partial).toBe('hel');
    expect(
      resolveVoiceVisualState({ ...useVoiceStore.getState(), chatBusy: false }),
    ).toBe('thinking');

    emit(channel(), [{ type: 'error', data: { kind: 'Config', message: 'bad parakeet model', fatal: true } }]);
    expect(useVoiceStore.getState().error).toBe('bad parakeet model');

    closeVoiceStage(store);
    await waitFor(() => expect(calls.some(c => c.cmd === 'voice_stop' && c.args.sessionId === 'voice-1')).toBe(true));
    expect(useVoiceStore.getState().open).toBe(false);
    expect(useVoiceStore.getState().sessionId).toBeNull();
    expect(useVoiceStore.getState().status).toBe('closed');
  });

  it('drives talking visuals from playback chunks and decays when playback ends', async () => {
    const { store, channel } = setup();
    openVoiceStage(store);
    await waitFor(() => expect(useVoiceStore.getState().sessionId).toBe('voice-1'));
    const pcm = new Int16Array(480);
    for (let i = 0; i < pcm.length; i += 1) pcm[i] = Math.round(Math.sin((i / 24000) * Math.PI * 2 * 220) * 9000);
    const chunk: AudioChunk = { seq: 0, pcmBase64: base64Pcm(pcm), sampleRate: 24000, channels: 1, isLast: true };
    emit(channel(), [{ type: 'state', data: 'talking' }, { type: 'speechAudioChunk', data: chunk }]);
    expect(useVoiceStore.getState().playbackActive).toBe(true);
    expect(Array.from(voiceLevels.playback).some(v => v > 0.1)).toBe(true);
    expect(
      resolveVoiceVisualState({ ...useVoiceStore.getState(), chatBusy: false }),
    ).toBe('talking');
    await waitFor(() => expect(useVoiceStore.getState().playbackActive).toBe(false), { timeout: 1000 });
  });

  it('sends finalized transcripts to the chat and auto-speaks the completed reply', async () => {
    const { calls, store, channel } = setup({
      stream_chat: args => {
        emitToChannel(args.channel, [{ type: 'textDelta', data: 'Hello from Slate' }, DONE]);
        return null;
      },
    });
    openVoiceStage(store);
    await waitFor(() => expect(useVoiceStore.getState().sessionId).toBe('voice-1'));
    emit(channel(), [{ type: 'transcriptFinal', data: 'hello there' }]);
    await waitFor(() => expect(calls.some(c => c.cmd === 'stream_chat')).toBe(true));
    await waitFor(() => expect(calls.some(c => c.cmd === 'voice_speak')).toBe(true));
    const speak = calls.find(c => c.cmd === 'voice_speak')!;
    expect(speak.args.sessionId).toBe('voice-1');
    expect(speak.args.text).toBe('Hello from Slate');
    expect(speak.args.voiceId).toBeNull();
    expect(useVoiceStore.getState().lastTranscript).toBe('hello there');
    expect(useVoiceStore.getState().lastReply).toBe('Hello from Slate');
  });

  it('auto-speaks only clean spoken text (no markdown, code blocks or emojis)', async () => {
    const { calls, store, channel } = setup({
      stream_chat: args => {
        emitToChannel(args.channel, [{
          type: 'textDelta',
          data: '## Done\n\nFixed **App.tsx** 🎉\n\n```ts\nconst secret = 1;\n```',
        }, DONE]);
        return null;
      },
    });
    openVoiceStage(store);
    await waitFor(() => expect(useVoiceStore.getState().sessionId).toBe('voice-1'));
    emit(channel(), [{ type: 'transcriptFinal', data: 'what changed' }]);
    await waitFor(() => expect(calls.some(c => c.cmd === 'voice_speak')).toBe(true));
    const spoken = String(calls.find(c => c.cmd === 'voice_speak')!.args.text);
    expect(spoken).toContain('Fixed App.tsx');
    expect(spoken).not.toMatch(/[#*`🎉]|const secret/);
    expect(useVoiceStore.getState().lastReply).toBe(spoken);
  });

  it('skips autoSpeak when the preference is off', async () => {
    const { calls, store, channel } = setup({
      stream_chat: args => {
        emitToChannel(args.channel, [{ type: 'textDelta', data: 'Quiet reply' }, DONE]);
        return null;
      },
    });
    store.getState().updateSettings({ voice: { autoSpeak: false } });
    openVoiceStage(store);
    await waitFor(() => expect(useVoiceStore.getState().sessionId).toBe('voice-1'));
    emit(channel(), [{ type: 'transcriptFinal', data: 'say something' }]);
    await waitFor(() => expect(calls.some(c => c.cmd === 'stream_chat')).toBe(true));
    await waitFor(() => expect(store.getState().streams[store.getState().activeTabId!]?.status).toBe('idle'));
    expect(calls.some(c => c.cmd === 'voice_speak')).toBe(false);
  });

  it('mutes, push-to-talks and interrupts through voice_set_mode/voice_cancel', async () => {
    const { calls, store, channel } = setup();
    store.getState().updateSettings({ voice: { pushToTalk: true } });
    openVoiceStage(store);
    await waitFor(() => expect(useVoiceStore.getState().sessionId).toBe('voice-1'));
    await waitFor(() => expect(calls.some(c => c.cmd === 'voice_set_mode' && c.args.mode === 'muted')).toBe(true));
    expect(useVoiceStore.getState().muted).toBe(true);
    expect(useVoiceStore.getState().backendState).toBe('idle');

    await beginPushToTalk();
    expect(calls.some(c => c.cmd === 'voice_set_mode' && c.args.mode === 'pushToTalk')).toBe(true);
    expect(useVoiceStore.getState().muted).toBe(false);
    expect(useVoiceStore.getState().backendState).toBe('listening');

    await endPushToTalk();
    expect(calls.filter(c => c.cmd === 'voice_set_mode' && c.args.mode === 'muted').length).toBeGreaterThanOrEqual(2);
    expect(useVoiceStore.getState().muted).toBe(true);

    await setVoiceMuted(store, false);
    expect(useVoiceStore.getState().muted).toBe(true);
    expect(calls.some(c => c.cmd === 'voice_set_mode' && c.args.mode === 'handsFree')).toBe(false);

    await interruptVoice(store);
    expect(calls.some(c => c.cmd === 'voice_cancel' && c.args.sessionId === 'voice-1')).toBe(true);
    expect(useVoiceStore.getState().playbackActive).toBe(false);
    expect(useVoiceStore.getState().backendState).toBe('idle');
    void channel;
  });

  it('turning push-to-talk on mid-session mutes a live hands-free session', async () => {
    const { calls, store } = setup();
    openVoiceStage(store);
    await waitFor(() => expect(useVoiceStore.getState().sessionId).toBe('voice-1'));
    expect(useVoiceStore.getState().muted).toBe(false);
    act(() => { store.getState().updateSettings({ voice: { pushToTalk: true } }); });
    await waitFor(() => expect(useVoiceStore.getState().muted).toBe(true));
    expect(calls.some(c => c.cmd === 'voice_set_mode' && c.args.mode === 'muted')).toBe(true);
    expect(useVoiceStore.getState().backendState).toBe('idle');
  });

  it('dictation inserts finalized transcripts into the composer and cancel leaves the draft untouched', async () => {
    const { calls, store, channel } = setup();
    const tabId = store.getState().activeTabId!;
    store.getState().setDraft(tabId, 'existing');
    toggleDictation(store);
    await waitFor(() => expect(useVoiceStore.getState().sessionId).toBe('voice-1'));
    expect(useVoiceStore.getState().open).toBe(false);
    expect(useVoiceStore.getState().dictating).toBe(true);
    emit(channel(), [{ type: 'transcriptFinal', data: 'dictated words' }]);
    expect(store.getState().composers[tabId]?.draft).toBe('existing dictated words');
    expect(calls.some(c => c.cmd === 'stream_chat' || c.cmd === 'agent_run')).toBe(false);
    toggleDictation(store);
    await waitFor(() => expect(useVoiceStore.getState().dictating).toBe(false));
    expect(useVoiceStore.getState().sessionId).toBeNull();
    // A late transcript after cancel must not touch the draft.
    emit(channel(), [{ type: 'transcriptFinal', data: 'late words' }]);
    expect(store.getState().composers[tabId]?.draft).toBe('existing dictated words');
    await waitFor(() => expect(calls.some(c => c.cmd === 'voice_stop' && c.args.sessionId === 'voice-1')).toBe(true));
  });

  it('stopping dictation flushes the last phrase into the draft before the session ends (CODE-10)', async () => {
    let channel: unknown = null;
    const { calls, store } = setup({
      voice_start: args => { channel = args.channel; return 'voice-1'; },
      voice_stop: () => {
        // Rust emits the flushed transcriptFinal before acknowledging voice_stop(finish).
        emit(channel, [{ type: 'transcriptFinal', data: 'last words' }]);
        return null;
      },
    });
    const tabId = store.getState().activeTabId!;
    toggleDictation(store);
    await waitFor(() => expect(useVoiceStore.getState().sessionId).toBe('voice-1'));
    toggleDictation(store);
    await waitFor(() => expect(useVoiceStore.getState().dictating).toBe(false));
    expect(store.getState().composers[tabId]?.draft).toBe('last words');
    const stop = calls.find(c => c.cmd === 'voice_stop')!;
    expect(stop.args).toMatchObject({ sessionId: 'voice-1', finish: true });
    expect(calls.some(c => c.cmd === 'stream_chat')).toBe(false);
  });

  it('dictation ignores push-to-talk and applies it only when promoted to the voice window (CODE-32)', async () => {
    const { calls, store } = setup();
    toggleDictation(store);
    await waitFor(() => expect(useVoiceStore.getState().sessionId).toBe('voice-1'));
    expect(useVoiceStore.getState().muted).toBe(false);
    expect(useVoiceStore.getState().backendState).toBe('listening');
    // CODE-38: dictation asks for no spoken replies, so starting needs only the STT model.
    expect(calls.find(c => c.cmd === 'voice_start')!.args.request).toMatchObject({ autoSpeak: false });

    // Switching push-to-talk on while dictating does not mute the dictation session.
    act(() => { store.getState().updateSettings({ voice: { pushToTalk: true } }); });
    await new Promise(resolve => setTimeout(resolve, 20));
    expect(useVoiceStore.getState().muted).toBe(false);
    expect(calls.some(c => c.cmd === 'voice_set_mode' && c.args.mode === 'muted')).toBe(false);

    // Promoting the dictation to the full voice window applies push-to-talk then.
    openVoiceStage(store);
    await waitFor(() => expect(calls.some(c => c.cmd === 'voice_set_mode' && c.args.mode === 'muted')).toBe(true));
    await waitFor(() => expect(useVoiceStore.getState().muted).toBe(true));
    expect(useVoiceStore.getState().dictating).toBe(false);
    expect(useVoiceStore.getState().backendState).toBe('idle');
  });

  it('keeps the session live on a non-fatal error and shows the message (CODE-39)', async () => {
    const { calls, store, channel } = setup();
    openVoiceStage(store);
    await waitFor(() => expect(useVoiceStore.getState().sessionId).toBe('voice-1'));
    emit(channel(), [{
      type: 'error', data: { kind: 'Config', message: 'No speech model found', fatal: false },
    } as unknown as VoiceEvent]);
    expect(useVoiceStore.getState().status).toBe('live');
    expect(useVoiceStore.getState().sessionId).toBe('voice-1');
    expect(useVoiceStore.getState().error).toBe('No speech model found');
    expect(calls.some(c => c.cmd === 'voice_stop')).toBe(false);
  });

  it('stores a playback notice without ending the session (CODE-40)', async () => {
    const { calls, store, channel } = setup();
    openVoiceStage(store);
    await waitFor(() => expect(useVoiceStore.getState().sessionId).toBe('voice-1'));
    emit(channel(), [{ type: 'notice', data: 'Replies cannot be played: speaker not found' } as unknown as VoiceEvent]);
    expect(useVoiceStore.getState().notice).toBe('Replies cannot be played: speaker not found');
    expect(useVoiceStore.getState().status).toBe('live');
    expect(useVoiceStore.getState().sessionId).toBe('voice-1');
    expect(calls.some(c => c.cmd === 'voice_stop')).toBe(false);
  });

  it('ignores transcripts that arrive while reply playback is active (CODE-11)', async () => {
    const { calls, store, channel } = setup();
    openVoiceStage(store);
    await waitFor(() => expect(useVoiceStore.getState().sessionId).toBe('voice-1'));
    const pcm = new Int16Array(480).fill(4000);
    const chunk: AudioChunk = { seq: 0, pcmBase64: base64Pcm(pcm), sampleRate: 24000, channels: 1, isLast: true };
    emit(channel(), [{ type: 'speechAudioChunk', data: chunk }, { type: 'transcriptFinal', data: 'its own reply' }]);
    expect(useVoiceStore.getState().playbackActive).toBe(true);
    expect(calls.some(c => c.cmd === 'stream_chat')).toBe(false);
    expect(store.getState().composers[store.getState().activeTabId!]?.draft ?? '').toBe('');
  });

  it('switching from a live voice stage to dictation inserts without sending', async () => {
    const { calls, store, channel } = setup();
    openVoiceStage(store);
    await waitFor(() => expect(useVoiceStore.getState().sessionId).toBe('voice-1'));
    toggleDictation(store);
    await waitFor(() => expect(useVoiceStore.getState().dictating).toBe(true));
    await waitFor(() => expect(useVoiceStore.getState().open).toBe(false));
    await waitFor(() => expect(useVoiceStore.getState().status).toBe('live'));
    expect(calls.some(c => c.cmd === 'voice_stop' && c.args.sessionId === 'voice-1')).toBe(true);
    const tabId = store.getState().activeTabId!;
    emit(channel(), [{ type: 'transcriptFinal', data: 'spoken into draft' }]);
    expect(store.getState().composers[tabId]?.draft).toBe('spoken into draft');
    expect(calls.some(c => c.cmd === 'stream_chat' || c.cmd === 'agent_run')).toBe(false);
  });

  it('dictation inserts into its owner tab after switching tabs', async () => {
    const { store, channel } = setup();
    const tabA = store.getState().activeTabId!;
    toggleDictation(store);
    await waitFor(() => expect(useVoiceStore.getState().sessionId).toBe('voice-1'));
    const tabB = store.getState().addTab({ title: 'B' });
    expect(store.getState().activeTabId).toBe(tabB);
    emit(channel(), [{ type: 'transcriptFinal', data: 'belongs to A' }]);
    expect(store.getState().composers[tabA]?.draft).toBe('belongs to A');
    expect(store.getState().composers[tabB]?.draft ?? '').toBe('');
  });

  it('surfaces start failures with an honest error and stays closed', async () => {
    const { store } = setup({
      voice_start: () => Promise.reject({ kind: 'Config', message: 'no input audio device is available' }),
    });
    openVoiceStage(store);
    await waitFor(() => expect(useVoiceStore.getState().status).toBe('error'));
    expect(useVoiceStore.getState().open).toBe(true);
    expect(useVoiceStore.getState().error).toBe('no input audio device is available');
    expect(useVoiceStore.getState().sessionId).toBeNull();
  });
});
