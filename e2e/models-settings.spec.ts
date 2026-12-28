import { expect, test } from '@playwright/test';
import { holdToConfirm, openView } from './helpers';

// Runs against `vite --mode mock` (src/dev/mockModels.ts): stateful list, pull progress, delete, unload.
test('models: pull with progress, unload, delete; settings: theme, default model, about', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.goto('/');
  await openView(page, 'Models');
  await expect(page.getByRole('heading', { name: 'Models' })).toBeVisible();
  const chat = page.locator('li[data-model="slate-unified"]');
  await expect(chat).toContainText('Loaded');
  await expect(chat).toContainText('Tools');
  await expect(chat).toContainText('Vision');

  await page.getByRole('textbox', { name: 'Model name' }).fill('tiny:1b');
  await page.getByRole('button', { name: 'Pull', exact: true }).click();
  await expect(page.getByRole('progressbar', { name: 'Pulling tiny:1b' })).toBeVisible();
  await expect(page.locator('li[data-model="tiny:1b"]')).toBeVisible({ timeout: 10_000 });

  await chat.getByRole('button', { name: 'Unload slate-unified' }).click();
  await expect(chat).not.toContainText('Loaded');

  await page.getByRole('button', { name: 'Delete tiny:1b' }).click();
  await holdToConfirm(page, page.getByRole('dialog'));
  await expect(page.locator('li[data-model="tiny:1b"]')).toHaveCount(0);

  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await page.getByLabel('Default model').selectOption('slate-router');
  await page.getByRole('button', { name: 'Appearance' }).click();
  await page.getByRole('radio', { name: 'Sand' }).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'sand');
  await page.getByRole('button', { name: 'About', exact: true }).click();
  await expect(page.getByText('Daemon: Running')).toBeVisible();
  await expect(page.getByText('Version 0.13.2')).toBeVisible();
  expect(errors).toEqual([]);
});
