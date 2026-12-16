import { BOOT, INTRO_REVISION, introMode } from './boot';

describe('boot policy', () => {
  it('plays the full intro on every launch, not only on a first run after a revision', () => {
    expect(introMode(false, null)).toBe('full');
    expect(introMode(false, 'old-revision')).toBe('full');
    expect(introMode(false, INTRO_REVISION)).toBe('full');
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
