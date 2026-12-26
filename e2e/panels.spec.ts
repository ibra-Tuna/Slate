import { expect, test, type Page } from '@playwright/test';

/**
 * Inspector contract: the dev-server pane is gated with a reason instead of pretending to be
 * empty, the bottom panel owns the word "Terminal", and pane chunks load on demand (no startup
 * cost) while panes keep their state across tab switches.
 */

const CHUNKS = ['SessionChanges.tsx', 'PreviewPane.tsx', 'SessionPane.tsx'] as const;

async function ready(page: Page) {
  await page.goto('/');
  await expect(page.locator('#slate-boot')).toHaveCount(0, { timeout: 8000 });
}

test('inspector panes load on demand, stay gated, and keep their mount across tabs', async ({ page }) => {
  const requested: string[] = [];
  page.on('request', r => {
    const url = r.url();
    for (const name of CHUNKS) if (url.includes(name)) requested.push(name);
  });

  await ready(page);
  for (const name of CHUNKS) expect(requested, `${name} must not load during startup`).not.toContain(name);

  await page.keyboard.press('Control+i');
  const inspector = page.getByRole('complementary', { name: 'Inspector' });
  await expect(inspector).toBeVisible();
  await expect(inspector.getByRole('tab')).toHaveText(['Review', 'Files', 'Run', 'Session']);
  await expect(inspector.getByRole('tabpanel', { name: 'Review' })).toContainText('No changes yet');
  expect(requested).toContain('SessionChanges.tsx');

  await inspector.getByRole('tab', { name: 'Files' }).click();
  await expect(inspector.getByRole('tabpanel', { name: 'Files' })).toContainText('Nothing to preview');
  expect(requested).toContain('PreviewPane.tsx');

  await inspector.getByRole('tab', { name: 'Session' }).click();
  // Hidden panes lose their accessible role, so target the panel by attribute.
  const session = inspector.locator('[role="tabpanel"][aria-label="Session"]');
  await expect.poll(async () => (await session.textContent()) ?? '').not.toContain('Loading session');
  const sessionText = (await session.textContent()) ?? '';
  expect(sessionText.length).toBeGreaterThan(0);
  expect(requested).toContain('SessionPane.tsx');
  const before = [...requested].sort();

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
  expect([...requested].sort()).toEqual(before);

  // The bottom panel is the only "Terminal" in the shell.
  await expect(page.getByRole('region', { name: 'Terminal' })).toBeVisible();
  await expect(inspector.getByRole('tab', { name: 'Terminal' })).toHaveCount(0);
});

test('left drawer panes stay mounted across switches while hidden panes leave the accessibility tree', async ({ page }) => {
  await ready(page);
  const nav = page.getByRole('navigation', { name: 'Sections' });
  await expect(page.getByRole('complementary', { name: 'Threads' })).toBeVisible();

  await page.getByRole('button', { name: 'Filter threads' }).click();
  const search = page.locator('input[aria-label="Search threads"]');
  await search.fill('alpha');

  await nav.getByRole('button', { name: /^History/ }).click();
  await expect(page.getByRole('complementary', { name: 'History' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'History' })).toBeVisible();
  // The hidden Threads pane keeps its DOM and state, but is no longer queryable by role.
  await expect(search).toBeAttached();
  await expect(search).toBeHidden();
  await expect(page.getByRole('textbox', { name: 'Search threads' })).toHaveCount(0);

  await nav.getByRole('button', { name: /^Threads/ }).click();
  await expect(page.getByRole('complementary', { name: 'Threads' })).toBeVisible();
  await expect(search).toBeVisible();
  await expect(search).toHaveValue('alpha');
  await expect(page.getByRole('button', { name: 'Filter threads' })).toHaveAttribute('aria-pressed', 'true');

  await nav.getByRole('button', { name: /^Files/ }).click();
  await expect(page.getByRole('complementary', { name: 'Files' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Files' })).toBeVisible();
  await expect(page.getByRole('textbox', { name: 'Search threads' })).toHaveCount(0);
});
