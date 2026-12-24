import { describe, expect, it } from 'vitest';
import { normalizeVoiceStageState, parseVoiceStyle, resolveVoiceVisualState, type VoiceVisualInput } from './voiceStore';

const base: VoiceVisualInput = {
  open: true, status: 'live', backendState: 'listening', muted: false, playbackActive: false, chatBusy: false,
};

describe('voice visual state', () => {
  it('maps microphone listening to listening and closed/error stages to idle', () => {
    expect(resolveVoiceVisualState(base)).toBe('listening');
    expect(resolveVoiceVisualState({ ...base, open: false })).toBe('idle');
    expect(resolveVoiceVisualState({ ...base, status: 'closed' })).toBe('idle');
    expect(resolveVoiceVisualState({ ...base, status: 'error' })).toBe('idle');
    expect(resolveVoiceVisualState({ ...base, muted: true })).toBe('idle');
    expect(resolveVoiceVisualState({ ...base, backendState: 'idle' })).toBe('idle');
  });

  it('maps in-flight runs, transcription and session start to thinking', () => {
    expect(resolveVoiceVisualState({ ...base, chatBusy: true })).toBe('thinking');
    expect(resolveVoiceVisualState({ ...base, backendState: 'thinking' })).toBe('thinking');
    expect(resolveVoiceVisualState({ ...base, status: 'starting' })).toBe('thinking');
    expect(resolveVoiceVisualState({ ...base, backendState: 'talking' })).toBe('thinking');
  });

  it('maps playback amplitude to talking even while the backend still reports thinking', () => {
    expect(resolveVoiceVisualState({ ...base, playbackActive: true })).toBe('talking');
    expect(resolveVoiceVisualState({ ...base, playbackActive: true, backendState: 'thinking', chatBusy: true })).toBe('talking');
  });

  it('normalizes backend states and styles defensively', () => {
    expect(normalizeVoiceStageState('listening')).toBe('listening');
    expect(normalizeVoiceStageState(' SPEAKING ')).toBeNull();
    expect(normalizeVoiceStageState('talking')).toBe('talking');
    expect(normalizeVoiceStageState('bogus')).toBeNull();
    expect(parseVoiceStyle('wave')).toBe('wave');
    expect(parseVoiceStyle('pillars')).toBe('pillars');
    expect(parseVoiceStyle('nope')).toBe('orb');
    expect(parseVoiceStyle(undefined)).toBe('orb');
  });
});
