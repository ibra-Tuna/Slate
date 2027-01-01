import { afterEach, describe, expect, it, vi } from 'vitest';
import { drawReducedFrame, reducedPulse, visualizerReducedMotion } from './VoiceVisualizer';

const clearMotionAttrs = () => {
  delete document.documentElement.dataset.motion;
  delete document.documentElement.dataset.motionPref;
};

afterEach(clearMotionAttrs);

describe('voice visualizer reduced-motion path', () => {
  it('respects data-motion reduce (System + OS reduce and explicit Reduced); Full stays animated', () => {
    // System + OS reduce resolves data-motion=reduce: the visualizer must follow the app rule.
    document.documentElement.dataset.motion = 'reduce';
    document.documentElement.dataset.motionPref = 'system';
    expect(visualizerReducedMotion()).toBe(true);

    document.documentElement.dataset.motion = 'full';
    document.documentElement.dataset.motionPref = 'full';
    expect(visualizerReducedMotion()).toBe(false);

    document.documentElement.dataset.motion = 'reduce';
    document.documentElement.dataset.motionPref = 'reduce';
    expect(visualizerReducedMotion()).toBe(true);

    delete document.documentElement.dataset.motion;
    document.documentElement.dataset.motionPref = 'full';
    expect(visualizerReducedMotion()).toBe(false);
  });

  it('produces a slow low-amplitude breathing pulse for active states (period 1.2–1.8 s)', () => {
    expect(reducedPulse('idle', 1234)).toBe(0);
    // Quarter periods of 1.6 s, 1.4 s and 1.5 s peak at +1.
    expect(reducedPulse('listening', 400)).toBeCloseTo(1, 5);
    expect(reducedPulse('thinking', 350)).toBeCloseTo(1, 5);
    expect(reducedPulse('talking', 375)).toBeCloseTo(1, 5);
    // Half a period later the pulse is at its trough (-1); never outside [-1, 1].
    expect(reducedPulse('listening', 1200)).toBeCloseTo(-1, 5);
    for (let t = 0; t <= 2000; t += 50) {
      const value = reducedPulse('talking', t);
      expect(Math.abs(value)).toBeLessThanOrEqual(1);
      expect(Number.isFinite(value)).toBe(true);
    }
  });

  it('draws the reduced-motion frame with the pulse-driven geometry', () => {
    const alphas: number[] = [];
    const ctx = {
      fillStyle: '', globalAlpha: 1, clearRect: vi.fn(), beginPath: vi.fn(), arc: vi.fn(),
      fill() { alphas.push(ctx.globalAlpha); },
    } as unknown as CanvasRenderingContext2D;
    const palette = { ink: [250, 250, 250] as [number, number, number], muted: [63, 63, 70] as [number, number, number] };
    drawReducedFrame(ctx, 400, 140, 'talking', 'wave', palette, -1);
    const trough = alphas.slice();
    alphas.length = 0;
    drawReducedFrame(ctx, 400, 140, 'talking', 'wave', palette, 1);
    const peak = alphas.slice();
    expect(trough.length).toBeGreaterThan(0);
    expect(peak.length).toBe(trough.length);
    expect(Math.max(...peak)).toBeGreaterThan(Math.max(...trough));
    expect(ctx.arc).toHaveBeenCalled();
    expect(ctx.clearRect).toHaveBeenCalledWith(0, 0, 400, 140);
  });
});
