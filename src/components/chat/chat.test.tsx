import { act, fireEvent } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import type { ModelSummary, OllamaStreamChunk } from '../../shared/bindings';
import { isOsActionText } from '../../chat/chatController';
import { refreshModels } from '../../chat/models';
import { activeModelOf } from '../../store/slices/models';
import { createAppStore } from '../../store/createAppStore';
import { emitToChannel, mockBackend } from '../../test/ipc';
import { renderWithStore, screen, waitFor, within } from '../../test/render';
import { ChatStage } from '../layout/ChatStage';
import { useMainView } from '../settings/viewStore';

const model = (name: string): ModelSummary => ({ name, modifiedAt: '', sizeBytes: 2_700_000_000, details: { format: 'gguf', family: 'q', families: ['q'], parameterSize: '4B', quantizationLevel: 'Q4' } });
const caps = (name: string, capabilities: string[]) => ({ name, capabilities, thinkingValues: [], thinkingDefault: null });

function setup(handlers: Parameters<typeof mockBackend>[0] = {}) {
  const calls = mockBackend({
    list_models: () => [model('slate-unified'), model('slate-vision')],
    show_model: a => (a.model === 'slate-vision' ? caps('slate-vision', ['completion', 'vision']) : caps('slate-unified', ['completion', 'thinking', 'tools', 'vision'])),
    abort_stream: () => null,
    ...handlers,
  });
  const store = createAppStore();
  store.getState().addTab({ title: 'T' });
  const r = renderWithStore(<ChatStage />, { store });
  return { calls, ...r };
}

const streamWith = (chunks: OllamaStreamChunk[]) => (a: Record<string, unknown>) => { emitToChannel(a.channel, chunks); return null; };
const done = { type: 'done', data: { promptEvalCount: 1, evalCount: 2, totalDurationNs: 1, evalDurationNs: 1 } } as OllamaStreamChunk;

describe('chat screen', () => {
  beforeEach(() => { useMainView.setState({ view: 'chat', section: 'general' }); });

  it('empty hero renders the monogram mark and keeps the heading screen-reader-only', () => {
    setup();
    const mark = screen.getByRole('img', { name: 'slate.' });
    expect(mark).toHaveAttribute('data-slate-mark', 'wordmark');
    expect(mark.querySelector('svg')).not.toBeNull();
    const heading = screen.getByRole('heading', { level: 1, name: 'What are you building?' });
    expect(heading).toHaveClass('sr-only');
    expect(screen.queryByText('Ask Slate to explain, edit or test your project.')).toBeNull();
  });

  it('routes imperative OS actions to the agent but keeps ordinary questions as chat', () => {
    expect(isOsActionText('open notepad')).toBe(true);
    expect(isOsActionText('Create a folder called notes in Documents')).toBe(true);
    expect(isOsActionText('run a PowerShell command to check the date')).toBe(true);
    expect(isOsActionText('How do I start a timer in React?')).toBe(false);
    expect(isOsActionText('Explain what open() does')).toBe(false);
    expect(isOsActionText('How do I copy an array?')).toBe(false);
    expect(isOsActionText('Can you open Notepad?')).toBe(true);
    expect(isOsActionText('Could you create a folder called notes?')).toBe(true);
  });

  it('composer Send uses the authored send-stop icon for both send and stop states', async () => {
    const { user, store } = setup({ stream_chat: () => new Promise(() => {}) });
    await act(() => refreshModels(store));
    expect(screen.getByRole('button', { name: 'Send' }).querySelector('svg.si-send-stop')).toHaveAttribute('data-state', 'send');
    await user.type(screen.getByRole('textbox', { name: 'Message Slate' }), 'go{Enter}');
    const stop = await screen.findByRole('button', { name: 'Stop' });
    expect(stop.querySelector('svg.si-send-stop')).toHaveAttribute('data-state', 'stop');
    await user.click(stop);
    await waitFor(() => expect(screen.getByRole('button', { name: 'Send' }).querySelector('svg.si-send-stop')).toHaveAttribute('data-state', 'send'));
  });

  it('Enter sends, Shift+Enter inserts a newline, reply streams in with thinking collapsed', async () => {
    const { user, store } = setup({
      stream_chat: streamWith([
        { type: 'thinkingDelta', data: 'hmm' },
        { type: 'textDelta', data: 'Hello **world**' },
        done,
      ]),
    });
    await act(() => refreshModels(store));
    const input = screen.getByRole('textbox', { name: 'Message Slate' });
    await user.type(input, 'hi{Shift>}{Enter}{/Shift}there');
    expect(input).toHaveValue('hi\nthere');
    await user.keyboard('{Enter}');
    expect(await screen.findByText('world', {}, { timeout: 3000 })).toBeInTheDocument();
    expect(document.querySelector('[data-role="user"]')).toHaveTextContent('hi');
    const think = await screen.findByTestId('thinking-block');
    const toggle = think.querySelector('button')!;
    await waitFor(() => expect(toggle).toHaveAttribute('aria-expanded', 'false'));
    await user.click(toggle);
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByText('hmm')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Copy reply' })).toBeInTheDocument();
  });

  it('shows Stop while streaming and aborts through abort_stream', async () => {
    const { user, store, calls } = setup({ stream_chat: () => new Promise(() => {}) });
    await act(() => refreshModels(store));
    await user.type(screen.getByRole('textbox', { name: 'Message Slate' }), 'go{Enter}');
    const stop = await screen.findByRole('button', { name: 'Stop' });
    expect(screen.getByTestId('chat-status')).toHaveTextContent('Slate is replying');
    await user.click(stop);
    await waitFor(() => expect(calls.some(c => c.cmd === 'abort_stream')).toBe(true));
    expect(await screen.findByRole('button', { name: 'Send' })).toBeInTheDocument();
    expect(screen.getByText('Stopped')).toBeInTheDocument();
    expect(screen.getByTestId('chat-status')).toHaveTextContent('Reply stopped');
  });

  it('model picker lists models with capability badges, slate-unified default, and switches', async () => {
    const { user, store } = setup();
    await act(() => refreshModels(store));
    const btn = screen.getByRole('button', { name: 'Model: slate-unified' });
    await user.click(btn);
    const opts = await screen.findAllByRole('menuitemradio');
    expect(opts.map(o => o.textContent)).toEqual([expect.stringContaining('slate-unified'), expect.stringContaining('slate-vision')]);
    expect(opts[0]).toHaveTextContent('Thinking');
    expect(opts[0]).toHaveTextContent('Tools');
    expect(opts[0]).toHaveTextContent('Vision');
    expect(opts[1]).toHaveTextContent('Vision');
    await user.click(opts[1]!);
    // Per-thread override: active model changes without mutating the global default.
    expect(activeModelOf(store.getState())).toBe('slate-vision');
    expect(store.getState().settings.defaultModel).toBeNull();
  });

  it('ArrowUp in an empty composer edits the last sent message (PROM-11)', async () => {
    const { user, store } = setup({ stream_chat: streamWith([{ type: 'textDelta', data: 'ok' }, done]) });
    await act(() => refreshModels(store));
    const input = screen.getByRole('textbox', { name: 'Message Slate' });
    await user.type(input, 'first question{Enter}');
    await screen.findByText('ok');
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Stop' })).toBeNull());
    await user.type(screen.getByRole('textbox', { name: 'Message Slate' }), '{ArrowUp}');
    expect(await screen.findByRole('textbox', { name: 'Edit message' })).toHaveValue('first question');
  });

  it('daemon down: notice with copyable ollama serve and retry', async () => {
    const { user, store } = setup({ list_models: () => Promise.reject({ kind: 'OllamaUnavailable', message: 'refused' }) });
    await act(() => refreshModels(store));
    const notice = await screen.findByRole('alert');
    expect(notice).toHaveTextContent('Ollama is not running');
    expect(notice).toHaveTextContent('ollama serve');
    expect(notice.querySelector('button[aria-label="Copy"]')).not.toBeNull();
    await user.click(screen.getByRole('button', { name: /Retry/ }));
  });

  it('old Ollama: shows the core version error with a download link (DRILL-1)', async () => {
    const { store } = setup({
      ollama_version_check: () => Promise.reject({ kind: 'Config', message: 'Ollama 0.8.0 is too old; Slate needs 0.9.0 or newer' }),
    });
    await act(() => refreshModels(store));
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('Ollama 0.8.0 is too old; Slate needs 0.9.0 or newer');
    expect(screen.getByRole('button', { name: 'Download Ollama' })).toBeInTheDocument();
  });

  it('current Ollama: no old-version notice', async () => {
    const { store } = setup({ ollama_version_check: () => '0.17.4' });
    await act(() => refreshModels(store));
    expect(store.getState().ollamaVersionError).toBeNull();
    expect(screen.queryByText(/too old/i)).toBeNull();
  });

  it('no models: recommends importing local models and links to Settings → Models', async () => {
    const { store } = setup({ list_models: () => [] });
    await act(() => refreshModels(store));
    await screen.findByRole('status');
    expect(document.body).toHaveTextContent('No models installed');
    expect(document.body).toHaveTextContent('slate-unified');
    expect(document.body).toHaveTextContent('import-local-models.ps1');
    const open = screen.getByRole('button', { name: /Open Models/ });
    expect(open).toBeInTheDocument();
    await act(async () => { open.click(); });
    expect(await import('../settings/viewStore').then(m => m.useMainView.getState())).toMatchObject({ view: 'settings', section: 'models' });
  });

  it('model-not-found error shows the cause and a Retry that regenerates', async () => {
    let n = 0;
    const { user, store } = setup({
      stream_chat: a => {
        n++;
        if (n === 1) { emitToChannel(a.channel, [{ type: 'error', data: { kind: 'ModelNotFound', message: 'no such model' } }]); return null; }
        emitToChannel(a.channel, [{ type: 'textDelta', data: 'recovered' }, done]); return null;
      },
    });
    await act(() => refreshModels(store));
    await user.type(screen.getByRole('textbox', { name: 'Message Slate' }), 'x{Enter}');
    const err = await screen.findByText('Model not loaded');
    expect(err).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Retry' }));
    expect(await screen.findByText('recovered')).toBeInTheDocument();
  });

  it('version switcher: regenerate adds a version, prev/next step, ends disabled, edit versions the prompt', async () => {
    let n = 0;
    const { user, store } = setup({
      stream_chat: a => { n++; emitToChannel(a.channel, [{ type: 'textDelta', data: `reply ${n}` }, done]); return null; },
    });
    await act(() => refreshModels(store));
    await user.type(screen.getByRole('textbox', { name: 'Message Slate' }), 'hi{Enter}');
    await screen.findByText('reply 1');
    expect(screen.queryByTestId('variant-switcher')).toBeNull();
    await user.click(screen.getByRole('button', { name: /Regenerate/ }));
    await screen.findByText('reply 2');
    const sw = await screen.findByRole('group', { name: 'Reply versions' });
    expect(sw).toHaveTextContent('2/2');
    const prev = screen.getByRole('button', { name: 'Previous version' });
    const next = screen.getByRole('button', { name: 'Next version' });
    expect(next).toBeDisabled();
    prev.focus();
    await user.keyboard('{Enter}');
    expect(await screen.findByText('reply 1')).toBeInTheDocument();
    expect(sw).toHaveTextContent('1/2');
    expect(prev).toBeDisabled();
    await user.click(next);
    expect(await screen.findByText('reply 2')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Edit message' }));
    const ed = screen.getByRole('textbox', { name: 'Edit message' });
    await user.clear(ed);
    await user.type(ed, 'hello');
    await user.click(screen.getByRole('button', { name: /Save/ }));
    await screen.findByText('reply 3');
    const ps = await screen.findByRole('group', { name: 'Message versions' });
    expect(ps).toHaveTextContent('2/2');
    await user.click(within(ps).getByRole('button', { name: 'Previous version' }));
    await waitFor(() => expect(document.querySelector('[data-role="user"]')).toHaveTextContent('hi'));
    expect(ps).toHaveTextContent('1/2');
    expect(await screen.findByText('reply 2')).toBeInTheDocument();
  });

  it('shows a border-only Jump to latest bar above the composer with an unread count', async () => {
    const store = createAppStore();
    store.getState().addTab({ title: 'T' });
    const tabId = store.getState().activeTabId!;
    const cid = store.getState().ensureConversation(tabId);
    const long = 'Answer paragraph that takes up vertical space. '.repeat(12);
    const seeded = Array.from({ length: 24 }, (_, i) => ({
      id: `m-${i}`, role: i % 2 ? 'assistant' : 'user', timestamp: new Date().toISOString(),
      model: i % 2 ? 'slate-unified' : null,
      blocks: [{ type: 'text', id: `b-${i}`, content: i % 2 ? long : `Question ${i}` }],
      tokenUsage: null, attachmentIds: [], status: 'complete', error: null,
      variants: [], activeVariant: 0, source: 'typed',
    }));
    store.getState().setMessages(cid, seeded as never);
    renderWithStore(<ChatStage />, { store });
    const list = await screen.findByTestId('message-list');
    Object.defineProperty(list, 'scrollHeight', { configurable: true, value: 3000 });
    Object.defineProperty(list, 'clientHeight', { configurable: true, value: 600 });
    Object.defineProperty(list, 'scrollTop', { configurable: true, writable: true, value: 0 });
    fireEvent.pointerDown(list);
    fireEvent.scroll(list);
    const jump = await screen.findByRole('button', { name: 'Jump to latest' });
    expect(jump).toHaveTextContent('Jump to latest');
    expect(jump.querySelector('svg')).not.toBeNull();
    expect(jump).not.toHaveTextContent('1');
    // A new assistant message arrives while away: the bar shows a count.
    act(() => {
      store.getState().setMessages(cid, [...seeded, {
        id: 'm-new', role: 'assistant', timestamp: new Date().toISOString(), model: 'slate-unified',
        blocks: [{ type: 'text', id: 'b-new', content: 'New reply' }],
        tokenUsage: null, attachmentIds: [], status: 'complete', error: null,
        variants: [], activeVariant: 0, source: 'typed',
      }] as never);
    });
    const counted = await screen.findByRole('button', { name: 'Jump to latest (1 new message)' });
    expect(counted).toHaveTextContent('1');
    await fireEvent.click(counted);
    await waitFor(() => expect(screen.queryByRole('button', { name: /Jump to latest/ })).toBeNull());
  });
});
