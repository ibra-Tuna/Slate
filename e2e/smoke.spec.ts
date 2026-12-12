import { expect, test } from '@playwright/test';

// Runs against `vite --mode mock` (Task 0.4 adds src/dev/mockBackend.ts).
test('app boots and shows the brand', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Karen' })).toBeVisible();
});
