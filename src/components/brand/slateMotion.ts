/**
 * Authored hero presets from the Slate brand/motion reference:
 * - `monogram`: the centered `s.` squircle appears, the frame dissolves while `s` slides left
 *   and `.` slides right, and the late letters unfold in place into the `slate.` wordmark
 *   (3.1s one-shot).
 * - `cascade` (Pixel Cascade): wordmark pixels drop into place in quantized columns and finish
 *   on the period (2.6s one-shot). Optional; `monogram` remains the shipping hero default.
 *
 * Pure rendering + timeline math, no React: deterministic and unit-tested with a mock 2D context.
 */
import { BRAND } from '../../design/brand';
import { buildWordPixels, type Pixel } from './glyphs';
import type { RGB, ThemePalette } from './palette';

const WORDMARK = buildWordPixels(BRAND.wordmark);
const MONOGRAM = buildWordPixels(BRAND.monogram);

/** Authored intro duration (seconds); the chatbox preset loops after duration + 0.9s. */
export const MONOGRAM_DURATION = 3.1;

/** Authored Pixel Cascade duration (seconds). */
export const CASCADE_DURATION = 2.6;

/** Chatbox hero config from the reference tick. */
export const MONOGRAM_CONFIG = {
  scaleRatio: 0.88,
  heightRatio: 0.68,
  squircleExponent: 5,
  squircleSteps: 128,
  squircleScale: 10.6,
  introDuration: 0.55,
  expandStart: 0.75,
  expandDuration: 0.85,
  squircleFadeStart: 0.68,
  squircleFadeDuration: 0.38,
  lateStart: 0.96,
  lateStagger: 0.09,
  lateYStagger: 0.015,
  lateDuration: 0.48,
  lateRise: 1.4,
  pulseSpeed: 5,
  pulseMin: 0.45,
  pulseRange: 0.55,
} as const;

const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);
export const easeOutExpo = (t: number) => (t >= 1 ? 1 : 1 - Math.pow(2, -10 * t));
export const easeInOutCubic = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);

export type SlateMotionPreset = 'monogram' | 'cascade';

/** Chatbox Pixel Cascade config from the reference drop preset. */
export const CASCADE_CONFIG = {
  dotDelay: 1.15,
  columnStagger: 0.036,
  rowStagger: 0.04,
  fallDuration: 0.55,
  dropUnits: 7,
  quantizeStep: 0.25,
  pulseSpeed: 6.5,
  pulseMin: 0.25,
  pulseRange: 0.75,
} as const;

export interface MonogramTimeline {
  introP: number;
  expandP: number;
  squircleAlpha: number;
  /** Multiplier for the period dot alpha; 1 at rest, authored streaming pulse when true. */
  pulse: number;
}

export function monogramTimeline(elapsedSec: number, isStreamingPulse = false): MonogramTimeline {
  const t = Math.max(0, elapsedSec);
  const introP = easeOutExpo(clamp01(t / MONOGRAM_CONFIG.introDuration));
  const expandP = easeInOutCubic(clamp01((t - MONOGRAM_CONFIG.expandStart) / MONOGRAM_CONFIG.expandDuration));
  const squircleAlpha = introP * (1 - clamp01((t - MONOGRAM_CONFIG.squircleFadeStart) / MONOGRAM_CONFIG.squircleFadeDuration));
  const pulse = isStreamingPulse
    ? MONOGRAM_CONFIG.pulseMin + MONOGRAM_CONFIG.pulseRange * Math.abs(Math.sin(t * MONOGRAM_CONFIG.pulseSpeed))
    : 1;
  return { introP, expandP, squircleAlpha, pulse };
}

export interface MonogramLayout {
  u: number;
  logoW: number;
  logoH: number;
  ox: number;
  oy: number;
  monoOx: number;
}

export function monogramLayout(cw: number, ch: number): MonogramLayout {
  const maxLogoW = cw * MONOGRAM_CONFIG.scaleRatio;
  const maxLogoH = ch * MONOGRAM_CONFIG.heightRatio;
  const u = Math.max(4, Math.floor(Math.min(maxLogoW / WORDMARK.width, maxLogoH / WORDMARK.height)));
  const logoW = WORDMARK.width * u;
  const logoH = WORDMARK.height * u;
  return {
    u,
    logoW,
    logoH,
    ox: Math.floor((cw - logoW) / 2),
    oy: Math.floor((ch - logoH) / 2),
    monoOx: Math.floor((cw - MONOGRAM.width * u) / 2),
  };
}

export function squirclePoints(cx: number, cy: number, halfSize: number, exponent = 5, steps = 128): [number, number][] {
  const pts: [number, number][] = [];
  for (let i = 0; i < steps; i++) {
    const theta = (i / steps) * Math.PI * 2;
    const cosT = Math.cos(theta);
    const sinT = Math.sin(theta);
    const x = cx + Math.sign(cosT) * halfSize * Math.pow(Math.abs(cosT), 2 / exponent);
    const y = cy + Math.sign(sinT) * halfSize * Math.pow(Math.abs(sinT), 2 / exponent);
    pts.push([x, y]);
  }
  return pts;
}

export type MonogramPalette = ThemePalette;

export interface RenderSlateMotionOptions {
  palette: ThemePalette;
  /** Chatbox streaming pulse; each preset applies its authored pulse formula. */
  isStreamingPulse?: boolean;
}

export type RenderMonogramOptions = RenderSlateMotionOptions;

/** Monochrome luminance blend (0 = muted, 1 = ink) shared by the canvas presets. */
function fillPalettePixel(
  ctx: CanvasRenderingContext2D,
  palette: ThemePalette,
  x: number,
  y: number,
  sizeX: number,
  sizeY: number,
  alpha = 1,
  lum = 1,
) {
  if (alpha <= 0.01) return;
  const { ink, muted } = palette;
  const r = Math.round(muted[0] + (ink[0] - muted[0]) * lum);
  const g = Math.round(muted[1] + (ink[1] - muted[1]) * lum);
  const b = Math.round(muted[2] + (ink[2] - muted[2]) * lum);
  ctx.fillStyle = `rgba(${r},${g},${b},${clamp01(alpha).toFixed(3)})`;
  ctx.fillRect(Math.round(x), Math.round(y), Math.ceil(sizeX), Math.ceil(sizeY));
}

export function renderMonogram(
  ctx: CanvasRenderingContext2D,
  cw: number,
  ch: number,
  elapsedSec: number,
  opts: RenderSlateMotionOptions,
) {
  const { palette } = opts;
  const { ink, isDark } = palette;
  ctx.clearRect(0, 0, cw, ch);

  const { u, ox, oy, monoOx } = monogramLayout(cw, ch);
  const t = Math.max(0, elapsedSec);
  const { introP, expandP, squircleAlpha, pulse } = monogramTimeline(t, Boolean(opts.isStreamingPulse));

  const fillPixel = (x: number, y: number, sizeX: number, sizeY: number, alpha = 1, lum = 1) =>
    fillPalettePixel(ctx, palette, x, y, sizeX, sizeY, alpha, lum);

  // Phase A (0 → 0.70s): the centered squircle icon appears cleanly around `s.`.
  // Phase B (0.70 → 1.55s): the squircle fades, `s` slides left, `.` slides right, `late` unfolds.
  if (squircleAlpha > 0.01) {
    const sqSize = u * MONOGRAM_CONFIG.squircleScale * (0.86 + 0.14 * introP + 0.12 * expandP);
    const pts = squirclePoints(
      cw / 2,
      ch / 2,
      sqSize * 0.48,
      MONOGRAM_CONFIG.squircleExponent,
      MONOGRAM_CONFIG.squircleSteps,
    );
    ctx.save();
    ctx.beginPath();
    pts.forEach((pt, idx) => (idx === 0 ? ctx.moveTo(pt[0], pt[1]) : ctx.lineTo(pt[0], pt[1])));
    ctx.closePath();
    const strokeRgb = ink;
    const alpha = (isDark ? 0.32 : 0.28) * squircleAlpha;
    ctx.strokeStyle = `rgba(${strokeRgb[0]},${strokeRgb[1]},${strokeRgb[2]},${alpha.toFixed(3)})`;
    ctx.lineWidth = Math.max(1.5, u * 0.14);
    ctx.stroke();
    ctx.restore();
  }

  for (const p of WORDMARK.pixels) {
    if (p.ch === 's') {
      const startX = monoOx + p.localX * u;
      const endX = ox + p.x * u;
      const curX = startX + (endX - startX) * expandP;
      fillPixel(curX, oy + p.y * u, u, u, introP, 1);
    } else if (p.ch === '.') {
      const startX = monoOx + 5 * u;
      const endX = ox + p.x * u;
      const curX = startX + (endX - startX) * expandP;
      fillPixel(curX, oy + p.y * u, u, u, introP * pulse, 1);
    } else {
      // Unfold l, a, t, e staggered as the gap opens.
      const delay = MONOGRAM_CONFIG.lateStart
        + (p.letterIdx - 1) * MONOGRAM_CONFIG.lateStagger
        + p.localY * MONOGRAM_CONFIG.lateYStagger;
      const lp = easeOutExpo(clamp01((t - delay) / MONOGRAM_CONFIG.lateDuration));
      if (lp > 0.01) {
        const offsetY = (1 - lp) * u * MONOGRAM_CONFIG.lateRise;
        fillPixel(ox + p.x * u, oy + p.y * u + offsetY, u, u, lp, 0.4 + 0.6 * lp);
      }
    }
  }
}

export interface CascadeTimeline {
  /** Alpha of the final period pixel while streaming; 1 at rest. */
  pulse: number;
}

export function cascadeTimeline(elapsedSec: number, isStreamingPulse = false): CascadeTimeline {
  const t = Math.max(0, elapsedSec);
  const pulse = isStreamingPulse
    ? CASCADE_CONFIG.pulseMin + CASCADE_CONFIG.pulseRange * Math.abs(Math.sin(t * CASCADE_CONFIG.pulseSpeed))
    : 1;
  return { pulse };
}

/** Authored per-pixel start delay for Pixel Cascade (the period waits for the columns). */
export function cascadeDelay(p: Pick<Pixel, 'isDot' | 'x' | 'y'>): number {
  return p.isDot
    ? CASCADE_CONFIG.dotDelay
    : p.x * CASCADE_CONFIG.columnStagger + (4 - p.y) * CASCADE_CONFIG.rowStagger;
}

export interface CascadePixelState {
  delay: number;
  progress: number;
  /** Vertical drop above the final slot, quantized to u/4 steps. */
  dropY: number;
  visible: boolean;
}

export function cascadePixelState(
  p: Pick<Pixel, 'isDot' | 'x' | 'y'>,
  u: number,
  elapsedSec: number,
): CascadePixelState {
  const t = Math.max(0, elapsedSec);
  const delay = cascadeDelay(p);
  const progress = easeOutExpo(clamp01((t - delay) / CASCADE_CONFIG.fallDuration));
  if (progress <= 0.005) return { delay, progress, dropY: 0, visible: false };
  const rawDrop = (1 - progress) * u * CASCADE_CONFIG.dropUnits;
  const quantize = u * CASCADE_CONFIG.quantizeStep;
  const dropY = Math.round(rawDrop / quantize) * quantize;
  return { delay, progress, dropY, visible: true };
}

export function renderCascade(
  ctx: CanvasRenderingContext2D,
  cw: number,
  ch: number,
  elapsedSec: number,
  opts: RenderSlateMotionOptions,
) {
  const { palette } = opts;
  ctx.clearRect(0, 0, cw, ch);
  const { u, ox, oy } = monogramLayout(cw, ch);
  const t = Math.max(0, elapsedSec);

  for (const p of WORDMARK.pixels) {
    const { progress, dropY, visible } = cascadePixelState(p, u, t);
    if (!visible) continue;
    fillPalettePixel(ctx, palette, ox + p.x * u, oy + p.y * u - dropY, u, u, progress, 0.5 + 0.5 * progress);
  }

  // Authored chatbox streaming pulse for non-monogram presets: redraw the final period pixel.
  if (opts.isStreamingPulse) {
    const finalPixel = WORDMARK.pixels[WORDMARK.pixels.length - 1]!;
    const { pulse } = cascadeTimeline(t, true);
    fillPalettePixel(ctx, palette, ox + finalPixel.x * u, oy + finalPixel.y * u, u, u, pulse, 1);
  }
}

/** Exposed for tests / palette consumers that need the raw RGB type. */
export type { RGB };
