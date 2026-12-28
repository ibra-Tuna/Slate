import { Channel } from '@tauri-apps/api/core';
import { chatControllerFor } from '../chat/chatController';
import { messageText } from '../chat/messages';
import { commands, type AudioChunk, type VoiceEvent, type VoiceMode, type VoiceSessionRequest } from '../shared/bindings';
import type { AppStore } from '../store/createAppStore';
import { messagesOf } from '../store/slices/chat';
import { isBusy, streamOf } from '../store/slices/stream';
import type { AppState } from '../store/types';
import { decodePcm16Base64, levelsFromAudioEvent, pcm16Levels } from './audioAnalysis';
import { toSpeechText } from './speechText';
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
let finishing: Promise<void> | null = null;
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
      // Dictation is toggled by its own button, so push-to-talk never mutes it (CODE-32).
      if (voice.dictating) return;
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
  // Read only the useful spoken content: no Markdown, code blocks, URLs or emojis.
  const spoken = toSpeechText(text) || 'I put the details in the chat.';
  useVoiceStore.setState({ lastReply: spoken });
  void commands.voiceSpeak(sessionId, spoken, state.settings.voice.voiceId ?? null).catch(error => {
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

type RawVoiceEvent = { type: string; data?: unknown };

function handleVoiceEvent(store: AppStore, event: VoiceEvent, token: number): void {
  if (token !== sessionToken) return;
  // New events (`notice`, `error.fatal`) are read through a loose shape so the runtime also
  // handles events before the generated bindings catch up.
  const raw = event as unknown as RawVoiceEvent;
  switch (raw.type) {
    case 'state': {
      const next = normalizeVoiceStageState(raw.data);
      if (next) useVoiceStore.setState({ backendState: next });
      break;
    }
    case 'audioLevel': {
      const voice = useVoiceStore.getState();
      if (voice.typing || voice.muted || voice.dictating) voiceLevels.mic.fill(0);
      else voiceLevels.mic.set(levelsFromAudioEvent(Array.isArray(raw.data) ? raw.data as number[] : []));
      break;
    }
    case 'transcriptionDelta': {
      const voice = useVoiceStore.getState();
      useVoiceStore.setState({ partial: voice.typing || voice.muted ? '' : (typeof raw.data === 'string' ? raw.data : '') });
      break;
    }
    case 'transcriptFinal': {
      // CODE-11: while Slate is speaking, microphone text can only be echo of its own voice.
      // Typing instead or a muted mic must also stop feeding transcripts sent to the chat.
      const voice = useVoiceStore.getState();
      if (voice.playbackActive || voice.typing || voice.muted) {
        useVoiceStore.setState({ partial: '' });
        break;
      }
      const text = typeof raw.data === 'string' ? raw.data.trim() : '';
      useVoiceStore.setState({ partial: '', lastTranscript: text });
      if (text) sendVoiceTranscript(store, text);
      break;
    }
    case 'speechAudioChunk': {
      handleSpeechChunk(raw.data as AudioChunk, token);
      break;
    }
    case 'notice': {
      const message = typeof raw.data === 'string' ? raw.data.trim() : '';
      if (message) useVoiceStore.setState({ notice: message });
      break;
    }
    case 'error': {
      const data = (raw.data && typeof raw.data === 'object' ? raw.data : null) as {
        kind?: unknown; message?: unknown; fatal?: unknown;
      } | null;
      const message = typeof data?.message === 'string' && data.message.trim()
        ? data.message.trim()
        : `Voice error (${typeof data?.kind === 'string' ? data.kind : 'unknown'})`;
      // CODE-39: one failed phrase or reply only shows the message; the session keeps running.
      if (data?.fatal === false) {
        useVoiceStore.setState({ error: message });
        break;
      }
      const sessionId = useVoiceStore.getState().sessionId;
      sessionToken += 1;
      clearPlaybackTimer();
      resetVoiceLevels();
      if (sessionId) void commands.voiceStop(sessionId, false).catch(() => {});
      useVoiceStore.setState({
        status: 'error',
        sessionId: null,
        backendState: 'idle',
        playbackActive: false,
        muted: true,
        typing: false,
        minimized: false,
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
    notice: null,
    error: null,
  });
  const voice = store.getState().settings.voice;
  // CODE-32: dictation is started and stopped by its own button; push-to-talk only applies to
  // the full voice window, so a dictation session is never muted at once.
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
    // CODE-38: dictation never speaks replies, so it must not require the TTS model at start.
    autoSpeak: dictating ? false : voice.autoSpeak,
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
      void commands.voiceStop(sessionId, false).catch(() => {});
      return;
    }
    // Re-read the live store: opening the voice window while starting promotes dictation.
    const live = useVoiceStore.getState();
    const applyPushToTalk = !live.dictating && store.getState().settings.voice.pushToTalk;
    // Typing instead while the session starts keeps the microphone muted until the user returns.
    const mustMute = applyPushToTalk || live.typing;
    useVoiceStore.setState(s => ({
      sessionId,
      status: 'live',
      backendState: mustMute ? 'idle' : sawState ? s.backendState : 'listening',
      muted: mustMute ? true : s.muted,
    }));
    if (mustMute) {
      try {
        await commands.voiceSetMode(sessionId, 'muted');
      } catch (error) {
        if (token === sessionToken) {
          useVoiceStore.setState({
            error: messageOf(error, applyPushToTalk ? 'Could not switch to push-to-talk mode.' : 'Could not mute the microphone.'),
          });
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
      typing: false,
      minimized: false,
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
  if (id) void commands.voiceStop(id, false).catch(() => {});
  activeStore = null;
}

export function openVoiceStage(store: AppStore): void {
  const { sessionId, status, dictating } = useVoiceStore.getState();
  const startMinimized = store.getState().settings.voice.startMinimized;
  // Opening the full stage from an active dictation converts the same session into voice mode.
  useVoiceStore.setState({ open: true, minimized: startMinimized, typing: false, dictating: false, ownerTabId: null });
  if (!sessionId && status !== 'starting') void startVoiceSession(store);
  else {
    attachRuntime(store);
    activeStore = store;
    // CODE-32: push-to-talk applies now that the dictation became the full voice window.
    if (dictating && sessionId && status === 'live' && store.getState().settings.voice.pushToTalk) {
      void setVoiceMuted(store, true);
    }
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
  if (id) void commands.voiceStop(id, false).catch(() => {});
  useVoiceStore.setState({
    sessionId: null,
    status: 'closed',
    backendState: 'idle',
    playbackActive: false,
    muted: false,
    partial: '',
    notice: null,
    error: null,
  });
  void startVoiceSession(store);
}

/** Invoke `voice_stop` with the flush option (the checked-in binding predates `finish`). */
function stopVoiceSession(sessionId: string, finish: boolean): Promise<unknown> {
  return commands.voiceStop(sessionId, finish);
}

/**
 * Stop dictation after flushing the unfinished phrase (CODE-10). The session token stays valid
 * until the final transcript has arrived so the last words still reach the composer draft.
 */
export function finishVoiceSession(): Promise<void> {
  if (finishing) return finishing;
  const { sessionId } = useVoiceStore.getState();
  const token = sessionToken;
  clearPlaybackTimer();
  resetVoiceLevels();
  // The old session no longer accepts controls, but dictation stays active so the flushed
  // transcript is inserted into the draft instead of being sent as a message.
  if (sessionId) useVoiceStore.setState({ sessionId: null, backendState: 'idle', partial: '' });
  finishing = (async () => {
    if (sessionId) {
      try {
        await stopVoiceSession(sessionId, true);
      } catch {
        // The session already ended; nothing left to flush.
      }
    }
    // Let queued channel events for this token run before retiring it.
    await Promise.resolve();
    if (token === sessionToken) {
      sessionToken += 1;
      activeStore = null;
      useVoiceStore.setState({ ...initialVoiceState });
    }
  })().finally(() => {
    finishing = null;
  });
  return finishing;
}

/** Typing instead: mute the running session (or mark the mic muted before it goes live). */
export async function muteForTyping(store: AppStore): Promise<void> {
  const state = useVoiceStore.getState();
  if (!state.open) return;
  if (!state.sessionId) {
    useVoiceStore.setState({ muted: true, backendState: 'idle' });
    return;
  }
  await setVoiceMuted(store, true);
}

/** Return to voice: unmute and resume listening when the session is live. */
export async function resumeAfterTyping(store: AppStore): Promise<void> {
  const state = useVoiceStore.getState();
  if (!state.open || state.typing || !state.sessionId || state.status !== 'live' || !state.muted) return;
  if (store.getState().settings.voice.pushToTalk) return;
  await setVoiceMuted(store, false);
}

/** Apply a microphone-gain change to the running capture stream (CODE-42). */
export function setVoiceGain(gain: number): void {
  const sessionId = useVoiceStore.getState().sessionId;
  if (!sessionId || !Number.isFinite(gain)) return;
  void commands.voiceSetGain(sessionId, gain).catch(() => {});
}

/** Mutes/unmutes microphone capture. Push-to-talk only unmutes while the talk button is held. */
export async function setVoiceMuted(store: AppStore, muted: boolean): Promise<void> {
  const state = useVoiceStore.getState();
  // CODE-32: dictation ignores the push-to-talk setting; its button toggles capture directly.
  const pushToTalk = !state.dictating && store.getState().settings.voice.pushToTalk;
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
  finishing = null;
  activeStore = null;
  useVoiceStore.setState({ ...initialVoiceState });
}
