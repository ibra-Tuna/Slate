/// <reference lib="dom" />
import { expect, test, type Page } from '@playwright/test';
import { openView } from './helpers';

// Every CSS animation must be a 1ms single-iteration jump and every transition a short fade
// (no looping caret/shimmer/spinner, nothing left half-way) when motion is reduced.
const offenders = (page: Page) => page.evaluate(() => document.getAnimations().flatMap(a => {
  const t = a.effect?.getComputedTiming();
  const name = (a as CSSAnimation).animationName ?? (a as CSSTransition).transitionProperty ?? '?';
  if (!t) return [];
  const infinite = t.iterations === Infinity || (t.iterations ?? 1) > 1;
  const dur = Number(t.duration);
  const long = (a instanceof CSSTransition ? dur > 130 : dur > 2);
  return infinite || long ? [`${name} dur=${dur} it=${t.iterations}`] : [];
}));

const settle = async (page: Page) => { await page.waitForTimeout(300); expect(await offenders(page)).toEqual([]); };

for (const mode of ['attribute', 'media'] as const) {
  test.describe(`reduced motion via ${mode}`, () => {
    test.beforeEach(async ({ page }) => {
      if (mode === 'media') await page.emulateMedia({ reducedMotion: 'reduce' });
      await page.goto('/');
      await page.keyboard.press('Escape');
      await page.waitForTimeout(500);
      if (mode === 'attribute') await page.evaluate(() => { document.documentElement.dataset.motion = 'reduce'; });
      await expect(page.locator('html')).toHaveAttribute('data-motion', 'reduce');
    });

    test('streaming, menus, drawers, views and toasts have no long or looping animation', async ({ page }) => {
      await page.getByPlaceholder(/Ask Slate/).fill('hello');
      await page.keyboard.press('Enter');
      for (let i = 0; i < 6; i++) { await page.waitForTimeout(250); expect(await offenders(page)).toEqual([]); }
      await expect(page.getByRole('button', { name: 'Copy reply' })).toBeVisible({ timeout: 30_000 });
      await settle(page);

      await page.getByRole('menuitem', { name: 'File', exact: true }).click();
      await expect(page.locator('[role="menu"][data-state="open"]')).toHaveCount(1);
      await settle(page);
      await page.keyboard.press('Escape');

      await page.getByRole('button', { name: 'Threads', exact: true }).click();
      await settle(page);
      await openView(page, 'Models');
      await settle(page);
      await openView(page, 'Settings');
      await settle(page);
      await page.getByRole('button', { name: 'Threads', exact: true }).click();
      await page.getByRole('button', { name: 'Toggle inspector' }).click();
      await settle(page);
    });

    test('streaming caret and busy shimmer end fully visible, not mid-blink', async ({ page }) => {
      await page.getByPlaceholder(/Ask Slate/).fill('hello');
      await page.keyboard.press('Enter');
      await page.waitForTimeout(600);
      const stuck = await page.evaluate(() => document.getAnimations()
        .filter(a => a.effect?.getComputedTiming().progress != null && a.playState === 'running' && Number(a.effect.getComputedTiming().duration) > 2).length);
      expect(stuck).toBe(0);
    });

    test('empty state falls back to the static wordmark with a screen-reader-only heading', async ({ page }) => {
      const mark = page.getByRole('main', { name: 'Chat' }).getByRole('img', { name: 'slate.' });
      await expect(mark).toHaveAttribute('data-slate-mark', 'wordmark');
      await expect(mark.locator('svg')).toBeVisible();
      await expect(page.getByRole('heading', { level: 1, name: 'What are you building?' })).toHaveClass(/\bsr-only\b/);
      await expect(page.getByText('Ask Slate to explain, edit or test your project.')).toHaveCount(0);
      expect(await offenders(page)).toEqual([]);
    });

    test('docked panel and terminal geometry snap open and closed instantly', async ({ page }) => {
      const inspector = page.locator('aside[aria-label="Inspector"]');
      const toggle = page.getByRole('button', { name: 'Toggle inspector' });
      await toggle.click();
      await expect(inspector).toHaveAttribute('data-open', '');
      expect(await inspector.evaluate(el => Math.round(el.getBoundingClientRect().width))).toBe(374);
      await toggle.click();
      await expect(inspector).toHaveAttribute('hidden', '');
      await expect(inspector).not.toHaveAttribute('data-closing');

      const term = page.getByRole('region', { name: 'Terminal' });
      await page.keyboard.press('Control+j');
      await expect(term).toHaveAttribute('data-open', '');
      expect(await term.evaluate(el => Math.round(el.getBoundingClientRect().height))).toBe(296);
      await page.keyboard.press('Control+j');
      await expect(term).not.toHaveAttribute('data-closing');
      expect(await term.evaluate(el => Math.round(el.getBoundingClientRect().height))).toBe(36);
    });
  });
}
