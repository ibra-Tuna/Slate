import { expect, test } from '@playwright/test';
import { shotPath } from './shots';

// Runs against `vite --mode mock`: stream_chat replays canned replies over the real Channel contract.
test('send a message and see the streamed reply', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.goto('/');
  // model picker lists the mock models with slate-unified first
  await page.getByRole('button', { name: /Model: slate-unified/ }).click();
  const options = page.getByRole('menuitemradio');
  await expect(options.first()).toContainText('slate-unified');
  await expect(options.first()).toContainText('Tools');
  await expect(options.first()).toContainText('Vision');
  await expect(options.nth(1)).toContainText('slate-router');
  await page.keyboard.press('Escape');

  const input = page.getByRole('textbox', { name: 'Message Slate' });
  await input.fill('hello there');
  await input.press('Shift+Enter');
  await input.type('second line');
  await expect(input).toHaveValue('hello there\nsecond line');
  await input.press('Enter');

  await expect(page.locator('[data-role="user"]')).toContainText('hello there');
  await expect(page.getByRole('button', { name: 'Stop' })).toBeVisible();
  const reply = page.locator('[data-role="assistant"]');
  await expect(reply).toContainText('Slate');
  await expect(reply.locator('[data-testid="thinking-block"]')).toBeVisible();
  await expect(reply).toHaveAttribute('data-status', 'complete', { timeout: 20_000 });
  await expect(page.getByRole('button', { name: 'Send' })).toBeVisible();
  await expect(reply.getByRole('button', { name: 'Copy reply' })).toBeVisible();
  expect(errors).toEqual([]);
});

test('empty state keeps an accessible heading and wordmark without folder buttons below the prompt', async ({ page }) => {
  await page.goto('/');
  await page.keyboard.press('Escape');
  await expect(page.locator('#slate-boot')).toHaveCount(0, { timeout: 6000 });
  const main = page.getByRole('main', { name: 'Chat' });
  const heading = main.getByRole('heading', { level: 1, name: 'What are you building?' });
  await expect(heading).toHaveCount(1);
  await expect(heading).toHaveClass(/\bsr-only\b/);
  const box = await heading.boundingBox();
  expect(box?.width ?? 0).toBeLessThanOrEqual(1);
  expect(box?.height ?? 0).toBeLessThanOrEqual(1);
  await expect(main.getByText('Ask Slate to explain, edit or test your project.')).toHaveCount(0);
  await expect(main.getByRole('img', { name: 'slate.' })).toBeVisible();
  await expect(main.getByRole('button', { name: 'Open a project folder' })).toHaveCount(0);
  await expect(main.getByRole('button', { name: 'Use my user folder' })).toHaveCount(0);
  await expect(main.getByRole('button', { name: 'Audit this repo' })).toHaveCount(0);
  await expect(main.getByRole('button', { name: 'Explain a concept' })).toHaveCount(0);
});

test('error reply shows the daemon hint and retry', async ({ page }) => {
  await page.goto('/');
  const input = page.getByRole('textbox', { name: 'Message Slate' });
  await input.fill('/error please');
  await input.press('Enter');
  const alert = page.locator('[data-error-kind="OllamaUnavailable"]');
  await expect(alert).toContainText('Ollama is not running', { timeout: 10_000 });
  await expect(alert.locator('code', { hasText: 'ollama serve' })).toBeVisible();
  await expect(alert.getByRole('button', { name: 'Retry' })).toBeVisible();
});

test('composer: attachment chip, @ file menu, and built-in slash commands', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.goto('/');
  const input = page.getByRole('textbox', { name: 'Message Slate' });

  await page.getByTestId('file-input').setInputFiles({ name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('hello') });
  const chips = page.getByRole('list', { name: 'Attachments' });
  await expect(chips).toContainText('notes.txt');
  await expect(page.getByRole('button', { name: 'Send' })).toBeEnabled(); // attachments-only send

  await input.click();
  await input.pressSequentially('see @ma');
  const files = page.getByRole('listbox', { name: 'Files' });
  await expect(files.getByRole('option').first()).toContainText('main.tsx');
  await page.keyboard.press('Escape');
  await expect(files).toHaveCount(0);
  // Built-in slash commands (no external skill host).
  await input.fill('');
  await input.pressSequentially('/re');
  const cmds = page.getByRole('listbox', { name: 'Slash commands' });
  await expect(cmds.getByRole('option').first()).toContainText('/review');
  await page.keyboard.press('Enter');
  await expect(input).toHaveValue('/review ');

  await page.getByRole('button', { name: 'Remove notes.txt' }).click();
  await expect(chips).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('composer: drag overlay, queued chip cancel, edit and resend', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('textbox', { name: 'Message Slate' }).waitFor();
  await page.evaluate(() => {
    const dt = new DataTransfer();
    dt.items.add(new File(['x'], 'd.txt', { type: 'text/plain' }));
    window.dispatchEvent(new DragEvent('dragenter', { dataTransfer: dt }));
  });
  await expect(page.getByTestId('drop-overlay')).toBeVisible();
  await page.evaluate(() => window.dispatchEvent(new DragEvent('dragleave', { dataTransfer: new DataTransfer() })));

  const input = page.getByRole('textbox', { name: 'Message Slate' });
  await input.fill('first');
  await input.press('Enter');
  await expect(page.getByRole('button', { name: 'Stop' })).toBeVisible();
  await input.fill('second');
  await input.press('Enter');
  const queued = page.getByTestId('queued-chip');
  await expect(queued).toContainText('second');
  await queued.getByRole('button', { name: 'Cancel queued message' }).click();
  await expect(queued).toHaveCount(0);

  await expect(page.locator('[data-role="assistant"]')).toHaveAttribute('data-status', 'complete', { timeout: 20_000 });
  await page.getByRole('button', { name: 'Edit message' }).click();
  const editor = page.getByRole('textbox', { name: 'Edit message' });
  await editor.fill('first edited');
  await page.getByRole('button', { name: /Save/ }).click();
  await expect(page.locator('[data-role="user"]')).toContainText('first edited');
  await expect(page.locator('[data-role="assistant"]')).toHaveAttribute('data-status', 'complete', { timeout: 20_000 });
});

test('version switcher: regenerate then step through versions by keyboard, edit versions the prompt', async ({ page }) => {
  await page.goto('/');
  const input = page.getByRole('textbox', { name: 'Message Slate' });
  await input.fill('versions please');
  await input.press('Enter');
  const reply = page.locator('[data-role="assistant"]');
  await expect(reply).toHaveAttribute('data-status', 'complete', { timeout: 20_000 });
  await expect(page.getByTestId('variant-switcher')).toHaveCount(0);
  await page.getByRole('button', { name: /Regenerate/ }).click();
  await expect(reply).toHaveAttribute('data-status', 'complete', { timeout: 20_000 });
  const sw = page.getByRole('group', { name: 'Reply versions' });
  await expect(sw).toContainText('2/2');
  await expect(sw.getByRole('button', { name: 'Next version' })).toBeDisabled();
  await sw.getByRole('button', { name: 'Previous version' }).focus();
  await page.keyboard.press('Enter');
  await expect(sw).toContainText('1/2');
  await expect(sw.getByRole('button', { name: 'Previous version' })).toBeDisabled();
  await page.screenshot({ path: shotPath(`versions-${page.viewportSize()!.width}-${await page.locator('html').getAttribute('data-theme') ?? 'dark'}`) });

  await page.getByRole('button', { name: 'Edit message' }).click();
  await page.getByRole('textbox', { name: 'Edit message' }).fill('versions edited');
  await page.getByRole('button', { name: /Save/ }).click();
  await expect(reply).toHaveAttribute('data-status', 'complete', { timeout: 20_000 });
  const ps = page.getByRole('group', { name: 'Message versions' });
  await expect(ps).toContainText('2/2');
  await ps.getByRole('button', { name: 'Previous version' }).click();
  await expect(page.locator('[data-role="user"]')).toContainText('versions please');
  await expect(ps).toContainText('1/2');
});
