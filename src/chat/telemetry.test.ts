import { describe, expect, it } from 'vitest';
import type { TokenUsage } from '../shared/bindings';
import {
  assessContext, contextCapSummary, contextCapWarning, contextFraction, contextLevel, contextMeter,
  effectiveContext, gpuAdapterLabel, gpuMemoryLabel, offloadBytesOf, residencyLabel, residencyOf,
  resolveContextCap, tokensPerSecond,
} from './telemetry';

const u = (p: number, e: number, cached: number | null = null): TokenUsage => ({ promptEvalCount: p, promptEvalCachedCount: cached, evalCount: e, totalDurationNs: 2e9, evalDurationNs: 1e9 });

describe('tokensPerSecond (TPS-1)', () => {
  it('divides eval count by eval seconds', () => {
    expect(tokensPerSecond({ evalCount: 58, evalDurationNs: 1_000_000_000 })).toBe(58);
  });
  it('zero eval duration is null, never Infinity', () => {
    expect(tokensPerSecond({ evalCount: 58, evalDurationNs: 0 })).toBeNull();
  });
});

describe('contextFraction (CTX-1)', () => {
  it('uses only the last usage of a 10-step history, not a sum', () => {
    const steps = Array.from({ length: 10 }, (_, i) => u(1000 + i * 100, 50));
    const last = steps[9]!;
    expect(contextFraction(steps, 10_000)).toBe((last.promptEvalCount + last.evalCount) / 10_000);
  });
  it('caps at 1 and handles no limit / no usage', () => {
    expect(contextFraction(u(40_000, 500), 32_768)).toBe(1);
    expect(contextFraction(u(10, 1), 0)).toBe(0);
    expect(contextFraction(null, 100)).toBe(0);
  });
  it('cached never exceeds used', () => {
    expect(contextMeter(u(10, 5, 99), 100)).toEqual({ used: 15, cached: 15, limit: 100 });
    expect(contextMeter(u(10, 5), 100).cached).toBe(0);
  });
  it('levels warn at 80% and danger at 95%', () => {
    expect([0.5, 0.8, 0.95].map(contextLevel)).toEqual(['ok', 'warn', 'danger']);
  });
});

describe('effectiveContext and context cap', () => {
  it('prefers the loaded model, else min(ceiling, max, fit, provider max)', () => {
    expect(effectiveContext({ running: { name: 'm', sizeBytes: 1, sizeVramBytes: 1, contextLength: 8192, expiresAt: '', fullyOnGpu: true, offloadBytes: 0, fitsVram: true } })).toBe(8192);
    const caps = { name: 'm', capabilities: [], thinkingValues: [], maxContextLength: 131072, fitContext: 16384 };
    expect(effectiveContext({ caps, ceiling: 32768 })).toBe(16384);
    expect(effectiveContext({ caps, ceiling: 32768, providerMax: 4096 })).toBe(4096);
    expect(effectiveContext({})).toBe(32768);
  });

  it('resolves min(requested, model max, provider max, fit) and names the reason', () => {
    expect(resolveContextCap({ requested: 131072, modelMax: 262144, providerMax: 65536, fit: 32768 }))
      .toMatchObject({ effective: 32768, cappedBy: 'fitCap', tight: true });
    expect(resolveContextCap({ requested: 131072, modelMax: 262144, providerMax: 4096 }))
      .toMatchObject({ effective: 4096, cappedBy: 'providerMax' });
    expect(resolveContextCap({ requested: 131072, modelMax: 8192, providerMax: 65536 }))
      .toMatchObject({ effective: 8192, cappedBy: 'modelMax' });
    expect(resolveContextCap({ requested: 32768, modelMax: 131072, providerMax: 65536, fit: 32768 }))
      .toMatchObject({ effective: 32768, cappedBy: 'none', tight: false });
    // never above a real provider max even below the floor
    const tiny = resolveContextCap({ requested: 32768, providerMax: 1024, fit: 100 });
    expect(tiny.effective).toBe(1024);
    expect(tiny.effective).toBeLessThanOrEqual(tiny.providerMax!);
  });

  it('assesses safe, tight, spill_ram and blocked_cpu_only tiers with warnings', () => {
    const caps = { name: 'm', capabilities: ['completion'], thinkingValues: [], maxContextLength: 131072 };
    const gpuOk = { adapterName: 'GPU', vendor: 'amd', vramTotalBytes: 8 * 1024 ** 3, vramUsedBytes: 1, vramFreeBytes: 7, sharedMemoryBytes: null, source: 'dxgi', gpuOnly: true, ramFallbackAllowed: true, cpuFallbackAllowed: false, sampledAt: '', tenants: [], lastSpill: null, ep: null };
    const base = { requested: 32768, modelMax: caps.maxContextLength, fit: 32768, gpu: gpuOk, verifyGpu: true };
    expect(assessContext(base).tier).toBe('safe');
    const tight = assessContext({ ...base, fit: 8192 });
    expect(tight.tier).toBe('tight');
    expect(tight.warnings.some(w => w.includes('VRAM fit'))).toBe(true);
    const full = { name: 'm', sizeBytes: 100, sizeVramBytes: 100, contextLength: 32768, expiresAt: '', fullyOnGpu: true, offloadBytes: 0, fitsVram: true };
    const spill = assessContext({ ...base, running: { ...full, sizeVramBytes: 40, fullyOnGpu: false, offloadBytes: 60, fitsVram: false } });
    expect(spill.tier).toBe('spill_ram');
    expect(spill.warnings.some(w => w.includes('GPU+RAM offload (slower)'))).toBe(true);
    const blocked = assessContext({ ...base, running: { ...full, sizeVramBytes: 0, fullyOnGpu: false, offloadBytes: 100, fitsVram: false } });
    expect(blocked.tier).toBe('blocked_cpu_only');
    expect(blocked.warnings.some(w => w.includes('GPU-only policy'))).toBe(true);
    const noGpu = assessContext({ ...base, running: null, gpu: { ...gpuOk, vramTotalBytes: 0, vramUsedBytes: 0, vramFreeBytes: 0, source: 'unavailable' } });
    expect(noGpu.tier).toBe('blocked_cpu_only');
    expect(contextCapWarning(resolveContextCap({ requested: 131072, providerMax: 16384 }))).toContain('provider maximum');
    expect(contextCapSummary(resolveContextCap({ requested: 131072, providerMax: 16384 }))).toContain('provider max 16,384');
  });
});

describe('model residency and device VRAM labels', () => {
  const base = { name: 'm', sizeBytes: 3e9, sizeVramBytes: 3e9, contextLength: 0, expiresAt: '', fullyOnGpu: true, offloadBytes: 0, fitsVram: true };

  it('classifies full GPU, partial offload, CPU-only and unknown from bytes', () => {
    expect(residencyOf(base)).toBe('full_gpu');
    expect(residencyOf({ ...base, sizeVramBytes: 1e9, offloadBytes: 2e9, fullyOnGpu: false, fitsVram: false })).toBe('gpu_ram_offload');
    expect(residencyOf({ ...base, sizeVramBytes: 0, offloadBytes: 3e9, fullyOnGpu: false, fitsVram: false })).toBe('cpu_only');
    expect(residencyOf({ ...base, sizeBytes: 0, sizeVramBytes: 0, fullyOnGpu: false, fitsVram: false })).toBe('unknown');
  });

  it('never equates model bytes with device VRAM and uses factual wording', () => {
    expect(residencyLabel(base)).toBe('Fully on GPU · 3.0 GB model in VRAM');
    const partial = { ...base, sizeVramBytes: 1e9, offloadBytes: 2e9, fullyOnGpu: false, fitsVram: false };
    expect(offloadBytesOf(partial)).toBe(2e9);
    expect(residencyLabel(partial)).toContain('GPU+RAM offload (slower)');
    expect(residencyLabel(partial)).toContain('2.0 GB model in RAM');
    expect(residencyLabel({ ...partial, sizeVramBytes: 0, offloadBytes: 3e9 })).toContain('Blocked · CPU-only inference is disabled');
  });

  it('formats device VRAM separately and returns null when unavailable', () => {
    const gpu = { adapterName: 'Radeon RX 7800', vendor: 'amd', vramTotalBytes: 8192 * 1024 * 1024, vramUsedBytes: 3412 * 1024 * 1024 };
    expect(gpuAdapterLabel(gpu)).toBe('Radeon RX 7800 · amd');
    expect(gpuMemoryLabel(gpu)).toBe('3.3 GB / 8.0 GB');
    expect(gpuMemoryLabel({ ...gpu, vramTotalBytes: 0, vramUsedBytes: 0 })).toBeNull();
  });
});
