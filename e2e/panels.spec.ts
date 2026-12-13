import { expect, test, type Page } from '@playwright/test';

/**
 * Inspector contract (UI-REVAMP P4): the dev-server pane is gated with a reason instead of
 * pretending to be empty, the bottom panel owns the word "Terminal", and each pane is a lazy
 * chunk that mounts on first open and then keeps its state.
 */

const CHUNKS = ['SessionChanges.tsx', 'PreviewPane.tsx', 'SessionPane.tsx'] as const;

async function ready(page: Page) {
  await page.goto('/');
  await page.keyboard.press('Escape');
  await expect(page.locator('#slate-boot')).toHaveCount(0, { timeout: 6000 });
}

test('inspector panes are gated, lazy and keep their mount across tabs', async ({ page }) => {
  const requested: string[] = [];
  page.on('request', r => {
    const url = r.url();
    for (const name of CHUNKS) if (url.includes(name)) requested.push(name);
  });

  await ready(page);
  expect(requested).toEqual([]);

  await page.keyboard.press('Control+i');
  const inspector = page.getByRole('complementary', { name: 'Inspector' });
  await expect(inspector).toBeVisible();
  await expect(inspector.getByRole('tab')).toHaveText(['Review', 'Files', 'Run', 'Session']);
  await expect(inspector.getByRole('tabpanel', { name: 'Review' })).toContainText('No changes yet');

  // Review is the only pane fetched so far.
  expect(requested).toEqual(['SessionChanges.tsx']);

  await inspector.getByRole('tab', { name: 'Files' }).click();
  await expect(inspector.getByRole('tabpanel', { name: 'Files' })).toContainText('Nothing to preview');
  expect(requested.sort()).toEqual(['PreviewPane.tsx', 'SessionChanges.tsx']);
  expect(requested).not.toContain('SessionPane.tsx');

  await inspector.getByRole('tab', { name: 'Session' }).click();
  await expect.poll(() => requested).toContain('SessionPane.tsx');
  // Hidden panes lose their accessible role, so target the panel by attribute.
  const session = inspector.locator('[role="tabpanel"][aria-label="Session"]');
  await expect.poll(async () => (await session.textContent()) ?? '').not.toContain('Loading session');
  const sessionText = (await session.textContent()) ?? '';
  expect(sessionText.length).toBeGreaterThan(0);

  // Run is not a fake empty state: it names the missing command.
  await inspector.getByRole('tab', { name: 'Run' }).click();
  const gated = inspector.getByTestId('gated-pane');
  await expect(gated).toBeVisible();
  await expect(gated).toContainText('Run is not available yet');
  await expect(gated).toContainText('Not available yet');
  await expect(gated).toContainText(/no dev-server or preview proxy/i);
  await expect(inspector.getByText('No dev server running')).toHaveCount(0);

  // Back on Review, the Session pane is still mounted (hidden), so its poll keeps its state.
  await inspector.getByRole('tab', { name: 'Review' }).click();
  await expect(session).not.toBeVisible();
  await expect(session).toBeAttached();
  expect((await session.textContent()) ?? '').toBe(sessionText);

  // The bottom panel is the only "Terminal" in the shell.
  await expect(page.getByRole('region', { name: 'Terminal' })).toBeVisible();
  await expect(inspector.getByRole('tab', { name: 'Terminal' })).toHaveCount(0);
});
