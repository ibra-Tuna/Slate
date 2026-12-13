import { expect, type Page } from '@playwright/test';

/**
 * 0.2.0 removed the title-bar theme toggle; the Real switch lives in View › Theme and in
 * Settings › Appearance. Specs use the menu so they exercise the shipping path.
 */
export async function setTone(page: Page, tone: 'light' | 'dark') {
  if ((await page.locator('html').getAttribute('data-tone')) === tone) return;
  await page.getByRole('menuitem', { name: 'View' }).click();
  await page.getByRole('menuitem', { name: 'Theme' }).hover();
  await page.getByRole('menuitemradio', { name: tone === 'light' ? 'Light' : 'Dark' }).click();
  await expect(page.locator('html')).toHaveAttribute('data-tone', tone);
}

/** Opens the full-screen Models/Settings view through the command palette (no dedicated rail button). */
export async function openView(page: Page, view: 'Models' | 'Settings') {
  // The global shortcut only exists after the shell mounts; wait for the static overlay to clear.
  await expect(page.locator('#slate-boot')).toHaveCount(0, { timeout: 6000 });
  await page.keyboard.press('Control+k');
  await page.getByRole('combobox', { name: 'Search commands' }).fill(view);
  await page.getByRole('option', { name: view, exact: true }).click();
}
