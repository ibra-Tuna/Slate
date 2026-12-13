import { expect, test, type Page } from '@playwright/test';
import { openView } from './helpers';

// Mock mode: no pane may scroll the page or .app sideways at any width, including overlay drawers.
const WIDTHS = [1440, 1024, 760, 600, 380];

async function noOverflow(page: Page, what: string) {
  await page.waitForTimeout(350);
  const m = await page.evaluate(() => {
    const se = document.scrollingElement!;
    const app = document.querySelector<HTMLElement>('[data-panel-mode]')!;
    return { doc: [se.scrollWidth, se.clientWidth] as [number, number], app: [app.scrollWidth, app.clientWidth] as [number, number], appLeft: app.scrollLeft };
  });
  expect(m.doc[0], `${what} document`).toBeLessThanOrEqual(m.doc[1]);
  expect(m.app[0], `${what} .app`).toBeLessThanOrEqual(m.app[1]);
  expect(m.appLeft, `${what} .app scrollLeft`).toBe(0);
}

for (const w of WIDTHS) {
  test(`no horizontal overflow at ${w}px`, async ({ page }) => {
    await page.setViewportSize({ width: w, height: 800 });
    await page.goto('/');
    await page.keyboard.press('Escape');
    await page.waitForTimeout(300);
    const nav = page.getByRole('navigation', { name: 'Sections' });
    await noOverflow(page, 'chat');
    for (const name of ['History', 'Files', 'Threads']) {
      await nav.getByRole('button', { name: new RegExp(`^${name}`) }).click();
      await noOverflow(page, `left ${name}`);
      await page.keyboard.press('Escape');
    }
    for (const tab of ['Review', 'Files', 'Terminal', 'Session']) {
      const toggle = page.getByRole('button', { name: 'Toggle inspector' });
      if ((await toggle.getAttribute('aria-pressed')) !== 'true') await toggle.click();
      await page.getByRole('tab', { name: tab }).click();
      await noOverflow(page, `inspector ${tab}`);
      if (await toggle.getAttribute('aria-pressed') === 'true') await toggle.click();
    }
    for (const view of ['Models', 'Settings'] as const) {
      await openView(page, view);
      await noOverflow(page, view);
    }
  });
}
