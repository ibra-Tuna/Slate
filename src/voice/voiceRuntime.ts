import { Channel } from '@tauri-apps/api/core';
import { chatControllerFor } from '../chat/chatController';
import { messageText } from '../chat/messages';
import { commands, type AudioChunk, type VoiceEvent, type VoiceMode, type VoiceSessionRequest } from '../shared/bindings';
import type { AppStore } from '../store/createAppStore';
import { activeConversationId, messagesOf } from '../store/slices/chat';
import { isBusy, streamOf } from '../store/slices/stream';
import type { AppState } from '../store/types';
import { decodePcm16Base64, levelsFromAudioEvent, pcm16Levels } from './audioAnalysis';
import { toSpeechText } from './speechText';
import {
  initialVoiceState, normalizeVoiceStageState, resetVoiceLevels, useVoiceStore, voiceLevels,
} from './voiceStore';
import { onVoiceConversationRemoved, onVoiceTabReplaced } from './voiceOwnerEvents';

/**
 * Voice runtime: owns the single live `voice_start` session, translates `Channel<VoiceEvent>`
 * into stage state + audio buffers, sends finalized transcripts to the owner conversation and
 * speaks completed assistant replies for that conversation when `autoSpeak` is enabled.
 *
 * Ownership rule: the session is bound to one tab + conversation (`ownerTabId` /
 * `ownerConversationId`). Switching tabs or chats never retargets slides, transcripts, speech or
 * delayed reply events; they stay with the owner (or are suppressed for auto-speak while the
 * reader is looking elsewhere). Moving voice to another chat is an explicit action.
 */

let sessionToken = 0;
let activeStore: AppStore | null = null;
let playbackTimer: ReturnType<typeof setTimeout> | null = null;
let playbackUntil = 0;
let finishing: Promise<void> | null = null;
/** Speech chunks from the backend are only accepted while this gate is open. */
let speechAccepting = false;
/** True from `voice_speak` until its first audio chunk (or cancel): the mic stays echo-guarded. */
let speechPending = false;
/** Incremented on every speech cancel/start; late async callbacks compare against it. */
let speechEpoch = 0;
let expectedChunkSeq = 0;
/** One-shot allowance for the flushed phrase emitted when push-to-talk is released to muted. */
let allowMutedFinal = false;
let allowMutedFinalTimer: ReturnType<typeof setTimeout> | null = null;
/** The assistant message started by the latest voice transcript; only it may be auto-spoken. */
let pendingReply: { tabId: string; conversationId: string; messageId: string } | null = null;
const suppressedReplyIds = new Set<string>();
const spokenIds = new Set<string>();
const attached = new WeakMap<AppStore, { signature: string }>();
let ownerListenerRegistered = false;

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

/** Closes the local speech gate and decays playback visuals; does not talk to Rust. */
function stopPlaybackLocal(): void {
  clearPlaybackTimer();
  speechEpoch += 1;
  speechAccepting = false;
  speechPending = false;
  expectedChunkSeq = 0;
  voiceLevels.playback.fill(0);
}

function beginSpeech(): number {
  clearPlaybackTimer();
  speechEpoch += 1;
  speechAccepting = true;
  speechPending = true;
  expectedChunkSeq = 0;
  voiceLevels.playback.fill(0);
  return speechEpoch;
}

function cancelBackendSpeech(sessionId: string | null, token: number, fallback: string): Promise<void> {
  if (!sessionId) return Promise.resolve();
  return commands.voiceCancel(sessionId).then(() => undefined).catch(error => {
    if (token === sessionToken) useVoiceStore.setState({ error: messageOf(error, fallback) });
  });
}

function suppressPendingReply(): void {
  if (pendingReply) suppressedReplyIds.add(pendingReply.messageId);
  pendingReply = null;
}

function allowMutedTranscriptOnce(): void {
  allowMutedFinal = true;
  if (allowMutedFinalTimer) clearTimeout(allowMutedFinalTimer);
  allowMutedFinalTimer = setTimeout(() => {
    allowMutedFinal = false;
    allowMutedFinalTimer = null;
  }, 2000);
}

function clearMutedTranscriptAllowance(): void {
  allowMutedFinal = false;
  if (allowMutedFinalTimer) {
    clearTimeout(allowMutedFinalTimer);
    allowMutedFinalTimer = null;
  }
}

function ensureOwnerListener(): void {
  if (ownerListenerRegistered) return;
  ownerListenerRegistered = true;
  onVoiceTabReplaced((oldId, newId) => {
    const voice = useVoiceStore.getState();
    if (voice.ownerTabId !== oldId || (!voice.open && !voice.dictating)) return;
    useVoiceStore.setState({ ownerTabId: newId });
  });
  onVoiceConversationRemoved(conversationId => {
    const store = activeStore;
    if (!store) return;
    const voice = useVoiceStore.getState();
    if (voice.dictating || voice.ownerConversationId !== conversationId) return;
    if (!voice.sessionId && !voice.open && voice.status !== 'starting') return;
    endVoiceBecauseOwnerGone(store, 'Voice ended because its conversation was closed.');
  });
}

/** Ends the live session because its owning tab/conversation disappeared; explains why. */
function endVoiceBecauseOwnerGone(store: AppStore, message: string): void {
  const voice = useVoiceStore.getState();
  const id = voice.sessionId;
  sessionToken += 1;
  clearPlaybackTimer();
  stopPlaybackLocal();
  resetVoiceLevels();
  pendingReply = null;
  finishing = null;
  if (id) void commands.voiceStop(id, false).catch(() => {});
  activeStore = null;
  useVoiceStore.setState({ ...initialVoiceState });
  store.getState().pushToast({ message, tone: 'neutral', ms: 7000 });
}

/** Returns the valid owner tab, rebinding to the active tab only if the old owner is gone. */
function ensureOwnerTab(store: AppStore, voice: { ownerTabId: string | null; ownerConversationId: string | null }): string | null {
  const st = store.getState();
  if (voice.ownerTabId && st.tabs.some(t => t.id === voice.ownerTabId)) return voice.ownerTabId;
  const fallback = st.activeTabId && st.tabs.some(t => t.id === st.activeTabId) ? st.activeTabId : st.addTab();
  if (!fallback) return null;
  useVoiceStore.setState({
    ownerTabId: fallback,
    ownerConversationId: activeConversationId(st, fallback) ?? null,
  });
  return fallback;
}

/** Subscribes once per app store: completion speech, ownership changes and push-to-talk gating. */
function attachRuntime(store: AppStore): void {
  if (attached.has(store)) return;
  const tracker = { signature: busySignature(store.getState()) };
  attached.set(store, tracker);
  ensureOwnerListener();
  store.subscribe(busySignature, next => {
    const prev = tracker.signature;
    tracker.signature = next;
    if (!prev || prev === next || activeStore !== store) return;
    const stillBusy = new Set(next ? next.split('\u0001') : []);
    for (const entry of prev.split('\u0001')) {
      if (stillBusy.has(entry)) continue;
      const [tabId, conversationId, messageId] = entry.split('\u0002');
      if (tabId && conversationId && messageId) speakCompletedReply(store, tabId, conversationId, messageId);
    }
  });
  // Closing or reparenting the owner tab must not leave a microphone/speech bound to nothing.
  store.subscribe(s => s.tabs, tabs => {
    if (activeStore !== store) return;
    const voice = useVoiceStore.getState();
    if (!voice.ownerTabId) return;
    if (tabs.some(t => t.id === voice.ownerTabId)) return;
    const st = store.getState();
    if (voice.ownerConversationId) {
      const meta = st.convMeta[voice.ownerConversationId];
      const summary = st.conversations.find(c => c.id === voice.ownerConversationId);
      const target = tabs.find(t => t.activeConversationId === voice.ownerConversationId)
        ?? (meta?.tabId ? tabs.find(t => t.id === meta.tabId) : undefined)
        ?? (summary ? tabs.find(t => t.id === summary.tabId) : undefined);
      if (target) {
        useVoiceStore.setState({ ownerTabId: target.id });
        return;
      }
    }
    if (voice.dictating) endVoiceBecauseOwnerGone(store, 'Dictation ended because its tab was closed.');
    else if (voice.sessionId || voice.open || voice.status === 'starting') endVoiceBecauseOwnerGone(store, 'Voice ended because its chat tab was closed.');
  });
  // Turning microphone gain down/up in Settings must apply to a live capture stream (CODE-42).
  store.subscribe(state => state.settings.voice.micGain, gain => {
    if (activeStore !== store) return;
    const voice = useVoiceStore.getState();
    if (voice.status === 'live' && voice.sessionId && typeof gain === 'number' && Number.isFinite(gain)) setVoiceGain(gain);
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

function speakCompletedReply(store: AppStore, tabId: string, conversationId: string, messageId: string): void {
  const voice = useVoiceStore.getState();
  const state = store.getState();
  // Only the session owner's conversation may ever speak; other tabs/chats are ignored.
  if (!voice.open || !voice.sessionId || voice.status !== 'live' || voice.dictating) return;
  if (voice.ownerTabId !== tabId || voice.ownerConversationId !== conversationId) return;
  if (pendingReply) {
    if (pendingReply.tabId !== tabId || pendingReply.conversationId !== conversationId || pendingReply.messageId !== messageId) return;
    pendingReply = null;
  }
  // A suppressed reply stays unspeakable only for that completion; Regenerate/Continue on the
  // same message id must be able to speak again.
  if (suppressedReplyIds.delete(messageId)) return;
  const reply = messagesOf(state, conversationId).find(m => m.id === messageId);
  if (!reply || reply.role !== 'assistant' || reply.status !== 'complete') return;
  const text = messageText(reply).trim();
  // Keyed per completion (not just message id) so Regenerate / Continue on the same message is
  // spoken again while an identical repeat is not.
  const spokenKey = `${reply.id}:${reply.timestamp}:${reply.activeVariant}`;
  if (!text || spokenIds.has(spokenKey)) return;
  // Mark as handled even when auto-speak cannot run so an older reply is never read later.
  spokenIds.add(spokenKey);
  if (spokenIds.size > 500) {
    const oldest = spokenIds.values().next().value;
    if (oldest) spokenIds.delete(oldest);
  }
  if (voice.typing || !state.settings.voice.autoSpeak) return;
  // Switching chats/tabs must never speak an old reply into the newly selected chat. The reply
  // still lands in its own conversation; it just is not spoken while the reader is elsewhere.
  if (state.activeTabId !== tabId || activeConversationId(state, tabId) !== conversationId) return;
  const sessionId = voice.sessionId;
  const token = sessionToken;
  const spoken = toSpeechText(text) || 'I put the details in the chat.';
  const epoch = beginSpeech();
  useVoiceStore.setState({ lastReply: spoken });
  void commands.voiceSpeak(sessionId, spoken, state.settings.voice.voiceId ?? null).catch(error => {
    if (token === sessionToken && epoch === speechEpoch) {
      speechAccepting = false;
      speechPending = false;
      useVoiceStore.setState({ error: messageOf(error, 'Could not speak the assistant reply.') });
    }
  });
}

function sendVoiceTranscript(store: AppStore, text: string): void {
  let voice = useVoiceStore.getState();
  let st = store.getState();
  if (voice.dictating) {
    // Dictation inserts into the owning tab's composer draft; it never auto-sends.
    const ownerTab = voice.ownerTabId && st.tabs.some(t => t.id === voice.ownerTabId) ? voice.ownerTabId : st.activeTabId;
    if (!ownerTab) return;
    if (voice.ownerTabId !== ownerTab) useVoiceStore.setState({ ownerTabId: ownerTab });
    const current = st.composers[ownerTab]?.draft ?? '';
    const next = current.trim().length === 0 ? text : `${current}${/\s$/.test(current) ? '' : ' '}${text}`;
    st.setDraft(ownerTab, next);
    return;
  }
  const tabId = ensureOwnerTab(store, voice);
  if (!tabId) return;
  st = store.getState();
  voice = useVoiceStore.getState();
  let conversationId = voice.ownerConversationId;
  if (conversationId && !st.convMeta[conversationId]) {
    // The bound conversation may have been hydrated away (LRU) or is still loading; reopen the
    // existing thread instead of silently binding the voice session to a new empty one.
    const known = st.conversations.some(c => c.id === conversationId);
    if (known) {
      useVoiceStore.setState({ notice: 'That conversation is still loading. Try speaking again in a moment.' });
      void store.getState().openConversation(tabId, conversationId);
      return;
    }
    conversationId = null;
  }
  if (!conversationId) {
    const active = activeConversationId(st, tabId);
    conversationId = active && st.convMeta[active] ? active : st.ensureConversation(tabId);
  }
  if (!conversationId) return;
  if (voice.ownerTabId !== tabId || voice.ownerConversationId !== conversationId) {
    useVoiceStore.setState({ ownerTabId: tabId, ownerConversationId: conversationId });
  }
  // A restored conversation body that is still loading must never be replaced by a fresh empty one.
  if (store.getState().messages[conversationId] === undefined) {
    useVoiceStore.setState({ notice: 'That conversation is still loading. Try speaking again in a moment.' });
    void store.getState().openConversation(tabId, conversationId);
    return;
  }
  const stream = streamOf(store.getState(), tabId);
  if (isBusy(stream) && (stream.conversationId ?? null) !== conversationId) {
    useVoiceStore.setState({ notice: 'Another chat in this tab is still replying. Stop it or return to that chat before using voice here.' });
    return;
  }
  if (isBusy(stream)) {
    // Barge-in on the owner conversation while it is generating: cancel speech and the active
    // run, then send the new request to this same conversation.
    const token = sessionToken;
    stopPlaybackLocal();
    suppressPendingReply();
    useVoiceStore.setState({
      playbackActive: false,
      partial: '',
      backendState: useVoiceStore.getState().muted ? 'idle' : 'listening',
    });
    void cancelBackendSpeech(voice.sessionId, token, 'Could not interrupt the current reply.');
    chatControllerFor(store).stop(tabId);
  }
  const result = chatControllerFor(store).send(tabId, { text, source: 'voice', conversationId });
  // A streaming reply is tracked so only its completion is auto-spoken; an already-finished
  // reply (e.g. a synchronous mock) has no pending entry to stale out.
  const stillBusy = isBusy(streamOf(store.getState(), tabId));
  if (result === 'sent') {
    const list = messagesOf(store.getState(), conversationId);
    const last = list[list.length - 1];
    pendingReply = stillBusy && last?.role === 'assistant' ? { tabId, conversationId, messageId: last.id } : null;
  } else if (result === 'queued') {
    pendingReply = null;
  } else if (result === 'blocked') {
    useVoiceStore.setState({ error: 'The message could not be sent with the current model or attachments.' });
  }
}

function schedulePlaybackEnd(token: number, epoch: number): void {
  if (playbackTimer) clearTimeout(playbackTimer);
  const now = Date.now();
  const remaining = Math.max(0, playbackUntil - now);
  playbackTimer = setTimeout(() => {
    playbackTimer = null;
    if (token !== sessionToken || epoch !== speechEpoch) return;
    if (Date.now() < playbackUntil) {
      schedulePlaybackEnd(token, epoch);
      return;
    }
    voiceLevels.playback.fill(0);
    speechPending = false;
    useVoiceStore.setState({ playbackActive: false });
  }, remaining + 80);
}

function handleSpeechChunk(chunk: AudioChunk, token: number): void {
  if (!chunk || typeof chunk.pcmBase64 !== 'string' || !speechAccepting) return;
  // Strict per-utterance sequence prevents delayed chunks from an interrupted reply from ever
  // being rendered as the start of a new one.
  if (typeof chunk.seq === 'number') {
    if (chunk.seq !== expectedChunkSeq) return;
    expectedChunkSeq += 1;
  }
  speechPending = false;
  const samples = decodePcm16Base64(chunk.pcmBase64);
  voiceLevels.playback.set(pcm16Levels(samples));
  const durationMs = samples.length > 0 && chunk.sampleRate > 0 ? (samples.length / chunk.sampleRate) * 1000 : 0;
  playbackUntil = Math.max(Date.now(), playbackUntil) + durationMs;
  if (!useVoiceStore.getState().playbackActive) useVoiceStore.setState({ playbackActive: true });
  schedulePlaybackEnd(token, speechEpoch);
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
      if (next === 'listening' || next === 'idle') {
        // The actor only returns to listening after TTS playback has drained (or failed), so the
        // synthesis echo window can close safely.
        if (useVoiceStore.getState().backendState === 'talking') speechPending = false;
      }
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
    case 'bargeIn': {
      // Hands-free speech onset detected by Rust while Slate was generating/speaking (or while an
      // owner LLM turn is running). Rust already cancelled its own TTS/playback; stop the owner
      // conversation's response and reopen the speech gate so the user's new request is accepted.
      const voice = useVoiceStore.getState();
      if (voice.dictating || voice.typing || voice.muted) break;
      stopPlaybackLocal();
      suppressPendingReply();
      useVoiceStore.setState({
        playbackActive: false,
        partial: '',
        backendState: 'listening',
      });
      const ownerTab = voice.ownerTabId;
      const ownerConversation = voice.ownerConversationId;
      if (ownerTab && store.getState().tabs.some(t => t.id === ownerTab)) {
        const stream = streamOf(store.getState(), ownerTab);
        if (isBusy(stream) && (!ownerConversation || stream.conversationId === ownerConversation)) {
          chatControllerFor(store).stop(ownerTab);
        }
      }
      break;
    }
    case 'transcriptFinal': {
      // CODE-11: while Slate is speaking, microphone text can only be echo of its own voice.
      // Typing instead or a muted mic must also stop feeding transcripts sent to the chat. The
      // only exception is the flushed phrase emitted right after push-to-talk is released.
      const voice = useVoiceStore.getState();
      const mutedAllowed = voice.muted && allowMutedFinal;
      if (mutedAllowed) clearMutedTranscriptAllowance();
      if (voice.playbackActive || voice.typing || speechPending
        || voice.backendState === 'talking' || (voice.muted && !mutedAllowed)) {
        useVoiceStore.setState({ partial: '' });
        break;
      }
      const text = typeof raw.data === 'string' ? raw.data.trim() : '';
      useVoiceStore.setState({ partial: '', lastTranscript: text, ...(text ? { error: null } : {}) });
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
        // A failed spoken reply may never emit audio; don't leave the echo guard stuck closed.
        speechPending = false;
        useVoiceStore.setState({ error: message });
        break;
      }
      const sessionId = useVoiceStore.getState().sessionId;
      sessionToken += 1;
      clearPlaybackTimer();
      stopPlaybackLocal();
      resetVoiceLevels();
      pendingReply = null;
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
        lastTranscript: '',
        lastReply: '',
        notice: null,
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
  speechEpoch += 1;
  speechAccepting = true;
  speechPending = false;
  expectedChunkSeq = 0;
  clearMutedTranscriptAllowance();
  pendingReply = null;
  suppressedReplyIds.clear();
  const dictating = current.dictating;
  const st = store.getState();
  const ownerTab = current.ownerTabId && st.tabs.some(t => t.id === current.ownerTabId)
    ? current.ownerTabId
    : st.activeTabId;
  const ownerConversation = dictating
    ? null
    : current.ownerConversationId ?? (ownerTab ? activeConversationId(st, ownerTab) : null);
  useVoiceStore.setState({
    // Dictation keeps the stage closed; it only drives the composer microphone button.
    open: !dictating,
    status: 'starting',
    sessionId: null,
    ownerTabId: ownerTab ?? null,
    ownerConversationId: ownerConversation ?? null,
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
    // Typing instead or muting while the session starts must mute the backend too.
    const mustMute = applyPushToTalk || live.typing || live.muted;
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
    speechAccepting = false;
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
  stopPlaybackLocal();
  resetVoiceLevels();
  clearMutedTranscriptAllowance();
  pendingReply = null;
  if (id) void commands.voiceStop(id, false).catch(() => {});
  activeStore = null;
}

export function openVoiceStage(store: AppStore): void {
  const { sessionId, status, dictating, ownerTabId, ownerConversationId } = useVoiceStore.getState();
  const startMinimized = store.getState().settings.voice.startMinimized;
  const st = store.getState();
  const tabId = (dictating || ownerTabId) && ownerTabId && st.tabs.some(t => t.id === ownerTabId)
    ? ownerTabId
    : st.activeTabId;
  const conversationId = !dictating && ownerConversationId
    ? ownerConversationId
    : (tabId ? activeConversationId(st, tabId) ?? null : null);
  // Opening the full stage from an active dictation converts the same session into voice mode.
  useVoiceStore.setState({
    open: true, minimized: startMinimized, typing: false, dictating: false,
    ownerTabId: tabId ?? null, ownerConversationId: conversationId,
  });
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

/** Explicitly retargets the live session to the tab/conversation currently on screen. */
export function moveVoiceOwner(store: AppStore): void {
  const voice = useVoiceStore.getState();
  if (!voice.open && !voice.dictating) return;
  const st = store.getState();
  const tabId = st.activeTabId;
  if (!tabId || !st.tabs.some(t => t.id === tabId)) return;
  const conversationId = activeConversationId(st, tabId) ?? null;
  if (voice.ownerTabId === tabId && voice.ownerConversationId === conversationId && !voice.dictating) return;
  if (!voice.dictating && voice.sessionId) {
    const token = sessionToken;
    const oldTab = voice.ownerTabId;
    const oldConversation = voice.ownerConversationId;
    stopPlaybackLocal();
    suppressPendingReply();
    void cancelBackendSpeech(voice.sessionId, token, 'Could not stop the previous reply.');
    if (oldTab && oldConversation) {
      const oldStream = streamOf(store.getState(), oldTab);
      if (isBusy(oldStream) && oldStream.conversationId === oldConversation) chatControllerFor(store).stop(oldTab);
    }
  }
  activeStore = store;
  attachRuntime(store);
  useVoiceStore.setState({
    open: true, minimized: false, typing: false, dictating: false,
    ownerTabId: tabId, ownerConversationId: conversationId,
    partial: '', lastTranscript: '', lastReply: '', notice: null, error: null,
    playbackActive: false, backendState: voice.muted ? 'idle' : 'listening',
  });
}

export function closeVoiceStage(_store?: AppStore, sessionId?: string | null): void {
  stopSessionInternal(sessionId);
  useVoiceStore.setState({ ...initialVoiceState });
}

/** Moves dictation to another tab, flushing the unfinished phrase into the old tab's draft first. */
export async function moveDictation(store: AppStore, tabId: string): Promise<void> {
  const current = useVoiceStore.getState();
  if (current.sessionId && current.dictating) await finishVoiceSession();
  else if (current.sessionId) stopSessionInternal(current.sessionId);
  const fresh = useVoiceStore.getState();
  if (fresh.sessionId) stopSessionInternal(fresh.sessionId);
  useVoiceStore.setState({ ...initialVoiceState, dictating: true, ownerTabId: tabId, ownerConversationId: null });
  activeStore = store;
  attachRuntime(store);
  await startVoiceSession(store);
}

/** Composer dictation: stops any live session synchronously, then starts insert-only capture. */
export async function openDictation(store: AppStore): Promise<void> {
  const current = useVoiceStore.getState();
  if (current.sessionId) stopSessionInternal(current.sessionId);
  clearPlaybackTimer();
  resetVoiceLevels();
  useVoiceStore.setState({
    ...initialVoiceState,
    dictating: true,
    ownerTabId: current.ownerTabId ?? store.getState().activeTabId,
  });
  activeStore = store;
  attachRuntime(store);
  await startVoiceSession(store);
}

export function retryVoiceSession(store: AppStore): void {
  const id = useVoiceStore.getState().sessionId;
  sessionToken += 1;
  clearPlaybackTimer();
  stopPlaybackLocal();
  resetVoiceLevels();
  pendingReply = null;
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
  stopPlaybackLocal();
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
    // Give queued channel events for this token (notably the flushed transcriptFinal emitted by
    // voice_stop(finish)) a bounded window to arrive before retiring the token.
    await new Promise(resolve => setTimeout(resolve, 100));
    if (token === sessionToken) {
      // voice_start may have resolved during the flush window: stop that session too instead of
      // leaving Rust capturing with no frontend handle.
      const liveId = useVoiceStore.getState().sessionId;
      if (liveId && liveId !== sessionId) {
        await commands.voiceStop(liveId, false).catch(() => {});
      }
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
  // Entering text mode stops any reply that is currently being spoken; it does not stop a
  // reply that is still generating (that reply stays in the chat and is not auto-spoken).
  if (state.playbackActive || state.backendState === 'talking') {
    const token = sessionToken;
    stopPlaybackLocal();
    useVoiceStore.setState({ playbackActive: false });
    await cancelBackendSpeech(state.sessionId, token, 'Could not stop speech playback.');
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
  if (muted) clearMutedTranscriptAllowance();
  const mode: VoiceMode = muted ? 'muted' : 'handsFree';
  const token = sessionToken;
  // Mute controls the microphone only; spoken replies keep playing and can be stopped with
  // Interrupt (the previous code cleared playback here and let stale chunks resurrect it).
  useVoiceStore.setState({
    muted,
    ...(muted ? { partial: '' } : {}),
    backendState: state.playbackActive ? state.backendState : (muted ? 'idle' : 'listening'),
  });
  try {
    await commands.voiceSetMode(state.sessionId, mode);
  } catch (error) {
    if (token === sessionToken) {
      useVoiceStore.setState({ error: messageOf(error, 'Could not change the microphone mode.') });
    }
  }
}

/** Push-to-talk press: opens capture; if Slate is replying/speaking, interrupts it first. */
export async function beginPushToTalk(): Promise<void> {
  const state = useVoiceStore.getState();
  const sessionId = state.sessionId;
  if (!sessionId) return;
  const token = sessionToken;
  if (state.playbackActive || state.backendState === 'talking') {
    stopPlaybackLocal();
    useVoiceStore.setState({ playbackActive: false });
    void cancelBackendSpeech(sessionId, token, 'Could not interrupt speech.');
  }
  const store = activeStore;
  if (store && state.ownerTabId && state.ownerConversationId) {
    const stream = streamOf(store.getState(), state.ownerTabId);
    if (isBusy(stream) && stream.conversationId === state.ownerConversationId) {
      suppressPendingReply();
      chatControllerFor(store).stop(state.ownerTabId);
    }
  }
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
  // Rust flushes the unfinished phrase on PushToTalk -> Muted; accept that one transcript even
  // though the UI already marks the mic muted.
  allowMutedTranscriptOnce();
  useVoiceStore.setState({ muted: true, backendState: 'idle' });
  try {
    await commands.voiceSetMode(sessionId, 'muted');
  } catch (error) {
    if (token === sessionToken) {
      clearMutedTranscriptAllowance();
      useVoiceStore.setState({ error: messageOf(error, 'Could not pause push-to-talk.') });
    }
  }
}

/** Barge-in: cancels TTS playback/generation, the current VAD segment and the owner's reply. */
export async function interruptVoice(store: AppStore): Promise<void> {
  const state = useVoiceStore.getState();
  const sessionId = state.sessionId;
  if (!sessionId) return;
  const token = sessionToken;
  stopPlaybackLocal();
  suppressPendingReply();
  useVoiceStore.setState({
    playbackActive: false,
    partial: '',
    backendState: state.muted ? 'idle' : 'listening',
  });
  const tabId = state.ownerTabId;
  const conversationId = state.ownerConversationId;
  if (tabId && store.getState().tabs.some(t => t.id === tabId)) {
    const stream = streamOf(store.getState(), tabId);
    if (isBusy(stream) && (!conversationId || stream.conversationId === conversationId)) {
      chatControllerFor(store).stop(tabId);
    }
  }
  await cancelBackendSpeech(sessionId, token, 'Could not interrupt speech.');
}

/** Stops timers, forgets the active session and resets the stage store (tests / shutdown). */
export function resetVoiceRuntime(): void {
  sessionToken += 1;
  clearPlaybackTimer();
  stopPlaybackLocal();
  resetVoiceLevels();
  clearMutedTranscriptAllowance();
  pendingReply = null;
  suppressedReplyIds.clear();
  spokenIds.clear();
  finishing = null;
  activeStore = null;
  useVoiceStore.setState({ ...initialVoiceState });
}
