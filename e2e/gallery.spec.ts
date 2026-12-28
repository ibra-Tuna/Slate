/// <reference lib="dom" />
import { expect, test, type Page } from '@playwright/test';
import { openView, setTone } from './helpers';
import { shotPath } from './shots';

/**
 * The committed documentation captures (`docs/screenshots`), regenerated on demand:
 *
 *   npx playwright test e2e/gallery.spec.ts --project=chromium --no-deps \
 *     --workers=1 --reporter=list
 *
 * with `SLATE_GALLERY=1` and `SLATE_SHOTS_DIR=docs/screenshots`. Skipped by default so a normal
 * `npm run test:e2e` never rewrites committed images. Everything here runs against the mock
 * backend (`npm run dev:mock`), which the Playwright web server starts on demand.
 */
test.skip(!process.env.SLATE_GALLERY, 'set SLATE_GALLERY=1 to regenerate docs/screenshots');

test.use({ viewport: { width: 1600, height: 900 }, deviceScaleFactor: 1 });

const themed = (page: Page, theme: string) =>
  expect(page.locator('html')).toHaveAttribute('data-theme', theme);

async function settle(page: Page) {
  await expect(page.locator('#slate-boot')).toHaveCount(0, { timeout: 6000 });
  // Motion is quantised, but give the layout and font swap a beat before the frame is taken.
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(350);
}

async function shot(page: Page, name: string) {
  // Park the pointer on dead space: a capture taken right after a click would otherwise bake the
  // hover ring into a row or a button.
  await page.mouse.move(Math.round((page.viewportSize()?.width ?? 1600) / 2), (page.viewportSize()?.height ?? 900) - 20);
  await settle(page);
  await page.screenshot({ path: shotPath(name) });
}

async function pinToBottom(page: Page) {
  // Seeded/streamed content can grow after the layout effect (fonts, code blocks); pin again so
  // the "Jump to latest" bar is gone and no bubble is clipped at the top edge.
  await page.getByTestId('message-list').evaluate(el => { el.scrollTop = el.scrollHeight; });
  await page.waitForTimeout(250);
}

async function openFolder(page: Page) {
  await page.getByRole('navigation', { name: 'Sections' }).getByRole('button', { name: /^Files/ }).click();
  await page.getByRole('button', { name: 'Open folder' }).click();
  await expect(page.getByRole('tree', { name: 'Files' })).toBeVisible();
}

test('empty workspace', async ({ page }) => {
  await page.goto('/');
  await page.keyboard.press('Escape');
  await expect(page.locator('#slate-boot')).toHaveCount(0, { timeout: 6000 });
  // Let the 3.1s one-shot monogram intro settle to its rest wordmark before the capture.
  await page.waitForTimeout(3200);
  await shot(page, '01-empty-state');
});

test('chat with a streamed reply', async ({ page }) => {
  await page.goto('/');
  await page.keyboard.press('Escape');
  const input = page.getByRole('textbox', { name: 'Message Slate' });
  await input.fill('how do the design tokens work?');
  await input.press('Enter');
  const reply = page.locator('[data-role="assistant"]');
  await expect(reply).toHaveAttribute('data-status', 'complete', { timeout: 20_000 });
  await shot(page, '02-chat');
});

test('agent approvals, finished run and the changes pane', async ({ page }) => {
  await page.goto('/');
  await page.keyboard.press('Escape');
  await openFolder(page);
  await page.keyboard.press('Escape');

  const input = page.getByRole('textbox', { name: 'Message Slate' });
  await input.fill('rename the counter state in App.tsx');
  await input.press('Enter');

  const tray = page.getByTestId('activity-tray');
  await expect(tray).toContainText('2 approvals', { timeout: 15_000 });
  await pinToBottom(page);
  await shot(page, '03-agent-approval');

  await page.keyboard.press('Control+Shift+A');
  await page.keyboard.press('Enter');
  await expect(tray).toContainText('1 approval');
  await page.keyboard.press('Control+Shift+A');
  await page.keyboard.press('Escape');
  await expect(tray).toHaveCount(0);

  await expect(page.locator('[data-role="assistant"]')).toHaveAttribute('data-status', 'complete', { timeout: 15_000 });
  await shot(page, '04-agent-done');

  await page.getByRole('button', { name: 'Open in Review' }).click();
  await expect(page.getByTestId('session-changes')).toBeVisible();
  await shot(page, '05-review-changes');
});

test('models view', async ({ page }) => {
  await page.goto('/');
  await openView(page, 'Models');
  await expect(page.getByRole('heading', { name: 'Models' })).toBeVisible();
  await shot(page, '06-models');
});

test('settings: general, appearance and cloud', async ({ page }) => {
  await page.goto('/');
  await openView(page, 'Settings');
  await expect(page.getByRole('heading', { name: 'Settings' })).toBeVisible();
  await shot(page, '07-settings');

  await page.getByRole('button', { name: 'Appearance' }).click();
  await expect(page.getByRole('radiogroup', { name: 'Theme' })).toBeVisible();
  await shot(page, '08-settings-appearance');

  await page.getByRole('button', { name: 'Cloud' }).click();
  await shot(page, '09-settings-cloud');
});

test('cloud provider form', async ({ page }) => {
  await page.goto('/');
  await openView(page, 'Settings');
  await page.getByRole('button', { name: 'Cloud' }).click();
  const add = page.locator('[data-setting="cloud.add"]');
  await add.getByRole('button', { name: /Add/ }).click();
  await expect(page.getByRole('textbox', { name: /API key|Key/i }).or(page.getByLabel(/API key/i))).toBeVisible();
  await shot(page, '10-cloud-provider');
});

test('history pane', async ({ page }) => {
  await page.goto('/');
  await page.keyboard.press('Escape');
  await openFolder(page);
  await page.getByRole('navigation', { name: 'Sections' }).getByRole('button', { name: /^History/ }).click();
  await expect(page.getByRole('list', { name: 'Checkpoints' })).toBeVisible();
  await expect(page.getByRole('list', { name: 'Checkpoints' }).getByText('Safety copy')).toBeVisible();
  await shot(page, '11-history');
});

test('file tree and code preview', async ({ page }) => {
  await page.goto('/');
  await page.keyboard.press('Escape');
  await openFolder(page);
  const tree = page.getByRole('tree', { name: 'Files' });
  await tree.getByRole('treeitem', { name: 'vite.config.ts', exact: true }).click();
  await expect(page.getByRole('region', { name: 'File contents' })).toContainText('defineConfig');
  await shot(page, '12-files-preview');
});

test('command palette', async ({ page }) => {
  await page.goto('/');
  await page.keyboard.press('Escape');
  await expect(page.locator('#slate-boot')).toHaveCount(0, { timeout: 6000 });
  await page.keyboard.press('Control+k');
  await expect(page.getByRole('combobox', { name: 'Search commands' })).toBeVisible();
  await shot(page, '13-command-palette');
});

test('session pane telemetry', async ({ page }) => {
  await page.goto('/');
  await page.keyboard.press('Escape');
  const input = page.getByRole('textbox', { name: 'Message Slate' });
  await input.fill('hello there');
  await input.press('Enter');
  await expect(page.locator('[data-role="assistant"]')).toHaveAttribute('data-status', 'complete', { timeout: 20_000 });
  await page.getByRole('button', { name: 'Toggle inspector' }).click();
  await page.getByRole('tab', { name: 'Session' }).click();
  await expect(page.getByRole('tabpanel', { name: 'Session' })).toContainText('Context');
  await shot(page, '14-session');
});

test('light theme', async ({ page }) => {
  await page.goto('/');
  await setTone(page, 'light');
  await themed(page, 'light');
  const input = page.getByRole('textbox', { name: 'Message Slate' });
  await input.fill('how do the design tokens work?');
  await input.press('Enter');
  await expect(page.locator('[data-role="assistant"]')).toHaveAttribute('data-status', 'complete', { timeout: 20_000 });
  await shot(page, '15-theme-light');
});

test('nord theme', async ({ page }) => {
  await page.goto('/');
  await page.keyboard.press('Escape');
  await page.getByRole('menuitem', { name: 'View' }).click();
  await page.getByRole('menuitem', { name: 'Theme' }).hover();
  await page.getByRole('menuitemradio', { name: 'Nord' }).click();
  await themed(page, 'nord');
  const input = page.getByRole('textbox', { name: 'Message Slate' });
  await input.fill('how do the design tokens work?');
  await input.press('Enter');
  await expect(page.locator('[data-role="assistant"]')).toHaveAttribute('data-status', 'complete', { timeout: 20_000 });
  await shot(page, '16-theme-nord');
});

test('narrow window', async ({ page }) => {
  await page.setViewportSize({ width: 760, height: 900 });
  await page.goto('/');
  await page.keyboard.press('Escape');
  const input = page.getByRole('textbox', { name: 'Message Slate' });
  await input.fill('how do the design tokens work?');
  await input.press('Enter');
  await expect(page.locator('[data-role="assistant"]')).toHaveAttribute('data-status', 'complete', { timeout: 20_000 });
  await shot(page, '17-narrow-760');
});
