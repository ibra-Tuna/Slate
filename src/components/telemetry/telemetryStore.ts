import { useEffect } from 'react';
import { create } from 'zustand';
import { commands, type GpuStatus, type RunningModel, type SpillEvent } from '../../shared/bindings';

export const POLL_MS = 2000;

interface TelemetryState {
  running: RunningModel[];
  gpu: GpuStatus | null;
  /** Spill events seen this session, newest first. */
  spills: SpillEvent[];
  /** True once a poll failed (daemon down): shown as "unavailable", not as an empty GPU. */
  unavailable: boolean;
  /** True after the first poll settles (success or failure), so the pane can hand off from skeleton. */
  loaded: boolean;
  patch: (p: Partial<TelemetryState>) => void;
}

export const useTelemetry = create<TelemetryState>(set => ({
  running: [], gpu: null, spills: [], unavailable: false, loaded: false,
  patch: p => set(p),
}));

export function addSpill(e: SpillEvent) {
  const { spills, patch } = useTelemetry.getState();
  if (spills.some(s => s.at === e.at && s.model === e.model && s.tier === e.tier)) return;
  patch({ spills: [e, ...spills].slice(0, 20) });
}

export async function pollTelemetry(): Promise<void> {
  const [running, gpu] = await Promise.allSettled([commands.listRunningModels(), commands.gpuStatus()]);
  const st = useTelemetry.getState();
  st.patch({
    running: running.status === 'fulfilled' ? running.value : [],
    gpu: gpu.status === 'fulfilled' ? gpu.value : st.gpu,
    unavailable: running.status === 'rejected',
    loaded: true,
  });
  if (gpu.status === 'fulfilled' && gpu.value.lastSpill) addSpill(gpu.value.lastSpill);
}

/** Polls `list_running_models` + `gpu_status` every 2 s while `active` (pane/popover visible). */
export function useTelemetryPolling(active: boolean, intervalMs = POLL_MS) {
  useEffect(() => {
    if (!active) return;
    void pollTelemetry();
    const id = setInterval(() => { void pollTelemetry(); }, intervalMs);
    return () => clearInterval(id);
  }, [active, intervalMs]);
}
