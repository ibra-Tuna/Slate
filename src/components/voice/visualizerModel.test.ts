import { describe, expect, it } from 'vitest';
import {
  COMPACT_ORB_GRID_HALF, createDots, createFeatures, featuresFromLevels, ORB_GRID_HALF, PILLAR_COUNT,
  syntheticSpeechFeatures, WAVE_COLS, zeroFeatures,
} from './visualizerModel';

describe('voice visualizer model', () => {
  it('builds the circular lattice with wave and pillar targets', () => {
    const dots = createDots();
    expect(dots.length).toBeGreaterThan(700);
    expect(dots.length).toBeLessThan(1100);
    expect(dots.every(d => d.dist <= 1.03)).toBe(true);
    expect(dots.some(d => d.isOuterHalo)).toBe(true);
    expect(new Set(dots.map(d => d.waveCol)).size).toBe(WAVE_COLS);
    expect(dots.filter(d => d.waveActive).length).toBeGreaterThan(WAVE_COLS);
    expect(new Set(dots.map(d => d.pillarIdx)).size).toBe(PILLAR_COUNT);
    expect(dots.some(d => d.pillarActive)).toBe(true);
    expect(ORB_GRID_HALF).toBe(17);
  });

  it('builds a smaller compact lattice for the composer strip while keeping all styles', () => {
    const full = createDots();
    const compact = createDots(COMPACT_ORB_GRID_HALF);
    expect(COMPACT_ORB_GRID_HALF).toBe(13);
    expect(compact.length).toBeLessThan(full.length);
    expect(compact.length).toBeGreaterThan(350);
    expect(compact.every(d => d.dist <= 1.03)).toBe(true);
    expect(new Set(compact.map(d => d.waveCol)).size).toBe(WAVE_COLS);
    expect(new Set(compact.map(d => d.pillarIdx)).size).toBe(PILLAR_COUNT);
    expect(compact.some(d => d.pillarActive)).toBe(true);
  });

  it('derives features from normalized level bins', () => {
    const levels = Array.from({ length: 24 }, (_, i) => (i < 4 ? 0.9 : 0.1));
    const out = createFeatures();
    featuresFromLevels(levels, out);
    expect(out.rms).toBeGreaterThan(0.1);
    expect(out.bass).toBeGreaterThan(out.treble);
    expect(out.bands5[0]).toBeGreaterThan(out.bands5[4] ?? 0);
    expect(out.wave).toHaveLength(WAVE_COLS);
    expect(Array.from(out.wave).every(v => v >= -1 && v <= 1)).toBe(true);
  });

  it('zeroes and synthesizes speech-shaped features', () => {
    const out = createFeatures();
    let peakWave = 0;
    for (const t of [0.2, 0.45, 0.7, 0.95, 1.2, 1.45]) {
      syntheticSpeechFeatures(t, out);
      expect(out.rms).toBeGreaterThan(0.15);
      expect(out.rms).toBeLessThanOrEqual(1);
      expect(out.bands5.every(v => v >= 0 && v <= 1)).toBe(true);
      peakWave = Math.max(peakWave, ...Array.from(out.wave, v => Math.abs(v)));
    }
    expect(peakWave).toBeGreaterThan(0.01);
    zeroFeatures(out);
    expect(out.rms).toBe(0);
    expect(Array.from(out.bands5)).toEqual(new Array(PILLAR_COUNT).fill(0));
  });
});
