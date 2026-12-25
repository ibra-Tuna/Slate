import { expect, test } from '@playwright/test';
import { setTone } from './helpers';
import { shotPath } from './shots';

// Runs against `vite --mode mock`: read_file serves canned sources, attachment_url a data URL.
for (const [w, h] of [[1920, 1080], [1440, 900], [1280, 800], [1024, 700], [760, 800]] as const) {
  for (const theme of ['dark', 'light'] as const) {
    test(`file preview opens from the tree, toggles markdown, closes ${w} ${theme}`, async ({ page }) => {
      const errors: string[] = [];
      page.on('pageerror', e => errors.push(e.message));
      await page.setViewportSize({ width: w, height: h });
      await page.goto('/');
      await setTone(page, theme);
      await page.getByRole('navigation', { name: 'Sections' }).getByRole('button', { name: /^Files/ }).click();
      await page.getByRole('button', { name: 'Open folder' }).click();
      const tree = page.getByRole('tree', { name: 'Files' });
      await tree.getByRole('treeitem', { name: 'vite.config.ts', exact: true }).click();
      const code = page.getByRole('region', { name: 'File contents' });
      await expect(code).toContainText("defineConfig");
      await expect(page.getByRole('complementary', { name: 'Inspector' }).getByTitle(/vite\.config\.ts$/)).toBeVisible();
      await page.waitForTimeout(400);
      await page.evaluate(() => document.querySelectorAll('*').forEach(e => { if (e.scrollLeft > 0) e.scrollLeft = 0; }));
      await page.screenshot({ path: shotPath(`preview-code-${w}-${theme}`) });

      if (w === 1440) {
        // Left drawer may be an overlay at narrow widths; markdown + image checks run docked.
        await tree.getByRole('treeitem', { name: 'README.md', exact: true }).click();
        await expect(page.getByRole('heading', { name: 'slate-demo' })).toBeVisible();
        await page.getByRole('button', { name: 'Source', exact: true }).click();
        await expect(code).toContainText('# slate-demo');
        await tree.getByRole('treeitem', { name: 'blob.bin', exact: true }).click();
        await expect(page.getByText('Binary file, not shown.')).toBeVisible();
        await tree.getByRole('treeitem', { name: 'big.log', exact: true }).click();
        await expect(page.getByText('Showing the first 2 MB of this file. The rest is truncated.')).toBeVisible();
        await tree.getByRole('treeitem', { name: 'attachments', exact: true }).click();
        await tree.getByRole('treeitem', { name: 'sample.svg', exact: true }).click();
        await expect(page.getByRole('img', { name: 'sample.svg' })).toBeVisible();
        await page.screenshot({ path: shotPath(`preview-image-${w}-${theme}`) });
      }
      await page.getByRole('complementary', { name: 'Inspector' }).getByRole('button', { name: /^Close / }).click();
      await expect(page.getByText('Nothing to preview')).toBeVisible();
      expect(errors).toEqual([]);
    });
  }
}
