import { expect, test } from '@playwright/test';

/**
 * Wide-folder gate (UI-REVAMP P7-A2). `read_directory` still returns a whole folder, so the
 * renderer owns the cost: the tree mounts only the rows around the viewport.
 *
 * Before windowing, a 2,000-file folder produced 93 ms and 251 ms main-thread tasks and 2,000
 * row nodes. The assertions below keep that from coming back: a window of rows, no long task on
 * the way in, and frame-rate scrolling.
 */
test('a 2,000-file folder mounts a window, scrolls at frame rate and keeps logical positions', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('slate.mock.tree', '2000'));
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/');
  await page.keyboard.press('Escape');
  await expect(page.locator('#slate-boot')).toHaveCount(0, { timeout: 6000 });

  await page.getByRole('button', { name: /^Files/ }).click();
  await page.getByRole('button', { name: 'Open folder' }).click();
  const tree = page.getByTestId('file-tree');
  await expect(tree.getByRole('treeitem', { name: 'file-0000.ts' })).toBeVisible();

  // Window, not the whole folder: a few dozen rows, with the logical size still 2,000.
  const rows = await tree.getByRole('treeitem').count();
  expect(rows).toBeGreaterThan(10);
  expect(rows).toBeLessThan(80);
  await expect(tree.getByRole('treeitem', { name: 'file-0000.ts' })).toHaveAttribute('aria-setsize', '2000');

  // The gate covers the interaction (scrolling a wide folder), so the observer starts after the
  // lazy pane chunk and the first commit, which would otherwise add open-cost noise.
  await page.evaluate(() => {
    const w = window as unknown as { __tasks: number[] };
    w.__tasks = [];
    new PerformanceObserver(list => {
      for (const e of list.getEntries()) w.__tasks.push(Math.round(e.duration));
    }).observe({ type: 'longtask' });
  });

  const scroll = await page.evaluate(async () => {
    const el = document.querySelector('[data-testid="file-tree"]') as HTMLElement;
    const frames: number[] = [];
    let last = performance.now();
    for (let i = 1; i <= 20; i++) {
      el.scrollTop = i * 400;
      el.dispatchEvent(new Event('scroll'));
      await new Promise(r => requestAnimationFrame(r));
      const now = performance.now();
      frames.push(now - last);
      last = now;
    }
    frames.sort((a, b) => a - b);
    return { tasks: (window as unknown as { __tasks: number[] }).__tasks, p95: frames[Math.floor(frames.length * 0.95)] ?? 0, mounted: el.querySelectorAll('[role="treeitem"]').length };
  });
  console.log(`tree: ${scroll.mounted} rows mounted, p95 frame ${scroll.p95.toFixed(0)} ms, long tasks [${scroll.tasks.join(', ')}]`);
  expect(scroll.tasks).toEqual([]);
  expect(scroll.p95).toBeLessThan(50);
  expect(scroll.mounted).toBeLessThan(80);

  // Keyboard can still reach the end: End scrolls the window and focuses the real last row.
  // The mock's extension cycle ends on `.json` at index 1999.
  await tree.getByRole('treeitem', { name: 'file-0000.ts' }).focus();
  await page.keyboard.press('End');
  await expect(page.locator('[data-path="file-1999.json"]')).toBeFocused();
  await expect(page.locator('[data-path="file-1999.json"]')).toHaveAttribute('aria-posinset', '2000');
});
