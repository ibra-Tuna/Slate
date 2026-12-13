import { expect, test, type Page } from '@playwright/test';

/**
 * Shell contract (UI-REVAMP P2): splitters are keyboard- and pointer-resizable, widths stay
 * inside their limits, reset returns to the token default, and two docked panels never squeeze
 * the centre below 420px (no horizontal overflow at any width).
 */

async function ready(page: Page, width: number) {
  await page.setViewportSize({ width, height: 900 });
  await page.goto('/');
  await page.keyboard.press('Escape');
  await expect(page.locator('#slate-boot')).toHaveCount(0, { timeout: 6000 });
}

async function noOverflow(page: Page, what: string) {
  const m = await page.evaluate(() => {
    const se = document.scrollingElement!;
    const app = document.querySelector<HTMLElement>('[data-panel-mode]')!;
    return { doc: [se.scrollWidth, se.clientWidth] as [number, number], app: [app.scrollWidth, app.clientWidth] as [number, number], left: app.scrollLeft };
  });
  expect(m.doc[0], `${what} document`).toBeLessThanOrEqual(m.doc[1]);
  expect(m.app[0], `${what} .app`).toBeLessThanOrEqual(m.app[1]);
  expect(m.left, `${what} .app scrollLeft`).toBe(0);
}

async function drag(page: Page, name: string, dx: number, dy: number) {
  const sep = page.getByRole('separator', { name });
  const box = (await sep.boundingBox())!;
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + dx, y + dy, { steps: 6 });
  await page.mouse.up();
  return sep;
}

const panelWidth = (page: Page, label: string) =>
  page.locator(`aside[aria-label="${label}"]`).evaluate(el => (el as HTMLElement).style.getPropertyValue('--panel-w'));

test('drawer splitter drags, clamps and resets to the token default', async ({ page }) => {
  await ready(page, 1440);
  const sep = page.getByRole('separator', { name: 'Resize threads panel' });
  // 1440 * 0.21 = 302.4 -> 302, inside the 272…320 token clamp.
  await expect(sep).toHaveAttribute('aria-valuenow', '302');
  expect(await panelWidth(page, 'Threads')).toBe('302px');

  await drag(page, 'Resize threads panel', 60, 0);
  await expect(sep).toHaveAttribute('aria-valuenow', '362');
  expect(await panelWidth(page, 'Threads')).toBe('362px');
  // The drag released its window-wide resize state (cursor / selection lock).
  expect(await page.evaluate(() => document.documentElement.dataset.resizing)).toBeUndefined();

  await sep.focus();
  await page.keyboard.press('ArrowRight');
  await expect(sep).toHaveAttribute('aria-valuenow', '378');
  await page.keyboard.press('End');
  await expect(sep).toHaveAttribute('aria-valuenow', '420');
  await page.keyboard.press('Enter');
  await expect(sep).toHaveAttribute('aria-valuenow', '302');
  expect(await panelWidth(page, 'Threads')).toBe('302px');
  await noOverflow(page, 'drawer splitter');
});

test('inspector splitter grows toward the start', async ({ page }) => {
  await ready(page, 1440);
  await page.getByRole('button', { name: 'Toggle inspector' }).click();
  const sep = page.getByRole('separator', { name: 'Resize inspector' });
  // 1440 * 0.26 = 374.4 -> 374, inside the 344…396 token clamp.
  await expect(sep).toHaveAttribute('aria-valuenow', '374');

  await drag(page, 'Resize inspector', -40, 0);
  await expect(sep).toHaveAttribute('aria-valuenow', '414');
  expect(await panelWidth(page, 'Inspector')).toBe('414px');
  await noOverflow(page, 'inspector splitter');
});

test('terminal splitter drags upward and resets', async ({ page }) => {
  await ready(page, 1440);
  await page.keyboard.press('Control+j');
  const sep = page.getByRole('separator', { name: 'Resize terminal' });
  await expect(sep).toHaveAttribute('aria-valuenow', '260');

  await drag(page, 'Resize terminal', 0, -40);
  await expect(sep).toHaveAttribute('aria-valuenow', '300');
  await sep.focus();
  await page.keyboard.press('Enter');
  await expect(sep).toHaveAttribute('aria-valuenow', '260');
  await noOverflow(page, 'terminal splitter');
});

test('two docked panels collapse instead of squeezing the chat below 420px', async ({ page }) => {
  // 512px chrome + 272px drawer + 344px inspector = 1128px: 1120 cannot fit both.
  await ready(page, 1120);
  const toggle = page.getByRole('button', { name: 'Toggle inspector' });
  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByRole('button', { name: 'Threads', exact: true })).toHaveAttribute('aria-expanded', 'false');
  await expect(page.getByText('Threads hidden to make room')).toBeVisible();
  await noOverflow(page, '1120 both panels');

  // 1140 fits: opening the inspector keeps the drawer.
  await ready(page, 1140);
  await toggle.click();
  await expect(page.getByRole('button', { name: 'Threads', exact: true })).toHaveAttribute('aria-expanded', 'true');
  await noOverflow(page, '1140 both panels');
});

test('opening the inspector mid-stream keeps the shell inside the viewport', async ({ page }) => {
  await ready(page, 1440);
  const input = page.getByRole('textbox', { name: 'Message Slate' });
  await input.fill('hello');
  await input.press('Enter');
  await expect(page.getByRole('button', { name: 'Stop' })).toBeVisible();
  await page.getByRole('button', { name: 'Toggle inspector' }).click();
  await noOverflow(page, 'stream + inspector');
  await expect(page.locator('#chat-main')).toBeVisible();
});
