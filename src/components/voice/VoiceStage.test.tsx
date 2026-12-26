import { act, fireEvent } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { AudioChunk, VoiceEvent } from '../../shared/bindings';
import { createAppStore } from '../../store/createAppStore';
import { mockBackend } from '../../test/ipc';
import { renderWithStore, screen, waitFor } from '../../test/render';
import {
  closeVoiceStage, openVoiceStage, resetVoiceRuntime,
} from '../../voice/voiceRuntime';
import { useVoiceStore } from '../../voice/voiceStore';
import { AppShell } from '../layout/AppShell';
import { useMainView } from '../settings/viewStore';
import { VoicePill } from './VoicePill';
import { VoiceStage } from './VoiceStage';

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
  const calls = mockBackend({
    voice_start: args => { channel = args.channel; return 'voice-1'; },
    voice_stop: () => null,
    voice_cancel: () => null,
    voice_set_mode: () => null,
    voice_speak: () => null,
    voice_set_gain: () => null,
    stream_chat: () => null,
    ...handlers,
  });
  const store = createAppStore();
  store.getState().addTab({ title: 'T' });
  return { calls, store, channel: () => channel };
}

beforeEach(() => {
  resetVoiceRuntime();
  useMainView.setState({ view: 'chat', section: 'general' });
});

afterEach(() => {
  resetVoiceRuntime();
});

describe('VoiceStage', () => {
  it('renders the four states, partial transcript, controls and audio settings', async () => {
    const { calls, store, channel } = setup();
    openVoiceStage(store);
    await waitFor(() => expect(useVoiceStore.getState().sessionId).toBe('voice-1'));
    const { user } = renderWithStore(<><VoiceStage /><VoicePill /></>, { store });

    const dialog = screen.getByRole('dialog', { name: 'Voice mode' });
    expect(dialog).toHaveAttribute('data-state', 'listening');
    expect(screen.getByRole('heading', { name: 'Listening' })).toBeInTheDocument();
    expect(screen.getByTestId('voice-status')).toHaveTextContent('Listening');
    expect(screen.getByTestId('voice-visualizer')).toHaveAttribute('data-state', 'listening');

    act(() => {
      emitVoice(channel(), [
        { type: 'state', data: 'thinking' },
        { type: 'transcriptionDelta', data: 'hello wor' },
      ]);
    });
    expect(screen.getByRole('heading', { name: 'Thinking' })).toBeInTheDocument();
    expect(screen.getByTestId('voice-transcript')).toHaveTextContent('hello wor');

    const pcm = new Int16Array(480).fill(6000);
    const chunk: AudioChunk = { seq: 0, pcmBase64: base64Pcm(pcm), sampleRate: 24000, channels: 1, isLast: true };
    act(() => {
      emitVoice(channel(), [{ type: 'state', data: 'talking' }, { type: 'speechAudioChunk', data: chunk }]);
    });
    expect(useVoiceStore.getState().backendState).toBe('talking');
    expect(useVoiceStore.getState().playbackActive).toBe(true);
    expect(screen.getByRole('heading', { name: 'Speaking' })).toBeInTheDocument();
    expect(screen.getByTestId('voice-visualizer')).toHaveAttribute('data-state', 'talking');

    await user.click(screen.getByRole('button', { name: 'Interrupt' }));
    await waitFor(() => expect(calls.some(c => c.cmd === 'voice_cancel' && c.args.sessionId === 'voice-1')).toBe(true));
    expect(screen.getByRole('heading', { name: 'Listening' })).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Mute' }));
    await waitFor(() => expect(calls.some(c => c.cmd === 'voice_set_mode' && c.args.mode === 'muted')).toBe(true));
    expect(screen.getByRole('heading', { name: 'Microphone paused' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Start listening' }));
    await waitFor(() => expect(calls.some(c => c.cmd === 'voice_set_mode' && c.args.mode === 'handsFree')).toBe(true));
    expect(useVoiceStore.getState().muted).toBe(false);

    await user.click(screen.getByRole('button', { name: /Change visualizer style/ }));
    expect(store.getState().settings.voice.style).toBe('wave');
    expect(screen.getByTestId('voice-visualizer')).toHaveAttribute('data-style', 'wave');
    expect(screen.getByRole('button', { name: /Change visualizer style/ })).toHaveTextContent('Style: Wave');

    await user.click(screen.getByRole('button', { name: 'Audio settings' }));
    const popover = screen.getByRole('dialog', { name: 'Audio settings' });
    fireEvent.change(screen.getByLabelText('Mic gain'), { target: { value: '2.5' } });
    expect(store.getState().settings.voice.micGain).toBe(2.5);
    // CODE-42: the gain slider also updates the running capture stream.
    await waitFor(() => expect(
      calls.some(c => c.cmd === 'voice_set_gain' && c.args.sessionId === 'voice-1' && c.args.gain === 2.5),
    ).toBe(true));
    await user.click(screen.getByRole('switch', { name: 'Speak replies automatically' }));
    expect(store.getState().settings.voice.autoSpeak).toBe(false);
    await user.click(screen.getByRole('radio', { name: 'Pillars' }));
    expect(store.getState().settings.voice.style).toBe('pillars');
    expect(popover).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Minimize voice mode' }));
    expect(screen.queryByRole('dialog', { name: 'Voice mode' })).toBeNull();
    const expand = screen.getByRole('button', { name: /Expand voice mode/ });
    expect(screen.getByTestId('voice-pill')).toBeInTheDocument();
    await user.click(expand);
    expect(screen.getByRole('dialog', { name: 'Voice mode' })).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'End' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Voice mode' })).toBeNull());
  });

  it('closes only the audio popover on Escape and keeps stage shortcuts working from buttons', async () => {
    const { calls, store, channel } = setup();
    openVoiceStage(store);
    await waitFor(() => expect(useVoiceStore.getState().sessionId).toBe('voice-1'));
    const { user } = renderWithStore(<VoiceStage />, { store });
    await user.click(screen.getByRole('button', { name: 'Audio settings' }));
    expect(screen.getByRole('dialog', { name: 'Audio settings' })).toBeInTheDocument();
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog', { name: 'Audio settings' })).toBeNull();
    expect(screen.getByRole('dialog', { name: 'Voice mode' })).toBeInTheDocument();

    const styleButton = screen.getByRole('button', { name: /Change visualizer style/ });
    styleButton.focus();
    await user.keyboard('m');
    await waitFor(() => expect(calls.some(c => c.cmd === 'voice_set_mode' && c.args.mode === 'muted')).toBe(true));
    expect(useVoiceStore.getState().muted).toBe(true);
    styleButton.focus();
    act(() => { emitVoice(channel(), [{ type: 'state', data: 'thinking' }]); });
    // UI-6: Space on a control activates that control instead of interrupting.
    await user.keyboard(' ');
    expect(calls.some(c => c.cmd === 'voice_cancel')).toBe(false);
    // With no control focused, Space still interrupts.
    screen.getByRole('dialog', { name: 'Voice mode' }).focus();
    await user.keyboard(' ');
    await waitFor(() => expect(calls.some(c => c.cmd === 'voice_cancel')).toBe(true));
  });

  it('Space on the focused Mute button mutes instead of interrupting (UI-6)', async () => {
    const { calls, store } = setup();
    openVoiceStage(store);
    await waitFor(() => expect(useVoiceStore.getState().sessionId).toBe('voice-1'));
    const { user } = renderWithStore(<VoiceStage />, { store });
    const mute = screen.getByRole('button', { name: 'Mute' });
    mute.focus();
    await user.keyboard(' ');
    await waitFor(() => expect(calls.some(c => c.cmd === 'voice_set_mode' && c.args.mode === 'muted')).toBe(true));
    expect(useVoiceStore.getState().muted).toBe(true);
    expect(calls.some(c => c.cmd === 'voice_cancel')).toBe(false);
  });

  it('shows a playback notice with a link to the output device settings (CODE-40)', async () => {
    const { calls, store, channel } = setup();
    openVoiceStage(store);
    await waitFor(() => expect(useVoiceStore.getState().sessionId).toBe('voice-1'));
    const { user } = renderWithStore(<VoiceStage />, { store });
    act(() => {
      emitVoice(channel(), [{
        type: 'notice', data: 'Replies cannot be played: speaker not found',
      } as unknown as VoiceEvent]);
    });
    expect(screen.getByTestId('voice-notice')).toHaveTextContent('Replies cannot be played: speaker not found');
    expect(useVoiceStore.getState().status).toBe('live');
    await user.click(screen.getByRole('button', { name: 'Output device settings' }));
    expect(useMainView.getState().view).toBe('settings');
    expect(useMainView.getState().section).toBe('voice');
    await waitFor(() => expect(calls.some(c => c.cmd === 'voice_stop')).toBe(true));
  });

  it('shows dictation listening status and partial text, and stops on send and Esc (UI-9)', async () => {
    const { calls, store, channel } = setup();
    const { user } = renderWithStore(<AppShell booted={false} />, { store });
    const dictate = screen.getByRole('button', { name: 'Dictate into message' });
    await user.click(dictate);
    await waitFor(() => expect(useVoiceStore.getState().sessionId).toBe('voice-1'));
    expect(await screen.findByTestId('dictation-status')).toHaveTextContent('Listening…');
    act(() => { emitVoice(channel(), [{ type: 'transcriptionDelta', data: 'hello wor' }]); });
    expect(screen.getByTestId('dictation-status')).toHaveTextContent('hello wor');
    expect(screen.getByTestId('dictation-status')).toHaveAttribute('role', 'status');

    // Sending the message turns the microphone off.
    const tabId = store.getState().activeTabId!;
    act(() => { store.getState().setDraft(tabId, 'hello'); });
    const box = screen.getByRole('textbox', { name: 'Message Slate' });
    box.focus();
    await user.keyboard('{Enter}');
    await waitFor(() => expect(useVoiceStore.getState().dictating).toBe(false));
    await waitFor(() => expect(calls.some(c => c.cmd === 'voice_stop' && c.args.sessionId === 'voice-1')).toBe(true));
    expect(screen.queryByTestId('dictation-status')).toBeNull();

    // Start again, then Esc stops dictation with the finish option.
    await user.click(screen.getByRole('button', { name: 'Dictate into message' }));
    await waitFor(() => expect(useVoiceStore.getState().sessionId).toBe('voice-1'));
    box.focus();
    await user.keyboard('{Escape}');
    await waitFor(() => expect(useVoiceStore.getState().dictating).toBe(false));
    await waitFor(() => expect(
      calls.some(c => c.cmd === 'voice_stop' && c.args.sessionId === 'voice-1' && c.args.finish === true),
    ).toBe(true));
  });

  it('error events mark the session dead so Retry and controls do not target it', async () => {
    const { calls, store, channel } = setup();
    openVoiceStage(store);
    await waitFor(() => expect(useVoiceStore.getState().sessionId).toBe('voice-1'));
    const { user } = renderWithStore(<VoiceStage />, { store });
    act(() => { emitVoice(channel(), [{ type: 'error', data: { kind: 'Io', message: 'microphone unplugged', fatal: true } }]); });
    expect(useVoiceStore.getState().status).toBe('error');
    expect(useVoiceStore.getState().sessionId).toBeNull();
    expect(screen.getByTestId('voice-error')).toHaveTextContent('microphone unplugged');
    expect(calls.some(c => c.cmd === 'voice_set_mode' && c.args.sessionId === 'voice-1')).toBe(false);
    expect(calls.some(c => c.cmd === 'voice_stop' && c.args.sessionId === 'voice-1')).toBe(true);
    await user.click(screen.getByRole('button', { name: 'Retry' }));
    await waitFor(() => expect(calls.filter(c => c.cmd === 'voice_start')).toHaveLength(2));
  });

  it('supports push-to-talk hold and release', async () => {
    const { calls, store } = setup();
    store.getState().updateSettings({ voice: { pushToTalk: true } });
    openVoiceStage(store);
    await waitFor(() => expect(useVoiceStore.getState().sessionId).toBe('voice-1'));
    await waitFor(() => expect(calls.some(c => c.cmd === 'voice_set_mode' && c.args.mode === 'muted')).toBe(true));
    const { user } = renderWithStore(<VoiceStage />, { store });
    const ptt = screen.getByRole('button', { name: 'Hold to talk' });
    fireEvent.pointerDown(ptt, { pointerId: 1 });
    await waitFor(() => expect(calls.some(c => c.cmd === 'voice_set_mode' && c.args.mode === 'pushToTalk')).toBe(true));
    expect(screen.getByRole('button', { name: 'Release to pause' })).toBeInTheDocument();
    fireEvent.pointerUp(ptt);
    await waitFor(() => expect(calls.filter(c => c.cmd === 'voice_set_mode' && c.args.mode === 'muted').length).toBeGreaterThanOrEqual(2));
    expect(useVoiceStore.getState().muted).toBe(true);
    await user.keyboard('m');
    expect(useVoiceStore.getState().muted).toBe(true);
    expect(calls.some(c => c.cmd === 'voice_set_mode' && (c.args.mode === 'handsFree' || c.args.mode === 'pushToTalk'))).toBe(true);
  });

  it('shows start failures honestly, retries and opens voice settings', async () => {
    const { calls, store } = setup({
      voice_start: () => Promise.reject({ kind: 'Config', message: 'no input audio device is available' }),
    });
    openVoiceStage(store);
    await waitFor(() => expect(useVoiceStore.getState().status).toBe('error'));
    const { user } = renderWithStore(<VoiceStage />, { store });
    expect(screen.getByRole('heading', { name: 'Voice unavailable' })).toBeInTheDocument();
    expect(screen.getByTestId('voice-error')).toHaveTextContent('no input audio device is available');
    await user.click(screen.getByRole('button', { name: 'Retry' }));
    await waitFor(() => expect(calls.filter(c => c.cmd === 'voice_start')).toHaveLength(2));
    await waitFor(() => expect(screen.getByTestId('voice-error')).toBeInTheDocument());
    await user.click(screen.getByRole('button', { name: 'Voice settings' }));
    expect(useMainView.getState().view).toBe('settings');
    expect(useMainView.getState().section).toBe('voice');
    expect(useVoiceStore.getState().open).toBe(false);
  });

  it('opens from the composer voice button and Ctrl+M, and closes with End', async () => {
    const { calls, store } = setup();
    const { user } = renderWithStore(<AppShell booted={false} />, { store });
    const composerBtn = screen.getByRole('button', { name: 'Voice mode' });
    expect(composerBtn).toHaveAttribute('aria-pressed', 'false');
    await user.click(composerBtn);
    await waitFor(() => expect(calls.some(c => c.cmd === 'voice_start')).toBe(true));
    expect(await screen.findByRole('dialog', { name: 'Voice mode' })).toBeInTheDocument();
    expect(composerBtn).toHaveAttribute('aria-pressed', 'true');
    await user.click(screen.getByRole('button', { name: 'End' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Voice mode' })).toBeNull());
    await waitFor(() => expect(useVoiceStore.getState().open).toBe(false));

    await user.keyboard('{Control>}m{/Control}');
    await waitFor(() => expect(useVoiceStore.getState().open).toBe(true));
    await user.keyboard('{Control>}m{/Control}');
    await waitFor(() => expect(useVoiceStore.getState().open).toBe(false));
    await waitFor(() => expect(calls.filter(c => c.cmd === 'voice_stop').length).toBeGreaterThanOrEqual(2));
  });

  it('UI-4: names waiting approvals in voice mode and Review minimizes the stage', async () => {
    const { store } = setup();
    openVoiceStage(store);
    await waitFor(() => expect(useVoiceStore.getState().sessionId).toBe('voice-1'));
    const tabId = store.getState().activeTabId!;
    store.getState().addApproval({
      runId: 'r1', callId: 'c1', tabId, conversationId: 'conv',
      toolName: 'edit_file', category: 'edit', argumentsJson: '{}', resolvedTarget: '/ws/a.ts',
      argv: null, tainted: false, requestedAt: 1,
    });
    const { user } = renderWithStore(<VoiceStage />, { store });
    expect(screen.getByTestId('voice-approvals')).toHaveTextContent('Slate needs your approval');
    await user.click(screen.getByRole('button', { name: 'Review' }));
    expect(useVoiceStore.getState().minimized).toBe(true);
  });

  it('is non-modal: title bar, window chrome and rail stay interactive while voice mode is open', async () => {
    const { calls, store } = setup();
    openVoiceStage(store);
    await waitFor(() => expect(useVoiceStore.getState().sessionId).toBe('voice-1'));
    const { user } = renderWithStore(<AppShell />, { store });
    const dialog = await screen.findByRole('dialog', { name: 'Voice mode' });
    expect(dialog).not.toHaveAttribute('aria-modal', 'true');
    expect(screen.getByTestId('titlebar')).not.toHaveAttribute('inert');
    const files = screen.getByRole('button', { name: 'Files' });
    expect(files.closest('[inert]')).toBeNull();
    await user.click(files);
    expect(store.getState().settings.ui.leftPane).toBe('files');
    // The title bar isn't inert and window controls are reachable.
    expect(screen.getByRole('button', { name: 'Minimize' })).not.toHaveAttribute('disabled');
    expect(calls.some(c => c.cmd === 'voice_start')).toBe(true);
  });

  it('opens minimized as a title-bar pill when startMinimized is set', async () => {
    const { store } = setup();
    store.getState().updateSettings({ voice: { startMinimized: true } });
    openVoiceStage(store);
    await waitFor(() => expect(useVoiceStore.getState().sessionId).toBe('voice-1'));
    await waitFor(() => expect(useVoiceStore.getState().backendState).toBe('listening'));
    const { user } = renderWithStore(<><VoiceStage /><VoicePill /></>, { store });
    expect(screen.queryByRole('dialog', { name: 'Voice mode' })).toBeNull();
    expect(screen.getByRole('button', { name: /Expand voice mode \(Listening\)/ })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /Expand voice mode/ }));
    expect(screen.getByRole('dialog', { name: 'Voice mode' })).toBeInTheDocument();
    closeVoiceStage(store);
  });
});
