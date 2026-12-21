import { act, render, screen, waitFor } from '@testing-library/react';
import { StrictMode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SlateMotionMark } from './SlateMotionMark';

function fakeContext() {
  const fills: string[] = [];
  const ctx = {
    fillStyle: '', strokeStyle: '', lineWidth: 0,
    clearRect: vi.fn(),
    save: vi.fn(), restore: vi.fn(), beginPath: vi.fn(), moveTo: vi.fn(), lineTo: vi.fn(), closePath: vi.fn(), stroke: vi.fn(),
    fillRect: vi.fn(() => { fills.push(String(ctx.fillStyle)); }),
    setTransform: vi.fn(),
  };
  return { ctx: ctx as unknown as CanvasRenderingContext2D, fills, raw: ctx };
}

function rafHarness() {
  let next = 1;
  const frames = new Map<number, FrameRequestCallback>();
  const raf = vi.spyOn(window, 'requestAnimationFrame').mockImplementation(cb => {
    const id = next++;
    frames.set(id, cb);
    return id;
  });
  const cancel = vi.spyOn(window, 'cancelAnimationFrame').mockImplementation(id => { frames.delete(id); });
  const step = (now: number) => {
    const due = [...frames.values()];
    frames.clear();
    for (const cb of due) cb(now);
  };
  return { frames, raf, cancel, step };
}

const originalResizeObserver = window.ResizeObserver;
const disconnectRO = vi.fn();
class FakeResizeObserver {
  observe() {}
  unobserve() {}
  disconnect() { disconnectRO(); }
}

function mockCanvasEnv() {
  const fake = fakeContext();
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(fake.ctx);
  vi.spyOn(HTMLCanvasElement.prototype, 'getBoundingClientRect').mockReturnValue({
    width: 340, height: 112, top: 0, left: 0, bottom: 112, right: 340, x: 0, y: 0, toJSON: () => ({}),
  } as DOMRect);
  return fake;
}

function advanceIntro(step: (now: number) => void) {
  let now = 0;
  for (let i = 0; i < 70; i++) {
    now += 50;
    step(now);
  }
}

/** Each frame after the first advances the component clock by 50 ms (the tick dt cap). */
function frameStepper(step: (now: number) => void) {
  let now = 0;
  return (frames: number) => {
    for (let i = 0; i < frames; i++) {
      now += 50;
      step(now);
    }
    return now;
  };
}

beforeEach(() => {
  window.ResizeObserver = FakeResizeObserver as unknown as typeof ResizeObserver;
  document.documentElement.dataset.motion = 'full';
  disconnectRO.mockClear();
});

afterEach(() => {
  window.ResizeObserver = originalResizeObserver;
  delete document.documentElement.dataset.motion;
  delete document.documentElement.dataset.theme;
  delete document.documentElement.dataset.tone;
  document.documentElement.removeAttribute('data-anim-paused');
});

describe('<SlateMotionMark>', () => {
  it('renders the static Wordmark with the same accessible name under reduced motion and runs no rAF', () => {
    document.documentElement.dataset.motion = 'reduce';
    const raf = vi.spyOn(window, 'requestAnimationFrame');
    const { container } = render(<SlateMotionMark />);
    const img = screen.getByRole('img', { name: 'slate.' });
    expect(img).toHaveAttribute('data-slate-mark', 'wordmark');
    expect(img.querySelector('svg')).not.toBeNull();
    expect(container.querySelector('canvas')).toBeNull();
    expect(raf).not.toHaveBeenCalled();
  });

  it('respects OS reduced motion unless data-motion="full"', () => {
    delete document.documentElement.dataset.motion;
    vi.spyOn(window, 'matchMedia').mockReturnValue({
      matches: true, media: '(prefers-reduced-motion: reduce)', onchange: null,
      addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {}, dispatchEvent: () => false,
    } as MediaQueryList);
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(fakeContext().ctx);
    vi.spyOn(HTMLCanvasElement.prototype, 'getBoundingClientRect').mockReturnValue({
      width: 340, height: 112, top: 0, left: 0, bottom: 112, right: 340, x: 0, y: 0, toJSON: () => ({}),
    } as DOMRect);
    rafHarness();
    const first = render(<SlateMotionMark />);
    expect(screen.getByRole('img', { name: 'slate.' })).toHaveAttribute('data-slate-mark', 'wordmark');
    first.unmount();

    document.documentElement.dataset.motion = 'full';
    render(<SlateMotionMark />);
    expect(screen.getByRole('img', { name: 'slate.' })).toHaveAttribute('data-slate-mark', 'canvas');
  });

  it('falls back to Wordmark without scheduling frames when canvas 2D is unavailable', async () => {
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
    const raf = rafHarness();
    render(<SlateMotionMark />);
    await waitFor(() => expect(screen.getByRole('img', { name: 'slate.' })).toHaveAttribute('data-slate-mark', 'wordmark'));
    expect(document.querySelector('canvas')).toBeNull();
    expect(screen.getByRole('img', { name: 'slate.' }).querySelector('svg')).not.toBeNull();
    expect(raf.raf).not.toHaveBeenCalled();
  });

  it('cancels its frame, disconnects ResizeObserver and cleans up on unmount', () => {
    mockCanvasEnv();
    const raf = rafHarness();
    const { unmount } = render(<SlateMotionMark />);
    expect(screen.getByRole('img', { name: 'slate.' })).toHaveAttribute('data-slate-mark', 'canvas');
    expect(raf.frames.size).toBe(1);
    const pending = [...raf.frames.keys()][0]!;
    unmount();
    expect(raf.cancel).toHaveBeenCalledWith(pending);
    expect(disconnectRO).toHaveBeenCalledTimes(1);
  });

  it('is StrictMode-safe: one live frame after the double-effect cycle', () => {
    mockCanvasEnv();
    const raf = rafHarness();
    const { unmount } = render(<StrictMode><SlateMotionMark /></StrictMode>);
    expect(raf.frames.size).toBe(1);
    unmount();
    expect(raf.frames.size).toBe(0);
  });

  it('stops the rAF loop once the 3.1s intro settles, resumes only for the streaming pulse', () => {
    const fake = mockCanvasEnv();
    const raf = rafHarness();
    const { rerender } = render(<SlateMotionMark />);
    expect(raf.frames.size).toBe(1);
    const advance = frameStepper(raf.step);
    advance(55);
    // The default preset is still the 3.1s monogram (cascade would have stopped at 2.6s).
    expect(raf.frames.size).toBe(1);
    advance(15);
    expect(fake.raw.clearRect).toHaveBeenCalled();
    expect(fake.fills.length).toBeGreaterThan(0);
    expect(fake.fills.at(-1)).toBe('rgba(250,250,250,1.000)');
    expect(raf.frames.size).toBe(0);

    rerender(<SlateMotionMark isStreamingPulse />);
    expect(raf.frames.size).toBe(1);
    raf.step(5000);
    expect(raf.frames.size).toBe(1);
    expect(fake.fills.at(-1)).not.toBe('rgba(250,250,250,1.000)');

    rerender(<SlateMotionMark isStreamingPulse={false} />);
    raf.step(5050);
    expect(raf.frames.size).toBe(0);
  });

  it('pauses while the document is hidden and resumes when visible', () => {
    mockCanvasEnv();
    let hidden = false;
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => hidden });
    try {
      const raf = rafHarness();
      render(<SlateMotionMark />);
      expect(raf.frames.size).toBe(1);
      const pending = [...raf.frames.keys()][0]!;
      hidden = true;
      act(() => { document.dispatchEvent(new Event('visibilitychange')); });
      expect(raf.frames.size).toBe(0);
      expect(raf.cancel).toHaveBeenCalledWith(pending);
      hidden = false;
      act(() => { document.dispatchEvent(new Event('visibilitychange')); });
      expect(raf.frames.size).toBe(1);
    } finally {
      Reflect.deleteProperty(document, 'hidden');
    }
  });

  it('switches to the Wordmark fallback live when reduced motion turns on', async () => {
    mockCanvasEnv();
    const raf = rafHarness();
    render(<SlateMotionMark />);
    expect(raf.frames.size).toBe(1);
    act(() => { document.documentElement.dataset.motion = 'reduce'; });
    await waitFor(() => expect(screen.getByRole('img', { name: 'slate.' })).toHaveAttribute('data-slate-mark', 'wordmark'));
    expect(document.querySelector('canvas')).toBeNull();
    expect(raf.frames.size).toBe(0);
  });

  it('re-resolves the live theme palette on theme change while mounted', () => {
    let vars: Record<string, string> = { '--ink-rgb': '250, 250, 250', '--muted-rgb': '63, 63, 70' };
    vi.spyOn(window, 'getComputedStyle').mockImplementation(() =>
      ({ getPropertyValue: (name: string) => vars[name] ?? '', color: '' }) as CSSStyleDeclaration);
    document.documentElement.dataset.tone = 'dark';
    const fake = mockCanvasEnv();
    const raf = rafHarness();
    render(<SlateMotionMark />);
    advanceIntro(raf.step);
    expect(fake.fills.at(-1)).toBe('rgba(250,250,250,1.000)');
    expect(raf.frames.size).toBe(0);

    fake.fills.length = 0;
    vars = { '--ink-rgb': '224, 242, 254', '--muted-rgb': '54, 69, 105' };
    document.documentElement.dataset.theme = 'nocturne';
    document.documentElement.dataset.tone = 'dark';
    act(() => { window.dispatchEvent(new Event('themechange')); });
    expect(fake.fills.at(-1)).toBe('rgba(224,242,254,1.000)');
    expect(raf.frames.size).toBe(0);

    fake.fills.length = 0;
    vars = { '--ink-rgb': '9, 9, 11', '--muted-rgb': '212, 212, 216' };
    document.documentElement.dataset.theme = 'light';
    document.documentElement.dataset.tone = 'light';
    act(() => { window.dispatchEvent(new Event('themechange')); });
    expect(fake.fills.at(-1)).toBe('rgba(9,9,11,1.000)');
  });
});

describe('<SlateMotionMark preset="cascade">', () => {
  it('runs the Pixel Cascade 2.6s one-shot and stops the rAF loop at preset duration', () => {
    const fake = mockCanvasEnv();
    const raf = rafHarness();
    render(<SlateMotionMark preset="cascade" />);
    expect(screen.getByRole('img', { name: 'slate.' })).toHaveAttribute('data-slate-mark', 'canvas');
    expect(raf.frames.size).toBe(1);
    const advance = frameStepper(raf.step);
    advance(52); // 2.55s elapsed
    expect(raf.frames.size).toBe(1);
    expect(fake.fills.at(-1)).toBe('rgba(250,250,250,1.000)');
    advance(2); // 2.65s elapsed
    expect(raf.frames.size).toBe(0);
    expect(fake.raw.clearRect).toHaveBeenCalled();
  });

  it('themes the cascade preset from live tokens and re-resolves on theme change', () => {
    let vars: Record<string, string> = { '--ink-rgb': '250, 250, 250', '--muted-rgb': '63, 63, 70' };
    vi.spyOn(window, 'getComputedStyle').mockImplementation(() =>
      ({ getPropertyValue: (name: string) => vars[name] ?? '', color: '' }) as CSSStyleDeclaration);
    document.documentElement.dataset.tone = 'dark';
    const fake = mockCanvasEnv();
    const raf = rafHarness();
    render(<SlateMotionMark preset="cascade" />);
    frameStepper(raf.step)(54);
    expect(raf.frames.size).toBe(0);
    expect(fake.fills.at(-1)).toBe('rgba(250,250,250,1.000)');

    fake.fills.length = 0;
    vars = { '--ink-rgb': '224, 242, 254', '--muted-rgb': '54, 69, 105' };
    document.documentElement.dataset.theme = 'nocturne';
    document.documentElement.dataset.tone = 'dark';
    act(() => { window.dispatchEvent(new Event('themechange')); });
    expect(fake.fills.at(-1)).toBe('rgba(224,242,254,1.000)');
    expect(raf.frames.size).toBe(0);

    fake.fills.length = 0;
    vars = { '--ink-rgb': '9, 9, 11', '--muted-rgb': '212, 212, 216' };
    document.documentElement.dataset.theme = 'light';
    document.documentElement.dataset.tone = 'light';
    act(() => { window.dispatchEvent(new Event('themechange')); });
    expect(fake.fills.at(-1)).toBe('rgba(9,9,11,1.000)');
  });

  it('renders the static Wordmark for cascade under reduced motion and OS preference, with no rAF', () => {
    document.documentElement.dataset.motion = 'reduce';
    const raf = vi.spyOn(window, 'requestAnimationFrame');
    const first = render(<SlateMotionMark preset="cascade" />);
    const mark = screen.getByRole('img', { name: 'slate.' });
    expect(mark).toHaveAttribute('data-slate-mark', 'wordmark');
    expect(mark.querySelector('svg')).not.toBeNull();
    expect(document.querySelector('canvas')).toBeNull();
    expect(raf).not.toHaveBeenCalled();
    first.unmount();

    delete document.documentElement.dataset.motion;
    vi.spyOn(window, 'matchMedia').mockReturnValue({
      matches: true, media: '(prefers-reduced-motion: reduce)', onchange: null,
      addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {}, dispatchEvent: () => false,
    } as MediaQueryList);
    render(<SlateMotionMark preset="cascade" />);
    expect(screen.getByRole('img', { name: 'slate.' })).toHaveAttribute('data-slate-mark', 'wordmark');
    expect(document.querySelector('canvas')).toBeNull();
    expect(raf).not.toHaveBeenCalled();
  });

  it('falls back to the Wordmark for cascade without scheduling frames when canvas 2D is unavailable', async () => {
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
    const raf = rafHarness();
    render(<SlateMotionMark preset="cascade" />);
    await waitFor(() => expect(screen.getByRole('img', { name: 'slate.' })).toHaveAttribute('data-slate-mark', 'wordmark'));
    expect(document.querySelector('canvas')).toBeNull();
    expect(screen.getByRole('img', { name: 'slate.' }).querySelector('svg')).not.toBeNull();
    expect(raf.raf).not.toHaveBeenCalled();
  });

  it('pauses and resumes the cascade loop on visibility and data-anim-paused', async () => {
    mockCanvasEnv();
    let hidden = false;
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => hidden });
    try {
      const raf = rafHarness();
      render(<SlateMotionMark preset="cascade" />);
      expect(raf.frames.size).toBe(1);
      const firstPending = [...raf.frames.keys()][0]!;
      hidden = true;
      act(() => { document.dispatchEvent(new Event('visibilitychange')); });
      expect(raf.frames.size).toBe(0);
      expect(raf.cancel).toHaveBeenCalledWith(firstPending);
      hidden = false;
      act(() => { document.dispatchEvent(new Event('visibilitychange')); });
      expect(raf.frames.size).toBe(1);

      const secondPending = [...raf.frames.keys()][0]!;
      document.documentElement.setAttribute('data-anim-paused', '');
      await waitFor(() => expect(raf.frames.size).toBe(0));
      expect(raf.cancel).toHaveBeenCalledWith(secondPending);
      document.documentElement.removeAttribute('data-anim-paused');
      await waitFor(() => expect(raf.frames.size).toBe(1));
    } finally {
      Reflect.deleteProperty(document, 'hidden');
    }
  });

  it('wakes the cascade loop for the streaming pulse after settling and stops when it clears', () => {
    const fake = mockCanvasEnv();
    const raf = rafHarness();
    const { rerender } = render(<SlateMotionMark preset="cascade" />);
    const advance = frameStepper(raf.step);
    advance(54);
    expect(raf.frames.size).toBe(0);
    expect(fake.fills.at(-1)).toBe('rgba(250,250,250,1.000)');

    rerender(<SlateMotionMark preset="cascade" isStreamingPulse />);
    expect(raf.frames.size).toBe(1);
    raf.step(2750); // dt 0 on wake
    raf.step(2800); // +50 ms so the pulse is away from its start
    expect(raf.frames.size).toBe(1);
    expect(fake.fills.at(-1)).not.toBe('rgba(250,250,250,1.000)');
    expect(fake.fills.at(-1)).toMatch(/^rgba\(250,250,250,0\.\d{3}\)$/);

    rerender(<SlateMotionMark preset="cascade" isStreamingPulse={false} />);
    raf.step(2850);
    expect(raf.frames.size).toBe(0);
  });
});
