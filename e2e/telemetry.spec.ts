import { expect, test } from '@playwright/test';
import { setTone } from './helpers';
import { shotPath } from './shots';

// Runs against `vite --mode mock`: done metrics + list_running_models + gpu_status are mocked.
for (const [w, h] of [[1920, 1080], [1440, 900], [1280, 800], [1024, 700], [760, 800]] as const) {
  for (const theme of ['dark', 'light'] as const) {
    test(`runtime chip, popover and Session pane ${w} ${theme}`, async ({ page }) => {
      const errors: string[] = [];
      page.on('pageerror', e => errors.push(e.message));
      await page.setViewportSize({ width: w, height: h });
      await page.goto('/');
      await setTone(page, theme);
      const input = page.getByRole('textbox', { name: 'Message Slate' });
      await input.fill('hello there');
      await input.press('Enter');
      const reply = page.locator('[data-role="assistant"]');
      await expect(reply).toHaveAttribute('data-status', 'complete', { timeout: 20_000 });
      const chip = page.getByTestId('runtime-chip');
      await expect(chip).toContainText('% ctx');
      await chip.click();
      await expect(page.getByRole('meter', { name: 'Context used' })).toBeVisible();
      await expect(page.getByText(/Fully on GPU/)).toBeVisible();
      await page.screenshot({ path: shotPath(`telemetry-popover-${w}-${theme}`) });
      await page.keyboard.press('Escape');
      await page.keyboard.press('Control+i');
      await page.getByRole('tab', { name: 'Session' }).click();
      await expect(page.getByTestId('session-pane')).toContainText('tok/s');
      await page.screenshot({ path: shotPath(`telemetry-session-${w}-${theme}`) });
      expect(errors).toEqual([]);
    });
  }
}
