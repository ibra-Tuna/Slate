import { expect, test } from '@playwright/test';

// Runs against `vite --mode mock`: stream_chat replays canned replies over the real Channel contract.
test('send a message and see the streamed reply', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.goto('/');
  // model picker lists the mock models with slate-chat first
  await page.getByRole('button', { name: /Model: slate-chat/ }).click();
  const options = page.getByRole('option');
  await expect(options.first()).toContainText('slate-chat');
  await expect(options.nth(1)).toContainText('slate-vision');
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
  await expect(reply).toContainText('slate.');
  await expect(reply.locator('[data-testid="thinking-block"]')).toBeVisible();
  await expect(reply).toHaveAttribute('data-status', 'complete', { timeout: 20_000 });
  await expect(page.getByRole('button', { name: 'Send' })).toBeVisible();
  await expect(reply.getByRole('button', { name: 'Copy reply' })).toBeVisible();
  expect(errors).toEqual([]);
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
