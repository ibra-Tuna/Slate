import { expect, type Locator, type Page } from '@playwright/test';

/**
 * 0.2.0 removed the title-bar theme toggle; the Real switch lives in View › Theme and in
 * Settings › Appearance. Specs use the menu so they exercise the shipping path.
 */
export async function setTone(page: Page, tone: 'light' | 'dark') {
  if ((await page.locator('html').getAttribute('data-tone')) === tone) return;
  await page.getByRole('menuitem', { name: 'View' }).click();
  await page.getByRole('menuitem', { name: 'Theme' }).hover();
  await page.getByRole('menuitemradio', { name: tone === 'light' ? 'Light' : 'Dark' }).click();
  await expect(page.locator('html')).toHaveAttribute('data-tone', tone);
  // Let Radix finish its close/focus-return before the caller types into the composer;
  // the theme wipe can stretch the close frame, and a late focus return would swallow Enter.
  await expect(page.locator('[role="menu"][data-state="open"]')).toHaveCount(0);
}

/** Press-and-hold a HoldToConfirm button until its success morph appears, then release. */
export async function holdToConfirm(page: Page, scope?: Locator) {
  const button = (scope ?? page).locator('[data-hold-confirm]');
  await button.scrollIntoViewIfNeeded();
  // The success morph lasts ~200ms before the dialog settles; observe it in-page so a slow
  // cross-process poll under parallel workers cannot miss the short-lived attribute.
  await button.evaluate(el => {
    const w = window as unknown as { __holdSawSuccess?: boolean };
    w.__holdSawSuccess = el.hasAttribute('data-success');
    const obs = new MutationObserver(() => { if (el.hasAttribute('data-success')) w.__holdSawSuccess = true; });
    obs.observe(el, { attributes: true, attributeFilter: ['data-success'] });
  });
  const box = (await button.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.waitForFunction(
    () => (window as unknown as { __holdSawSuccess?: boolean }).__holdSawSuccess === true,
    null,
    { timeout: 3000, polling: 'raf' },
  );
  await page.mouse.up();
}

/** Opens the full-screen Models/Settings view through the command palette (no dedicated rail button). */
export async function openView(page: Page, view: 'Models' | 'Settings') {
  // The global shortcut only exists after the shell mounts; wait for the static overlay to clear.
  await expect(page.locator('#slate-boot')).toHaveCount(0, { timeout: 6000 });
  await page.keyboard.press('Control+k');
  await page.getByRole('combobox', { name: 'Search commands' }).fill(view);
  await page.getByRole('option', { name: view, exact: true }).click();
}

interface MockStore {
  getState: () => {
    tabs: { id: string }[];
    activeTabId: string | null;
    ensureConversation: (tabId: string) => string;
    setMessages: (conversationId: string, messages: unknown[]) => void;
  };
}

/** Mock-only: seeds a long transcript through the real store actions for scroll/perf tests. */
export async function seedTranscript(page: Page, count: number) {
  await expect(page.locator('#slate-boot')).toHaveCount(0, { timeout: 6000 });
  await page.evaluate((n: number) => {
    const store = (window as unknown as { __slateStore?: MockStore }).__slateStore;
    if (!store) throw new Error('__slateStore missing; run the mock build');
    const st = store.getState();
    const tabId = st.activeTabId ?? st.tabs[0]?.id;
    if (!tabId) throw new Error('no tab to seed');
    const conversationId = st.ensureConversation(tabId);
    const ts = new Date().toISOString();
    const messages = Array.from({ length: n }, (_, i) => {
      const user = i % 2 === 0;
      const body = user
        ? `Question ${i}: how does this part work?`
        : `Answer ${i}: the render path stays short.\n\n- point one\n- point two\n\n\`\`\`ts\nconst n = ${i};\n\`\`\``;
      return {
        id: `seed-${i}`, role: user ? 'user' : 'assistant', timestamp: ts,
        model: user ? null : 'slate-unified', blocks: [{ type: 'text', id: `seed-b-${i}`, content: body }],
        tokenUsage: null, attachmentIds: [], status: 'complete', error: null,
        variants: [], activeVariant: 0, source: 'typed',
      };
    });
    st.setMessages(conversationId, messages);
  }, count);
  await expect(page.locator('[data-testid="message-list"] [data-role]')).toHaveCount(count, { timeout: 10_000 });
}
