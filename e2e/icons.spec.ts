/// <reference lib="dom" />
import { expect, test, type Page } from '@playwright/test';

// Task 0.6: sprite icons resolve, animated icons move only their parts, reduced motion freezes them.

const partAnimations = (page: Page, selector: string) =>
  page.evaluate(sel => {
    const svg = document.querySelector(sel);
    if (!svg) return -1;
    return [...svg.querySelectorAll('*')].reduce((n, el) => n + el.getAnimations().filter(a => a.playState === 'running').length, 0);
  }, selector);

test('every sprite <use> resolves to a symbol in the inlined sprite', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByTestId('titlebar')).toBeVisible();
  const result = await page.evaluate(() => {
    const uses = [...document.querySelectorAll('svg.icon use')];
    const missing = uses.map(u => u.getAttribute('href') ?? '').filter(h => !document.querySelector(`symbol${h}`));
    return { count: uses.length, missing, sprites: document.querySelectorAll('svg.sprite').length };
  });
  expect(result.sprites).toBe(1);
  expect(result.count).toBeGreaterThan(5);
  expect(result.missing).toEqual([]);
});

test('ICON-1: loops animate their own parts, and reduced motion freezes them on the rest pose', async ({ page }) => {
  await page.goto('/');
  const glyph = 'svg.si-pixel';
  await expect(page.locator(glyph).first()).toBeVisible();
  await page.evaluate(() => { document.documentElement.dataset.motion = 'full'; });
  expect(await partAnimations(page, glyph)).toBeGreaterThan(0);
  // The svg itself never moves: only its parts do.
  expect(await page.evaluate(sel => document.querySelector(sel)!.getAnimations().length, glyph)).toBe(0);

  await page.evaluate(() => { document.documentElement.dataset.motion = 'reduce'; });
  expect(await partAnimations(page, glyph)).toBe(0);
});

test('ICON-1: the OS reduced-motion setting freezes icons unless motion is forced on', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/');
  const glyph = 'svg.si-pixel';
  await expect(page.locator(glyph).first()).toBeVisible();
  await page.evaluate(() => { delete document.documentElement.dataset.motion; });
  expect(await partAnimations(page, glyph)).toBe(0);
  await page.evaluate(() => { document.documentElement.dataset.motion = 'full'; });
  expect(await partAnimations(page, glyph)).toBeGreaterThan(0);
});

test('theme toggle morphs its icon and switches the tone', async ({ page }) => {
  await page.goto('/');
  const html = page.locator('html');
  const tone = await html.getAttribute('data-tone');
  const btn = page.getByRole('button', { name: /Switch to (light|dark) theme/ });
  await expect(btn.locator('svg.si-theme-toggle')).toHaveAttribute('data-state', tone ?? 'dark');
  await btn.click();
  const next = tone === 'dark' ? 'light' : 'dark';
  await expect(html).toHaveAttribute('data-tone', next);
  await expect(page.getByRole('button', { name: /Switch to (light|dark) theme/ }).locator('svg.si-theme-toggle')).toHaveAttribute('data-state', next);
});

test('inspector toggle icon follows the drawer state', async ({ page }) => {
  await page.goto('/');
  const icon = page.getByRole('button', { name: 'Toggle inspector' }).locator('svg.si-panel-right-toggle');
  const before = await icon.getAttribute('data-state');
  await page.getByRole('button', { name: 'Toggle inspector' }).click();
  await expect(icon).toHaveAttribute('data-state', before === 'open' ? 'closed' : 'open');
});
