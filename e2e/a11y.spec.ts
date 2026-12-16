import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { setTone } from './helpers';

/**
 * Automated accessibility gate (UI-REVAMP P8-A1). One pass over the booted shell in each tone
 * with the WCAG A/AA rule set. It complements, and never replaces, `check-tokens` and the manual
 * keyboard/zoom pass: axe cannot see focus order, zoom reflow or every contrast pair.
 *
 * Rules are not disabled and nodes are not excluded. If a node must be excluded later, give the
 * reason beside it so the exception stays reviewable.
 */
const TAGS = ['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'];
const KNOWN_EXCLUSIONS: string[] = []; // e.g. '#some-node - decorative, described by aria-describedby'

async function booted(page: Page) {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/');
  await expect(page.locator('#slate-boot')).toHaveCount(0, { timeout: 8000 });
  await expect(page.locator('html')).toHaveAttribute('data-boot', 'ready');
  // Final metrics only: webfonts loaded and two frames committed.
  await page.evaluate(() => document.fonts.ready);
  await page.evaluate(() => new Promise<void>(r => requestAnimationFrame(() => requestAnimationFrame(() => r()))));
}

function report(violations: Awaited<ReturnType<AxeBuilder['analyze']>>['violations']): string {
  return violations.map(v => {
    const nodes = v.nodes.map(n => `  ${n.target.join(' ')}\n    ${n.failureSummary?.replace(/\n/g, '\n    ')}`).join('\n');
    return `${v.id} (${v.impact}): ${v.help}\n${nodes}`;
  }).join('\n\n');
}

for (const tone of ['dark', 'light'] as const) {
  test(`WCAG A/AA: booted shell has no violations in ${tone}`, async ({ page }) => {
    await booted(page);
    await setTone(page, tone);
    await expect(page.locator('html')).toHaveAttribute('data-tone', tone);

    let builder = new AxeBuilder({ page }).withTags(TAGS);
    for (const selector of KNOWN_EXCLUSIONS) builder = builder.exclude(selector.split(' ')[0]!);
    const { violations } = await builder.analyze();
    expect(violations, report(violations)).toEqual([]);
  });
}

// Below a 740px capsule the composer chips drop their text labels and keep only the icon, so the
// accessible name has to come from aria-label. The default 1440 run cannot see that state.
test('WCAG A/AA: icon-only composer has no violations at 760', async ({ page }) => {
  await page.setViewportSize({ width: 760, height: 900 });
  await booted(page);
  const capsule = page.getByTestId('capsule');
  // The labels are visually clipped but still name each chip.
  for (const name of ['file', 'skill', 'Attach files', 'Commands']) {
    await expect(capsule.getByRole('button', { name, exact: true })).toHaveCount(1);
  }
  const { violations } = await new AxeBuilder({ page }).withTags(TAGS).analyze();
  expect(violations, report(violations)).toEqual([]);
});
