import { expect, test } from '@playwright/test';

// Runs against `vite --mode mock`: checkpoints are canned; restore returns a safety checkpoint.
for (const [w, h] of [[1440, 900], [760, 800]] as const) {
  for (const theme of ['dark', 'light'] as const) {
    test(`history pane restores with confirm and Undo ${w} ${theme}`, async ({ page }) => {
      const errors: string[] = [];
      page.on('pageerror', e => errors.push(e.message));
      await page.setViewportSize({ width: w, height: h });
      await page.goto('/');
      const tone = await page.locator('html').getAttribute('data-theme');
      if ((tone ?? 'dark') !== theme) await page.getByRole('button', { name: /Switch to (light|dark) theme/ }).click();
      const nav = page.getByRole('navigation', { name: 'Sections' });
      await nav.getByRole('button', { name: /^Files/ }).click();
      await page.getByRole('button', { name: 'Open folder' }).click();
      await expect(page.getByRole('tree', { name: 'Files' })).toBeVisible();
      await nav.getByRole('button', { name: /^History/ }).click();
      const list = page.getByRole('list', { name: 'Checkpoints' });
      await expect(list).toBeVisible();
      await expect(list.getByText('Safety copy')).toBeVisible();
      await page.waitForTimeout(500);
      await page.evaluate(() => document.querySelectorAll('*').forEach(e => { if (e.scrollLeft > 0) e.scrollLeft = 0; }));
      await page.screenshot({ path: `/root/work/shots/history-${w}-${theme}.png` });
      await page.getByRole('button', { name: 'Restore Manual checkpoint' }).click();
      await expect(page.getByRole('alertdialog').or(page.getByRole('dialog'))).toContainText('safety checkpoint');
      await page.getByRole('button', { name: 'Restore', exact: true }).click();
      const undo = page.getByRole('button', { name: 'Undo' });
      await expect(undo).toBeVisible();
      await undo.click();
      await expect(page.getByText('Restore undone')).toBeVisible();
      expect(errors).toEqual([]);
    });
  }
}
