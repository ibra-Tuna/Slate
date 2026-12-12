import { act } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mockBackend } from '../../test/ipc';
import { renderWithStore, screen, waitFor } from '../../test/render';
import { ContextMeter } from './ContextRing';
import { SessionPane } from './SessionPane';
import { addSpill, useTelemetry } from './telemetryStore';

const running = { name: 'slate-chat', sizeBytes: 3e9, sizeVramBytes: 3e9, contextLength: 8192, expiresAt: '', fullyOnGpu: true };
const gpu = { budgetMib: 8192, usedMib: 3412, tenants: ['slate-chat'], lastSpill: null, ep: null };

beforeEach(() => useTelemetry.setState({ running: [], gpu: null, spills: [], unavailable: false }));
afterEach(() => vi.useRealTimers());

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

  it('shows loaded VRAM, GPU memory and a spill row with the tier', async () => {
    mockBackend({ list_running_models: () => [{ ...running, fullyOnGpu: false, sizeVramBytes: 1e9 }], gpu_status: () => gpu });
    const store = (await import('../../store/createAppStore')).createAppStore();
    store.getState().setModels([{ name: 'slate-chat', modifiedAt: '', sizeBytes: 1, details: { families: [] } }]);
    renderWithStore(<SessionPane visible />, { store });
    await waitFor(() => expect(screen.getByText(/Partly on CPU/)).toBeInTheDocument());
    expect(screen.getByText(/3\.3 GB \/ 8\.0 GB/)).toBeInTheDocument();
    act(() => addSpill({ tier: 2, model: 'slate-chat', at: '2026-12-12T10:00:00Z', detail: 'KV cache moved to RAM' }));
    expect(screen.getByTestId('spill-row')).toHaveTextContent(/tier 2/);
  });
});
