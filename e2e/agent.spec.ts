import { expect, test } from '@playwright/test';
import { holdToConfirm, setTone } from './helpers';
import { shotPath } from './shots';

// Mock backend: a rooted tab + tool-capable model runs the simulated agent (read, edit + shell approvals, diff).
for (const [w, h] of [[1920, 1080], [1440, 900], [1280, 800], [1024, 700], [760, 800]] as const) {
  for (const theme of ['dark', 'light'] as const) {
    test(`agent run with approvals and session changes ${w} ${theme}`, async ({ page }) => {
      const errors: string[] = [];
      page.on('pageerror', e => errors.push(e.message));
      await page.setViewportSize({ width: w, height: h });
      await page.goto('/');
      await setTone(page, theme);
      await page.getByRole('navigation', { name: 'Sections' }).getByRole('button', { name: /^Files/ }).click();
      await page.getByRole('button', { name: 'Open folder' }).click();
      await expect(page.getByRole('tree', { name: 'Files' })).toBeVisible();
      await page.keyboard.press('Escape');

      const input = page.getByRole('textbox', { name: 'Message Slate' });
      await input.fill('rename the counter state in App.tsx');
      await input.press('Enter');

      const tray = page.getByTestId('activity-tray');
      await expect(tray).toContainText('2 approvals', { timeout: 15_000 });
      // One live region owns announcements; the tray is a labelled group, not a second status.
      await expect(page.getByTestId('chat-status')).toHaveText('2 approvals waiting');
      await expect(page.getByTestId('approval-target').first()).toContainText('/home/dev/slate-demo/src/App.tsx');
      await expect(page.getByTestId('approval-argv')).toContainText('npm test -- --run src/App.test.tsx');
      await page.screenshot({ path: shotPath(`agent-approvals-${w}-${theme}`) });

      // Ctrl+Shift+A focuses the oldest card; Enter allows it.
      await page.keyboard.press('Control+Shift+A');
      await expect(page.locator('[data-approval]').first()).toBeFocused();
      await page.keyboard.press('Enter');
      await expect(tray).toContainText('1 approval');
      // The second card: Esc denies.
      await page.keyboard.press('Control+Shift+A');
      await page.keyboard.press('Escape');
      await expect(tray).toHaveCount(0);

      await expect(page.getByTestId('inline-diff')).toContainText('src/App.tsx', { timeout: 10_000 });
      await expect(page.getByTestId('inline-diff')).toContainText('2 hunks');
      await expect(page.locator('[data-role="assistant"]')).toHaveAttribute('data-status', 'complete', { timeout: 15_000 });
      await page.screenshot({ path: shotPath(`agent-done-${w}-${theme}`) });

      // Changes tab: per-hunk revert, then revert all with confirmation.
      await page.getByRole('button', { name: 'Open in Review' }).click();
      const pane = page.getByTestId('session-changes');
      await expect(pane).toBeVisible();
      await expect(pane.getByRole('button', { name: 'Revert hunk 2' })).toBeVisible();
      await page.screenshot({ path: shotPath(`agent-changes-${w}-${theme}`) });
      await pane.getByRole('button', { name: 'Revert hunk 2' }).click();
      const confirm = page.getByRole('dialog');
      await expect(confirm).toContainText('discard the 2 changed lines in hunk 2');
      await holdToConfirm(page, confirm);
      await expect(pane.getByRole('button', { name: 'Revert hunk 2' })).toHaveCount(0);
      await pane.getByRole('button', { name: 'Revert all' }).click();
      const revertDialog = page.getByRole('dialog');
      await expect(revertDialog).toContainText('Revert the whole session?');
      await revertDialog.getByRole('button', { name: 'Revert all' }).click();
      await expect(page.getByText('No changes yet')).toBeVisible();
      expect(errors).toEqual([]);
    });
  }
}
