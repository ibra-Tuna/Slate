/// <reference lib="dom" />
import { expect, test, type Page } from '@playwright/test';

const composerWidths = [[1440, 900], [760, 900], [480, 800]] as const;

async function boot(page: Page) {
  await page.goto('/');
  await page.keyboard.press('Escape');
  await expect(page.locator('#slate-boot')).toHaveCount(0, { timeout: 6000 });
  await page.getByRole('textbox', { name: 'Message Slate' }).waitFor();
}

test('paperclip glyph stays centered in labeled and icon-only composer bars', async ({ page }) => {
  for (const [width, height] of composerWidths) {
    await page.setViewportSize({ width, height });
    await boot(page);
    const geometry = await page.getByRole('button', { name: 'Attach files' }).evaluate(button => {
      const svg = button.querySelector('svg[data-icon="paperclip"]')!;
      const glyph = svg.querySelector('path')!;
      const label = button.querySelector('span')!;
      const box = (r: DOMRect) => ({ cx: r.left + r.width / 2, cy: r.top + r.height / 2, left: r.left, right: r.right });
      const b = box(button.getBoundingClientRect());
      const s = box(svg.getBoundingClientRect());
      const g = box(glyph.getBoundingClientRect());
      return { button: b, icon: s, glyph: g, labelHidden: getComputedStyle(label).position === 'absolute' };
    });
    expect(geometry.labelHidden).toBe(width <= 760);
    expect(Math.abs(geometry.glyph.cx - geometry.icon.cx)).toBeLessThan(0.75);
    expect(Math.abs(geometry.glyph.cy - geometry.icon.cy)).toBeLessThan(0.75);
    if (geometry.labelHidden) {
      expect(Math.abs(geometry.glyph.cx - geometry.button.cx)).toBeLessThan(0.75);
      expect(Math.abs(geometry.glyph.cy - geometry.button.cy)).toBeLessThan(0.75);
    }
    expect(geometry.glyph.left).toBeGreaterThanOrEqual(geometry.icon.left - 0.75);
    expect(geometry.glyph.right).toBeLessThanOrEqual(geometry.icon.right + 0.75);
  }
});

type PressSample = { scale: number; shadow: string };

async function pressAndSample(page: Page, name: 'Send' | 'Stop') {
  const button = page.getByRole('button', { name, exact: true });
  await expect(button).toBeVisible();
  const box = (await button.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.evaluate(label => {
    const el = document.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`);
    if (!el) throw new Error(`missing ${label}`);
    const samples: PressSample[] = [];
    (window as unknown as { __pressSamples: PressSample[] }).__pressSamples = samples;
    let pressed = false;
    const read = () => {
      if (samples.length >= 120) return;
      const style = getComputedStyle(el);
      const matrix = style.transform === 'none' ? new DOMMatrixReadOnly() : new DOMMatrixReadOnly(style.transform);
      samples.push({ scale: matrix.a, shadow: style.boxShadow });
    };
    el.addEventListener('pointerdown', () => { pressed = true; read(); }, { once: true });
    el.addEventListener('pointerup', () => { pressed = false; }, { once: true });
    const start = performance.now();
    const tick = () => {
      if (pressed) read();
      if (performance.now() - start < 1200 && samples.length < 120) requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
    // WebKit on Linux may throttle rAF under parallel CI workers; a timer keeps the press
    // transform progression observable while measuring the same computed styles.
    const timer = setInterval(() => {
      if (pressed) read();
      if (performance.now() - start >= 1200 || samples.length >= 120) clearInterval(timer);
    }, 16);
  }, name);
  await page.mouse.down();
  await page.waitForTimeout(220);
  const held = await button.evaluate(el => {
    const style = getComputedStyle(el);
    const matrix = style.transform === 'none' ? new DOMMatrixReadOnly() : new DOMMatrixReadOnly(style.transform);
    return { active: el.matches(':active'), shadow: style.boxShadow, scale: matrix.a };
  });
  await page.mouse.up();
  await page.waitForTimeout(80);
  const samples = await page.evaluate(() => (window as unknown as { __pressSamples: PressSample[] }).__pressSamples);
  return { samples, held };
}

function expectSingleTransformOwner(samples: PressSample[], held: { active: boolean; shadow: string }, allowInstantTarget = false) {
  expect(samples.length).toBeGreaterThan(2);
  if (!allowInstantTarget) expect(samples[0]!.scale).toBeGreaterThan(0.995);
  for (const sample of samples) {
    expect(sample.scale).toBeGreaterThanOrEqual(0.979);
    expect(sample.scale).toBeLessThanOrEqual(1.001);
  }
  expect(samples.at(-1)!.scale).toBeLessThanOrEqual(0.981);
  expect(held.active).toBe(true);
  expect(held.shadow).toContain('inset');
  expect(samples[0]!.shadow).not.toContain('none');
}

test('composer Send and Stop have one press-transform owner and keep the inset highlight', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await boot(page);
  await page.getByRole('textbox', { name: 'Message Slate' }).fill('hello there');

  const send = await pressAndSample(page, 'Send');
  expectSingleTransformOwner(send.samples, send.held);
  await expect(page.getByRole('button', { name: 'Stop', exact: true })).toBeVisible();

  const stop = await pressAndSample(page, 'Stop');
  expectSingleTransformOwner(stop.samples, stop.held);
  await expect(page.getByRole('button', { name: 'Send', exact: true })).toBeVisible();
});

test('reduced motion keeps the Send press feedback without a CSS scale snap', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await boot(page);
  await page.evaluate(() => { document.documentElement.dataset.motion = 'reduce'; });
  await page.getByRole('textbox', { name: 'Message Slate' }).fill('hello there');
  const send = await pressAndSample(page, 'Send');
  expectSingleTransformOwner(send.samples, send.held, true);
});

test('trigger menu anchors above the composer instead of the viewport corner', async ({ page }) => {
  for (const [width, height] of composerWidths) {
    await page.setViewportSize({ width, height });
    await boot(page);
    const input = page.getByRole('textbox', { name: 'Message Slate' });
    await input.click();
    await input.pressSequentially('@');
    await expect(page.getByRole('listbox', { name: 'Files' })).toBeVisible();
    const menu = page.getByTestId('trigger-menu');
    await expect(menu).toBeVisible();
    await page.waitForTimeout(200);
    const measure = () => page.evaluate(() => {
      const m = document.querySelector('[data-testid="trigger-menu"]')!.getBoundingClientRect();
      const c = document.querySelector('[data-testid="capsule"]')!.getBoundingClientRect();
      return { menu: { x: m.x, y: m.y, w: m.width, h: m.height, bottom: m.bottom }, capsule: { x: c.x, y: c.y, w: c.width } };
    });
    const expectAnchored = (geometry: Awaited<ReturnType<typeof measure>>) => {
      expect(geometry.menu.x).toBeGreaterThan(0);
      expect(Math.abs(geometry.menu.x - geometry.capsule.x)).toBeLessThanOrEqual(1.5);
      expect(Math.abs(geometry.menu.w - geometry.capsule.w)).toBeLessThanOrEqual(1.5);
      const gap = geometry.capsule.y - geometry.menu.bottom;
      expect(gap).toBeGreaterThanOrEqual(6);
      expect(gap).toBeLessThanOrEqual(12);
      expect(geometry.menu.y).toBeGreaterThanOrEqual(0);
      expect(geometry.menu.bottom).toBeLessThanOrEqual(height);
    };
    await page.waitForTimeout(200);
    expectAnchored(await measure());
    await page.keyboard.type('ma');
    await expect(page.getByRole('listbox', { name: 'Files' }).getByRole('option').first()).toContainText('main.tsx');
    await page.waitForTimeout(250);
    expectAnchored(await measure());
    await page.keyboard.press('Escape');
    await expect(menu).toHaveCount(0);
  }
});
