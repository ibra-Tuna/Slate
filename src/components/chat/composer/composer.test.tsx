import { act, fireEvent } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import type { ModelSummary, OllamaStreamChunk } from '../../../shared/bindings';
import { refreshModels } from '../../../chat/models';
import { MAX_ATTACHMENT_BYTES } from '../../../chat/composerAttachments';
import { createAppStore } from '../../../store/createAppStore';
import { composerOf } from '../../../store/slices/composer';
import { emitToChannel, mockBackend } from '../../../test/ipc';
import { renderWithStore, screen, waitFor, within } from '../../../test/render';
import { ChatStage } from '../../layout/ChatStage';

const model = (name: string): ModelSummary => ({ name, modifiedAt: '', sizeBytes: 1, details: { format: 'gguf', family: 'q', families: ['q'], parameterSize: '4B', quantizationLevel: 'Q4' } });
const caps = (name: string) => ({ name, capabilities: ['completion', 'vision'], thinkingValues: [], thinkingDefault: null });
const done = { type: 'done', data: { promptEvalCount: 1, evalCount: 2, totalDurationNs: 1, evalDurationNs: 1 } } as OllamaStreamChunk;
const file = (name: string, type: string, size = 4) => new File([new Uint8Array(size)], name, { type });

function setup(handlers: Parameters<typeof mockBackend>[0] = {}) {
  const calls = mockBackend({
    list_models: () => [model('slate-chat')],
    show_model: () => caps('slate-chat'),
    abort_stream: () => null,
    list_skills: () => [
      { name: 'review', description: 'Review the diff', path: 'a', enabled: true, contentHash: '1', frontmatter: {} },
      { name: 'test', description: 'Run tests', path: 'b', enabled: true, contentHash: '2', frontmatter: {} },
    ],
    read_directory: () => [{ path: 'src', name: 'src', isDir: true, children: [
      { path: 'src/App.tsx', name: 'App.tsx', isDir: false, children: null },
      { path: 'src/main.tsx', name: 'main.tsx', isDir: false, children: null },
    ] }],
    attachment_put: () => ({ id: 'id_1', fileName: 'x', mimeType: 'text/plain', relativePath: 'x', sizeBytes: 4 }),
    remove_attachment: () => null,
    stream_chat: a => { emitToChannel(a.channel, [{ type: 'textDelta', data: 'ok' }, done]); return null; },
    ...handlers,
  });
  const store = createAppStore();
  store.getState().addTab({ title: 'T' });
  const r = renderWithStore(<ChatStage />, { store });
  return { calls, ...r };
}
const box = () => screen.getByRole('textbox', { name: 'Message Slate' });
const tab = (store: ReturnType<typeof createAppStore>) => store.getState().activeTabId!;

describe('composer attachments', () => {
  it('file picker adds a chip, uploads once, and remove calls remove_attachment', async () => {
    const { user, store, calls } = setup();
    await act(() => refreshModels(store));
    await user.upload(screen.getByTestId('file-input'), file('notes.txt', 'text/plain'));
    const list = await screen.findByRole('list', { name: 'Attachments' });
    await waitFor(() => expect(composerOf(store.getState(), tab(store)).attachments[0]?.status).toBe('ready'));
    expect(list).toHaveTextContent('notes.txt');
    expect(calls.filter(c => c.cmd === 'attachment_put')).toHaveLength(1);
    await user.click(screen.getByRole('button', { name: 'Remove notes.txt' }));
    expect(screen.queryByRole('list', { name: 'Attachments' })).toBeNull();
    expect(calls.some(c => c.cmd === 'remove_attachment')).toBe(true);
  });

  it('oversize file shows a size-limit message and blocks sending', async () => {
    const { user, store, calls } = setup();
    await act(() => refreshModels(store));
    await user.upload(screen.getByTestId('file-input'), file('big.bin', 'application/octet-stream', MAX_ATTACHMENT_BYTES + 1));
    expect((await screen.findAllByText(/Too large/)).length).toBeGreaterThan(0);
    expect(screen.getByRole('button', { name: 'Send' })).toBeDisabled();
    expect(calls.some(c => c.cmd === 'attachment_put')).toBe(false);
  });

  it('pasted image becomes an image chip; attachments-only send is enabled and sends', async () => {
    const { user, store, calls } = setup();
    await act(() => refreshModels(store));
    const img = file('shot.png', 'image/png');
    fireEvent.paste(box(), { clipboardData: { files: [img], getData: () => '' } });
    await waitFor(() => expect(composerOf(store.getState(), tab(store)).attachments[0]?.status).toBe('ready'));
    const send = screen.getByRole('button', { name: 'Send' });
    expect(send).toBeEnabled();
    await user.click(send);
    await waitFor(() => expect(calls.some(c => c.cmd === 'stream_chat')).toBe(true));
    expect(composerOf(store.getState(), tab(store)).attachments).toHaveLength(0);
  });

  it('PASTE-4K: a 4001 char paste becomes a text chip and Show in field restores it', async () => {
    const { user, store } = setup();
    await act(() => refreshModels(store));
    const big = 'a'.repeat(4001);
    fireEvent.paste(box(), { clipboardData: { files: [], getData: () => big } });
    expect(await screen.findByText(/Pasted text/)).toBeInTheDocument();
    expect(box()).toHaveValue('');
    await user.click(screen.getByRole('button', { name: 'Show in field' }));
    expect(box()).toHaveValue(big);
    expect(composerOf(store.getState(), tab(store)).attachments).toHaveLength(0);
  });

  it('drag over the window shows the drop overlay and drop attaches', async () => {
    const { store } = setup();
    await act(() => refreshModels(store));
    const dt = { types: ['Files'], files: [file('d.txt', 'text/plain')] };
    fireEvent.dragEnter(window, { dataTransfer: dt });
    expect(await screen.findByTestId('drop-overlay')).toBeInTheDocument();
    fireEvent.drop(window, { dataTransfer: dt });
    await waitFor(() => expect(composerOf(store.getState(), tab(store)).attachments).toHaveLength(1));
    expect(screen.queryByTestId('drop-overlay')).toBeNull();
  });

  it('resets the drop overlay when dragleave lacks dataTransfer types and on dragend', async () => {
    const { store } = setup();
    await act(() => refreshModels(store));
    fireEvent.dragEnter(window, { dataTransfer: { types: ['Files'], files: [] } });
    expect(await screen.findByTestId('drop-overlay')).toBeInTheDocument();
    fireEvent.dragLeave(window, { dataTransfer: { types: [] } });
    expect(screen.queryByTestId('drop-overlay')).toBeNull();
    fireEvent.dragEnter(window, { dataTransfer: { types: ['Files'], files: [] } });
    expect(await screen.findByTestId('drop-overlay')).toBeInTheDocument();
    fireEvent(window, new Event('dragend'));
    expect(screen.queryByTestId('drop-overlay')).toBeNull();
  });
});

describe('composer bar', () => {
  it('keeps the documented control order and accessible names', async () => {
    const { store } = setup();
    await act(() => refreshModels(store));
    const names = within(screen.getByTestId('capsule')).getAllByRole('button').slice(0, 4)
      .map(button => button.getAttribute('aria-label') ?? button.textContent);
    expect(names).toEqual(['file', 'skill', 'Attach files', 'Commands']);
  });
});

describe('composer menus', () => {
  it('@ opens a file listbox, arrows move, Enter inserts, Esc closes', async () => {
    const { user, store } = setup();
    await act(() => refreshModels(store));
    await user.type(box(), 'see @ma');
    const list = await screen.findByRole('listbox', { name: 'Files' });
    await waitFor(() => expect(within(list).getAllByRole('option')[0]).toHaveTextContent('main.tsx'));
    expect(list.closest('[data-testid="capsule"]')).toBeNull();
    expect(list.closest('[data-testid="trigger-menu"]')?.parentElement).toBe(document.body);
    expect(box()).toHaveAttribute('aria-controls', 'composer-menu');
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('listbox')).toBeNull();
    await user.type(box(), '{Backspace}{Backspace}');
    await user.type(box(), 'A');
    const list2 = await screen.findByRole('listbox', { name: 'Files' });
    expect(within(list2).getAllByRole('option')[0]).toHaveTextContent('App.tsx');
    await user.keyboard('{Enter}');
    expect(box()).toHaveValue('see @src/App.tsx ');
    expect(screen.queryByRole('listbox')).toBeNull();
  });

  it('/ opens skills; ArrowDown selects the next; Enter inserts the command', async () => {
    const { user, store } = setup();
    await act(() => refreshModels(store));
    await user.type(box(), '/');
    const list = await screen.findByRole('listbox', { name: 'Slash commands' });
    await waitFor(() => expect(within(list).getAllByRole('option')).toHaveLength(2));
    await user.keyboard('{ArrowDown}');
    expect(within(list).getAllByRole('option')[1]).toHaveAttribute('aria-selected', 'true');
    await user.keyboard('{Enter}');
    expect(box()).toHaveValue('/test ');
  });

  it('menus portal to document.body; hover and pointer pick keep textarea focus; blur closes', async () => {
    const { user, store } = setup();
    await act(() => refreshModels(store));
    await user.type(box(), '/');
    const list = await screen.findByRole('listbox', { name: 'Slash commands' });
    await waitFor(() => expect(within(list).getAllByRole('option')).toHaveLength(2));
    const menu = screen.getByTestId('trigger-menu');
    expect(menu.parentElement).toBe(document.body);
    expect(menu.closest('[data-testid="capsule"]')).toBeNull();
    expect(box()).toHaveFocus();
    const options = within(list).getAllByRole('option');
    const second = options[1]!;
    fireEvent.mouseEnter(second);
    expect(second).toHaveAttribute('aria-selected', 'true');
    expect(box()).toHaveFocus();
    fireEvent.mouseDown(second);
    expect(box()).toHaveValue('/test ');
    await waitFor(() => expect(box()).toHaveFocus());
    expect(screen.queryByTestId('trigger-menu')).toBeNull();
    await user.type(box(), '@');
    await screen.findByRole('listbox', { name: 'Files' });
    fireEvent.blur(box());
    expect(screen.queryByTestId('trigger-menu')).toBeNull();
  });

  it('an email address does not open a menu', async () => {
    const { user, store } = setup();
    await act(() => refreshModels(store));
    await user.type(box(), 'me@example.com');
    expect(screen.queryByRole('listbox')).toBeNull();
  });

  it('/ says Skills unavailable when the backend command is missing and retries after closing', async () => {
    let attempts = 0;
    const { user, store } = setup({
      list_skills: () => { attempts += 1; return Promise.reject({ kind: 'Internal', message: 'unmocked command: list_skills' }); },
    });
    await act(() => refreshModels(store));
    await user.type(box(), '/');
    expect(await screen.findByRole('status')).toHaveTextContent('Skills unavailable');
    await user.clear(box());
    await user.type(box(), '/');
    await waitFor(() => expect(attempts).toBeGreaterThanOrEqual(2));
    expect(await screen.findByRole('status')).toHaveTextContent('Skills unavailable');
  });

  it('clears the file mention cache when switching project tabs', async () => {
    const { user, store, calls } = setup();
    await act(() => refreshModels(store));
    const firstTab = tab(store);
    await user.type(box(), '@');
    await waitFor(() => expect(calls.some(c => c.cmd === 'read_directory' && c.args.tabId === firstTab)).toBe(true));
    const secondTab = store.getState().addTab({ title: 'Second' });
    await user.type(box(), '@');
    await waitFor(() => expect(calls.some(c => c.cmd === 'read_directory' && c.args.tabId === secondTab)).toBe(true));
  });
});

describe('queued chip and edit & resend', () => {
  it('shows a queued chip while streaming and Cancel removes it', async () => {
    const { user, store } = setup({ stream_chat: () => new Promise(() => {}) });
    await act(() => refreshModels(store));
    await user.type(box(), 'first{Enter}');
    await screen.findByRole('button', { name: 'Stop' });
    await user.type(box(), 'second{Enter}');
    const chip = await screen.findByTestId('queued-chip');
    expect(chip).toHaveTextContent('second');
    await user.click(within(chip).getByRole('button', { name: 'Cancel queued message' }));
    expect(screen.queryByTestId('queued-chip')).toBeNull();
    expect(composerOf(store.getState(), tab(store)).queued).toBeNull();
  });

  it('Edit on a user message opens an editor; Save & resend starts a new reply', async () => {
    let n = 0;
    const { user, store, calls } = setup({
      stream_chat: a => { n++; emitToChannel(a.channel, [{ type: 'textDelta', data: `reply${n}` }, done]); return null; },
    });
    await act(() => refreshModels(store));
    await user.type(box(), 'original{Enter}');
    await screen.findByText('reply1');
    await user.click(screen.getByRole('button', { name: 'Edit message' }));
    const editor = screen.getByRole('textbox', { name: 'Edit message' });
    expect(editor).toHaveValue('original');
    expect(screen.getByRole('button', { name: /Save/ })).toBeDisabled();
    await user.clear(editor);
    await user.type(editor, 'changed');
    await user.click(screen.getByRole('button', { name: /Save/ }));
    expect(await screen.findByText('reply2')).toBeInTheDocument();
    expect(calls.filter(c => c.cmd === 'stream_chat')).toHaveLength(2);
    expect(screen.queryByTestId('message-editor')).toBeNull();
  });

  it('Esc cancels the editor', async () => {
    const { user, store } = setup();
    await act(() => refreshModels(store));
    await user.type(box(), 'hello{Enter}');
    await screen.findByText('ok');
    await user.click(screen.getByRole('button', { name: 'Edit message' }));
    await user.keyboard('{Escape}');
    expect(screen.queryByTestId('message-editor')).toBeNull();
  });
});
