/// <reference lib="dom" />
import { expect, test, type Page } from '@playwright/test';

/**
 * Boot contract: one hard startup gate driven by real readiness. One static title bar and
 * one overlay/canvas exist during boot; the React shell mounts hidden/inert and swaps in at
 * 100% with all six "Slate." letters complete.
 */

const marks = (page: Page) =>
  page.evaluate(() => ['boot:start', 'boot:shell', 'boot:ready']
    .map(name => performance.getEntriesByName(name)[0]?.startTime ?? null));

const waitReady = async (page: Page) => {
  await expect(page.locator('#slate-boot')).toHaveCount(0, { timeout: 12000 });
  const at = await marks(page);
  expect(at.every(v => typeof v === 'number')).toBe(true);
  return at as number[];
};

const delayModule = async (page: Page, pattern: string, ms: number) => {
  await page.route(pattern, async route => {
    await new Promise(resolve => setTimeout(resolve, ms));
    await route.continue();
  });
};
const delayBootstrap = (page: Page, ms = 800) => delayModule(page, '**/dev/mockBackend.ts*', ms);

test('single boot gate: one overlay, one canvas, one titlebar, hidden shell, real progress', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', e => errors.push(e.message));
  await delayBootstrap(page, 900);
  const t0 = Date.now();
  await page.goto('/');

  // Mid-boot: only the static titlebar and one boot overlay/canvas are visible.
  await expect(page.locator('#slate-boot')).toHaveCount(1);
  await expect(page.locator('#slate-boot .sb-canvas')).toHaveCount(1);
  await expect(page.locator('#slate-titlebar')).toHaveCount(1);
  await expect(page.locator('[data-testid="titlebar"]')).toHaveCount(0);
  await expect(page.locator('#root')).toHaveAttribute('inert', '');
  expect(await page.evaluate(() => getComputedStyle(document.getElementById('root')!).visibility)).toBe('hidden');
  await expect(page.locator('nav[aria-label="Sections"]')).toBeHidden();

  const geometry = await page.evaluate(() => {
    const mark = document.querySelector('#slate-boot .sb-mark')!.getBoundingClientRect();
    const status = document.querySelector('#slate-boot .sb-status')!.getBoundingClientRect();
    return {
      markBottom: mark.bottom,
      statusTop: status.top,
      statusInsideMark: !!document.querySelector('#slate-boot .sb-mark .sb-status'),
      canvases: document.querySelectorAll('#slate-boot canvas').length,
    };
  });
  expect(geometry.canvases).toBe(1);
  expect(geometry.statusInsideMark).toBe(false);
  expect(geometry.statusTop).toBeGreaterThanOrEqual(geometry.markBottom);

  const mid = await page.evaluate(() => ({
    boot: document.documentElement.dataset.boot,
    progress: Number(document.documentElement.dataset.bootProgress),
    letters: Number(document.documentElement.dataset.bootLetters),
  }));
  expect(mid.boot).toBe('loading');
  expect(mid.progress).toBeGreaterThanOrEqual(0);
  expect(mid.progress).toBeLessThan(1);
  expect(mid.letters).toBeLessThan(6);

  // The gate is mandatory: Escape does not skip it.
  await page.keyboard.press('Escape');
  await expect(page.locator('#slate-boot')).toHaveCount(1);

  const at = await waitReady(page);
  expect(Date.now() - t0).toBeGreaterThan(800); // waited for the delayed readiness step
  expect(at[1]).toBeGreaterThanOrEqual(at[0]!);
  expect(at[2]).toBeGreaterThan(at[1]!);
  expect(await page.evaluate(() => ({
    boot: document.documentElement.dataset.boot,
    progress: document.documentElement.dataset.bootProgress,
    letters: document.documentElement.dataset.bootLetters,
    staticTitlebars: document.querySelectorAll('#slate-titlebar').length,
    reactTitlebars: document.querySelectorAll('[data-testid="titlebar"]').length,
    inert: document.getElementById('root')!.hasAttribute('inert'),
  }))).toEqual({ boot: 'ready', progress: '1.000', letters: '6', staticTitlebars: 0, reactTitlebars: 1, inert: false });
  await expect(page.locator('nav[aria-label="Sections"]')).toBeVisible();

  // Menus and inspector open immediately; no lazy loading state or new chunk requests.
  await page.getByRole('menuitem', { name: 'File', exact: true }).click();
  await expect(page.locator('[role="menu"][data-state="open"]')).toBeVisible();
  await expect(page.getByRole('menuitem', { name: 'Settings' })).toBeVisible();
  await page.keyboard.press('Escape');
  await page.keyboard.press('Control+i');
  const inspector = page.getByRole('complementary', { name: 'Inspector' });
  await expect(inspector).toBeVisible();
  await expect(inspector.getByRole('tabpanel', { name: 'Review' })).toContainText('No changes yet');
  await expect(inspector.getByText('Loading changes')).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('panels and overlays preload during the loading screen, not on demand', async ({ page }) => {
  const requested = new Set<string>();
  const names = ['ModelsView.tsx', 'SettingsView.tsx', 'FilesPane.tsx', 'HistoryPane.tsx', 'SessionChanges.tsx', 'PreviewPane.tsx', 'SessionPane.tsx', 'TerminalView.tsx', 'VoicePanel.tsx', 'ProjectPickerDialog.tsx', 'AttachmentPreviewDialog.tsx'];
  page.on('request', r => {
    for (const name of names) if (r.url().includes(name)) requested.add(name);
  });
  await page.goto('/');
  await waitReady(page);
  for (const name of names) expect(requested, `${name} must preload before the loading screen clears`).toContain(name);
  const before = [...requested].sort();
  await page.keyboard.press('Control+i');
  const inspector = page.getByRole('complementary', { name: 'Inspector' });
  await expect(inspector.getByRole('tabpanel', { name: 'Review' })).toContainText('No changes yet');
  await expect(inspector.getByText('Loading changes')).toHaveCount(0);
  await inspector.getByRole('tab', { name: 'Files' }).click();
  await expect(inspector.getByRole('tabpanel', { name: 'Files' })).toContainText('Nothing to preview');
  await inspector.getByRole('tab', { name: 'Session' }).click();
  await expect(inspector.getByRole('tabpanel', { name: 'Session' })).toContainText('Context');
  expect([...requested].sort()).toEqual(before);
});

test('boot gate waits for local model warm-up before clearing', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('slate.mock.holdWarm', '1'));
  const t0 = Date.now();
  await page.goto('/');
  await page.waitForFunction(() => typeof (window as unknown as { __slateMockResolveWarm?: unknown }).__slateMockResolveWarm === 'function');
  await expect(page.locator('#slate-boot')).toHaveCount(1);
  await expect(page.locator('#slate-boot .sb-status')).toContainText(/Warming local models/i);
  expect(await page.evaluate(() => document.documentElement.dataset.boot)).toBe('loading');
  await page.evaluate(() => (window as unknown as { __slateMockResolveWarm?: () => void }).__slateMockResolveWarm?.());
  await expect(page.locator('#slate-boot')).toHaveCount(0, { timeout: 12000 });
  expect(Date.now() - t0).toBeGreaterThan(0);
  const at = await marks(page);
  expect(at.every(v => typeof v === 'number')).toBe(true);
});

test('reduced motion still waits for real readiness before clearing', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await delayBootstrap(page, 800);
  await page.goto('/');
  await expect(page.locator('#slate-boot')).toHaveCount(1);
  const mid = await page.evaluate(() => ({
    boot: document.documentElement.dataset.boot,
    progress: Number(document.documentElement.dataset.bootProgress),
  }));
  expect(mid.boot).toBe('loading');
  expect(mid.progress).toBeLessThan(1);
  await waitReady(page);
  expect(await page.evaluate(() => ({
    boot: document.documentElement.dataset.boot,
    letters: document.documentElement.dataset.bootLetters,
  }))).toEqual({ boot: 'ready', letters: '6' });
});

test('failed module import shows the pre-module watchdog error UI', async ({ page }) => {
  await page.route('**/src/main.tsx*', route => route.abort());
  await page.goto('/');
  const boot = page.locator('#slate-boot');
  await expect(boot).toHaveAttribute('data-failed', '');
  await expect(boot.locator('.sb-error')).toContainText('Slate could not start');
  await expect(boot.locator('.sb-error a', { hasText: 'Reload' })).toBeVisible();
  await expect(boot.locator('.sb-error')).toContainText('--safe-mode');
});

test('hung startup shows the watchdog timeout failure UI', async ({ page }) => {
  await page.addInitScript(() => {
    (window as unknown as { __SLATE_BOOT_TIMEOUT_MS__?: number }).__SLATE_BOOT_TIMEOUT_MS__ = 250;
  });
  await delayBootstrap(page, 1500);
  await page.goto('/');
  const boot = page.locator('#slate-boot');
  await expect(boot).toHaveAttribute('data-failed', '', { timeout: 3000 });
  await expect(boot.locator('.sb-error')).toContainText('Startup took too long');
  await expect(boot.locator('.sb-error a', { hasText: 'Reload' })).toBeVisible();
});

test('settings has no Startup intro or Replay intro control', async ({ page }) => {
  await page.goto('/');
  await waitReady(page);
  await page.keyboard.press('Control+k');
  await page.getByRole('combobox', { name: 'Search commands' }).fill('Settings');
  await page.getByRole('option', { name: 'Settings', exact: true }).click();
  await page.getByRole('button', { name: 'Appearance' }).click();
  await expect(page.getByText('Startup intro')).toHaveCount(0);
  await expect(page.getByRole('button', { name: /Replay/i })).toHaveCount(0);
});
