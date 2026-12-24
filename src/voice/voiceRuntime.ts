import { Channel } from '@tauri-apps/api/core';
import { chatControllerFor } from '../chat/chatController';
import { messageText } from '../chat/messages';
import { commands, type AudioChunk, type VoiceEvent, type VoiceMode, type VoiceSessionRequest } from '../shared/bindings';
import type { AppStore } from '../store/createAppStore';
import { messagesOf } from '../store/slices/chat';
import { isBusy, streamOf } from '../store/slices/stream';
import type { AppState } from '../store/types';
import { decodePcm16Base64, levelsFromAudioEvent, pcm16Levels } from './audioAnalysis';
import {
  initialVoiceState, normalizeVoiceStageState, resetVoiceLevels, useVoiceStore, voiceLevels,
} from './voiceStore';

/**
 * Voice runtime: owns the single live `voice_start` session, translates `Channel<VoiceEvent>`
 * into stage state + audio buffers, sends finalized transcripts into the chat controller and
 * speaks completed assistant replies when `autoSpeak` is enabled.
 */

let sessionToken = 0;
let activeStore: AppStore | null = null;
let playbackTimer: ReturnType<typeof setTimeout> | null = null;
let playbackUntil = 0;
const spokenIds = new Set<string>();
const attached = new WeakMap<AppStore, { signature: string }>();

const busySignature = (state: AppState): string => Object.entries(state.streams)
  .filter(([, stream]) => isBusy(stream))
  .map(([tabId, stream]) => `${tabId}\u0002${stream.conversationId ?? ''}\u0002${stream.messageId ?? ''}`)
  .sort()
  .join('\u0001');

function clearPlaybackTimer(): void {
  if (playbackTimer) {
    clearTimeout(playbackTimer);
    playbackTimer = null;
  }
  playbackUntil = 0;
}

function messageOf(error: unknown, fallback: string): string {
  if (typeof error === 'string' && error.trim()) return error.trim();
  if (error && typeof error === 'object' && 'message' in error) {
    const message = (error as { message?: unknown }).message;
    if (typeof message === 'string' && message.trim()) return message.trim();
  }
  return fallback;
}

/** Subscribes once per app store so a finished run can trigger `voice_speak`. */
function attachRuntime(store: AppStore): void {
  if (attached.has(store)) return;
  const tracker = { signature: busySignature(store.getState()) };
  attached.set(store, tracker);
  store.subscribe(busySignature, next => {
    const prev = tracker.signature;
    tracker.signature = next;
    if (!prev || prev === next || activeStore !== store) return;
    const stillBusy = new Set(next ? next.split('\u0001') : []);
    for (const entry of prev.split('\u0001')) {
      if (stillBusy.has(entry)) continue;
      const [, conversationId, messageId] = entry.split('\u0002');
      if (conversationId && messageId) speakCompletedReply(store, conversationId, messageId);
    }
  });
  // Turning push-to-talk on mid-session must gate the microphone immediately (Rust only gates
  // `muted`; leaving hands-free running would keep the mic listening until a manual mute).
  store.subscribe(
    state => state.settings.voice.pushToTalk,
    (pushToTalk, prev) => {
      if (activeStore !== store || !pushToTalk || pushToTalk === prev) return;
      const voice = useVoiceStore.getState();
      if (voice.status === 'live' && voice.sessionId && !voice.muted) void setVoiceMuted(store, true);
    },
  );
}

function speakCompletedReply(store: AppStore, conversationId: string, messageId: string): void {
  const voice = useVoiceStore.getState();
  if (!voice.open || !voice.sessionId) return;
  const state = store.getState();
  const reply = messagesOf(state, conversationId).find(message => message.id === messageId);
  if (!reply || reply.role !== 'assistant' || reply.status !== 'complete') return;
  const text = messageText(reply).trim();
  if (!text || spokenIds.has(reply.id)) return;
  // Mark as handled even when autoSpeak is off so an older reply is never read later.
  spokenIds.add(reply.id);
  if (!state.settings.voice.autoSpeak) return;
  const sessionId = voice.sessionId;
  const token = sessionToken;
  useVoiceStore.setState({ lastReply: text });
  void commands.voiceSpeak(sessionId, text, state.settings.voice.voiceId ?? null).catch(error => {
    if (token === sessionToken) {
      useVoiceStore.setState({ error: messageOf(error, 'Could not speak the assistant reply.') });
    }
  });
}

function sendVoiceTranscript(store: AppStore, text: string): void {
  const voice = useVoiceStore.getState();
  let tabId = voice.ownerTabId ?? store.getState().activeTabId;
  if (!tabId) tabId = store.getState().addTab();
  if (!tabId) return;
  if (voice.dictating) {
    // Dictation inserts into the composer draft; it never auto-sends. Cancel leaves the draft alone.
    const st = store.getState();
    const current = st.composers[tabId]?.draft ?? '';
    const next = current.trim().length === 0 ? text : `${current}${/\s$/.test(current) ? '' : ' '}${text}`;
    st.setDraft(tabId, next);
    return;
  }
  chatControllerFor(store).send(tabId, { text, source: 'voice' });
}

function schedulePlaybackEnd(token: number): void {
  if (playbackTimer) clearTimeout(playbackTimer);
  const now = Date.now();
  const remaining = Math.max(0, playbackUntil - now);
  playbackTimer = setTimeout(() => {
    playbackTimer = null;
    if (token !== sessionToken) return;
    if (Date.now() < playbackUntil) {
      schedulePlaybackEnd(token);
      return;
    }
    voiceLevels.playback.fill(0);
    useVoiceStore.setState({ playbackActive: false });
  }, remaining + 80);
}

function handleSpeechChunk(chunk: AudioChunk, token: number): void {
  if (!chunk || typeof chunk.pcmBase64 !== 'string') return;
  const samples = decodePcm16Base64(chunk.pcmBase64);
  voiceLevels.playback.set(pcm16Levels(samples));
  const durationMs = samples.length > 0 && chunk.sampleRate > 0 ? (samples.length / chunk.sampleRate) * 1000 : 0;
  playbackUntil = Math.max(Date.now(), playbackUntil) + durationMs;
  if (!useVoiceStore.getState().playbackActive) useVoiceStore.setState({ playbackActive: true });
  schedulePlaybackEnd(token);
}

function handleVoiceEvent(store: AppStore, event: VoiceEvent, token: number): void {
  if (token !== sessionToken) return;
  switch (event.type) {
    case 'state': {
      const next = normalizeVoiceStageState(event.data);
      if (next) useVoiceStore.setState({ backendState: next });
      break;
    }
    case 'audioLevel': {
      voiceLevels.mic.set(levelsFromAudioEvent(Array.isArray(event.data) ? event.data : []));
      break;
    }
    case 'transcriptionDelta': {
      useVoiceStore.setState({ partial: typeof event.data === 'string' ? event.data : '' });
      break;
    }
    case 'transcriptFinal': {
      const text = typeof event.data === 'string' ? event.data.trim() : '';
      useVoiceStore.setState({ partial: '', lastTranscript: text });
      if (text) sendVoiceTranscript(store, text);
      break;
    }
    case 'speechAudioChunk': {
      handleSpeechChunk(event.data, token);
      break;
    }
    case 'error': {
      const data = event.data;
      const message = data && typeof data.message === 'string' && data.message.trim()
        ? data.message.trim()
        : `Voice error (${data?.kind ?? 'unknown'})`;
      const sessionId = useVoiceStore.getState().sessionId;
      sessionToken += 1;
      clearPlaybackTimer();
      resetVoiceLevels();
      if (sessionId) void commands.voiceStop(sessionId).catch(() => {});
      useVoiceStore.setState({
        status: 'error',
        sessionId: null,
        backendState: 'idle',
        playbackActive: false,
        muted: true,
        dictating: false,
        partial: '',
        error: message,
      });
      break;
    }
  }
}

/** Starts the local voice session with the persisted `VoicePrefs`. Safe to call when already live. */
export async function startVoiceSession(store: AppStore): Promise<void> {
  attachRuntime(store);
  activeStore = store;
  const current = useVoiceStore.getState();
  if (current.sessionId || current.status === 'starting') return;
  const token = ++sessionToken;
  clearPlaybackTimer();
  resetVoiceLevels();
  const dictating = current.dictating;
  useVoiceStore.setState({
    // Dictation keeps the stage closed; it only drives the composer microphone button.
    open: !dictating,
    status: 'starting',
    sessionId: null,
    backendState: 'idle',
    playbackActive: false,
    muted: false,
    partial: '',
    lastTranscript: '',
    lastReply: '',
    error: null,
  });
  const voice = store.getState().settings.voice;
  const request: VoiceSessionRequest = {
    sttEngine: voice.sttEngine,
    sttModel: voice.sttModel ?? null,
    ttsEngine: voice.ttsEngine,
    voiceId: voice.voiceId ?? null,
    inputDeviceId: voice.inputDeviceId ?? null,
    outputDeviceId: voice.outputDeviceId ?? null,
    micGain: voice.micGain ?? 1,
    vadEnabled: voice.vadEnabled,
    vadSensitivity: voice.vadSensitivity ?? 0.5,
    autoSpeak: voice.autoSpeak,
  };
  const channel = new Channel<VoiceEvent>();
  let sawState = false;
  channel.onmessage = event => {
    if (event.type === 'state') sawState = true;
    if (token === sessionToken) handleVoiceEvent(store, event, token);
  };
  try {
    const sessionId = await commands.voiceStart(request, channel);
    if (token !== sessionToken) {
      void commands.voiceStop(sessionId).catch(() => {});
      return;
    }
    const pushToTalk = store.getState().settings.voice.pushToTalk;
    useVoiceStore.setState(s => ({
      sessionId,
      status: 'live',
      backendState: pushToTalk ? 'idle' : sawState ? s.backendState : 'listening',
      muted: pushToTalk ? true : s.muted,
    }));
    if (pushToTalk) {
      try {
        await commands.voiceSetMode(sessionId, 'muted');
      } catch (error) {
        if (token === sessionToken) {
          useVoiceStore.setState({ error: messageOf(error, 'Could not switch to push-to-talk mode.') });
        }
      }
    }
  } catch (error) {
    if (token !== sessionToken) return;
    useVoiceStore.setState({
      status: 'error',
      sessionId: null,
      backendState: 'idle',
      muted: false,
      playbackActive: false,
      dictating: false,
      error: messageOf(error, 'Could not start the voice session.'),
    });
  }
}

function stopSessionInternal(sessionId?: string | null): void {
  const id = sessionId ?? useVoiceStore.getState().sessionId;
  sessionToken += 1;
  clearPlaybackTimer();
  resetVoiceLevels();
  if (id) void commands.voiceStop(id).catch(() => {});
  activeStore = null;
}

export function openVoiceStage(store: AppStore): void {
  const { sessionId, status } = useVoiceStore.getState();
  const startMinimized = store.getState().settings.voice.startMinimized;
  // Opening the full stage from an active dictation converts the same session into voice mode.
  useVoiceStore.setState({ open: true, minimized: startMinimized, dictating: false, ownerTabId: null });
  if (!sessionId && status !== 'starting') void startVoiceSession(store);
  else {
    attachRuntime(store);
    activeStore = store;
  }
}

export function closeVoiceStage(_store?: AppStore, sessionId?: string | null): void {
  stopSessionInternal(sessionId);
  useVoiceStore.setState({ ...initialVoiceState });
}

/** Composer dictation: stops any live session synchronously, then starts insert-only capture. */
export async function openDictation(store: AppStore): Promise<void> {
  const current = useVoiceStore.getState();
  if (current.sessionId) stopSessionInternal(current.sessionId);
  clearPlaybackTimer();
  resetVoiceLevels();
  useVoiceStore.setState({ ...initialVoiceState, dictating: true, ownerTabId: current.ownerTabId });
  activeStore = store;
  attachRuntime(store);
  await startVoiceSession(store);
}

export function retryVoiceSession(store: AppStore): void {
  const id = useVoiceStore.getState().sessionId;
  sessionToken += 1;
  clearPlaybackTimer();
  resetVoiceLevels();
  if (id) void commands.voiceStop(id).catch(() => {});
  useVoiceStore.setState({
    sessionId: null,
    status: 'closed',
    backendState: 'idle',
    playbackActive: false,
    muted: false,
    partial: '',
    error: null,
  });
  void startVoiceSession(store);
}

/** Mutes/unmutes microphone capture. Push-to-talk only unmutes while the talk button is held. */
export async function setVoiceMuted(store: AppStore, muted: boolean): Promise<void> {
  const state = useVoiceStore.getState();
  const pushToTalk = store.getState().settings.voice.pushToTalk;
  if (pushToTalk && !muted) return;
  if (!state.sessionId) {
    if (!muted) void startVoiceSession(store);
    else useVoiceStore.setState({ muted: true });
    return;
  }
  if (state.muted === muted && state.backendState === (muted ? 'idle' : 'listening')) return;
  const mode: VoiceMode = muted ? 'muted' : 'handsFree';
  const token = sessionToken;
  clearPlaybackTimer();
  voiceLevels.playback.fill(0);
  useVoiceStore.setState({
    muted,
    backendState: muted ? 'idle' : 'listening',
    playbackActive: false,
  });
  try {
    await commands.voiceSetMode(state.sessionId, mode);
  } catch (error) {
    if (token === sessionToken) {
      useVoiceStore.setState({ error: messageOf(error, 'Could not change the microphone mode.') });
    }
  }
}

/** Push-to-talk press: opens capture; release returns to muted. */
export async function beginPushToTalk(): Promise<void> {
  const { sessionId } = useVoiceStore.getState();
  if (!sessionId) return;
  const token = sessionToken;
  useVoiceStore.setState({ muted: false, backendState: 'listening' });
  try {
    await commands.voiceSetMode(sessionId, 'pushToTalk');
  } catch (error) {
    if (token === sessionToken) useVoiceStore.setState({ error: messageOf(error, 'Could not start push-to-talk.') });
  }
}

export async function endPushToTalk(): Promise<void> {
  const { sessionId } = useVoiceStore.getState();
  if (!sessionId) return;
  const token = sessionToken;
  useVoiceStore.setState({ muted: true, backendState: 'idle' });
  try {
    await commands.voiceSetMode(sessionId, 'muted');
  } catch (error) {
    if (token === sessionToken) useVoiceStore.setState({ error: messageOf(error, 'Could not pause push-to-talk.') });
  }
}

/** Barge-in: cancels TTS playback/generation, the current VAD segment and any running reply. */
export async function interruptVoice(store: AppStore): Promise<void> {
  const state = useVoiceStore.getState();
  if (!state.sessionId) return;
  const token = sessionToken;
  clearPlaybackTimer();
  voiceLevels.playback.fill(0);
  useVoiceStore.setState({
    playbackActive: false,
    backendState: state.muted ? 'idle' : 'listening',
  });
  const tabId = store.getState().activeTabId;
  if (tabId && isBusy(streamOf(store.getState(), tabId))) chatControllerFor(store).stop(tabId);
  try {
    await commands.voiceCancel(state.sessionId);
  } catch (error) {
    if (token === sessionToken) useVoiceStore.setState({ error: messageOf(error, 'Could not interrupt speech.') });
  }
}

/** Stops timers, forgets the active session and resets the stage store (tests / shutdown). */
export function resetVoiceRuntime(): void {
  sessionToken += 1;
  clearPlaybackTimer();
  resetVoiceLevels();
  spokenIds.clear();
  activeStore = null;
  useVoiceStore.setState({ ...initialVoiceState });
}
