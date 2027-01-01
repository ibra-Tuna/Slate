import { create } from 'zustand';

/** Normalized audio visualizer bins emitted by the voice backend (`audioLevel`). */
export const AUDIO_LEVEL_BINS = 24;

export type VoiceStageState = 'idle' | 'listening' | 'thinking' | 'talking';
export type VoiceStyle = 'orb' | 'wave' | 'pillars';
export type VoiceSessionStatus = 'closed' | 'starting' | 'live' | 'error';

export interface VoiceUiState {
  open: boolean;
  minimized: boolean;
  status: VoiceSessionStatus;
  sessionId: string | null;
  /** Last state reported by the voice session actor. */
  backendState: VoiceStageState;
  /** True while TTS audio chunks are still being played (drives the talking visual). */
  playbackActive: boolean;
  muted: boolean;
  /** Typing instead of talking: text composer shown while the voice session stays open and muted. */
  typing: boolean;
  /** Full current partial transcript (replace, never append). */
  partial: string;
  /** Last finalized transcript sent to the conversation. */
  lastTranscript: string;
  /** Dictation mode: finalized transcripts append to the composer draft instead of sending. */
  dictating: boolean;
  /** Tab that owns the session; transcripts, replies and speech stay bound to this tab. */
  ownerTabId: string | null;
  /** Conversation inside the owner tab that voice listens to (null until first bound). */
  ownerConversationId: string | null;
  /** Last assistant reply handed to `voice_speak`. */
  lastReply: string;
  /** Non-fatal notice shown in the voice window (e.g. replies cannot be played). */
  notice: string | null;
  error: string | null;
}

export const initialVoiceState: VoiceUiState = {
  open: false,
  minimized: false,
  status: 'closed',
  sessionId: null,
  backendState: 'idle',
  playbackActive: false,
  muted: false,
  typing: false,
  partial: '',
  lastTranscript: '',
  dictating: false,
  ownerTabId: null,
  ownerConversationId: null,
  lastReply: '',
  notice: null,
  error: null,
};

/**
 * Voice stage UI state. High-rate audio bins are deliberately NOT stored here: events write
 * them straight into `voiceLevels`, which the canvas reads each frame without re-rendering React.
 */
export const useVoiceStore = create<VoiceUiState>(() => ({ ...initialVoiceState }));

/** Mutable per-frame audio buffers: 24 normalized bins for the microphone and TTS playback. */
export const voiceLevels = {
  mic: new Float32Array(AUDIO_LEVEL_BINS),
  playback: new Float32Array(AUDIO_LEVEL_BINS),
};

export function resetVoiceLevels(): void {
  voiceLevels.mic.fill(0);
  voiceLevels.playback.fill(0);
}

export function normalizeVoiceStageState(value: unknown): VoiceStageState | null {
  const text = typeof value === 'string' ? value.trim().toLowerCase() : '';
  return text === 'idle' || text === 'listening' || text === 'thinking' || text === 'talking' ? text : null;
}

export function parseVoiceStyle(value: string | null | undefined): VoiceStyle {
  return value === 'wave' || value === 'pillars' ? value : 'orb';
}

export interface VoiceVisualInput {
  open: boolean;
  status: VoiceSessionStatus;
  backendState: VoiceStageState;
  muted: boolean;
  playbackActive: boolean;
  /** Any chat/agent run currently streaming. */
  chatBusy: boolean;
}

/**
 * Maps backend + app activity onto the four stage visuals:
 * playback amplitude -> talking, in-flight run/transcription -> thinking,
 * active listening -> listening, otherwise idle.
 */
/**
 * True when voice/dictation belongs to the given tab + conversation. A live voice session keeps
 * its owner across tab/chat switches; other contexts never render its panel or receive its
 * transcripts, replies or speech.
 */
export function voiceOwnsContext(
  voice: Pick<VoiceUiState, 'ownerTabId' | 'ownerConversationId' | 'dictating'>,
  tabId: string | null | undefined,
  conversationId: string | null | undefined,
): boolean {
  if (!voice.ownerTabId || voice.ownerTabId !== tabId) return false;
  if (voice.dictating) return true;
  if (!voice.ownerConversationId) return true;
  return voice.ownerConversationId === conversationId;
}

export function resolveVoiceVisualState(input: VoiceVisualInput): VoiceStageState {
  if (!input.open || input.status === 'closed' || input.status === 'error') return 'idle';
  if (input.playbackActive) return 'talking';
  if (input.status === 'starting' || input.chatBusy || input.backendState === 'thinking' || input.backendState === 'talking') {
    return 'thinking';
  }
  if (!input.muted && input.backendState === 'listening') return 'listening';
  return 'idle';
}
