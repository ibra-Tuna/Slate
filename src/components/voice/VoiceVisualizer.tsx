import { useEffect, useRef, useState } from 'react';
import { prefersReducedMotion } from '../../lib/motionPref';
import { voiceLevels, type VoiceStageState, type VoiceStyle } from '../../voice/voiceStore';
import {
  COMPACT_ORB_GRID_HALF, createDots, createFeatures, featuresFromLevels, ORB_GRID_HALF, PILLAR_COUNT,
  PILLAR_MAX_PROFILES, syntheticSpeechFeatures, WAVE_COLS, zeroFeatures, type VisualizerDot,
} from './visualizerModel';
import s from './VoicePanel.module.css';

type Rgb = [number, number, number];

const TWO_PI = Math.PI * 2;
const LUM_LEVELS = 5;
const ALPHA_LEVELS = 6;
const BUCKET_COUNT = LUM_LEVELS * ALPHA_LEVELS;
const ALPHA_VALUES = Array.from({ length: ALPHA_LEVELS }, (_, i) => (i + 1) / ALPHA_LEVELS);

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function readRgb(styles: CSSStyleDeclaration, name: string, fallback: Rgb): Rgb {
  const raw = styles.getPropertyValue(name).trim();
  const parts = raw.split(',').map(part => Number(part.trim()));
  if (parts.length !== 3 || parts.some(n => !Number.isFinite(n))) return fallback;
  return [parts[0]!, parts[1]!, parts[2]!];
}

function readPalette(): { ink: Rgb; muted: Rgb } {
  const styles = getComputedStyle(document.documentElement);
  return {
    ink: readRgb(styles, '--ink-rgb', [250, 250, 250]),
    muted: readRgb(styles, '--muted-rgb', [63, 63, 70]),
  };
}

/** Precomputed quantized fills: 5 luminance steps x 6 alpha steps avoid per-dot strings. */
function paletteBuckets(palette: { ink: Rgb; muted: Rgb }): string[] {
  const colors: string[] = [];
  for (let lum = 0; lum < LUM_LEVELS; lum += 1) {
    const norm = (lum + 0.5) / LUM_LEVELS;
    const r = Math.round(palette.muted[0] + (palette.ink[0] - palette.muted[0]) * norm);
    const g = Math.round(palette.muted[1] + (palette.ink[1] - palette.muted[1]) * norm);
    const b = Math.round(palette.muted[2] + (palette.ink[2] - palette.muted[2]) * norm);
    colors.push(`rgb(${r}, ${g}, ${b})`);
  }
  return colors;
}

function hasSignal(levels: Float32Array): boolean {
  for (let i = 0; i < levels.length; i += 1) if ((levels[i] ?? 0) > 0.015) return true;
  return false;
}

const REDUCED_PULSE_PERIOD_S: Record<VoiceStageState, number> = {
  idle: 0, listening: 1.6, thinking: 1.4, talking: 1.5,
};

/**
 * Resolves reduced motion from the appearance layer (`html[data-motion]`), falling back to the OS
 * media query before appearance has written the attribute. System + OS reduce therefore respects
 * the user's reduced-motion preference like the rest of Slate.
 */
export function visualizerReducedMotion(): boolean {
  if (typeof document === 'undefined') return false;
  const motion = document.documentElement.dataset.motion;
  if (motion) return motion === 'reduce';
  return prefersReducedMotion();
}

/** Slow low-amplitude state-driven breathing pulse for reduced motion (period 1.4–1.6 s). */
export function reducedPulse(state: VoiceStageState, nowMs: number): number {
  const period = REDUCED_PULSE_PERIOD_S[state];
  if (!period) return 0;
  return Math.sin((nowMs / 1000) * (TWO_PI / period));
}

export function drawReducedFrame(
  ctx: CanvasRenderingContext2D, cw: number, ch: number,
  state: VoiceStageState, style: VoiceStyle, palette: { ink: Rgb; muted: Rgb }, pulse: number,
  dots: VisualizerDot[] = createDots(), gridHalf: number = ORB_GRID_HALF,
): void {
  const cx = cw * 0.5;
  const cy = ch * 0.5;
  const minDim = Math.min(cw, ch);
  const orbStep = (minDim * 0.39) / gridHalf;
  const baseScale = state === 'thinking' ? 0.64 : 0.96;
  const scale = baseScale * (1 + (state === 'idle' ? 0 : 0.028 * pulse));
  const geom = state === 'talking' ? style : 'orb';
  const alphaPulse = state === 'idle' ? 1 : 0.82 + 0.18 * (pulse * 0.5 + 0.5);
  ctx.clearRect(0, 0, cw, ch);
  ctx.fillStyle = `rgb(${palette.ink[0]}, ${palette.ink[1]}, ${palette.ink[2]})`;
  for (const d of dots) {
    let x = cx + d.gx * orbStep * scale;
    let y = cy + d.gy * orbStep * scale;
    let radius = 1.8;
    let alpha = 0.55;
    if (geom === 'wave') {
      if (!d.waveActive) continue;
      const colNorm = d.waveCol / (WAVE_COLS - 1);
      const win = Math.sin(colNorm * Math.PI);
      const waveWidth = Math.min(cw * 0.86, 490);
      const waveHeight = Math.min(ch * 0.44, 156) * (1 + 0.08 * pulse);
      x = cx - waveWidth * 0.5 + colNorm * waveWidth;
      y = cy + d.waveRowNorm * waveHeight * 0.2;
      radius = 1.4;
      alpha = 0.5 * win;
    } else if (geom === 'pillars') {
      if (!d.pillarActive) continue;
      const pillarWidth = Math.min(cw * 0.095, 50);
      const pillarGap = Math.min(cw * 0.052, 28);
      const total = PILLAR_COUNT * pillarWidth + (PILLAR_COUNT - 1) * pillarGap;
      const maxH = Math.min(ch * 0.72, 260) * PILLAR_MAX_PROFILES[d.pillarIdx]! * (1 + 0.08 * pulse);
      const halfH = Math.max((pillarWidth * 0.5) * 1.08, maxH * 0.5 * 0.42);
      x = (cx - total * 0.5) + d.pillarIdx * (pillarWidth + pillarGap) + pillarWidth * 0.5 + d.pillarColNorm * (pillarWidth * 0.5 - 3.2);
      y = cy + d.pillarRowNorm * halfH * 0.8;
      radius = 1.5;
      alpha = 0.55;
    }
    alpha *= alphaPulse;
    if (alpha <= 0.02) continue;
    ctx.globalAlpha = clamp01(alpha);
    ctx.beginPath();
    ctx.arc(x, y, radius, 0, TWO_PI);
    ctx.fill();
  }
  ctx.globalAlpha = 1;
}

function createRenderer(
  canvas: HTMLCanvasElement, wrap: HTMLDivElement, getVisual: () => { state: VoiceStageState; style: VoiceStyle },
): { refresh: () => void; destroy: () => void } | null {
  let ctx: CanvasRenderingContext2D | null = canvas.getContext('2d');
  if (!ctx) return null;
  const gridHalf = COMPACT_ORB_GRID_HALF;
  const dots: VisualizerDot[] = createDots(gridHalf);
  const maxDots = dots.length;
  const raw = createFeatures();
  const cur = createFeatures();
  // Batched draw buffers: one path + fill per luminance/alpha bucket instead of ~530 draw calls.
  const bucketData: Float32Array[] = Array.from({ length: BUCKET_COUNT }, () => new Float32Array(maxDots * 3));
  const bucketCounts = new Uint32Array(BUCKET_COUNT);
  let bucketColors = paletteBuckets(readPalette());
  let cw = 0;
  let ch = 0;
  let raf = 0;
  let disposed = false;
  let visible = typeof document === 'undefined' || document.visibilityState !== 'hidden';
  let lastFrameMs = 0;
  let lastDrawMs = 0;
  let lastReducedDraw = 0;
  let lastReducedState: VoiceStageState | null = null;
  let reducedMode = false;
  let lastActiveGeom: VoiceStyle = 'orb';
  let lastVisualState: VoiceStageState = 'idle';
  let morphStartMs = 0;
  let palette = readPalette();
  let resizeObserver: ResizeObserver | null = null;
  let mutationObserver: MutationObserver | null = null;
  let dprMedia: MediaQueryList | null = null;

  /** Sizes the backing store to exact device pixels; returns false when nothing changed. */
  const resize = (entry?: ResizeObserverEntry) => {
    if (!ctx) return false;
    const rect = wrap.getBoundingClientRect();
    const cssW = rect.width;
    const cssH = rect.height;
    if (cssW <= 0 || cssH <= 0 || rect.width === 0) {
      if (cw !== 0 || ch !== 0) {
        cw = 0;
        ch = 0;
      }
      return false;
    }
    const dprBox = entry?.devicePixelContentBoxSize?.[0];
    let devW: number;
    let devH: number;
    if (dprBox && dprBox.inlineSize > 0 && dprBox.blockSize > 0) {
      devW = Math.round(dprBox.inlineSize);
      devH = Math.round(dprBox.blockSize);
    } else {
      const dpr = window.devicePixelRatio || 1;
      devW = Math.max(1, Math.round(cssW * dpr));
      devH = Math.max(1, Math.round(cssH * dpr));
    }
    if (canvas.width === devW && canvas.height === devH && Math.abs(cw - cssW) < 0.01 && Math.abs(ch - cssH) < 0.01) {
      return false;
    }
    const wasEmpty = cw === 0 || ch === 0;
    cw = cssW;
    ch = cssH;
    canvas.width = devW;
    canvas.height = devH;
    // Map CSS coordinates to exact device pixels; handles fractional display scaling sharply.
    applyTransform();
    if (wasEmpty) placeOrb();
    return true;
  };

  const applyTransform = () => {
    if (!ctx || cw <= 0 || ch <= 0 || canvas.width <= 0 || canvas.height <= 0) return;
    ctx.setTransform(canvas.width / cw, 0, 0, canvas.height / ch, 0, 0);
  };

  const placeOrb = () => {
    const cx = cw * 0.5;
    const cy = ch * 0.5;
    const orbStep = (Math.min(cw, ch) * 0.39) / gridHalf;
    for (const d of dots) {
      d.x = cx + d.gx * orbStep;
      d.y = cy + d.gy * orbStep;
      d.vx = 0;
      d.vy = 0;
    }
  };

  const drawFrame = (nowMs: number, instant: boolean) => {
    if (!ctx || cw <= 0 || ch <= 0) return;
    const { state, style } = getVisual();
    if (!lastFrameMs) lastFrameMs = nowMs;
    if (nowMs - lastFrameMs > 250) lastFrameMs = nowMs; // resume after a paused/occluded gap
    const dt = instant ? 0.016 : Math.min(0.033, Math.max(0.001, (nowMs - lastFrameMs) * 0.001));
    lastFrameMs = nowMs;
    const t = nowMs * 0.001;

    zeroFeatures(raw);
    if (state === 'talking') {
      if (hasSignal(voiceLevels.playback)) featuresFromLevels(voiceLevels.playback, raw);
      else syntheticSpeechFeatures(t, raw);
    } else if (state === 'listening') {
      if (hasSignal(voiceLevels.mic)) featuresFromLevels(voiceLevels.mic, raw);
    }

    const ease = instant ? 1 : 0.22;
    cur.rms += (raw.rms - cur.rms) * ease;
    cur.bass += (raw.bass - cur.bass) * ease;
    cur.mid += (raw.mid - cur.mid) * ease;
    cur.treble += (raw.treble - cur.treble) * ease;
    const bandEase = instant ? 1 : 0.26;
    for (let b = 0; b < PILLAR_COUNT; b += 1) cur.bands5[b] = (cur.bands5[b] ?? 0) + ((raw.bands5[b] ?? 0) - (cur.bands5[b] ?? 0)) * bandEase;
    const waveEase = instant ? 1 : 0.28;
    for (let c = 0; c < WAVE_COLS; c += 1) cur.wave[c] = (cur.wave[c] ?? 0) + ((raw.wave[c] ?? 0) - (cur.wave[c] ?? 0)) * waveEase;

    ctx.clearRect(0, 0, cw, ch);

    const cx = cw * 0.5;
    const cy = ch * 0.5;
    const minDim = Math.min(cw, ch);
    const activeGeom: VoiceStyle = state === 'talking' ? style : 'orb';
    if (activeGeom !== lastActiveGeom || state !== lastVisualState) {
      lastActiveGeom = activeGeom;
      lastVisualState = state;
      morphStartMs = nowMs;
    }
    const morphAge = instant ? 1 : (nowMs - morphStartMs) * 0.001;
    const isReshaping = morphAge < 0.65;

    const rms = cur.rms;
    const bass = cur.bass;
    const mid = cur.mid;
    const treble = cur.treble;
    const orbRadius = minDim * 0.39;
    const orbStep = orbRadius / gridHalf;
    const waveWidth = Math.min(cw * 0.86, 490);
    const waveHeight = Math.min(ch * 0.44, 156);
    const pillarWidth = Math.min(cw * 0.095, 50);
    const pillarGap = Math.min(cw * 0.052, 28);
    const totalPillarsW = PILLAR_COUNT * pillarWidth + (PILLAR_COUNT - 1) * pillarGap;
    const pillarBaseMaxH = Math.min(ch * 0.72, 260);
    const visualEase = instant ? 1 : 1 - Math.exp(-12.5 * dt);
    const fadeOutEase = instant ? 1 : isReshaping ? 1 - Math.exp(-7.2 * dt) : visualEase;

    bucketCounts.fill(0);
    for (let i = 0; i < dots.length; i += 1) {
      const d = dots[i]!;
      let tx = cx;
      let ty = cy;
      let tr = 0;
      let tLum = 120;
      let tAlpha = 0;

      if (activeGeom === 'orb') {
        let scale = 1;
        let radialJitter = 0;
        if (state === 'idle') {
          scale = 0.96 + 0.018 * Math.sin(t * 1.4 - d.dist * 1.8);
        } else if (state === 'listening') {
          const voiceExpand = 0.98 + bass * 0.14 + rms * 0.08 + 0.012 * Math.sin(t * 2.1);
          const ringWave = Math.sin(d.dist * 6.5 - t * 4.8) * (0.015 + mid * 0.055);
          scale = voiceExpand + ringWave;
          if (d.isOuterHalo) radialJitter = (rms * 7.5 + treble * 5.0) * (0.4 + 0.6 * Math.sin(t * 5.0 + d.seed * 12.0));
        } else if (state === 'thinking') {
          scale = 0.64 + 0.014 * Math.sin(t * 2.2);
        } else {
          const liveScale = 1.0 + bass * 0.16 + rms * 0.07;
          const organicRipple = Math.sin(d.dist * 7.2 - t * 6.5) * (0.025 + mid * 0.065);
          scale = liveScale + organicRipple;
          if (d.isOuterHalo) radialJitter = (treble * 9.0 + rms * 6.5) * (0.35 + 0.65 * Math.sin(t * 6.5 + d.seed * 14.0));
        }
        tx = cx + d.gx * orbStep * scale + Math.cos(d.angle) * radialJitter;
        ty = cy + d.gy * orbStep * scale + Math.sin(d.angle) * radialJitter;

        const f1 = Math.sin(d.gx * 0.34 + t * 2.1 + d.seed * 4.2);
        const f2 = Math.cos(d.gy * 0.38 - t * 1.7 + d.seed2 * 5.0);
        const f3 = Math.sin((d.gx - d.gy) * 0.25 + t * 2.8);
        const organic = (f1 * 0.4 + f2 * 0.35 + f3 * 0.25) * 0.5 + 0.5;
        const rimFactor = Math.exp(-(((d.dist - 0.72) / 0.22) ** 2));
        const edgeFade = d.dist > 0.80 ? Math.max(0.08, 1.0 - (d.dist - 0.80) / 0.24) : 1.0;

        if (state === 'idle') {
          const energy = 0.28 + organic * 0.42 + rimFactor * 0.25;
          tr = (1.1 + energy * 2.2) * (d.isOuterHalo ? edgeFade * 0.85 : 1.0);
          tLum = 55 + energy * 155;
          tAlpha = (0.30 + energy * 0.55) * edgeFade;
        } else if (state === 'thinking') {
          const sweep = Math.sin((d.gx / gridHalf) * 2.6 - t * 2.4) * 0.5 + 0.5;
          const shimmer = 0.24 + sweep * 0.50 + organic * 0.20 + rimFactor * 0.14;
          tr = (0.95 + shimmer * 1.65) * (d.isOuterHalo ? edgeFade * 0.82 : 1.0);
          tLum = 65 + shimmer * 172;
          tAlpha = (0.32 + shimmer * 0.60) * edgeFade;
        } else {
          const audioBoost = state === 'talking' ? rms * 0.75 + mid * 0.45 : rms * 0.82 + mid * 0.40;
          const radialPulse = Math.sin(d.dist * 7.5 - t * 5.8) * 0.5 + 0.5;
          const innerCore = (1.0 - d.dist) * (0.28 + audioBoost * 0.75) * radialPulse;
          const sparkle = d.seed > 0.82 ? treble * 0.65 : 0;
          const intensity = Math.min(1, 0.18 + organic * (0.38 + audioBoost * 0.48) + rimFactor * (0.28 + bass * 0.30) + innerCore + sparkle);
          const dotSizeScale = d.isOuterHalo ? 0.38 + edgeFade * 0.62 : 1.0;
          tr = (1.1 + intensity * 3.15) * dotSizeScale;
          tLum = 44 + intensity * 206;
          tAlpha = Math.min(1, (0.24 + intensity * 0.76) * edgeFade);
        }
      } else if (activeGeom === 'wave') {
        const colNorm = d.waveCol / (WAVE_COLS - 1);
        const edgeWindow = Math.sin(colNorm * Math.PI);
        const sample = cur.wave[d.waveCol] ?? 0;
        const waveCenterOffset = sample * waveHeight * 0.52 * edgeWindow;
        const bandThickness = (0.24 + (rms * 0.45 + Math.abs(sample) * 0.55) * 0.76) * edgeWindow;
        const xPos = cx - waveWidth * 0.5 + colNorm * waveWidth;
        const rowSpan = waveHeight * 0.54;
        if (d.waveActive) {
          const distFromSpine = Math.abs(d.waveRowNorm);
          const activeNorm = Math.max(0, 1.0 - distFromSpine / Math.max(0.14, bandThickness));
          tx = xPos;
          const clampedRow = Math.max(-bandThickness, Math.min(bandThickness, d.waveRowNorm));
          ty = cy + waveCenterOffset + (activeNorm > 0.02 ? d.waveRowNorm : clampedRow * 0.6) * rowSpan;
          if (activeNorm > 0.02) {
            const coreGlow = activeNorm ** 1.12;
            const waveTexture = (Math.sin(d.waveCol * 0.42 - t * 4.6 + d.seed * 4.5) * 0.5 + 0.5) * 0.25;
            const intensity = Math.min(1, coreGlow * 0.85 + waveTexture * coreGlow + mid * 0.25 * coreGlow);
            tr = 1.05 + intensity * (2.3 + mid * 1.4);
            tLum = 62 + intensity * 188;
            tAlpha = Math.min(1, 0.16 + intensity * 0.84) * (0.25 + 0.75 * edgeWindow);
          }
        } else {
          tx = xPos;
          ty = cy + waveCenterOffset + d.waveRowNorm * rowSpan * 0.32;
        }
      } else {
        const pIdx = d.pillarIdx;
        const bandEnergy = cur.bands5[pIdx] ?? 0;
        const pillarMaxH = pillarBaseMaxH * PILLAR_MAX_PROFILES[pIdx]!;
        const halfW = pillarWidth * 0.5;
        const minHalfH = Math.max(halfW * 1.08, pillarMaxH * 0.5 * 0.42);
        const energyDrive = Math.min(1.0, bandEnergy * 0.90 + rms * 0.26);
        const activeHalfH = minHalfH + (pillarMaxH * 0.5 - minHalfH) * energyDrive;
        const pillarCenterX = (cx - totalPillarsW * 0.5) + pIdx * (pillarWidth + pillarGap) + halfW;
        const localX = d.pillarColNorm * (halfW - 3.2);
        if (d.pillarActive) {
          const breathSpan = (pillarMaxH * 0.5 - 3.2) * (0.88 + 0.12 * energyDrive);
          const localY = d.pillarRowNorm * breathSpan;
          tx = pillarCenterX + localX;
          ty = cy + localY;
          const capRadius = halfW;
          const straightHalfH = Math.max(0, activeHalfH - capRadius);
          const clampedY = Math.max(-straightHalfH, Math.min(straightHalfH, localY));
          const dx = localX;
          const dy = localY - clampedY;
          const capsuleDist = Math.sqrt(dx * dx + dy * dy);
          if (capsuleDist <= capRadius + 1.5) {
            const f1 = Math.sin(localX * 0.22 + t * 2.4 + d.seed * 4.5 + pIdx * 1.3);
            const f2 = Math.cos(localY * 0.085 - t * 3.1 + d.seed2 * 5.2);
            const f3 = Math.sin(localX * 0.14 - localY * 0.065 + t * 3.6 + pIdx);
            const organic = (f1 * 0.40 + f2 * 0.35 + f3 * 0.25) * 0.5 + 0.5;
            const rimDistNorm = capsuleDist / Math.max(1, capRadius);
            const rimFactor = Math.exp(-(((rimDistNorm - 0.74) / 0.24) ** 2));
            const vertPulse = Math.sin(Math.abs(localY) * 0.075 - t * 6.2 + pIdx * 0.9) * 0.5 + 0.5;
            const coreNorm = 1.0 - Math.min(1, Math.abs(localY) / Math.max(14, activeHalfH));
            const audioBoost = bandEnergy * 0.78 + rms * 0.34 + mid * 0.24;
            const innerCore = coreNorm * (0.24 + audioBoost * 0.68) * vertPulse;
            const sparkle = d.seed > 0.80 ? treble * 0.55 + bandEnergy * 0.35 : 0;
            const intensity = Math.min(1, 0.16 + organic * (0.38 + audioBoost * 0.46) + rimFactor * (0.26 + bass * 0.26) + innerCore + sparkle);
            const edgeSoft = capsuleDist > capRadius - 4.2 ? Math.max(0.28, 1.0 - (capsuleDist - (capRadius - 4.2)) / 5.8) : 1.0;
            tr = (1.1 + intensity * 3.05) * edgeSoft;
            tLum = 44 + intensity * 206;
            tAlpha = Math.min(1, (0.24 + intensity * 0.76) * edgeSoft);
          } else {
            const capClampedY = Math.max(-activeHalfH * 0.72, Math.min(activeHalfH * 0.72, localY));
            ty = cy + capClampedY;
          }
        } else {
          tx = pillarCenterX + localX * 0.82;
          ty = cy + d.pillarRowNorm * (activeHalfH * 0.72);
        }
      }

      if (instant) {
        d.x = tx; d.y = ty; d.vx = 0; d.vy = 0;
        d.r = tr; d.lum = tLum; d.alpha = tAlpha;
      } else {
        const omega = (isReshaping ? 8.8 : 14.5) * d.springMult;
        const xStep = omega * dt;
        const expFactor = 1 / (1 + xStep + 0.48 * xStep * xStep + 0.235 * xStep * xStep * xStep);
        const dxPos = d.x - tx;
        const tempVx = (d.vx + omega * dxPos) * dt;
        d.vx = (d.vx - omega * tempVx) * expFactor;
        d.x = tx + (dxPos + tempVx) * expFactor;
        const dyPos = d.y - ty;
        const tempVy = (d.vy + omega * dyPos) * dt;
        d.vy = (d.vy - omega * tempVy) * expFactor;
        d.y = ty + (dyPos + tempVy) * expFactor;
        d.r += (tr - d.r) * (tr < d.r ? fadeOutEase : visualEase);
        d.lum += (tLum - d.lum) * visualEase;
        d.alpha += (tAlpha - d.alpha) * (tAlpha < d.alpha ? fadeOutEase : visualEase);
      }

      if (d.alpha > 0.015 && d.r > 0.22) {
        const lumNorm = clamp01((d.lum - 40) / 210);
        const lumBucket = Math.min(LUM_LEVELS - 1, Math.floor(lumNorm * LUM_LEVELS));
        const alphaBucket = Math.min(ALPHA_LEVELS - 1, Math.floor(clamp01(d.alpha) * ALPHA_LEVELS));
        const bucket = lumBucket * ALPHA_LEVELS + alphaBucket;
        const count = bucketCounts[bucket]!;
        const data = bucketData[bucket]!;
        const off = count * 3;
        data[off] = d.x;
        data[off + 1] = d.y;
        data[off + 2] = d.r;
        bucketCounts[bucket] = count + 1;
      }
    }

    for (let bucket = 0; bucket < BUCKET_COUNT; bucket += 1) {
      const count = bucketCounts[bucket]!;
      if (!count) continue;
      ctx.fillStyle = bucketColors[Math.floor(bucket / ALPHA_LEVELS)]!;
      ctx.globalAlpha = ALPHA_VALUES[bucket % ALPHA_LEVELS]!;
      ctx.beginPath();
      const data = bucketData[bucket]!;
      for (let k = 0; k < count; k += 1) {
        const off = k * 3;
        const x = data[off]!;
        const y = data[off + 1]!;
        const r = data[off + 2]!;
        ctx.moveTo(x + r, y);
        ctx.arc(x, y, r, 0, TWO_PI);
      }
      ctx.fill();
    }
    ctx.globalAlpha = 1;
  };

  const drawReduced = (nowMs: number) => {
    if (lastReducedDraw !== 0 && nowMs - lastReducedDraw < 66) return;
    const { state, style } = getVisual();
    // Idle has no pulse: draw it once per state change instead of redrawing a static frame.
    if (state === 'idle' && lastReducedState === 'idle') return;
    lastReducedState = state;
    lastReducedDraw = nowMs;
    if (!ctx) return;
    drawReducedFrame(ctx, cw, ch, state, style, palette, reducedPulse(state, nowMs), dots, gridHalf);
  };

  const frame = (nowMs: number) => {
    raf = 0;
    if (disposed) return;
    if (!visible) return;
    raf = requestAnimationFrame(frame);
    if (!ctx || cw <= 0 || ch <= 0) return;
    const reducedNow = visualizerReducedMotion();
    if (reducedNow !== reducedMode) {
      reducedMode = reducedNow;
      lastFrameMs = 0;
      lastReducedDraw = 0;
      lastReducedState = null;
      lastDrawMs = 0;
    }
    if (reducedNow) {
      drawReduced(nowMs);
      return;
    }
    // Idle is a gentle breathing lattice: 30 fps keeps it smooth without burning a full core.
    if (getVisual().state === 'idle' && nowMs - lastDrawMs < 32) return;
    lastDrawMs = nowMs;
    drawFrame(nowMs, false);
  };

  const startLoop = () => {
    if (disposed || !visible || raf) return;
    if (typeof requestAnimationFrame === 'function') raf = requestAnimationFrame(frame);
  };
  const stopLoop = () => {
    if (raf && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(raf);
    raf = 0;
  };

  const refresh = () => {
    if (disposed) return;
    applyTransform();
    palette = readPalette();
    bucketColors = paletteBuckets(palette);
    lastReducedDraw = 0;
    lastReducedState = null;
    lastFrameMs = 0;
    lastDrawMs = 0;
    startLoop();
  };

  const onWindowResize = () => { if (resize()) refresh(); else refresh(); };
  const onVisibility = () => {
    visible = document.visibilityState !== 'hidden';
    if (visible) {
      lastFrameMs = 0;
      lastDrawMs = 0;
      lastReducedDraw = 0;
      lastReducedState = null;
      if (resize()) refresh();
      else startLoop();
    } else stopLoop();
  };
  const onContextLost = (event: Event) => {
    event.preventDefault();
    stopLoop();
  };
  const onContextRestored = () => {
    ctx = canvas.getContext('2d');
    if (!ctx) return;
    if (resize()) refresh();
    else refresh();
  };
  const onDprChange = () => {
    watchDpr();
    if (resize()) refresh();
    else refresh();
  };
  const watchDpr = () => {
    if (dprMedia) dprMedia.removeEventListener('change', onDprChange);
    if (typeof window.matchMedia !== 'function') return;
    dprMedia = window.matchMedia(`(resolution: ${window.devicePixelRatio || 1}dppx)`);
    dprMedia.addEventListener('change', onDprChange);
  };

  if (resize()) placeOrb();
  else placeOrb();
  if (typeof ResizeObserver !== 'undefined') {
    resizeObserver = new ResizeObserver(entries => {
      const entry = entries[entries.length - 1];
      if (resize(entry)) refresh();
    });
    try {
      resizeObserver.observe(wrap, { box: 'device-pixel-content-box' });
    } catch {
      resizeObserver.observe(wrap);
    }
  }
  window.addEventListener('resize', onWindowResize);
  document.addEventListener('visibilitychange', onVisibility);
  canvas.addEventListener('contextlost', onContextLost);
  canvas.addEventListener('contextrestored', onContextRestored);
  watchDpr();
  if (typeof MutationObserver !== 'undefined') {
    mutationObserver = new MutationObserver(() => refresh());
    mutationObserver.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme', 'data-tone', 'data-motion', 'data-motion-pref'] });
  }
  refresh();

  return {
    refresh,
    destroy() {
      disposed = true;
      stopLoop();
      resizeObserver?.disconnect();
      mutationObserver?.disconnect();
      dprMedia?.removeEventListener('change', onDprChange);
      window.removeEventListener('resize', onWindowResize);
      document.removeEventListener('visibilitychange', onVisibility);
      canvas.removeEventListener('contextlost', onContextLost);
      canvas.removeEventListener('contextrestored', onContextRestored);
    },
  };
}

export function VoiceVisualizer({ state, style }: { state: VoiceStageState; style: VoiceStyle }) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [hasCanvas, setHasCanvas] = useState(true);
  const latest = useRef({ state, style });
  latest.current = { state, style };
  const handleRef = useRef<{ refresh: () => void; destroy: () => void } | null>(null);

  useEffect(() => {
    const wrap = wrapRef.current;
    const canvas = canvasRef.current;
    if (!wrap || !canvas) return;
    const renderer = createRenderer(canvas, wrap, () => latest.current);
    if (!renderer) {
      setHasCanvas(false);
      return;
    }
    handleRef.current = renderer;
    return () => {
      renderer.destroy();
      handleRef.current = null;
    };
  }, []);

  useEffect(() => {
    handleRef.current?.refresh();
  }, [state, style]);

  return (
    <div
      ref={wrapRef}
      className={s.canvasWrap}
      data-state={state}
      data-style={style}
      data-canvas={hasCanvas ? undefined : 'fallback'}
      data-testid="voice-visualizer"
    >
      <canvas ref={canvasRef} className={s.canvas} aria-hidden="true" />
      <div className={s.fallback} aria-hidden="true"><span className={s.fallbackOrb} /></div>
    </div>
  );
}
