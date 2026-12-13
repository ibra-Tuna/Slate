/// <reference lib="dom" />
import { expect, test } from '@playwright/test';

/**
 * Boot contract (UI-REVAMP P1 / UI-CONTRACT §7). These assertions read the real
 * `performance.mark` entries, not a timer in the test.
 *
 * The first-run intro revision is `2`; bump the literal here when `INTRO_REVISION` changes.
 */
const INTRO_REVISION = '2';

const marks = (page: import('@playwright/test').Page) =>
  page.evaluate(() => ['boot:start', 'boot:shell', 'boot:ready']
    .map(name => performance.getEntriesByName(name)[0]?.startTime ?? null));

const readyFrame = async (page: import('@playwright/test').Page) => {
  await expect(page.locator('#slate-boot')).toHaveCount(0, { timeout: 6000 });
  const at = await marks(page);
  expect(at.every(v => typeof v === 'number')).toBe(true);
  return at as number[];
};

test('first run: full intro, ordered marks, overlay removed', async ({ page }) => {
  await page.goto('/');
  const at = await readyFrame(page);
  expect(at[1]).toBeGreaterThanOrEqual(at[0]!);
  expect(at[2]).toBeGreaterThan(at[1]!);
  expect(at[2]! - at[0]!).toBeGreaterThanOrEqual(1490);
  expect(at[2]! - at[0]!).toBeLessThanOrEqual(3000);
  console.log(`boot full: ${Math.round(at[2]! - at[0]!)} ms`);
  expect(await page.evaluate(() => document.documentElement.dataset.bootIntro)).toBe('full');
  expect(await page.evaluate(() => document.documentElement.dataset.boot)).toBe('ready');
});

test('warm start: no intro, clears at the 600 ms floor', async ({ page }) => {
  await page.addInitScript(rev => localStorage.setItem('slate.boot.intro', rev), INTRO_REVISION);
  await page.goto('/');
  const at = await readyFrame(page);
  expect(at[2]! - at[0]!).toBeGreaterThanOrEqual(590);
  expect(at[2]! - at[0]!).toBeLessThanOrEqual(1500);
  console.log(`boot warm: ${Math.round(at[2]! - at[0]!)} ms; marks ${at.map(v => Math.round(v)).join('/')}`);
  expect(await page.evaluate(() => document.documentElement.dataset.bootIntro)).toBe('warm');
});

test('reduced motion: static mark clears under 500 ms', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/');
  const at = await readyFrame(page);
  expect(at[2]! - at[0]!).toBeLessThanOrEqual(500);
  console.log(`boot reduced: ${Math.round(at[2]! - at[0]!)} ms`);
  expect(await page.evaluate(() => document.documentElement.dataset.bootIntro)).toBe('warm');
});

test('Escape skips the intro', async ({ page }) => {
  await page.goto('/');
  await page.keyboard.press('Escape');
  await expect(page.locator('#slate-boot')).toHaveCount(0, { timeout: 1500 });
  expect(await page.evaluate(() => document.documentElement.dataset.boot)).toBe('ready');
});
