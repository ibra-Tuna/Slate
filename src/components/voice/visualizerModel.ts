import type { VoiceStyle } from '../../voice/voiceStore';

export const ORB_GRID_HALF = 17;
export const WAVE_COLS = 46;
export const WAVE_ROWS = 15;
export const PILLAR_COUNT = 5;
export const PILLAR_COLS = 6;
export const PILLAR_MAX_PROFILES = [0.46, 0.74, 1.0, 0.74, 0.46] as const;
export const PILLAR_TARGET_ROWS = [14, 22, 30, 22, 14] as const;

export interface VisualizerDot {
  id: number;
  gx: number;
  gy: number;
  dist: number;
  angle: number;
  seed: number;
  seed2: number;
  springMult: number;
  isOuterHalo: boolean;
  waveCol: number;
  waveActive: boolean;
  waveRowNorm: number;
  pillarIdx: number;
  pillarColNorm: number;
  pillarActive: boolean;
  pillarRowNorm: number;
  /** Runtime spring state. */
  x: number;
  y: number;
  vx: number;
  vy: number;
  r: number;
  lum: number;
  alpha: number;
}

/**
 * Builds the ~920-dot circular lattice plus the spatial reshuffle targets ported from the
 * voice prototype: 46x15 waveform columns and five height-weighted capsule pillars.
 */
/**
 * The compact composer visualizer is ~88px tall; a 13-cell lattice (~530 dots) stays crisp and
 * cuts per-frame canvas work versus the full 17-cell prototype lattice while keeping all styles.
 */
export const COMPACT_ORB_GRID_HALF = 13;

export function createDots(gridHalf: number = ORB_GRID_HALF): VisualizerDot[] {
  const dots: VisualizerDot[] = [];
  let id = 0;
  for (let gy = -gridHalf; gy <= gridHalf; gy += 1) {
    for (let gx = -gridHalf; gx <= gridHalf; gx += 1) {
      const dist = Math.sqrt(gx * gx + gy * gy) / gridHalf;
      if (dist > 1.03) continue;
      const angle = Math.atan2(gy, gx);
      const seed = Math.abs(Math.sin(gx * 12.9898 + gy * 78.233) * 43758.5453) % 1;
      const seed2 = Math.abs(Math.sin(gx * 39.346 + gy * 11.135) * 24634.6345) % 1;
      dots.push({
        id: id++, gx, gy, dist, angle, seed, seed2,
        springMult: 0.90 + seed * 0.22,
        isOuterHalo: dist > 0.84,
        waveCol: 0, waveActive: false, waveRowNorm: 0,
        pillarIdx: 0, pillarColNorm: 0, pillarActive: false, pillarRowNorm: 0,
        x: 0, y: 0, vx: 0, vy: 0, r: 2, lum: 140, alpha: 0.7,
      });
    }
  }

  const total = dots.length;
  const byX = dots.slice().sort((a, b) => (a.gx - b.gx) || (a.gy - b.gy));

  // Wave: slice the x-sorted orb into 46 vertical bands so dots flatten in place.
  let waveCursor = 0;
  for (let c = 0; c < WAVE_COLS; c += 1) {
    const colCount = Math.round((total - waveCursor) / (WAVE_COLS - c));
    const colSlice = byX.slice(waveCursor, waveCursor + colCount);
    waveCursor += colCount;
    colSlice.sort((a, b) => a.gy - b.gy);
    const m = colSlice.length;
    const activeCount = Math.min(m, WAVE_ROWS);
    const activeSet = new Set<number>();
    for (let r = 0; r < activeCount; r += 1) {
      activeSet.add(activeCount > 1 ? Math.round((r / (activeCount - 1)) * (m - 1)) : 0);
    }
    let activeRowIdx = 0;
    for (let k = 0; k < m; k += 1) {
      const d = colSlice[k]!;
      d.waveCol = c;
      if (activeSet.has(k)) {
        d.waveActive = true;
        d.waveRowNorm = activeCount > 1 ? (activeRowIdx / (activeCount - 1)) * 2 - 1 : 0;
        activeRowIdx += 1;
      } else {
        d.waveActive = false;
        const frac = m > 1 ? (k / (m - 1)) * 2 - 1 : 0;
        d.waveRowNorm = frac * 0.35;
      }
    }
  }

  // Pillars: split into five height-weighted slices, each folded into six capsule columns.
  const totalRowWeight = PILLAR_TARGET_ROWS.reduce((acc, v) => acc + v, 0);
  let pillarCursor = 0;
  for (let p = 0; p < PILLAR_COUNT; p += 1) {
    const sliceCount = p === PILLAR_COUNT - 1
      ? total - pillarCursor
      : Math.round(total * (PILLAR_TARGET_ROWS[p]! / totalRowWeight));
    const pillarSlice = byX.slice(pillarCursor, pillarCursor + sliceCount);
    pillarCursor += sliceCount;
    const targetRows = PILLAR_TARGET_ROWS[p]!;
    let colCursor = 0;
    for (let c = 0; c < PILLAR_COLS; c += 1) {
      const cCount = Math.round((pillarSlice.length - colCursor) / (PILLAR_COLS - c));
      const colDots = pillarSlice.slice(colCursor, colCursor + cCount);
      colCursor += cCount;
      colDots.sort((a, b) => a.gy - b.gy);
      const m = colDots.length;
      const activeCount = Math.min(m, targetRows);
      const activeSet = new Set<number>();
      for (let r = 0; r < activeCount; r += 1) {
        activeSet.add(activeCount > 1 ? Math.round((r / (activeCount - 1)) * (m - 1)) : 0);
      }
      const colNorm = PILLAR_COLS > 1 ? (c / (PILLAR_COLS - 1)) * 2 - 1 : 0;
      let activeRowIdx = 0;
      for (let k = 0; k < m; k += 1) {
        const d = colDots[k]!;
        d.pillarIdx = p;
        d.pillarColNorm = colNorm;
        if (activeSet.has(k)) {
          d.pillarActive = true;
          d.pillarRowNorm = activeCount > 1 ? (activeRowIdx / (activeCount - 1)) * 2 - 1 : 0;
          activeRowIdx += 1;
        } else {
          d.pillarActive = false;
          const frac = m > 1 ? (k / (m - 1)) * 2 - 1 : 0;
          d.pillarRowNorm = frac * 0.72;
        }
      }
    }
  }
  return dots;
}

export interface VisualFeatures {
  rms: number;
  bass: number;
  mid: number;
  treble: number;
  bands5: Float32Array;
  wave: Float32Array;
}

export function createFeatures(): VisualFeatures {
  return {
    rms: 0, bass: 0, mid: 0, treble: 0,
    bands5: new Float32Array(PILLAR_COUNT),
    wave: new Float32Array(WAVE_COLS),
  };
}

const clamp = (v: number, min: number, max: number) => (v < min ? min : v > max ? max : v);
const BANDS5_RANGES: readonly [number, number][] = [[0, 3], [4, 7], [8, 12], [13, 18], [19, 23]];
const LEVEL_BINS = 24;

/** Derives compact visual features from the 24 normalized audio level bins. */
export function featuresFromLevels(levels: ArrayLike<number>, out: VisualFeatures): void {
  const read = (i: number) => {
    const value = i < levels.length ? levels[i] ?? 0 : 0;
    return Number.isFinite(value) ? clamp(value, 0, 1) : 0;
  };
  let total = 0;
  for (let i = 0; i < LEVEL_BINS; i += 1) total += read(i);
  out.rms = total / LEVEL_BINS;

  let bass = 0;
  for (let i = 0; i <= 4; i += 1) bass += read(i);
  out.bass = bass / 5;

  let mid = 0;
  for (let i = 5; i <= 15; i += 1) mid += read(i);
  out.mid = mid / 11;

  let treble = 0;
  for (let i = 16; i <= 23; i += 1) treble += read(i);
  out.treble = treble / 8;

  for (let b = 0; b < PILLAR_COUNT; b += 1) {
    const [start, end] = BANDS5_RANGES[b]!;
    let acc = 0;
    for (let i = start; i <= end; i += 1) acc += read(i);
    out.bands5[b] = Math.min(1, (acc / (end - start + 1)) * 1.25);
  }

  for (let c = 0; c < WAVE_COLS; c += 1) {
    const pos = (c / (WAVE_COLS - 1)) * (LEVEL_BINS - 1);
    const i0 = Math.floor(pos);
    const i1 = Math.min(LEVEL_BINS - 1, i0 + 1);
    const frac = pos - i0;
    const v = read(i0) * (1 - frac) + read(i1) * frac;
    out.wave[c] = clamp(v * 2.1 - 0.35, -1, 1);
  }
}

export function zeroFeatures(out: VisualFeatures): void {
  out.rms = 0; out.bass = 0; out.mid = 0; out.treble = 0;
  out.bands5.fill(0);
  out.wave.fill(0);
}

export function syntheticSpeechFeatures(t: number, out: VisualFeatures): void {
  const phraseGate = 0.52 + 0.48 * Math.sin(t * 2.15 + Math.sin(t * 0.7));
  const syllable = Math.max(0, Math.sin(t * 9.2) * 0.55 + Math.sin(t * 14.7 + 1.1) * 0.35 + 0.35);
  const env = Math.min(1, phraseGate * syllable * 1.15);
  out.rms = 0.22 + env * 0.68;
  out.bass = 0.25 + env * 0.62 * (0.65 + 0.35 * Math.sin(t * 3.4));
  out.mid = 0.28 + env * 0.72;
  out.treble = 0.16 + env * 0.58 * (0.5 + 0.5 * Math.sin(t * 11.3));
  for (let b = 0; b < PILLAR_COUNT; b += 1) {
    const phase = b * 1.15;
    out.bands5[b] = Math.min(1, 0.24 + env * (0.52 + 0.48 * Math.sin(t * (6.2 + b * 1.1) + phase)));
  }
  for (let c = 0; c < WAVE_COLS; c += 1) {
    const nx = (c / (WAVE_COLS - 1)) * 2 - 1;
    const win = Math.cos(nx * Math.PI * 0.5);
    out.wave[c] = clamp((Math.sin(nx * 5.2 - t * 6.8) * 0.55 + Math.sin(nx * 10.4 + t * 9.5) * 0.35) * env * win, -1, 1);
  }
}

/** Smallest domain check for the stage API. */
export function isVoiceStyle(value: unknown): value is VoiceStyle {
  return value === 'orb' || value === 'wave' || value === 'pillars';
}
