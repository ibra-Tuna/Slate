import { act } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mockBackend } from '../../test/ipc';
import { renderWithStore, screen, waitFor } from '../../test/render';
import { ContextMeter } from './ContextRing';
import { RuntimeChip } from './RuntimeChip';
import { SessionPane } from './SessionPane';
import { addSpill, useTelemetry } from './telemetryStore';

const running = { name: 'slate-chat', sizeBytes: 3e9, sizeVramBytes: 3e9, contextLength: 8192, expiresAt: '', fullyOnGpu: true, offloadBytes: 0, fitsVram: true };
const MIB = 1024 * 1024;
const gpu = {
  adapterName: 'Test Radeon', vendor: 'amd',
  vramTotalBytes: 8192 * MIB, vramUsedBytes: 3412 * MIB, vramFreeBytes: 4780 * MIB,
  sharedMemoryBytes: null, source: 'dxgi', gpuOnly: true, ramFallbackAllowed: true, cpuFallbackAllowed: false,
  sampledAt: '2026-12-12T12:00:00Z', tenants: ['slate-chat'], lastSpill: null, ep: null,
};

beforeEach(() => useTelemetry.setState({ running: [], gpu: null, spills: [], unavailable: false }));
afterEach(() => vi.useRealTimers());

async function renderPane(handlers: Parameters<typeof mockBackend>[0]) {
  mockBackend(handlers);
  const store = (await import('../../store/createAppStore')).createAppStore();
  store.getState().setModels([{ name: 'slate-chat', modifiedAt: '', sizeBytes: 1, details: { families: [] } }]);
  renderWithStore(<SessionPane visible />, { store });
}

describe('ContextMeter', () => {
  it('shows used / limit and a text warning at 80%+', () => {
    renderWithStore(<ContextMeter meter={{ used: 6600, cached: 100, limit: 8192 }} />);
    expect(screen.getByRole('meter', { name: 'Context used' })).toHaveAttribute('aria-valuenow', '6600');
    expect(screen.getByText(/81% · 6,600 \/ 8,192/)).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent(/filling up/);
  });
});

describe('SessionPane polling', () => {
  it('polls every 2 s only while visible and stops when hidden', async () => {
    vi.useFakeTimers();
    const calls = mockBackend({ list_running_models: () => [running], gpu_status: () => gpu, list_models: () => [], show_model: () => ({}) });
    const polls = () => calls.filter(c => c.cmd === 'list_running_models').length;
    const store = (await import('../../store/createAppStore')).createAppStore();
    store.getState().setModels([{ name: 'slate-chat', modifiedAt: '', sizeBytes: 1, details: { families: [] } }]);
    const { rerender } = renderWithStore(<SessionPane visible />, { store });
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    expect(polls()).toBe(1);
    await act(async () => { await vi.advanceTimersByTimeAsync(4000); });
    expect(polls()).toBe(3);
    rerender(<SessionPane visible={false} />);
    await act(async () => { await vi.advanceTimersByTimeAsync(10_000); });
    expect(polls()).toBe(3);
  });

  it('shows device VRAM, adapter/source, GPU+RAM offload and a spill row', async () => {
    await renderPane({
      list_running_models: () => [{ ...running, fullyOnGpu: false, sizeVramBytes: 1e9, offloadBytes: 2e9, fitsVram: false }],
      gpu_status: () => gpu,
    });
    await waitFor(() => expect(screen.getByText(/GPU\+RAM offload \(slower\)/)).toBeInTheDocument());
    expect(screen.getByText(/2\.0 GB model in RAM, 1\.0 GB in VRAM/)).toBeInTheDocument();
    expect(screen.getByText(/3\.3 GB \/ 8\.0 GB/)).toBeInTheDocument();
    expect(screen.getByText(/Test Radeon · amd/)).toBeInTheDocument();
    expect(screen.getByText('dxgi')).toBeInTheDocument();
    expect(screen.getByText(/GPU only · RAM offload allowed/)).toBeInTheDocument();
    act(() => addSpill({ tier: 2, model: 'slate-chat', at: '2026-12-12T10:00:00Z', detail: 'KV cache moved to RAM' }));
    expect(screen.getByTestId('spill-row')).toHaveTextContent(/tier 2/);
  });

  it('shows fully on GPU residency', async () => {
    await renderPane({ list_running_models: () => [running], gpu_status: () => gpu });
    await waitFor(() => expect(screen.getByText(/Fully on GPU · 3\.0 GB model in VRAM/)).toBeInTheDocument());
  });

  it('blocks CPU-only residency with explicit GPU-only wording', async () => {
    await renderPane({
      list_running_models: () => [{ ...running, fullyOnGpu: false, sizeVramBytes: 0, offloadBytes: 3e9, fitsVram: false }],
      gpu_status: () => gpu,
    });
    await waitFor(() => expect(screen.getByText(/Blocked · CPU-only inference is disabled \(GPU-only policy\)/)).toBeInTheDocument());
  });

  it('reports unavailable GPU memory without a fabricated budget', async () => {
    await renderPane({
      list_running_models: () => [running],
      gpu_status: () => ({ ...gpu, adapterName: '', vendor: 'unknown', vramTotalBytes: 0, vramUsedBytes: 0, vramFreeBytes: 0, source: 'unavailable' }),
    });
    await waitFor(() => expect(screen.getByText('Unavailable')).toBeInTheDocument());
    expect(screen.queryByText('GPU adapter')).not.toBeInTheDocument();
    expect(screen.queryByText('GPU probe')).not.toBeInTheDocument();
  });

  it('shows context risk on the runtime chip and a fit warning in the session pane', async () => {
    mockBackend({ list_running_models: () => [running], gpu_status: () => gpu });
    const store = (await import('../../store/createAppStore')).createAppStore();
    store.getState().setModels([{ name: 'slate-chat', modifiedAt: '', sizeBytes: 1, details: { families: [] } }]);
    store.getState().setCapabilities({
      name: 'slate-chat', capabilities: ['completion'], thinkingValues: [], thinkingDefault: null,
      maxContextLength: 131072, fitContext: 16384, parameterSize: null, quantizationLevel: null,
    });
    useTelemetry.setState({ running: [running], gpu, spills: [], unavailable: false, loaded: true });
    renderWithStore(<><RuntimeChip /><SessionPane visible /></>, { store });
    expect(screen.getByTestId('runtime-chip')).toHaveAttribute('data-tier', 'tight');
    expect(screen.getByLabelText(/Runtime: slate-chat.*Context tight/)).toBeInTheDocument();
    expect(await screen.findByText(/Context capped at 16,384 tokens by the VRAM fit estimate/)).toBeInTheDocument();
  });

  it('shows the newly selected model instead of the previous reply model in the runtime chip', async () => {
    mockBackend();
    const store = (await import('../../store/createAppStore')).createAppStore();
    store.getState().setModels([
      { name: 'slate-chat', modifiedAt: '', sizeBytes: 1, details: { families: [] } },
      { name: 'slate-vision', modifiedAt: '', sizeBytes: 1, details: { families: [] } },
    ]);
    const tabId = store.getState().addTab();
    const cid = store.getState().ensureConversation(tabId);
    store.getState().appendMessages(cid, {
      id: 'm1', role: 'assistant', timestamp: '2026-12-12T10:00:00Z', blocks: [{ type: 'text', text: 'hi' }],
      attachmentIds: [], status: 'complete', variants: [], activeVariant: 0, source: 'assistant', model: 'slate-chat',
      tokenUsage: { promptEvalCount: 10, evalCount: 5, totalDurationNs: 1, evalDurationNs: 1 },
    } as never);
    store.getState().updateSettings({ defaultModel: 'slate-vision' });
    renderWithStore(<RuntimeChip />, { store });
    expect(screen.getByTestId('runtime-chip')).toHaveAttribute('aria-label', expect.stringContaining('Runtime: slate-vision'));
  });
});
