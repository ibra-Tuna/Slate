/// <reference lib="dom" />
import { expect, test, type Page } from '@playwright/test';

const inViewport = async (page: Page, selector: string) => {
  const vp = page.viewportSize()!;
  const boxes = await page.locator(selector).evaluateAll(els => els.map(e => { const r = e.getBoundingClientRect(); return { l: r.left, t: r.top, r: r.right, b: r.bottom, w: e.scrollWidth, cw: e.clientWidth }; }));
  expect(boxes.length).toBeGreaterThan(0);
  for (const b of boxes) {
    expect(b.l).toBeGreaterThanOrEqual(0);
    expect(b.t).toBeGreaterThanOrEqual(0);
    expect(b.r).toBeLessThanOrEqual(vp.width);
    expect(b.b).toBeLessThanOrEqual(vp.height);
  }
};

test.describe('overlays at 1024×700 (LAYOUT-1/4)', () => {
  test.use({ viewport: { width: 1024, height: 700 } });
  test.beforeEach(async ({ page }) => {
    await page.goto('/');
    await page.keyboard.press('Escape'); // skip boot
    // Wait for the static overlay to clear instead of guessing; a fixed sleep raced the shell
    // mount under parallel workers and left the first menu click without a target.
    await expect(page.locator('#slate-boot')).toHaveCount(0, { timeout: 6000 });
  });

  test('every title-bar menu and submenu lies inside the viewport', async ({ page }) => {
    for (const name of ['File', 'View', 'Session']) {
      await page.getByRole('menuitem', { name, exact: true }).click();
      await expect(page.locator('[role="menu"][data-state="open"]')).toHaveCount(1);
      await page.waitForTimeout(250);
      await inViewport(page, '[role="menu"][data-state="open"]');
      await page.keyboard.press('Escape');
      await expect(page.locator('[role="menu"]')).toHaveCount(0);
    }
    await page.getByRole('menuitem', { name: 'View', exact: true }).click();
    await page.getByRole('menuitem', { name: 'Theme' }).hover();
    await expect(page.locator('[role="menu"][data-state="open"]')).toHaveCount(2);
    await page.waitForTimeout(250);
    await inViewport(page, '[role="menu"][data-state="open"]');
  });

  test('tooltips near the edges stay inside the viewport', async ({ page }) => {
    for (const label of ['Toggle inspector', 'Settings', 'New project tab']) {
      await page.getByRole('button', { name: label, exact: true }).first().hover();
      await expect(page.getByRole('tooltip')).toBeVisible({ timeout: 2000 });
      await inViewport(page, '[data-radix-popper-content-wrapper]');
      await page.mouse.move(500, 400);
      await page.waitForTimeout(200);
    }
  });

  test('palette and shortcuts sheet are inside the viewport and focused on open', async ({ page }) => {
    for (let i = 0; i < 5; i++) {
      await page.keyboard.press('Control+k');
      await expect(page.getByRole('combobox', { name: 'Search commands' })).toBeFocused();
      await page.keyboard.type('the');
      await expect(page.getByRole('combobox')).toHaveValue('the');
      await page.keyboard.press('Escape');
    }
    await page.keyboard.press('Control+k');
    await inViewport(page, 'dialog[open]');
    await page.keyboard.press('Escape');
    await page.keyboard.press('?');
    await expect(page.getByRole('textbox', { name: 'Filter shortcuts' })).toBeFocused();
    await inViewport(page, 'dialog[open]');
  });
});

for (const [w, h] of [[1440, 900], [760, 900], [480, 800]] as const) {
  test(`composer @ and / trigger menus stay inside the ${w}×${h} viewport`, async ({ page }) => {
    await page.setViewportSize({ width: w, height: h });
    await page.goto('/');
    await page.keyboard.press('Escape');
    await expect(page.locator('#slate-boot')).toHaveCount(0, { timeout: 6000 });
    const input = page.getByRole('textbox', { name: 'Message Slate' });
    for (const [query, label, expected] of [
      ['see @ma', 'Files', 'main.tsx'],
      ['/re', 'Slash commands', '/review'],
    ] as const) {
      await input.click();
      await input.fill('');
      await input.pressSequentially(query);
      const list = page.getByRole('listbox', { name: label });
      await expect(list.getByRole('option').first()).toContainText(expected);
      await expect(page.locator('[data-testid="trigger-menu"]')).toHaveCount(1);
      await inViewport(page, '[data-testid="trigger-menu"]');
      await page.keyboard.press('Escape');
      await expect(page.locator('[data-testid="trigger-menu"]')).toHaveCount(0);
    }
    await input.fill('');
    await input.pressSequentially('/re');
    const cmds = page.getByRole('listbox', { name: 'Slash commands' });
    await expect(cmds.getByRole('option').first()).toContainText('/review');
    await page.keyboard.press('Enter');
    await expect(input).toHaveValue('/review ');
  });
}

test('MOTION-1: rapid open/close leaves no half-opacity and no stuck inert', async ({ page }) => {
  await page.goto('/');
  await page.keyboard.press('Escape');
  await expect(page.locator('#slate-boot')).toHaveCount(0, { timeout: 6000 });
  for (let i = 0; i < 10; i++) {
    await page.keyboard.press('Control+k');
    await page.keyboard.press('Escape');
    await page.keyboard.press('Control+i');
    await page.keyboard.press('Control+b');
    await page.getByRole('menuitem', { name: 'View', exact: true }).click();
    await page.keyboard.press('Escape');
  }
  await page.waitForTimeout(600);
  const stuck = await page.evaluate(() => {
    const out: string[] = [];
    for (const el of document.querySelectorAll<HTMLElement>('body *')) {
      const cs = getComputedStyle(el);
      if (cs.display === 'none' || cs.visibility === 'hidden') continue;
      const o = Number(cs.opacity);
      // Self-animating icons (svg.si) dim their own parts by design (§5.10).
      if (o > 0 && o < 1 && !el.closest('svg.si') && !el.closest('[data-static-dim]') && !el.hasAttribute('data-static-dim') && !el.closest('[disabled],[aria-disabled="true"]') && !el.matches(':disabled')) out.push(`${el.tagName}.${el.className} opacity ${o}`);
    }
    const inert = [...document.querySelectorAll('[inert]')].filter(e => !e.closest('[data-open]') && e.id !== 'terminal-body' && !(e as HTMLElement).matches('aside:not([data-open])')).map(e => e.outerHTML.slice(0, 60));
    return { out, inert, dialogs: document.querySelectorAll('dialog[open]').length, menus: document.querySelectorAll('[role="menu"]').length };
  });
  expect(stuck.out).toEqual([]);
  expect(stuck.inert).toEqual([]);
  expect(stuck.dialogs).toBe(0);
  expect(stuck.menus).toBe(0);
});

test('MOTION-4: no transition runs on first paint (.preload removed after the first frame)', async ({ page }) => {
  await page.addInitScript(() => {
    (window as unknown as { __preloadAtFirstScript: boolean }).__preloadAtFirstScript = false;
    document.addEventListener('DOMContentLoaded', () => {
      (window as unknown as { __preloadAtFirstScript: boolean }).__preloadAtFirstScript = document.documentElement.classList.contains('preload');
    });
  });
  await page.goto('/');
  expect(await page.evaluate(() => (window as unknown as { __preloadAtFirstScript: boolean }).__preloadAtFirstScript)).toBe(true);
  await expect.poll(() => page.evaluate(() => document.documentElement.classList.contains('preload'))).toBe(false);
});
