import { expect, test, type Page } from '@playwright/test';

/**
 * ImageViewer contract: zoom, elastic pan that clamps back on release, double-click reset, and
 * Esc/close restoring focus to the preview image opener. Runs against the mock backend fixture
 * `attachments/sample.svg` (320x200 data URL served by `attachment_url`).
 */

async function openSampleImage(page: Page) {
  await page.goto('/');
  await page.keyboard.press('Escape');
  await expect(page.locator('#slate-boot')).toHaveCount(0, { timeout: 6000 });
  await page.getByRole('navigation', { name: 'Sections' }).getByRole('button', { name: /^Files/ }).click();
  await page.getByRole('button', { name: 'Open folder' }).click();
  const tree = page.getByRole('tree', { name: 'Files' });
  await tree.getByRole('treeitem', { name: 'attachments', exact: true }).click();
  await tree.getByRole('treeitem', { name: 'sample.svg', exact: true }).click();
  await expect(page.getByRole('img', { name: 'sample.svg' })).toBeVisible();
  const opener = page.getByRole('button', { name: 'Open sample.svg full screen' });
  await expect(opener).toBeVisible();
  return opener;
}

const viewer = (page: Page) => page.locator('dialog[open]');
const stage = (page: Page) => viewer(page).locator('[aria-label^="Image, use plus and minus to zoom"]');
const zoomLabel = (page: Page) => viewer(page).locator('[aria-live="polite"]');

/** Reads the inline transform (not the animated computed matrix) and the pan bounds at that zoom. */
async function readTransform(page: Page) {
  return page.evaluate(() => {
    const dialog = document.querySelector('dialog[open]');
    const stage = dialog?.querySelector<HTMLElement>('[aria-label^="Image, use plus and minus to zoom"]');
    const img = stage?.querySelector<HTMLImageElement>('img');
    if (!stage || !img) throw new Error('viewer stage missing');
    const m = /translate\((-?[\d.]+)px, (-?[\d.]+)px\) scale\(([\d.]+)\)/.exec(img.style.transform);
    if (!m) throw new Error(`unexpected transform: ${img.style.transform}`);
    const x = Number(m[1]);
    const y = Number(m[2]);
    const z = Number(m[3]);
    const bounds = {
      x: Math.max(0, (img.offsetWidth * z - stage.clientWidth) / 2),
      y: Math.max(0, (img.offsetHeight * z - stage.clientHeight) / 2),
    };
    return { x, y, z, bounds };
  });
}

async function zoomToFitOverscroll(page: Page) {
  const zoomIn = viewer(page).getByRole('button', { name: 'Zoom in' });
  for (let i = 0; i < 8; i++) await zoomIn.click();
  await expect(zoomLabel(page)).toHaveText('596%');
  await expect.poll(async () => (await readTransform(page)).bounds.x).toBeGreaterThan(300);
}

async function dragStageRight(page: Page) {
  const box = (await stage(page).boundingBox())!;
  const cx = box.x + box.width / 2;
  const cy = box.y + box.height / 2;
  await page.mouse.move(cx, cy);
  await page.mouse.down();
  await page.mouse.move(cx + 600, cy, { steps: 8 });
  await expect(stage(page)).toHaveAttribute('data-dragging', '');
  const during = await readTransform(page);
  await page.mouse.up();
  await expect(stage(page)).not.toHaveAttribute('data-dragging');
  return during;
}

test('ImageViewer: zoom, elastic pan clamps back, double-click resets, Esc/close restore focus', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', m => { if (m.type() === 'error' && !/favicon/.test(m.text())) errors.push(m.text()); });

  const opener = await openSampleImage(page);
  await opener.click();
  await expect(viewer(page)).toBeVisible();
  await expect(zoomLabel(page)).toHaveText('100%');

  await zoomToFitOverscroll(page);
  const during = await dragStageRight(page);
  // Past the right edge: visible overshoot is capped at 24px and the committed pan is clamped.
  expect(during.x).toBeGreaterThan(during.bounds.x);
  expect(during.x).toBeLessThanOrEqual(during.bounds.x + 24 + 0.01);
  await expect.poll(async () => {
    const t = await readTransform(page);
    return Math.abs(t.x - t.bounds.x);
  }).toBeLessThan(0.01);

  await stage(page).dblclick();
  await expect(zoomLabel(page)).toHaveText('100%');
  await expect.poll(async () => {
    const t = await readTransform(page);
    return [t.x, t.y, t.z].join(',');
  }).toBe('0,0,1');

  // Esc closes and returns focus to the preview image opener; preview state stays intact.
  const zoomIn = viewer(page).getByRole('button', { name: 'Zoom in' });
  await zoomIn.click();
  await expect(zoomLabel(page)).toHaveText('125%');
  await page.keyboard.press('Escape');
  await expect(viewer(page)).toHaveCount(0);
  await expect(opener).toBeFocused();
  await expect(page.getByRole('img', { name: 'sample.svg' })).toBeVisible();

  // Reopening resets the viewer state; the Close button also returns focus to the opener.
  await opener.click();
  await expect(zoomLabel(page)).toHaveText('100%');
  await viewer(page).getByRole('button', { name: 'Close' }).click();
  await expect(viewer(page)).toHaveCount(0);
  await expect(opener).toBeFocused();
  expect(errors).toEqual([]);
});

test('ImageViewer: reduced motion hard-clamps pan without elastic overshoot', async ({ page }) => {
  const opener = await openSampleImage(page);
  await page.evaluate(() => { document.documentElement.dataset.motion = 'reduce'; });
  await opener.click();
  await zoomToFitOverscroll(page);

  const during = await dragStageRight(page);
  expect(Math.abs(during.x - during.bounds.x)).toBeLessThan(0.01);
  const after = await readTransform(page);
  expect(Math.abs(after.x - after.bounds.x)).toBeLessThan(0.01);
});
