import { describe, expect, it } from 'vitest';
import type { TokenUsage } from '../shared/bindings';
import { contextFraction, contextLevel, contextMeter, effectiveContext, tokensPerSecond } from './telemetry';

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

describe('effectiveContext', () => {
  it('prefers the loaded model, else min(ceiling, max, fit)', () => {
    expect(effectiveContext({ running: { name: 'm', sizeBytes: 1, sizeVramBytes: 1, contextLength: 8192, expiresAt: '', fullyOnGpu: true } })).toBe(8192);
    const caps = { name: 'm', capabilities: [], thinkingValues: [], maxContextLength: 131072, fitContext: 16384 };
    expect(effectiveContext({ caps, ceiling: 32768 })).toBe(16384);
    expect(effectiveContext({})).toBe(32768);
  });
});
