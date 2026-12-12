import { expect, test } from '@playwright/test';

// Runs against `vite --mode mock` (src/dev/mockBackend.ts installs the IPC mock).
test('app boots into the shell with the wordmark and no console errors', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', m => { if (m.type() === 'error' && !/favicon/.test(m.text())) errors.push(m.text()); });
  await page.goto('/');
  await expect(page.getByRole('img', { name: 'karen.' }).first()).toBeVisible();
  await expect(page.getByRole('navigation', { name: 'Sections' })).toBeVisible();
  expect(errors).toEqual([]);
});
