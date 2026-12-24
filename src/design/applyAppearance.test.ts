import { applyAppearance, THEME_CHANGE_EVENT } from './applyAppearance';
import { THEMES } from './themes';

describe('applyAppearance', () => {
  beforeEach(() => {
    const r = document.documentElement;
    for (const k of Object.keys(r.dataset)) delete r.dataset[k];
    localStorage.clear();
  });

  it('sets data-theme="sand" and data-tone="light"', () => {
    applyAppearance({ theme: 'sand' });
    expect(document.documentElement.dataset.theme).toBe('sand');
    expect(document.documentElement.dataset.tone).toBe('light');
  });

  it('writes density, font size and motion, and mirrors to localStorage', () => {
    applyAppearance({ theme: 'nord', density: 'compact', fontSize: 16, reduceMotion: 'reduce' });
    const d = document.documentElement.dataset;
    expect([d.theme, d.tone, d.density, d.fontSize, d.motion]).toEqual(['nord', 'dark', 'compact', '16', 'reduce']);
    expect(JSON.parse(localStorage.getItem('slate.appearance')!).lastDark).toBe('nord');
  });

  it('every theme maps to its declared tone', () => {
    for (const t of THEMES) {
      applyAppearance({ theme: t.id });
      expect(document.documentElement.dataset.tone).toBe(t.tone);
    }
  });

  it('keeps lastDark and lastLight separately in the first-paint mirror', () => {
    applyAppearance({ theme: 'nord' });
    applyAppearance({ theme: 'sand' });
    expect(JSON.parse(localStorage.getItem('slate.appearance')!)).toMatchObject({ lastDark: 'nord', lastLight: 'sand' });
    applyAppearance({ theme: 'nord', followSystem: true });
    expect(JSON.parse(localStorage.getItem('slate.appearance')!)).toMatchObject({
      theme: 'nord', followSystem: true, lastDark: 'nord', lastLight: 'sand',
    });
  });

  it('fires themechange only when the theme changes', () => {
    const spy = vi.fn();
    window.addEventListener(THEME_CHANGE_EVENT, spy);
    applyAppearance({ theme: 'dark' });
    applyAppearance({ theme: 'dark', density: 'spacious' });
    applyAppearance({ theme: 'mist' });
    window.removeEventListener(THEME_CHANGE_EVENT, spy);
    expect(spy).toHaveBeenCalledTimes(2);
  });

  it('RM-1: no View Transition under reduced motion; one when motion is allowed', () => {
    const start = vi.fn((cb: () => void) => cb());
    (document as unknown as { startViewTransition: typeof start }).startViewTransition = start;
    applyAppearance({ theme: 'dark', reduceMotion: 'reduce' });
    applyAppearance({ theme: 'light', reduceMotion: 'reduce' }, { animate: true });
    expect(start).not.toHaveBeenCalled();
    applyAppearance({ theme: 'dark', reduceMotion: 'full' }, { animate: true });
    expect(start).toHaveBeenCalledTimes(1);
    delete (document as unknown as { startViewTransition?: unknown }).startViewTransition;
  });

  it('clears theme-switching even when animation frames are paused (maximized/occluded window)', () => {
    vi.useFakeTimers();
    const raf = vi.spyOn(window, 'requestAnimationFrame').mockImplementation(() => 0);
    try {
      applyAppearance({ theme: 'dark' });
      applyAppearance({ theme: 'sand' }, { animate: true });
      expect(document.documentElement.classList.contains('theme-switching')).toBe(true);
      vi.advanceTimersByTime(200);
      expect(document.documentElement.classList.contains('theme-switching')).toBe(false);
    } finally {
      raf.mockRestore();
      vi.useRealTimers();
    }
  });

  it('fires themechange after an async View Transition write updates data-theme', () => {
    const root = document.documentElement;
    root.dataset.theme = 'dark';
    let update: (() => void) | null = null;
    const start = vi.fn((cb: () => void) => { update = cb; return { finished: Promise.resolve() }; });
    (document as unknown as { startViewTransition: typeof start }).startViewTransition = start;
    const spy = vi.fn(() => root.dataset.theme);
    window.addEventListener(THEME_CHANGE_EVENT, spy);
    try {
      applyAppearance({ theme: 'sand', reduceMotion: 'full' }, { animate: true });
      expect(start).toHaveBeenCalledTimes(1);
      expect(spy).not.toHaveBeenCalled();
      expect(root.dataset.theme).toBe('dark');
      update!();
      expect(spy).toHaveBeenCalledTimes(1);
      expect(root.dataset.theme).toBe('sand');
      expect(spy.mock.results[0]?.value).toBe('sand');
    } finally {
      window.removeEventListener(THEME_CHANGE_EVENT, spy);
      delete (document as unknown as { startViewTransition?: unknown }).startViewTransition;
    }
  });

  it('treats a corrupt "null" appearance mirror as an empty object', () => {
    localStorage.setItem('slate.appearance', 'null');
    expect(() => applyAppearance({ theme: 'dark' })).not.toThrow();
    expect(document.documentElement.dataset.theme).toBe('dark');
  });
});
