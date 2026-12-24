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
  // The docked panel eases open before the splitter settles at its final position.
  await expect.poll(async () => Math.round((await page.locator('aside[aria-label="Inspector"]').boundingBox())!.width)).toBe(374);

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
  // The terminal body eases open before its splitter reaches the final row.
  await expect.poll(async () => Math.round((await page.getByRole('region', { name: 'Terminal' }).boundingBox())!.height)).toBe(296);

  await drag(page, 'Resize terminal', 0, -40);
  await expect(sep).toHaveAttribute('aria-valuenow', '300');
  await sep.focus();
  await page.keyboard.press('Enter');
  await expect(sep).toHaveAttribute('aria-valuenow', '260');
  await noOverflow(page, 'terminal splitter');
});

test('two docked panels collapse instead of squeezing the chat below 420px', async ({ page }) => {
  // 44px rail + 272px drawer + 344px inspector + 420px centre = 1080px: 1079 cannot fit both.
  await ready(page, 1079);
  const toggle = page.getByRole('button', { name: 'Toggle inspector' });
  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByRole('button', { name: 'Threads', exact: true })).toHaveAttribute('aria-expanded', 'false');
  await expect(page.getByText('Threads hidden to make room')).toBeVisible();
  await noOverflow(page, '1079 both panels');

  // 1080 fits: opening the inspector keeps the drawer and the centre stays ≥ 420px.
  await ready(page, 1080);
  await toggle.click();
  await expect(page.getByRole('button', { name: 'Threads', exact: true })).toHaveAttribute('aria-expanded', 'true');
  await noOverflow(page, '1080 both panels');
  await expect.poll(async () => Math.round((await page.locator('#chat-main').boundingBox())!.width)).toBe(420);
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

test('docked inspector opens and closes symmetrically and settles with no stuck state', async ({ page }) => {
  await ready(page, 1440);
  const inspector = page.locator('aside[aria-label="Inspector"]');
  await expect(inspector).toHaveAttribute('hidden', '');

  // Sample real frame widths while opening from the title-bar toggle.
  const openSamples = await page.evaluate(async () => {
    const el = document.querySelector<HTMLElement>('aside[aria-label="Inspector"]')!;
    const toggle = [...document.querySelectorAll<HTMLButtonElement>('button')].find(b => b.getAttribute('aria-label') === 'Toggle inspector')!;
    const out: number[] = [];
    toggle.click();
    const start = performance.now();
    while (performance.now() - start < 420) {
      await new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
      out.push(el.getBoundingClientRect().width);
    }
    return out;
  });
  expect(openSamples.some(w => w > 1 && w < 373)).toBe(true);
  for (let i = 1; i < openSamples.length; i++) expect(openSamples[i]!).toBeGreaterThanOrEqual(openSamples[i - 1]! - 0.5);
  expect(Math.round(openSamples.at(-1)!)).toBe(374);
  await expect(inspector).toHaveAttribute('data-open', '');
  await expect(inspector).not.toHaveAttribute('data-closing');
  await expect(inspector).not.toHaveAttribute('inert');
  await expect(inspector).not.toHaveAttribute('hidden');
  expect(await inspector.evaluate(el => getComputedStyle(el).opacity)).toBe('1');

  const closeSamples = await page.evaluate(async () => {
    const el = document.querySelector<HTMLElement>('aside[aria-label="Inspector"]')!;
    const toggle = [...document.querySelectorAll<HTMLButtonElement>('button')].find(b => b.getAttribute('aria-label') === 'Toggle inspector')!;
    const out: { w: number; closing: boolean }[] = [];
    toggle.click();
    const start = performance.now();
    while (performance.now() - start < 420) {
      await new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
      out.push({ w: el.getBoundingClientRect().width, closing: el.hasAttribute('data-closing') });
    }
    return out;
  });
  const widths = closeSamples.map(s => s.w);
  expect(widths.some(w => w > 1 && w < 373)).toBe(true);
  expect(closeSamples.some(s => s.closing)).toBe(true);
  for (let i = 1; i < widths.length; i++) expect(widths[i]!).toBeLessThanOrEqual(widths[i - 1]! + 0.5);
  await expect(inspector).toHaveAttribute('hidden', '');
  await expect(inspector).not.toHaveAttribute('data-open');
  await expect(inspector).not.toHaveAttribute('data-closing');
  await expect(inspector).toHaveAttribute('inert', '');
  await noOverflow(page, 'inspector reveal');
});

test('docked drawer close keeps the background layout and reopens to its default width', async ({ page }) => {
  await ready(page, 1440);
  const drawer = page.locator('aside[aria-label="Threads"]');
  await expect(drawer).toHaveAttribute('data-open', '');
  expect(Math.round((await drawer.boundingBox())!.width)).toBe(302);

  await page.keyboard.press('Control+b');
  await expect(drawer).toHaveAttribute('data-closing', '');
  await expect(drawer).not.toHaveAttribute('data-open');
  await expect(drawer).toHaveAttribute('hidden', '', { timeout: 2000 });
  await expect(drawer).not.toHaveAttribute('data-closing');

  await page.getByRole('button', { name: 'Threads', exact: true }).click();
  await expect(drawer).toHaveAttribute('data-open', '', { timeout: 2000 });
  await expect(drawer).not.toHaveAttribute('data-closing');
  await expect(drawer).not.toHaveAttribute('inert');
  await expect.poll(async () => Math.round((await drawer.boundingBox())!.width)).toBe(302);
  expect(await drawer.evaluate(el => getComputedStyle(el).opacity)).toBe('1');
  await noOverflow(page, 'drawer reveal');
});

test('terminal reveal/close keeps the 36px bar fixed, clips the body symmetrically and flips the chevron state', async ({ page }) => {
  await ready(page, 1440);
  const term = page.getByRole('region', { name: 'Terminal' });
  const bar = term.locator(':scope > div').first();
  const body = page.locator('#terminal-body');
  const geom = async () => ({
    total: (await term.boundingBox())!.height,
    bar: (await bar.boundingBox())!.height,
    body: (await body.boundingBox())!.height,
  });
  const closed = await geom();
  expect(Math.round(closed.total)).toBe(36);
  expect(Math.round(closed.bar)).toBe(36);
  expect(Math.round(closed.body)).toBe(0);

  await page.keyboard.press('Control+j');
  await expect(term).toHaveAttribute('data-open', '');
  await expect.poll(async () => Math.round((await geom()).total)).toBe(296);
  const opened = await geom();
  expect(Math.round(opened.bar)).toBe(36);
  expect(Math.round(opened.body)).toBe(260);
  await expect(term).not.toHaveAttribute('data-closing');
  const mainToggle = page.getByRole('button', { name: /TERMINAL/ });
  await expect(mainToggle).toHaveAttribute('aria-expanded', 'true');
  const collapse = page.getByRole('button', { name: 'Collapse terminal' });
  await expect(collapse).toHaveAttribute('aria-keyshortcuts', expect.stringContaining('J'));
  await expect(collapse.locator('svg.si-chevron-toggle')).toHaveAttribute('data-icon', 'chevron-toggle');
  await expect(collapse.locator('svg.si-chevron-toggle')).toHaveAttribute('data-state', 'expanded');

  await page.keyboard.press('Control+j');
  await expect(term).not.toHaveAttribute('data-open');
  await expect(term).toHaveAttribute('data-closing', '');
  await expect(mainToggle).toHaveAttribute('aria-expanded', 'false');
  const expand = page.getByRole('button', { name: 'Expand terminal' });
  await expect(expand.locator('svg.si-chevron-toggle')).toHaveAttribute('data-state', 'collapsed');
  await expect(expand).toHaveAttribute('aria-keyshortcuts', expect.stringContaining('J'));
  await expect.poll(async () => Math.round((await geom()).total), { timeout: 2000 }).toBe(36);
  const after = await geom();
  expect(Math.round(after.bar)).toBe(36);
  expect(Math.round(after.body)).toBe(0);
  await expect(term).not.toHaveAttribute('data-closing');
  await expect(body).toHaveAttribute('inert', '');
  // The body stays mounted while closed so PTY/Activity state survives.
  expect(await body.evaluate(el => el.children.length)).toBeGreaterThan(0);
  await noOverflow(page, 'terminal reveal');
});

test('closing one of two docked panels keeps the remaining tracks steady at 1140', async ({ page }) => {
  await ready(page, 1140);
  await page.keyboard.press('Control+i');
  const inspector = page.locator('aside[aria-label="Inspector"]');
  await expect(inspector).toHaveAttribute('data-open', '');
  await expect(page.locator('aside[aria-label="Threads"]')).toHaveAttribute('data-open', '');
  await expect.poll(async () => Math.round((await inspector.boundingBox())!.width)).toBe(344);
  await page.waitForTimeout(350);

  const samples = await page.evaluate(async () => {
    const center = document.getElementById('chat-main')!;
    const drawer = document.querySelector<HTMLElement>('aside[aria-label="Threads"]')!;
    const insp = document.querySelector<HTMLElement>('aside[aria-label="Inspector"]')!;
    const toggle = [...document.querySelectorAll<HTMLButtonElement>('button')].find(b => b.getAttribute('aria-label') === 'Toggle inspector')!;
    const out: { left: number; width: number; drawer: number; insp: number; closing: boolean }[] = [];
    toggle.click();
    const start = performance.now();
    while (performance.now() - start < 420) {
      await new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
      const c = center.getBoundingClientRect();
      out.push({
        left: c.left,
        width: c.width,
        drawer: drawer.getBoundingClientRect().width,
        insp: insp.getBoundingClientRect().width,
        closing: insp.hasAttribute('data-closing'),
      });
    }
    return out;
  });
  expect(samples.some(s => s.closing)).toBe(true);
  expect(samples.some(s => s.insp > 1 && s.insp < 343)).toBe(true);
  for (const s of samples) {
    expect(Math.abs(s.left - samples[0]!.left)).toBeLessThan(1);
    expect(Math.abs(s.drawer - 272)).toBeLessThan(1);
  }
  for (let i = 1; i < samples.length; i++) expect(samples[i]!.width).toBeGreaterThanOrEqual(samples[i - 1]!.width - 0.5);
  expect(Math.round(samples.at(-1)!.width)).toBe(824);
  await expect(inspector).toHaveAttribute('hidden', '');
  await expect(inspector).not.toHaveAttribute('data-closing');
  await expect.poll(async () => Math.round((await page.locator('aside[aria-label="Threads"]').boundingBox())!.width)).toBe(272);
  await noOverflow(page, 'both panels close one');
});
