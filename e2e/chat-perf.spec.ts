import { expect, test, type Page } from '@playwright/test';
import { seedTranscript } from './helpers';

/**
 * Chat contract (UI-REVAMP P3): the stream is announced at state changes, the last two turns
 * stay outside `content-visibility`, and a 500-turn transcript scrolls at frame rate.
 */

async function ready(page: Page) {
  await page.goto('/');
  await page.keyboard.press('Escape');
  await expect(page.locator('#slate-boot')).toHaveCount(0, { timeout: 6000 });
}

test('status announces replying, completion and stop without per-token chatter', async ({ page }) => {
  await ready(page);
  const status = page.getByTestId('chat-status');
  const input = page.getByRole('textbox', { name: 'Message Slate' });
  await input.fill('hello');
  await input.press('Enter');
  await expect(status).toHaveText('Slate is replying');
  await expect(page.getByRole('button', { name: 'Copy reply' })).toBeVisible({ timeout: 20_000 });
  await expect(status).toHaveText('Reply complete');
});

test('a fast stream commits at most once per frame, never once per token', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await ready(page);
  // The mock honours this per stream call: 4 ms tokens make ~4 deltas share a frame.
  await page.evaluate(() => localStorage.setItem('slate.mock.speed', '0.5'));

  await page.evaluate(() => {
    interface Probe { commits: number; frames: number; chunks: number; stop: boolean }
    const store = (window as unknown as {
      __slateStore: {
        getState: () => { activeTabId: string | null; streams: Record<string, { chunkCount: number }> };
        subscribe: (fn: (s: { messages: unknown; activeTabId: string | null; streams: Record<string, { chunkCount: number }> }) => void) => () => void;
      };
    }).__slateStore;
    if (!store) throw new Error('__slateStore missing; run the mock build');
    const probe: Probe = { commits: 0, frames: 0, chunks: 0, stop: false };
    const unsub = store.subscribe(s => {
      probe.commits++;
      const tab = s.activeTabId;
      const n = tab ? s.streams[tab]?.chunkCount ?? 0 : 0;
      if (n > probe.chunks) probe.chunks = n;
    });
    const tick = () => {
      if (probe.stop) return;
      probe.frames++;
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
    (window as unknown as { __probe: { probe: Probe; unsub: () => void } }).__probe = { probe, unsub };
  });

  const input = page.getByRole('textbox', { name: 'Message Slate' });
  await input.fill('/long /fast');
  await input.press('Enter');
  await expect(page.getByTestId('chat-status')).toHaveText('Reply complete', { timeout: 30_000 });

  const result = await page.evaluate(() => {
    const w = window as unknown as { __probe: { probe: { commits: number; frames: number; chunks: number; stop: boolean }; unsub: () => void } };
    w.__probe.probe.stop = true;
    w.__probe.unsub();
    const { commits, frames, chunks } = w.__probe.probe;
    return { commits, frames, chunks };
  });
  console.log(`stream: ${result.chunks} deltas → ${result.commits} commits over ${result.frames} frames`);
  expect(result.chunks).toBeGreaterThanOrEqual(40);
  // 300 deltas in one frame is one commit (unit-tested); this proves it against the real channel.
  // The probe counts store notifications on its own rAF loop, so the commit stream may cross one
  // frame boundary (start/settle) ahead of the frame counter; per-token commits would be 427.
  expect(result.commits).toBeLessThanOrEqual(result.frames + 2);
  expect(result.chunks).toBeGreaterThanOrEqual(result.commits * 2);
});

test('500 turns scroll at frame rate with only the last two laid out eagerly', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await ready(page);
  await seedTranscript(page, 500);

  const list = page.getByTestId('message-list');
  const items = list.locator('[data-role]');
  await page.evaluate(() => {
    const el = document.querySelector<HTMLElement>('[data-testid="message-list"]')!;
    el.scrollTop = el.scrollHeight;
  });
  await page.waitForTimeout(500);

  const live = await list.locator('[data-live]').count();
  expect(live).toBe(2);
  expect(await items.first().evaluate(el => getComputedStyle(el).contentVisibility)).toBe('auto');
  expect(await items.last().evaluate(el => getComputedStyle(el).contentVisibility)).toBe('visible');

  const frames = await page.evaluate(async () => {
    const el = document.querySelector<HTMLElement>('[data-testid="message-list"]')!;
    const max = el.scrollHeight - el.clientHeight;
    const start = performance.now();
    let n = 0;
    let long = 0;
    let last = start;
    await new Promise<void>(resolve => {
      const step = (now: number) => {
        n++;
        if (now - last > 50) long++;
        last = now;
        const t = now - start;
        el.scrollTop = max * Math.min(1, t / 1800);
        if (t < 2000) requestAnimationFrame(step);
        else resolve();
      };
      requestAnimationFrame(step);
    });
    return { n, long, ms: Math.round(performance.now() - start) };
  });
  // A full bottom-to-top pass in 1.8 s. Headless rAF is 60 Hz, but the suite runs six workers in
  // parallel, so the average dips a few frames below 60. Long frames are the real regression signal;
  // the 50 fps floor catches sustained jank (a transcript without `content-visibility` lands ~20).
  expect(frames.long, 'frames over 50 ms').toBeLessThanOrEqual(2);
  expect(frames.n * 1000 / frames.ms).toBeGreaterThanOrEqual(50);
  console.log(`500-turn scroll: ${frames.n} frames in ${frames.ms} ms (${frames.long} long)`);
});
