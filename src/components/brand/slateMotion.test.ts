import { describe, expect, it } from 'vitest';
import { buildWordPixels } from './glyphs';
import { MONOGRAM_DURATION, monogramLayout, monogramTimeline, renderMonogram, type MonogramPalette } from './slateMotion';

const DARK: MonogramPalette = { isDark: true, ink: [250, 250, 250], muted: [63, 63, 70] };
const LIGHT: MonogramPalette = { isDark: false, ink: [9, 9, 11], muted: [212, 212, 216] };

function mockCtx() {
  const state = {
    fillStyle: '',
    strokeStyle: '',
    lineWidth: 0,
    moves: 0,
    lines: 0,
    points: 0,
  };
  const fills: { style: string; x: number; y: number; w: number; h: number }[] = [];
  const strokes: { style: string; width: number; moves: number; lines: number; points: number }[] = [];
  const clears: number[][] = [];
  const ctx = {
    get fillStyle() { return state.fillStyle; },
    set fillStyle(v: string) { state.fillStyle = v; },
    get strokeStyle() { return state.strokeStyle; },
    set strokeStyle(v: string) { state.strokeStyle = v; },
    get lineWidth() { return state.lineWidth; },
    set lineWidth(v: number) { state.lineWidth = v; },
    clearRect: (...args: number[]) => clears.push(args),
    save: () => {},
    restore: () => {},
    beginPath: () => { state.moves = 0; state.lines = 0; state.points = 0; },
    moveTo: () => { state.moves++; state.points++; },
    lineTo: () => { state.lines++; state.points++; },
    closePath: () => {},
    stroke: () => strokes.push({ style: state.strokeStyle, width: state.lineWidth, moves: state.moves, lines: state.lines, points: state.points }),
    fillRect: (x: number, y: number, w: number, h: number) => fills.push({ style: state.fillStyle, x, y, w, h }),
  };
  return { ctx: ctx as unknown as CanvasRenderingContext2D, fills, strokes, clears };
}

describe('authored monogram timeline', () => {
  it('matches the reference timing constants and layout', () => {
    expect(MONOGRAM_DURATION).toBe(3.1);
    const layout = monogramLayout(340, 112);
    // maxLogoW = 340 * .88 = 299.2 -> 13.6; maxLogoH = 112 * .68 = 76.16 -> 15.2; u = 13.
    expect(layout).toEqual({ u: 13, logoW: 286, logoH: 65, ox: 27, oy: 23, monoOx: 131 });
    expect(monogramLayout(320, 96).u).toBe(12);
    expect(monogramLayout(200, 60).u).toBe(8);
    // The floor keeps u at 4 even on tiny canvases.
    expect(monogramLayout(10, 10).u).toBe(4);
  });

  it('computes intro, expand, squircle fade and pulse exactly', () => {
    const start = monogramTimeline(0);
    expect(start).toMatchObject({ introP: 0, expandP: 0, squircleAlpha: 0, pulse: 1 });
    const intro = monogramTimeline(0.55);
    expect(intro.introP).toBe(1);
    expect(intro.expandP).toBe(0);
    expect(intro.squircleAlpha).toBe(1);
    expect(monogramTimeline(0.68).squircleAlpha).toBe(1 - 0);
    expect(monogramTimeline(0.87).squircleAlpha).toBeCloseTo(0.5, 6);
    expect(monogramTimeline(1.06).squircleAlpha).toBe(0);
    expect(monogramTimeline(1.6).expandP).toBe(1);
    expect(monogramTimeline(3.1).squircleAlpha).toBe(0);
    expect(monogramTimeline(1, true).pulse).toBeCloseTo(0.45 + 0.55 * Math.abs(Math.sin(5)), 10);
    expect(monogramTimeline(1, false).pulse).toBe(1);
  });

  it('clears the transparent canvas at t=0 and draws nothing yet', () => {
    const m = mockCtx();
    renderMonogram(m.ctx, 340, 112, 0, { palette: DARK });
    expect(m.clears).toEqual([[0, 0, 340, 112]]);
    expect(m.fills).toEqual([]);
    expect(m.strokes).toEqual([]);
  });

  it('draws the centered squircle and monogram at the end of phase A', () => {
    const m = mockCtx();
    renderMonogram(m.ctx, 340, 112, 0.55, { palette: DARK });
    expect(m.strokes).toHaveLength(1);
    expect(m.strokes[0]).toEqual({
      style: 'rgba(250,250,250,0.320)',
      width: Math.max(1.5, 13 * 0.14),
      moves: 1,
      lines: 127,
      points: 128,
    });
    expect(m.fills).toHaveLength(14); // 13 pixels of 's' + the dot
    expect(m.fills[0]).toEqual({ style: 'rgba(250,250,250,1.000)', x: 144, y: 23, w: 13, h: 13 });
    expect(m.fills[13]).toEqual({ style: 'rgba(250,250,250,1.000)', x: 196, y: 75, w: 13, h: 13 });
  });

  it('uses the light ink and stroke alpha for light themes', () => {
    const m = mockCtx();
    renderMonogram(m.ctx, 340, 112, 0.55, { palette: LIGHT });
    expect(m.strokes[0]!.style).toBe('rgba(9,9,11,0.280)');
    expect(m.fills[0]!.style).toBe('rgba(9,9,11,1.000)');
  });

  it('settles on the full slate. wordmark at the authored pixel positions', () => {
    const m = mockCtx();
    renderMonogram(m.ctx, 340, 112, 3.1, { palette: DARK });
    expect(m.strokes).toEqual([]);
    const word = buildWordPixels('slate.');
    expect(m.fills).toHaveLength(word.pixels.length);
    word.pixels.forEach((p, i) => {
      expect(m.fills[i]).toEqual({
        style: 'rgba(250,250,250,1.000)',
        x: 27 + p.x * 13,
        y: 23 + p.y * 13,
        w: 13,
        h: 13,
      });
    });
  });

  it('pulses only the period dot using the authored streaming formula', () => {
    const still = mockCtx();
    renderMonogram(still.ctx, 340, 112, 3.1, { palette: DARK, isStreamingPulse: false });
    const pulsing = mockCtx();
    renderMonogram(pulsing.ctx, 340, 112, 3.1, { palette: DARK, isStreamingPulse: true });
    const expected = (0.45 + 0.55 * Math.abs(Math.sin(3.1 * 5))).toFixed(3);
    expect(still.fills.at(-1)!.style).toBe('rgba(250,250,250,1.000)');
    expect(pulsing.fills.at(-1)!.style).toBe(`rgba(250,250,250,${expected})`);
    // Every other pixel keeps full opacity.
    expect(pulsing.fills.slice(0, -1)).toEqual(still.fills.slice(0, -1));
  });

  it('unfolds late letters from muted toward ink with the authored stagger', () => {
    const m = mockCtx();
    // 'l' starts at 0.96s; at 1.0s it is partially unfolded and still dim.
    renderMonogram(m.ctx, 340, 112, 1.0, { palette: DARK });
    const word = buildWordPixels('slate.');
    const lateCount = word.pixels.filter(p => p.ch !== 's' && p.ch !== '.').length;
    const lateVisible = m.fills.slice(14);
    expect(lateVisible.length).toBeGreaterThan(0);
    expect(lateVisible.length).toBeLessThan(lateCount);
    const lFill = m.fills[14]!;
    expect(lFill.style.startsWith('rgba(')).toBe(true);
    expect(lFill.style).not.toBe('rgba(250,250,250,1.000)');
    expect(lFill.y).not.toBe(23); // still offset upward
  });
});
