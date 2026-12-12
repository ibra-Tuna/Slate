import { expect, test } from '@playwright/test';

// Runs against `vite --mode mock`: read_directory is lazy, open_workspace_tab returns a rooted tab.
for (const [w, h] of [[1440, 900], [760, 800]] as const) {
  for (const theme of ['dark', 'light'] as const) {
    test(`file tree opens lazily and is keyboard driven ${w} ${theme}`, async ({ page }) => {
      const errors: string[] = [];
      page.on('pageerror', e => errors.push(e.message));
      await page.setViewportSize({ width: w, height: h });
      await page.goto('/');
      const tone = await page.locator('html').getAttribute('data-theme');
      if ((tone ?? 'dark') !== theme) await page.getByRole('button', { name: /Switch to (light|dark) theme/ }).click();
      await page.getByRole('navigation', { name: 'Sections' }).getByRole('button', { name: /^Files/ }).click();
      await page.getByRole('button', { name: 'Open folder' }).click();
      const tree = page.getByRole('tree', { name: 'Files' });
      await expect(tree).toBeVisible();
      const src = tree.getByRole('treeitem', { name: 'src', exact: true });
      await src.focus();
      await page.keyboard.press('ArrowRight');
      await expect(src).toHaveAttribute('aria-expanded', 'true');
      await page.keyboard.press('ArrowRight');
      await page.keyboard.press('ArrowRight');
      await page.keyboard.press('ArrowDown');
      await page.waitForTimeout(600);
      // At 760px the overlay layout scrolls .app sideways (layout bug, reported separately); reset it for the shot.
      await page.evaluate(() => document.querySelectorAll('*').forEach(e => { if (e.scrollLeft > 0) e.scrollLeft = 0; }));
      await page.screenshot({ path: `/root/work/shots/files-tree-${w}-${theme}.png` });
      expect(errors).toEqual([]);
    });
  }
}
