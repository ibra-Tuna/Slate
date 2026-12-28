import { act, fireEvent } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import type { ModelSummary, PullProgress } from '../../shared/bindings';
import { refreshModels } from '../../chat/models';
import { ConfirmDialog } from '../../overlays/ConfirmDialog';
import { emitToChannel, mockBackend } from '../../test/ipc';
import { renderWithStore, screen, waitFor, within } from '../../test/render';
import { useModelsRuntime } from './modelsRuntime';
import { ModelsPanel, DEFAULT_MODEL_ROOT } from './ModelsView';

const model = (name: string): ModelSummary => ({ name, modifiedAt: '', sizeBytes: 2_700_000_000, details: { format: 'gguf', family: 'q', families: ['q'], parameterSize: '4B', quantizationLevel: 'Q4' } });
const caps = (name: string, capabilities: string[]) => ({ name, capabilities, thinkingValues: [], thinkingDefault: null, fitContext: 32768 });
const running = (name: string) => ({ name, sizeBytes: 3e9, sizeVramBytes: 3e9, contextLength: 8192, expiresAt: '', fullyOnGpu: true, offloadBytes: 0, fitsVram: true });
const MIB = 1024 * 1024;
const gpu = {
  adapterName: 'Test Radeon', vendor: 'amd',
  vramTotalBytes: 8192 * MIB, vramUsedBytes: 3412 * MIB, vramFreeBytes: 4780 * MIB,
  sharedMemoryBytes: null, source: 'dxgi', gpuOnly: true, ramFallbackAllowed: true, cpuFallbackAllowed: false,
  sampledAt: '2026-12-12T12:00:00Z', tenants: ['slate-chat'], lastSpill: null, ep: null,
};

function setup(handlers: Parameters<typeof mockBackend>[0] = {}, runningNames: string[] = []) {
  const calls = mockBackend({
    list_models: () => [model('slate-chat'), model('other')],
    show_model: a => (a.model === 'slate-chat' ? caps('slate-chat', ['completion', 'tools', 'thinking']) : caps('other', ['completion', 'vision'])),
    list_running_models: () => runningNames.map(running),
    gpu_status: () => gpu,
    ollama_version: () => '0.13.2',
    ...handlers,
  });
  const r = renderWithStore(<><ModelsPanel /><ConfirmDialog /></>);
  return { calls, ...r };
}

beforeEach(() => useModelsRuntime.setState({ running: [], gpu: null, busy: {}, pulls: {}, lastDone: null, error: null, ollamaVersion: null }));

describe('models view', () => {
  it('lists models with size, capability badges, default and loaded state', async () => {
    setup({}, ['slate-chat']);
    const list = await screen.findByRole('list', { name: 'Installed models' });
    const row = within(list).getByText('slate-chat').closest('li')!;
    await waitFor(() => expect(within(row).getByText(/Loaded · Fully on GPU · 3\.0 GB in VRAM/)).toBeInTheDocument());
    await waitFor(() => expect(screen.getByTestId('models-gpu')).toHaveTextContent(/GPU: Test Radeon · amd · 3\.3 GB \/ 8\.0 GB device VRAM · dxgi/));
    expect(within(row).getByText('Tools')).toBeInTheDocument();
    expect(within(row).getByText('Thinking')).toBeInTheDocument();
    expect(within(row).getByText('Default')).toBeInTheDocument();
    expect(within(row).getByText('Local')).toBeInTheDocument();
    expect(within(row).getByText(/2\.7 GB/)).toBeInTheDocument();
    const other = within(list).getByText('other').closest('li')!;
    expect(within(other).getByText('Vision')).toBeInTheDocument();
    expect(within(other).queryByRole('button', { name: /Unload/ })).toBeNull();
  });

  it('shows GPU+RAM offload and blocked CPU-only residency per row', async () => {
    setup({
      list_running_models: () => [
        { ...running('slate-chat'), sizeVramBytes: 1e9, offloadBytes: 2e9, fullyOnGpu: false, fitsVram: false },
        { ...running('other'), sizeVramBytes: 0, offloadBytes: 3e9, fullyOnGpu: false, fitsVram: false },
      ],
    });
    const list = await screen.findByRole('list', { name: 'Installed models' });
    const chat = within(list).getByText('slate-chat').closest('li')!;
    const other = within(list).getByText('other').closest('li')!;
    await waitFor(() => expect(within(chat).getByText(/GPU\+RAM offload \(slower\) · 2\.0 GB in RAM/)).toBeInTheDocument());
    expect(within(other).getByText(/Blocked · CPU-only inference is disabled/)).toBeInTheDocument();
    expect(other).toHaveAttribute('data-status', 'error');
  });

  it('PULL-1: progressbar shows percent and Cancel calls cancel_pull and returns the row to idle', async () => {
    let resolvePull: () => void = () => {};
    const { user, calls } = setup({
      pull_model: a => new Promise<null>(res => { resolvePull = () => res(null); emitToChannel<PullProgress>(a.channel, [{ model: 'qwen3:4b', status: 'downloading', completed: 10, total: 100 }]); }),
      cancel_pull: () => { resolvePull(); return true; },
    });
    await screen.findByText('other');
    await user.type(screen.getByRole('textbox', { name: 'Model name' }), 'qwen3:4b');
    await user.click(screen.getByRole('button', { name: 'Pull' }));
    const bar = await screen.findByRole('progressbar', { name: 'Pulling qwen3:4b' });
    expect(screen.queryByRole('button', { name: 'Pull' })).toBeNull();
    expect(document.querySelector('svg.si-downloading')).not.toBeNull();
    await waitFor(() => expect(bar).toHaveAttribute('aria-valuenow', '10'));
    await user.click(screen.getByRole('button', { name: 'Cancel pull of qwen3:4b' }));
    await waitFor(() => expect(screen.queryByRole('progressbar')).toBeNull());
    expect(await screen.findByRole('button', { name: 'Pull' })).toBeInTheDocument();
    expect(calls.some(c => c.cmd === 'cancel_pull' && c.args.model === 'qwen3:4b')).toBe(true);
  });

  it('pull completion shows the Done state with download-done and typing restores Pull', async () => {
    let resolvePull: () => void = () => {};
    const { user } = setup({
      pull_model: a => new Promise<null>(res => { resolvePull = () => res(null); emitToChannel<PullProgress>(a.channel, [{ model: 'qwen3:4b', status: 'downloading', completed: 10, total: 100 }]); }),
    });
    await screen.findByText('other');
    await user.type(screen.getByRole('textbox', { name: 'Model name' }), 'qwen3:4b');
    await user.click(screen.getByRole('button', { name: 'Pull' }));
    await screen.findByRole('progressbar', { name: 'Pulling qwen3:4b' });
    await act(async () => { resolvePull(); await Promise.resolve(); });
    const done = await screen.findByRole('status');
    expect(done).toHaveTextContent('Done');
    expect(done.querySelector('svg.si-download-done')).not.toBeNull();
    await user.type(screen.getByRole('textbox', { name: 'Model name' }), 'next');
    expect(await screen.findByRole('button', { name: 'Pull' })).toBeInTheDocument();
  });

  it('a failed pull with a daemon reason names the reason instead of blaming the network', async () => {
    const { user } = setup({ pull_model: () => Promise.reject({ kind: 'Http', message: 'pull model manifest: file does not exist' }) });
    await screen.findByText('other');
    await user.type(screen.getByRole('textbox', { name: 'Model name' }), 'missing-model');
    await user.click(screen.getByRole('button', { name: 'Pull' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('pull model manifest: file does not exist');
  });

  it('a failed pull shows plain words and can be dismissed', async () => {
    const { user } = setup({ pull_model: () => Promise.reject({ kind: 'Http', message: 'connection reset' }) });
    await screen.findByText('other');
    await user.type(screen.getByRole('textbox', { name: 'Model name' }), 'bad-model');
    await user.click(screen.getByRole('button', { name: 'Pull' }));
    expect(await screen.findByText(/the download failed\. Check your internet connection/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Dismiss bad-model' }));
    expect(screen.queryByText(/download failed/)).toBeNull();
  });

  it('delete asks for confirmation first (press-and-hold for permanent delete)', async () => {
    const { user, calls } = setup({ delete_model: () => null });
    await screen.findByText('other');
    await user.click(screen.getByRole('button', { name: 'Delete other' }));
    expect(calls.some(c => c.cmd === 'delete_model')).toBe(false);
    const dialog = await screen.findByRole('dialog');
    const button = within(dialog).getByRole('button', { name: 'Delete' });
    expect(screen.getByTestId('hold-hint-sweep')).toBeInTheDocument();
    expect(screen.queryByText('Hold to confirm')).not.toBeInTheDocument();
    await user.click(button);
    expect(calls.some(c => c.cmd === 'delete_model')).toBe(false);
    fireEvent.pointerDown(button, { button: 0, pointerId: 1 });
    await act(() => new Promise<void>(resolve => setTimeout(resolve, 700)));
    expect(button).toHaveAttribute('data-success');
    await act(() => new Promise<void>(resolve => setTimeout(resolve, 250)));
    fireEvent.pointerUp(button, { pointerId: 1 });
    await waitFor(() => expect(calls.some(c => c.cmd === 'delete_model' && c.args.model === 'other')).toBe(true), { timeout: 2000 });
  });

  it('declining the confirmation deletes nothing', async () => {
    const { user, calls } = setup({ delete_model: () => null });
    await screen.findByText('other');
    await user.click(screen.getByRole('button', { name: 'Delete other' }));
    await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Cancel' }));
    expect(calls.some(c => c.cmd === 'delete_model')).toBe(false);
  });

  it('Unload is offered only for running models and calls unload_model', async () => {
    const { user, calls } = setup({ unload_model: () => null }, ['slate-chat']);
    const btn = await screen.findByRole('button', { name: 'Unload slate-chat' });
    expect(screen.queryByRole('button', { name: 'Unload other' })).toBeNull();
    await user.click(btn);
    await waitFor(() => expect(calls.some(c => c.cmd === 'unload_model' && c.args.model === 'slate-chat')).toBe(true));
  });

  it('uses the default model badge instead of per-row Set default buttons', async () => {
    const { store } = setup();
    const list = await screen.findByRole('list', { name: 'Installed models' });
    expect(screen.queryByRole('button', { name: 'Set default' })).toBeNull();
    const rowOf = (name: string) => within(list).getByText(name).closest('li')!;
    expect(within(rowOf('slate-chat')).getByText('Default')).toBeInTheDocument();
    act(() => { store.getState().updateSettings({ defaultModel: 'other' }); });
    await waitFor(() => expect(within(rowOf('other')).getByText('Default')).toBeInTheDocument());
    expect(within(rowOf('slate-chat')).queryByText('Default')).toBeNull();
  });

  it('mentions slate-unified, the import script and the model folder', async () => {
    setup();
    expect(await screen.findByText(/docs\/LOCAL_MODELS\.md/)).toBeInTheDocument();
    expect(document.body).toHaveTextContent('scripts/import-local-models.ps1');
    expect(document.body).toHaveTextContent('slate-unified');
    expect(screen.getByText(DEFAULT_MODEL_ROOT)).toBeInTheDocument();
  });

  it('renders the installed list once models load, without a placeholder skeleton', async () => {
    let release!: (list: ModelSummary[]) => void;
    mockBackend({
      list_models: () => new Promise<ModelSummary[]>(resolve => { release = resolve; }),
      list_running_models: () => [],
      ollama_version: () => '0.13.2',
    });
    renderWithStore(<ModelsPanel />);
    expect(screen.queryByRole('status', { name: /Loading models/ })).toBeNull();
    await act(async () => { release([model('slate-chat')]); await Promise.resolve(); });
    const list = await screen.findByRole('list', { name: 'Installed models' });
    expect(list).toHaveTextContent('slate-chat');
  });

  it('daemon down shows a plain-words error', async () => {
    mockBackend({ list_models: () => Promise.reject({ kind: 'OllamaUnavailable', message: 'x' }), list_running_models: () => [], ollama_version: () => Promise.reject('x') });
    const { store } = renderWithStore(<ModelsPanel />);
    await act(() => refreshModels(store));
    expect(await screen.findByRole('alert')).toHaveTextContent('Ollama is not running');
  });
});

describe('models view re-verify', () => {
  it('calls verify_model_manifest with the models folder and lists per-file states', async () => {
    const { user, calls } = setup({
      verify_model_manifest: () => [
        { path: 'a.gguf', expected: 'x', actual: 'x', state: 'ok' },
        { path: 'b.gguf', expected: 'x', actual: 'y', state: 'mismatch' },
        { path: 'c.gguf', expected: 'x', actual: null, state: 'missing' },
        { path: 'd.txt', expected: null, actual: null, state: 'unlisted' },
      ],
    });
    await user.click(await screen.findByRole('button', { name: 'Re-verify' }));
    const list = await screen.findByRole('list', { name: 'Verification results' });
    expect(within(list).getByText('b.gguf').closest('li')).toHaveTextContent('Mismatch');
    expect(within(list).getByText('c.gguf').closest('li')).toHaveTextContent('Missing');
    expect(within(list).getByText('d.txt').closest('li')).toHaveTextContent('Not in manifest');
    expect(screen.getByRole('status')).toHaveTextContent('2 files failed verification.');
    expect(JSON.stringify(calls)).toContain('verify_model_manifest');
  });

  it('shows a plain error when there is no manifest', async () => {
    const { user } = setup({ verify_model_manifest: () => Promise.reject({ kind: 'Config', message: 'no MANIFEST.json in the folder' }) });
    await user.click(await screen.findByRole('button', { name: 'Re-verify' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('no MANIFEST.json');
  });
});
