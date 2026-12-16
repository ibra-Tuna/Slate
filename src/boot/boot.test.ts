import { BOOT, INTRO_REVISION, introMode, replayIntro, startBoot } from './boot';

describe('boot policy', () => {
  it('plays the full intro once per intro revision, then warm starts', () => {
    expect(introMode(false, null)).toBe('full');
    expect(introMode(false, 'old-revision')).toBe('full');
    expect(introMode(false, '2')).toBe('full');
    expect(introMode(false, INTRO_REVISION)).toBe('warm');
    expect(INTRO_REVISION).toBe('3');
  });

  it('never plays the intro when motion is reduced', () => {
    expect(introMode(true, null)).toBe('warm');
    expect(introMode(true, INTRO_REVISION)).toBe('warm');
  });

  it('keeps the timing contract: reduced clears under 500 ms, warm floor is 600 ms, cap is last', () => {
    expect(BOOT.reduced).toBeLessThan(500);
    expect(BOOT.min).toBeGreaterThanOrEqual(600);
    expect(BOOT.intro).toBeGreaterThan(BOOT.min);
    expect(BOOT.cap).toBeGreaterThan(BOOT.intro);
    expect(BOOT.settingsTimeout).toBeLessThan(BOOT.cap);
  });
});

describe('replay intro', () => {
  afterEach(() => {
    vi.useRealTimers();
    document.body.innerHTML = '';
    delete document.documentElement.dataset.motion;
    localStorage.clear();
  });

  it('replays the overlay with reduced motion and keeps warm starts warm', async () => {
    vi.useFakeTimers();
    document.documentElement.dataset.motion = 'reduce';
    document.body.innerHTML = '<div id="slate-boot" role="status"><div class="sb-inner"><div class="sb-mark"></div><div class="sb-track"><i class="sb-bar"></i></div><p class="sb-status">Starting</p></div></div>';
    const boot = startBoot();
    boot.skip();
    await vi.advanceTimersByTimeAsync(BOOT.fade + 10);
    await boot.done;
    expect(document.getElementById('slate-boot')).toBeNull();
    expect(localStorage.getItem('slate.boot.intro')).toBe(INTRO_REVISION);

    const done = replayIntro();
    expect(document.getElementById('slate-boot')).not.toBeNull();
    expect(document.querySelector('#slate-boot .sb-canvas')).toBeNull();
    await vi.advanceTimersByTimeAsync(BOOT.reduced - 10);
    expect(document.getElementById('slate-boot')).not.toBeNull();
    await vi.advanceTimersByTimeAsync(10 + BOOT.fade + 10);
    await done;
    expect(document.getElementById('slate-boot')).toBeNull();
    expect(localStorage.getItem('slate.boot.intro')).toBe(INTRO_REVISION);
  });
});
