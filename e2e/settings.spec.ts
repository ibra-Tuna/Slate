import { expect, test } from '@playwright/test';
import { openView } from './helpers';

/**
 * Settings contract (UI-REVAMP P5): rows come from the registry, dead controls are visibly gated
 * with a reason instead of pretending to work, and search crosses sections.
 */
test('settings gates dead controls, keeps copy truthful and searches every section', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.goto('/');
  await openView(page, 'Settings');
  await expect(page.getByRole('heading', { name: 'Settings' })).toBeVisible();

  await page.getByRole('button', { name: 'Models', exact: true }).click();
  const modelRoot = page.locator('[data-setting="general.modelRoot"]');
  await expect(modelRoot).toContainText('SLATE_MODEL_ROOT');
  await expect(modelRoot).not.toContainText('import-local-models.ps1 reads it');
  await expect(page.getByLabel('Default model')).toBeVisible();

  await page.getByRole('button', { name: 'Interface' }).click();
  const startup = page.locator('[data-setting="interface.startup"]');
  await expect(startup).not.toContainText('Not available yet');
  const restoreLast = startup.getByRole('radio', { name: 'Restore last' });
  await expect(restoreLast).toBeEnabled();
  await expect(restoreLast).toHaveAttribute('aria-checked', 'true');
  await startup.getByRole('radio', { name: 'New session' }).click();
  await expect(startup.getByRole('radio', { name: 'New session' })).toHaveAttribute('aria-checked', 'true');
  await restoreLast.click();
  // Hints are backed by Tooltip.module.css, so they stay interactive.
  await expect(page.locator('[data-setting="interface.hints"]')).not.toContainText('Not available yet');
  await expect(page.getByRole('switch', { name: 'Show hints' })).toBeEnabled();

  await page.getByRole('button', { name: 'Voice', exact: true }).click();
  await expect(page.locator('[data-setting="voice.visualizer"]')).not.toContainText('Not available yet');
  await expect(page.locator('[data-setting="voice.mode"]')).toContainText(/Local microphone capture/i);
  await expect(page.getByRole('radio', { name: 'Wave' })).toBeEnabled();
  await expect(page.getByRole('switch', { name: 'Start voice minimized' })).toBeEnabled();

  // Search from another section: the result names the section, then focus lands on the row.
  await page.getByRole('button', { name: 'General' }).click();
  const box = page.getByRole('searchbox', { name: 'Search settings' });
  await box.fill('visualizer');
  await expect(page.getByRole('heading', { name: 'Voice' })).toBeVisible();
  await page.getByRole('button', { name: /Visualizer/ }).click();
  await expect(page.getByRole('heading', { name: 'Voice' })).toBeVisible();
  await expect(page.locator('[data-setting="voice.visualizer"]')).toBeFocused();
  await expect(box).toHaveValue('');

  await box.fill('qwertyuiop');
  await expect(page.getByRole('status')).toHaveText(/No setting matches/);
  expect(errors).toEqual([]);
});

test('settings stays inside a 380px window with search on its own row', async ({ page }) => {
  await page.setViewportSize({ width: 380, height: 800 });
  await page.goto('/');
  await openView(page, 'Settings');
  const box = page.getByRole('searchbox', { name: 'Search settings' });
  await expect(box).toBeVisible();
  const widths = await page.evaluate(() => {
    const se = document.scrollingElement!;
    return { scroll: se.scrollWidth, client: se.clientWidth };
  });
  expect(widths.scroll).toBeLessThanOrEqual(widths.client);
  await box.fill('visualizer');
  await page.getByRole('button', { name: /Visualizer/ }).click();
  await expect(page.locator('[data-setting="voice.visualizer"]')).toBeFocused();
});
