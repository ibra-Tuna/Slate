import { act, fireEvent } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { AudioChunk, VoiceEvent } from '../../shared/bindings';
import { createAppStore } from '../../store/createAppStore';
import { messagesOf } from '../../store/slices/chat';
import { mockBackend } from '../../test/ipc';
import { renderWithStore, screen, waitFor, within } from '../../test/render';
import { preloadVoicePanel } from '../chat/PromptCapsule';
import {
  closeVoiceStage, openVoiceStage, resetVoiceRuntime,
} from '../../voice/voiceRuntime';
import { typeInstead } from '../../voice/voiceActions';
import { useVoiceStore } from '../../voice/voiceStore';
import { AppShell } from '../layout/AppShell';
import { ChatStage } from '../layout/ChatStage';
import { useMainView } from '../settings/viewStore';
import { VoicePill } from './VoicePill';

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

/** Composer + title-bar pill harness (the panel lives inside PromptCapsule). */
function Harness() {
  return <><ChatStage /><VoicePill /></>;
}

beforeEach(() => {
  resetVoiceRuntime();
  useMainView.setState({ view: 'chat', section: 'general' });
});

beforeAll(async () => {
  // Warm the lazy composer panel chunk so assertions do not race the dynamic import.
  await preloadVoicePanel();
});

afterEach(() => {
  resetVoiceRuntime();
});

describe('VoicePanel (composer voice mode)', () => {
  it('replaces the text composer with a transport-only panel and covers the voice states', async () => {
    const { calls, store, channel } = setup();
    openVoiceStage(store);
    await waitFor(() => expect(useVoiceStore.getState().sessionId).toBe('voice-1'));
    const { user } = renderWithStore(<Harness />, { store });

    const dialog = await screen.findByRole('dialog', { name: 'Voice mode' });
    expect(dialog).toHaveAttribute('data-state', 'listening');
    expect(dialog).toHaveAttribute('data-testid', 'voice-panel');
    expect(screen.queryByRole('textbox', { name: 'Message Slate' })).toBeNull();
    expect(screen.getByTestId('voice-status')).toHaveTextContent('Listening');
    expect(screen.getByTestId('voice-visualizer')).toHaveAttribute('data-state', 'listening');
    expect(screen.queryByTestId('voice-transcript')).toBeNull();
    expect(screen.queryByRole('button', { name: /Audio settings/ })).toBeNull();
    expect(screen.queryByRole('button', { name: /Style:/ })).toBeNull();
    expect(screen.queryByRole('button', { name: /Output device settings/ })).toBeNull();
    expect(screen.queryByRole('button', { name: /All voice settings/ })).toBeNull();
    expect(screen.queryByText(/Push to talk|Hands-free/)).toBeNull();

    act(() => {
      emitVoice(channel(), [
        { type: 'state', data: 'thinking' },
        { type: 'transcriptionDelta', data: 'hello wor' },
      ]);
    });
    expect(screen.getByTestId('voice-status')).toHaveTextContent('Thinking');
    expect(screen.getByTestId('voice-transcript')).toHaveTextContent('hello wor');

    act(() => { useVoiceStore.setState({ lastReply: 'Spoken reply' }); });
    const pcm = new Int16Array(480).fill(6000);
    const chunk: AudioChunk = { seq: 0, pcmBase64: base64Pcm(pcm), sampleRate: 24000, channels: 1, isLast: true };
    act(() => {
      emitVoice(channel(), [{ type: 'state', data: 'talking' }, { type: 'speechAudioChunk', data: chunk }]);
    });
    expect(useVoiceStore.getState().backendState).toBe('talking');
    expect(useVoiceStore.getState().playbackActive).toBe(true);
    expect(screen.getByTestId('voice-status')).toHaveTextContent('Speaking');
    expect(screen.getByTestId('voice-visualizer')).toHaveAttribute('data-state', 'talking');
    expect(screen.getByTestId('voice-transcript')).toHaveTextContent('Spoken reply');

    await user.click(screen.getByRole('button', { name: 'Interrupt' }));
    await waitFor(() => expect(calls.some(c => c.cmd === 'voice_cancel' && c.args.sessionId === 'voice-1')).toBe(true));
    expect(screen.getByTestId('voice-status')).toHaveTextContent('Listening');

    await user.click(screen.getByRole('button', { name: 'Mute' }));
    await waitFor(() => expect(calls.some(c => c.cmd === 'voice_set_mode' && c.args.mode === 'muted')).toBe(true));
    expect(screen.getByTestId('voice-status')).toHaveTextContent('Paused');
    await user.click(screen.getByRole('button', { name: 'Listen' }));
    await waitFor(() => expect(calls.some(c => c.cmd === 'voice_set_mode' && c.args.mode === 'handsFree')).toBe(true));
    expect(useVoiceStore.getState().muted).toBe(false);

    await user.click(screen.getByRole('button', { name: 'Minimize voice mode' }));
    expect(screen.queryByTestId('voice-panel')).toBeNull();
    const expand = screen.getByRole('button', { name: /Expand voice mode/ });
    expect(screen.getByTestId('voice-pill')).toBeInTheDocument();
    await user.click(expand);
    expect(await screen.findByTestId('voice-panel')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'End' }));
    await waitFor(() => expect(screen.queryByTestId('voice-panel')).toBeNull());
    expect(useVoiceStore.getState().open).toBe(false);
  });

  it('Type instead shows the text composer, mutes the mic, ignores transcripts and Use voice resumes', async () => {
    const { calls, store, channel } = setup();
    openVoiceStage(store);
    await waitFor(() => expect(useVoiceStore.getState().sessionId).toBe('voice-1'));
    const { user } = renderWithStore(<Harness />, { store });
    await user.click(await screen.findByRole('button', { name: 'Type instead' }));

    expect(screen.queryByTestId('voice-panel')).toBeNull();
    expect(screen.getByRole('textbox', { name: 'Message Slate' })).toBeInTheDocument();
    expect(screen.getByTestId('voice-pill')).toHaveTextContent('Paused');
    expect(useVoiceStore.getState().typing).toBe(true);
    await waitFor(() => expect(calls.some(c => c.cmd === 'voice_set_mode' && c.args.sessionId === 'voice-1' && c.args.mode === 'muted')).toBe(true));
    expect(useVoiceStore.getState().muted).toBe(true);

    // Typing must not trigger the stage shortcuts and late transcripts are ignored.
    const box = screen.getByRole('textbox', { name: 'Message Slate' });
    box.focus();
    await user.keyboard('m');
    expect(box).toHaveValue('m');
    expect(calls.some(c => c.cmd === 'voice_cancel')).toBe(false);
    const tabId = store.getState().activeTabId!;
    const conversationId = store.getState().ensureConversation(tabId);
    act(() => {
      emitVoice(channel(), [{ type: 'transcriptFinal', data: 'should be ignored' }]);
    });
    expect(useVoiceStore.getState().partial).toBe('');
    expect(useVoiceStore.getState().lastTranscript).toBe('');
    expect(messagesOf(store.getState(), conversationId)).toHaveLength(0);

    await user.click(screen.getByRole('button', { name: 'Use voice' }));
    await waitFor(() => expect(screen.getByTestId('voice-panel')).toBeInTheDocument());
    expect(useVoiceStore.getState().typing).toBe(false);
    await waitFor(() => expect(calls.some(c => c.cmd === 'voice_set_mode' && c.args.mode === 'handsFree')).toBe(true));
    expect(useVoiceStore.getState().muted).toBe(false);
    expect(screen.getByTestId('voice-status')).toHaveTextContent('Listening');
  });

  it('pill on Settings returns to Chat, reopens the panel and resumes listening', async () => {
    const { calls, store } = setup();
    openVoiceStage(store);
    await waitFor(() => expect(useVoiceStore.getState().sessionId).toBe('voice-1'));
    const { user } = renderWithStore(<Harness />, { store });
    await user.click(await screen.findByRole('button', { name: 'Type instead' }));
    await waitFor(() => expect(useVoiceStore.getState().muted).toBe(true));
    act(() => { useMainView.getState().setView('settings', 'models'); });

    expect(screen.queryByTestId('voice-panel')).toBeNull();
    const pill = await screen.findByTestId('voice-pill');
    expect(pill).toHaveTextContent('Paused');
    await user.click(screen.getByRole('button', { name: /Expand voice mode/ }));
    expect(useMainView.getState().view).toBe('chat');
    expect(await screen.findByTestId('voice-panel')).toBeInTheDocument();
    await waitFor(() => expect(calls.some(c => c.cmd === 'voice_set_mode' && c.args.mode === 'handsFree')).toBe(true));
    expect(useVoiceStore.getState().typing).toBe(false);
  });

  it('keeps the session running while on Settings/Models and shows only the pill', async () => {
    const { calls, store } = setup();
    openVoiceStage(store);
    await waitFor(() => expect(useVoiceStore.getState().sessionId).toBe('voice-1'));
    useMainView.setState({ view: 'settings', section: 'voice' });
    renderWithStore(<Harness />, { store });
    expect(screen.queryByTestId('voice-panel')).toBeNull();
    expect(screen.getByTestId('voice-pill')).toHaveTextContent('Listening');
    expect(screen.getByTestId('voice-pill')).toBeInTheDocument();
    expect(calls.some(c => c.cmd === 'voice_stop')).toBe(false);
    expect(useVoiceStore.getState().open).toBe(true);
  });

  it('M/Space shortcuts work in the panel and Escape ends voice through the layer stack', async () => {
    const { calls, store } = setup();
    openVoiceStage(store);
    await waitFor(() => expect(useVoiceStore.getState().sessionId).toBe('voice-1'));
    const { user } = renderWithStore(<Harness />, { store });
    const dialog = await screen.findByTestId('voice-panel');
    dialog.focus();
    await user.keyboard('m');
    await waitFor(() => expect(useVoiceStore.getState().muted).toBe(true));

    // UI-6: Space on a focused control activates that control instead of interrupting.
    const listen = screen.getByRole('button', { name: 'Listen' });
    listen.focus();
    await user.keyboard(' ');
    expect(calls.some(c => c.cmd === 'voice_cancel')).toBe(false);
    // With no control focused, Space still interrupts.
    dialog.focus();
    await user.keyboard(' ');
    await waitFor(() => expect(calls.some(c => c.cmd === 'voice_cancel')).toBe(true));

    dialog.focus();
    await user.keyboard('{Escape}');
    await waitFor(() => expect(useVoiceStore.getState().open).toBe(false));
    expect(calls.some(c => c.cmd === 'voice_stop')).toBe(true);
  });

  it('notice has one action that opens Settings → Voice without closing the session', async () => {
    const { calls, store, channel } = setup();
    openVoiceStage(store);
    await waitFor(() => expect(useVoiceStore.getState().sessionId).toBe('voice-1'));
    const { user } = renderWithStore(<Harness />, { store });
    act(() => {
      emitVoice(channel(), [{
        type: 'notice', data: 'Replies cannot be played: speaker not found',
      } as unknown as VoiceEvent]);
    });
    const notice = await screen.findByTestId('voice-notice');
    expect(notice).toHaveTextContent('Replies cannot be played: speaker not found');
    expect(notice.querySelectorAll('button')).toHaveLength(1);
    await user.click(screen.getByRole('button', { name: 'Voice settings' }));
    expect(useMainView.getState().view).toBe('settings');
    expect(useMainView.getState().section).toBe('voice');
    expect(useVoiceStore.getState().open).toBe(true);
    expect(calls.some(c => c.cmd === 'voice_stop')).toBe(false);
  });

  it('error events mark the session dead and show only Retry', async () => {
    const { calls, store, channel } = setup();
    openVoiceStage(store);
    await waitFor(() => expect(useVoiceStore.getState().sessionId).toBe('voice-1'));
    const { user } = renderWithStore(<Harness />, { store });
    act(() => { emitVoice(channel(), [{ type: 'error', data: { kind: 'Io', message: 'microphone unplugged', fatal: true } }]); });
    expect(useVoiceStore.getState().status).toBe('error');
    expect(useVoiceStore.getState().sessionId).toBeNull();
    const panel = await screen.findByTestId('voice-error');
    expect(panel).toHaveTextContent('microphone unplugged');
    expect(panel.querySelectorAll('button')).toHaveLength(1);
    expect(screen.queryByRole('button', { name: 'Voice settings' })).toBeNull();
    expect(screen.getByTestId('voice-status')).toHaveTextContent('Offline');
    await user.click(screen.getByRole('button', { name: 'Retry' }));
    await waitFor(() => expect(calls.filter(c => c.cmd === 'voice_start')).toHaveLength(2));
  });

  it('supports push-to-talk hold and release', async () => {
    const { calls, store } = setup();
    store.getState().updateSettings({ voice: { pushToTalk: true } });
    openVoiceStage(store);
    await waitFor(() => expect(useVoiceStore.getState().sessionId).toBe('voice-1'));
    await waitFor(() => expect(calls.some(c => c.cmd === 'voice_set_mode' && c.args.mode === 'muted')).toBe(true));
    renderWithStore(<Harness />, { store });
    const ptt = screen.getByRole('button', { name: 'Hold to talk' });
    fireEvent.pointerDown(ptt, { pointerId: 1 });
    await waitFor(() => expect(calls.some(c => c.cmd === 'voice_set_mode' && c.args.mode === 'pushToTalk')).toBe(true));
    expect(screen.getByRole('button', { name: 'Release to pause' })).toBeInTheDocument();
    fireEvent.pointerUp(ptt);
    await waitFor(() => expect(calls.filter(c => c.cmd === 'voice_set_mode' && c.args.mode === 'muted').length).toBeGreaterThanOrEqual(2));
    expect(useVoiceStore.getState().muted).toBe(true);
  });

  it('shows start failures honestly with Retry only', async () => {
    const { calls, store } = setup({
      voice_start: () => Promise.reject({ kind: 'Config', message: 'no input audio device is available' }),
    });
    openVoiceStage(store);
    await waitFor(() => expect(useVoiceStore.getState().status).toBe('error'));
    renderWithStore(<Harness />, { store });
    await screen.findByTestId('voice-error');
    expect(screen.getByTestId('voice-status')).toHaveTextContent('Offline');
    expect(screen.getByTestId('voice-error')).toHaveTextContent('no input audio device is available');
    expect(screen.queryByRole('button', { name: 'Voice settings' })).toBeNull();
    const retry = screen.getByRole('button', { name: 'Retry' });
    expect(screen.getByTestId('voice-error').querySelectorAll('button')).toHaveLength(1);
    await retry.click();
    await waitFor(() => expect(calls.filter(c => c.cmd === 'voice_start')).toHaveLength(2));
  });

  it('opens from the composer voice button and Ctrl+M, and closes with End', async () => {
    const { calls, store } = setup();
    const { user } = renderWithStore(<AppShell booted={false} />, { store });
    const composerBtn = screen.getByRole('button', { name: 'Voice mode' });
    expect(composerBtn).toHaveAttribute('aria-pressed', 'false');
    await user.click(composerBtn);
    await waitFor(() => expect(calls.some(c => c.cmd === 'voice_start')).toBe(true));
    expect(await screen.findByTestId('voice-panel')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'End' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'End' }));
    await waitFor(() => expect(screen.queryByTestId('voice-panel')).toBeNull());
    await waitFor(() => expect(useVoiceStore.getState().open).toBe(false));

    await user.keyboard('{Control>}m{/Control}');
    await waitFor(() => expect(useVoiceStore.getState().open).toBe(true));
    await user.keyboard('{Control>}m{/Control}');
    await waitFor(() => expect(useVoiceStore.getState().open).toBe(false));
  });

  it('UI-4: names waiting approvals and Review minimizes to the pill', async () => {
    const { store } = setup();
    openVoiceStage(store);
    await waitFor(() => expect(useVoiceStore.getState().sessionId).toBe('voice-1'));
    const tabId = store.getState().activeTabId!;
    store.getState().addApproval({
      runId: 'r1', callId: 'c1', tabId, conversationId: 'conv',
      toolName: 'edit_file', category: 'edit', argumentsJson: '{}', resolvedTarget: '/ws/a.ts',
      argv: null, tainted: false, requestedAt: 1,
    });
    const { user } = renderWithStore(<Harness />, { store });
    expect(screen.getByTestId('voice-approvals')).toHaveTextContent('Slate needs your approval');
    await user.click(within(await screen.findByTestId('voice-approvals')).getByRole('button', { name: 'Review' }));
    await waitFor(() => expect(useVoiceStore.getState().muted).toBe(true));
    expect(useVoiceStore.getState().typing).toBe(true);
    expect(useVoiceStore.getState().minimized).toBe(true);
    expect(screen.queryByTestId('voice-panel')).toBeNull();
    expect(screen.getByTestId('voice-pill')).toBeInTheDocument();
  });

  it('is non-modal: title bar, window chrome and rail stay interactive while voice mode is open', async () => {
    const { calls, store } = setup();
    openVoiceStage(store);
    await waitFor(() => expect(useVoiceStore.getState().sessionId).toBe('voice-1'));
    const { user } = renderWithStore(<AppShell />, { store });
    const dialog = await screen.findByTestId('voice-panel');
    expect(dialog).not.toHaveAttribute('aria-modal', 'true');
    expect(screen.getByTestId('titlebar')).not.toHaveAttribute('inert');
    const files = screen.getByRole('button', { name: 'Files' });
    expect(files.closest('[inert]')).toBeNull();
    await user.click(files);
    expect(store.getState().settings.ui.leftPane).toBe('files');
    expect(screen.getByRole('button', { name: 'Minimize' })).not.toHaveAttribute('disabled');
    expect(calls.some(c => c.cmd === 'voice_start')).toBe(true);
  });

  it('opens minimized as a title-bar pill when startMinimized is set', async () => {
    const { store } = setup();
    store.getState().updateSettings({ voice: { startMinimized: true } });
    openVoiceStage(store);
    await waitFor(() => expect(useVoiceStore.getState().sessionId).toBe('voice-1'));
    await waitFor(() => expect(useVoiceStore.getState().backendState).toBe('listening'));
    const { user } = renderWithStore(<Harness />, { store });
    expect(screen.queryByTestId('voice-panel')).toBeNull();
    expect(screen.getByRole('button', { name: /Expand voice mode \(Listening\)/ })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /Expand voice mode/ }));
    expect(await screen.findByTestId('voice-panel')).toBeInTheDocument();
    closeVoiceStage(store);
  });

  it('dictation still listens in the text composer and stops on send and Esc', async () => {
    const { calls, store, channel } = setup();
    const { user } = renderWithStore(<AppShell booted={false} />, { store });
    const dictate = screen.getByRole('button', { name: 'Dictate into message' });
    await user.click(dictate);
    await waitFor(() => expect(useVoiceStore.getState().sessionId).toBe('voice-1'));
    expect(await screen.findByTestId('dictation-status')).toHaveTextContent('Listening…');
    act(() => { emitVoice(channel(), [{ type: 'transcriptionDelta', data: 'hello wor' }]); });
    expect(screen.getByTestId('dictation-status')).toHaveTextContent('hello wor');
    const box = screen.getByRole('textbox', { name: 'Message Slate' });
    box.focus();
    await user.keyboard('{Escape}');
    await waitFor(() => expect(useVoiceStore.getState().dictating).toBe(false));
    await waitFor(() => expect(calls.some(c => c.cmd === 'voice_stop' && c.args.finish === true)).toBe(true));
  });

  it('Ctrl+M while typing instead resumes the panel instead of ending the session', async () => {
    const { calls, store } = setup();
    openVoiceStage(store);
    await waitFor(() => expect(useVoiceStore.getState().sessionId).toBe('voice-1'));
    const { user } = renderWithStore(<AppShell booted={false} />, { store });
    await user.click(await screen.findByRole('button', { name: 'Type instead' }));
    await waitFor(() => expect(useVoiceStore.getState().muted).toBe(true));
    await user.keyboard('{Control>}m{/Control}');
    expect(await screen.findByTestId('voice-panel')).toBeInTheDocument();
    expect(useVoiceStore.getState().open).toBe(true);
    expect(useVoiceStore.getState().typing).toBe(false);
    await waitFor(() => expect(calls.some(c => c.cmd === 'voice_set_mode' && c.args.mode === 'handsFree')).toBe(true));
    expect(calls.some(c => c.cmd === 'voice_stop')).toBe(false);
  });

  it('a fatal error while typing surfaces the error panel with Retry', async () => {
    const { store, channel } = setup();
    openVoiceStage(store);
    await waitFor(() => expect(useVoiceStore.getState().sessionId).toBe('voice-1'));
    const { user } = renderWithStore(<Harness />, { store });
    await user.click(await screen.findByRole('button', { name: 'Type instead' }));
    await waitFor(() => expect(useVoiceStore.getState().typing).toBe(true));
    act(() => { emitVoice(channel(), [{ type: 'error', data: { kind: 'Io', message: 'microphone unplugged', fatal: true } }]); });
    expect(useVoiceStore.getState().typing).toBe(false);
    expect(await screen.findByTestId('voice-error')).toHaveTextContent('microphone unplugged');
    expect(screen.getByRole('button', { name: 'Retry' })).toBeInTheDocument();
  });

  it('keeps transcripts behind a disclosure while showing the live partial subtly', async () => {
    const { store, channel } = setup();
    openVoiceStage(store);
    await waitFor(() => expect(useVoiceStore.getState().sessionId).toBe('voice-1'));
    const { user } = renderWithStore(<Harness />, { store });
    act(() => { emitVoice(channel(), [{ type: 'transcriptionDelta', data: 'hello wor' }]); });
    expect(screen.getByTestId('voice-partial')).toHaveTextContent('hello wor');
    expect(screen.getByTestId('voice-transcript')).not.toBeVisible();
    await user.click(screen.getByRole('button', { name: 'Transcript' }));
    expect(screen.getByTestId('voice-transcript')).toBeVisible();
    expect(screen.getByTestId('voice-transcript')).toHaveTextContent('hello wor');
    await user.click(screen.getByRole('button', { name: 'Transcript' }));
    expect(screen.getByTestId('voice-transcript')).not.toBeVisible();
  });

  it('shows an ownership strip on another chat with Return and Move here', async () => {
    const { store } = setup();
    const tabA = store.getState().addTab({ title: 'Project A' });
    store.getState().setActiveTab(tabA);
    openVoiceStage(store);
    await waitFor(() => expect(useVoiceStore.getState().sessionId).toBe('voice-1'));
    const tabB = store.getState().addTab({ title: 'Project B' });
    expect(store.getState().activeTabId).toBe(tabB);
    const { user } = renderWithStore(<Harness />, { store });
    expect(screen.queryByTestId('voice-panel')).toBeNull();
    const strip = await screen.findByTestId('voice-elsewhere');
    expect(strip).toHaveTextContent('Voice is active in');
    await user.click(within(strip).getByRole('button', { name: 'Move here' }));
    await waitFor(() => expect(useVoiceStore.getState().ownerTabId).toBe(tabB));
    expect(await screen.findByTestId('voice-panel')).toBeInTheDocument();
  });

  it('Type instead via the facade keeps the session open', async () => {
    const { store } = setup();
    openVoiceStage(store);
    await waitFor(() => expect(useVoiceStore.getState().sessionId).toBe('voice-1'));
    act(() => { typeInstead(store); });
    expect(useVoiceStore.getState().typing).toBe(true);
    expect(useVoiceStore.getState().open).toBe(true);
  });
});
