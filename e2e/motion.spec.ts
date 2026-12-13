import { expect, test, type Page } from '@playwright/test';

/**
 * Motion contract (UI-REVAMP P6): one vocabulary, a hidden window stops drawing loops,
 * and reduced motion keeps every glyph at its static rest pose.
 */

async function emptyFilesPane(page: Page) {
  await page.goto('/');
  await page.keyboard.press('Escape');
  await expect(page.locator('#slate-boot')).toHaveCount(0, { timeout: 6000 });
  await page.getByRole('button', { name: 'Files', exact: true }).click();
  const glyph = page.locator('.si-files-empty .si-l3').first();
  await expect(glyph).toBeAttached();
  return glyph;
}

test('a hidden window pauses CSS loops and resumes them when visible', async ({ page }) => {
  const glyph = await emptyFilesPane(page);
  await page.evaluate(() => { document.documentElement.dataset.motion = 'full'; });
  await expect.poll(() => glyph.evaluate(el => getComputedStyle(el).animationPlayState)).toBe('running');
  expect(await glyph.evaluate(el => getComputedStyle(el).animationIterationCount)).toBe('infinite');

  await page.evaluate(() => {
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await expect(page.locator('html')).toHaveAttribute('data-anim-paused', '');
  await expect.poll(() => glyph.evaluate(el => getComputedStyle(el).animationPlayState)).toBe('paused');

  await page.evaluate(() => {
    Reflect.deleteProperty(document, 'hidden');
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await expect(page.locator('html')).not.toHaveAttribute('data-anim-paused');
  await expect.poll(() => glyph.evaluate(el => getComputedStyle(el).animationPlayState)).toBe('running');
});

test('reduced motion shows the static rest pose, not a slowed loop', async ({ page }) => {
  const glyph = await emptyFilesPane(page);
  await page.evaluate(() => { document.documentElement.dataset.motion = 'full'; });
  expect(await glyph.evaluate(el => getComputedStyle(el).animationName)).toBe('si-files-empty-l3');

  await page.evaluate(() => { document.documentElement.dataset.motion = 'reduce'; });
  expect(await glyph.evaluate(el => getComputedStyle(el).animationName)).toBe('none');
  // Any other loop (brand blink, caret, shimmer) falls to one 1 ms pass, ending at its base pose.
  const loop = await page.evaluate(() => {
    const el = document.createElement('div');
    el.style.animation = 'probe 2s linear infinite';
    document.body.append(el);
    const css = getComputedStyle(el);
    const out = { duration: css.animationDuration, count: css.animationIterationCount };
    el.remove();
    return out;
  });
  expect(loop.count).toBe('1');
  expect(parseFloat(loop.duration)).toBeLessThanOrEqual(0.001);
});
