#!/usr/bin/env node
/**
 * Spacing regression harness (DESIGN.md spacing system).
 *
 * Usage: node scripts/measure-spacing.mjs
 *
 * Opens http://localhost:1420 (starts `npm run dev:mock` on port 1420 if nothing is listening),
 * measures the fixed spacing selector set, prints a table, and exits non-zero on any mismatch.
 *
 * Expected values are read from src/design/tokens.css and checked against the hardcoded
 * 4/8/12/16/24/32/48/64 scale at density 1 (so a broken token definition fails the gate too).
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import { chromium } from '@playwright/test';

const BASE = 'http://localhost:1420';
const TOKENS_PATH = 'src/design/tokens.css';
const HARDCODED_SCALE = { 1: 4, 2: 8, 3: 12, 4: 16, 6: 24, 8: 32, 12: 48, 16: 64 };

/* ---------------- token parsing ---------------- */
function parseRootTokens(css) {
  const clean = css.replace(/\/\*[\s\S]*?\*\//g, '');
  const m = clean.match(/:root\s*\{([\s\S]*?)\}/);
  if (!m) throw new Error('No :root block in ' + TOKENS_PATH);
  const map = {};
  for (const d of m[1].matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)) map[d[1]] = d[2].trim();
  return map;
}
function resolveToken(map, name, depth = 0) {
  if (depth > 10) throw new Error('Token cycle at ' + name);
  const raw = map[name];
  if (raw === undefined) throw new Error('Undefined token ' + name);
  const replaced = raw.replace(/var\(\s*(--[\w-]+)\s*(?:,\s*([^)]*))?\)/g, (_, n, fb) => {
    if (map[n] !== undefined) return resolveToken(map, n, depth + 1);
    if (fb !== undefined) return fb.trim();
    throw new Error('Undefined token ' + n);
  });
  if (replaced.startsWith('calc(')) {
    const expr = replaced.replace(/^calc\(/, '').replace(/\)$/, '').replace(/px/g, '').trim();
    if (!/^[\d\s.+\-*/()]+$/.test(expr)) throw new Error(`Unsupported calc for ${name}: ${raw}`);
    return Number(Function(`"use strict"; return (${expr});`)());
  }
  const px = replaced.match(/^(-?[\d.]+)px$/);
  if (px) return Number(px[1]);
  if (/^-?[\d.]+$/.test(replaced)) return Number(replaced);
  throw new Error(`Unsupported token value ${name}: ${raw}`);
}
function loadTokens() {
  const css = fs.readFileSync(TOKENS_PATH, 'utf8');
  const map = parseRootTokens(css);
  const val = name => resolveToken(map, name);
  const space = n => val(`--space-${n}`);
  // Hardcoded scale guard: the derived/literal tokens must still equal the approved scale at u=4, density=1.
  for (const [n, expected] of Object.entries(HARDCODED_SCALE)) {
    const actual = space(n);
    if (Math.abs(actual - expected) > 0.001) {
      throw new Error(`Token --space-${n} = ${actual}px, expected ${expected}px (hardcoded scale)`);
    }
  }
  return {
    val,
    space,
    layout: {
      titleH: val('--title-h'),
      railW: val('--rail-w'),
      railBtn: val('--rail-btn'),
      iconBtn: val('--icon-btn'),
      gutter: val('--gutter'),
    },
  };
}

/* ---------------- server bootstrap ---------------- */
async function reachable() {
  try {
    const r = await fetch(BASE, { signal: AbortSignal.timeout(1200) });
    return r.ok || r.status < 500;
  } catch { return false; }
}
async function ensureServer() {
  if (await reachable()) return null;
  const child = spawn('npm run dev:mock', { cwd: process.cwd(), shell: true, stdio: 'ignore', windowsHide: true });
  const start = Date.now();
  while (Date.now() - start < 30000) {
    if (await reachable()) return child;
    await new Promise(r => setTimeout(r, 300));
  }
  stopServer(child);
  throw new Error('dev:mock did not become reachable on ' + BASE);
}
function stopServer(child) {
  if (!child || child.exitCode !== null) return;
  try {
    if (process.platform === 'win32') spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true });
    else child.kill('SIGTERM');
  } catch { /* ignore */ }
}

/* ---------------- measurement ---------------- */
const fmt = n => (Math.round(n * 1000) / 1000) + 'px';
const results = [];
function check(selector, property, computed, expected, note = '') {
  const ok = typeof computed === 'number' && Math.abs(computed - expected) < 0.51;
  results.push({ selector, property, computed, expected, ok, note });
}
function fail(selector, property, expected, note = '') {
  results.push({ selector, property, computed: null, expected, ok: false, note });
}

async function run() {
  const tokens = loadTokens();
  const { space, layout } = tokens;
  const server = await ensureServer();
  let browser;
  let exitCode = 0;
  try {
    browser = await chromium.launch();
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    const boot = async () => {
      await page.goto(BASE);
      await page.waitForSelector('#slate-boot', { state: 'detached', timeout: 20000 }).catch(() => {});
      await page.keyboard.press('Escape');
      await page.waitForTimeout(400);
    };
    const styleNum = async (loc, prop) => loc.evaluate((el, p) => {
      const v = getComputedStyle(el)[p];
      return v && v.endsWith('px') ? Number.parseFloat(v) : (v === '0px' ? 0 : Number.NaN);
    }, prop);

    await boot();

    /* 1. Left rail */
    const rail = page.locator('nav[aria-label="Sections"]');
    if (await rail.count()) {
      check('rail', 'padding-top', await styleNum(rail, 'paddingTop'), space(2));
      check('rail', 'padding-bottom', await styleNum(rail, 'paddingBottom'), space(2));
      check('rail', 'padding-left', await styleNum(rail, 'paddingLeft'), 0);
      check('rail', 'padding-right', await styleNum(rail, 'paddingRight'), 0);
      check('rail', 'gap', await styleNum(rail, 'gap'), space(0));
      const rb = await rail.locator('button').first().evaluate(el => el.getBoundingClientRect());
      check('rail button', 'height', rb.height, layout.railBtn);
      check('rail button', 'width', rb.width, layout.railBtn);
      const btnGaps = await rail.locator('button').evaluateAll(bs => bs.slice(0, 3).map((b, i, a) => i ? b.getBoundingClientRect().top - a[i - 1].getBoundingClientRect().bottom : null).filter(v => v !== null));
      check('rail button', 'gap to next button', btnGaps[0], space(0));
    } else fail('rail', 'all', space(2), 'selector not found');

    /* 2. TitleBar + menubar + tabs */
    const bar = page.locator('[data-testid="titlebar"]');
    if (await bar.count()) {
      check('titlebar', 'height', await styleNum(bar, 'height'), layout.titleH);
      // CODE-98: the title bar's left padding is intentionally 0 (the rail column aligns the brand).
      check('titlebar', 'padding-left', await styleNum(bar, 'paddingLeft'), 0);
      check('titlebar', 'padding-right', await styleNum(bar, 'paddingRight'), space(2));
      check('titlebar', 'gap', await styleNum(bar, 'gap'), space(3));
      const menubar = page.locator('[role="menubar"]');
      check('titlebar menubar', 'gap between triggers', await styleNum(menubar, 'gap'), space(2));
    } else fail('titlebar', 'all', layout.titleH, 'selector not found');

    const strip = page.locator('[role="tablist"][aria-label="Project tabs"]');
    if (await strip.count()) {
      check('project tabs strip', 'gap between tabs', await styleNum(strip, 'gap'), space(1));
      const tabH = await strip.locator('[role="presentation"]').first().evaluate(el => el.getBoundingClientRect().height);
      check('project tab', 'height', tabH, layout.iconBtn);
      const wrap = strip.locator('xpath=..');
      check('project tabs wrap', 'gap', await styleNum(wrap, 'gap'), space(1));
      await page.getByRole('button', { name: 'New project tab' }).click();
      await page.waitForTimeout(250);
      const tabGap = await strip.evaluate(el => {
        const tabs = [...el.querySelectorAll('[role="presentation"]')];
        return tabs.length > 1 ? tabs[1].getBoundingClientRect().left - tabs[0].getBoundingClientRect().right : null;
      });
      check('project tabs strip', 'gap between tabs (measured)', tabGap, space(1));
      const newGap = await strip.evaluate(el => {
        const tabs = [...el.querySelectorAll('[role="presentation"]')];
        const last = tabs[tabs.length - 1].getBoundingClientRect();
        const btn = [...el.parentElement.querySelectorAll('button')].find(b => b.getAttribute('aria-label') === 'New project tab');
        return btn ? btn.getBoundingClientRect().left - last.right : null;
      });
      check('project tabs → new tab button', 'gap', newGap, space(1));
    } else fail('project tabs strip', 'all', space(1), 'selector not found');

    /* 3. Composer dock (empty) + tray gap — Penpot 2F/4D spacing */
    const dockSel = '#chat-main > div:last-child';
    const dockEmpty = page.locator(dockSel);
    if (await dockEmpty.count()) {
      check('composer dock (empty)', 'padding-top', await styleNum(dockEmpty, 'paddingTop'), space(4));
      check('composer dock (empty)', 'padding-bottom', await styleNum(dockEmpty, 'paddingBottom'), space(6));
      check('composer dock (empty)', 'padding-left', await styleNum(dockEmpty, 'paddingLeft'), layout.gutter);
      check('composer dock (empty)', 'padding-right', await styleNum(dockEmpty, 'paddingRight'), layout.gutter);
      // Add a pending approval through the mock store so the ActivityTray renders above the capsule.
      await page.evaluate(() => {
        const st = window.__slateStore.getState();
        const tabId = st.activeTabId ?? st.tabs[0]?.id;
        st.addApproval({ runId: 'measure-run', callId: 'measure-call', tabId, conversationId: '', toolName: 'run_terminal_command', category: 'shell', argumentsJson: '{}', resolvedTarget: null, argv: ['echo', 'ok'], tainted: false, requestedAt: Date.now() });
      });
      const tray = page.locator('[data-testid="activity-tray"]');
      await tray.waitFor({ timeout: 5000 }).catch(() => {});
      if (await tray.count()) {
        const trayGap = await page.evaluate(() => {
          const t = document.querySelector('[data-testid="activity-tray"]').getBoundingClientRect();
          const c = document.querySelector('[data-testid="capsule"]').getBoundingClientRect();
          return c.top - t.bottom;
        });
        check('composer dock', 'gap composer ↔ tray', trayGap, space(2));
        await page.evaluate(() => window.__slateStore.getState().removeApproval('measure-run', 'measure-call'));
      } else fail('activity tray', 'gap composer ↔ tray', space(2), 'tray did not render');
    } else fail('composer dock (empty)', 'all', space(2), 'selector not found');

    /* 4. Messages */
    const input = page.getByRole('textbox', { name: 'Message Slate' });
    await input.fill('hello there');
    await input.press('Enter');
    await page.locator('[data-role="assistant"]').waitFor({ timeout: 10000 });
    await page.waitForFunction(() => document.querySelector('[data-role="assistant"]')?.getAttribute('data-status') === 'complete', null, { timeout: 30000 }).catch(() => {});
    await page.waitForTimeout(300);
    const msgGap = await page.evaluate(() => {
      const msgs = [...document.querySelectorAll('[data-testid="message-list"] [data-role]')];
      return msgs.length > 1 ? msgs[1].getBoundingClientRect().top - msgs[0].getBoundingClientRect().bottom : null;
    });
    check('message list', 'gap between messages', msgGap, space(6));
    const inner = page.locator('[data-testid="message-list"] > div').first();
    check('message list inner', 'gap', await styleNum(inner, 'gap'), space(6));
    const bubble = page.locator('[data-role="user"] > div').first();
    check('user bubble', 'padding-top', await styleNum(bubble, 'paddingTop'), space(3));
    check('user bubble', 'padding-bottom', await styleNum(bubble, 'paddingBottom'), space(3));
    check('user bubble', 'padding-left', await styleNum(bubble, 'paddingLeft'), space(3));
    check('user bubble', 'padding-right', await styleNum(bubble, 'paddingRight'), space(3));
    const dockFull = page.locator(dockSel);
    check('composer dock (transcript)', 'padding-top', await styleNum(dockFull, 'paddingTop'), space(3));
    check('composer dock (transcript)', 'padding-bottom', await styleNum(dockFull, 'paddingBottom'), space(4));
    check('composer dock (transcript)', 'padding-left', await styleNum(dockFull, 'paddingLeft'), space(4));

    /* 5. Settings row */
    await page.keyboard.press('Control+k');
    await page.getByRole('combobox', { name: 'Search commands' }).fill('Settings');
    await page.getByRole('option', { name: 'Settings', exact: true }).click();
    await page.waitForTimeout(500);
    const srow = page.locator('[data-setting="general.defaultModel"]');
    if (await srow.count()) {
      check('settings row', 'padding-top', await styleNum(srow, 'paddingTop'), space(4));
      check('settings row', 'padding-bottom', await styleNum(srow, 'paddingBottom'), space(4));
      check('settings row', 'padding-left', await styleNum(srow, 'paddingLeft'), 0);
      check('settings row', 'padding-right', await styleNum(srow, 'paddingRight'), 0);
      check('settings row', 'gap', await styleNum(srow, 'gap'), space(6));
    } else fail('settings row', 'all', space(4), 'selector not found');

    /* 6. Models row */
    await page.keyboard.press('Control+k');
    await page.getByRole('combobox', { name: 'Search commands' }).fill('Models');
    await page.getByRole('option', { name: 'Models', exact: true }).click();
    await page.waitForTimeout(600);
    const mrow = page.locator('[data-model]').first();
    if (await mrow.count()) {
      check('models row', 'min-height', await styleNum(mrow, 'minHeight'), 48);
      check('models row', 'padding-top', await styleNum(mrow, 'paddingTop'), space(2));
      check('models row', 'padding-bottom', await styleNum(mrow, 'paddingBottom'), space(2));
      check('models row', 'padding-left', await styleNum(mrow, 'paddingLeft'), space(3));
      check('models row', 'padding-right', await styleNum(mrow, 'paddingRight'), space(3));
      check('models row', 'gap', await styleNum(mrow, 'gap'), space(3));
    } else fail('models row', 'all', 56, 'selector not found');

    /* 7. Files tree + History rows (fresh reload, open folder) */
    await boot();
    const nav = page.getByRole('navigation', { name: 'Sections' });
    await nav.getByRole('button', { name: /^Files/ }).click();
    await page.getByRole('button', { name: 'Open folder' }).click();
    const tree = page.getByRole('tree', { name: 'Files' });
    await tree.waitFor({ timeout: 10000 });
    await page.waitForTimeout(300);
    const frow = tree.getByRole('treeitem').first();
    check('file tree row', 'height', await styleNum(frow, 'height'), 22);
    check('file tree row', 'padding-left', await styleNum(frow, 'paddingLeft'), space(2));
    check('file tree row', 'padding-right', await styleNum(frow, 'paddingRight'), space(2));
    check('file tree row', 'gap', await styleNum(frow, 'gap'), tokens.val('--space-1-5'));
    const stride = await tree.evaluate(el => Number.parseFloat(getComputedStyle(el).getPropertyValue('--tree-row-h')));
    check('file tree', 'row stride', stride, 26);
    const srcRow = tree.getByRole('treeitem', { name: 'src', exact: true });
    await srcRow.focus();
    await page.keyboard.press('ArrowRight');
    await page.waitForTimeout(250);
    const child = tree.getByRole('treeitem', { name: 'design', exact: true });
    const childPad = await styleNum(child, 'paddingLeft');
    check('file tree child row', 'indent delta (level 1 → 2)', childPad - space(2), space(3));

    await nav.getByRole('button', { name: /^History/ }).click();
    await page.getByRole('list', { name: 'Checkpoints' }).waitFor({ timeout: 10000 });
    await page.waitForTimeout(250);
    const hrow = page.locator('li[data-context-menu]').first();
    if (await hrow.count()) {
      check('history row', 'min-height', await styleNum(hrow, 'minHeight'), 40);
      check('history row', 'padding-top', await styleNum(hrow, 'paddingTop'), space(1));
      check('history row', 'padding-bottom', await styleNum(hrow, 'paddingBottom'), space(1));
      check('history row', 'padding-left', await styleNum(hrow, 'paddingLeft'), space(3));
      check('history row', 'padding-right', await styleNum(hrow, 'paddingRight'), space(3));
      check('history row', 'gap', await styleNum(hrow, 'gap'), space(2));
    } else fail('history row', 'all', 40, 'selector not found');

    /* 8. Toaster */
    await page.evaluate(() => {
      const st = window.__slateStore.getState();
      st.pushToast({ message: 'Measure first toast', ms: 100000 });
      st.pushToast({ message: 'Measure second toast', ms: 100000 });
    });
    const region = page.locator('section[aria-label="Notifications"]');
    const toasts = region.locator('[data-tone]');
    await toasts.first().waitFor({ timeout: 5000 });
    check('toaster', 'gap between stacked toasts', await styleNum(region, 'gap'), space(2));
    const stackGap = await toasts.evaluateAll(els => els.length > 1 ? els[1].getBoundingClientRect().top - els[0].getBoundingClientRect().bottom : null);
    check('toaster', 'measured stack gap', stackGap, space(2));
    const toast = toasts.first();
    check('toast', 'padding-top', await styleNum(toast, 'paddingTop'), tokens.val('--space-2-5'));
    check('toast', 'padding-bottom', await styleNum(toast, 'paddingBottom'), tokens.val('--space-2-5'));
    check('toast', 'padding-left', await styleNum(toast, 'paddingLeft'), space(3));
    check('toast', 'padding-right', await styleNum(toast, 'paddingRight'), space(3));
    check('toast', 'gap', await styleNum(toast, 'gap'), space(2));

    await browser.close();
    browser = null;
  } catch (e) {
    if (browser) await browser.close().catch(() => {});
    console.error('measure-spacing failed:', e.message);
    exitCode = 2;
  } finally {
    stopServer(server);
  }

  if (exitCode === 0) {
    const wSel = Math.max(34, ...results.map(r => r.selector.length));
    const wProp = Math.max(28, ...results.map(r => r.property.length));
    console.log(`${'selector'.padEnd(wSel)} | ${'property'.padEnd(wProp)} | ${'computed'.padEnd(10)} | ${'expected'.padEnd(10)} | status`);
    console.log(`${'-'.repeat(wSel)}-+-${'-'.repeat(wProp)}-+-${'-'.repeat(10)}-+-${'-'.repeat(10)}-+-${'-'.repeat(6)}`);
    for (const r of results) {
      const comp = r.computed == null ? 'missing' : fmt(r.computed);
      console.log(`${r.selector.padEnd(wSel)} | ${r.property.padEnd(wProp)} | ${comp.padEnd(10)} | ${fmt(r.expected).padEnd(10)} | ${r.ok ? 'ok' : 'FAIL'}${r.note ? ' (' + r.note + ')' : ''}`);
    }
    const failed = results.filter(r => !r.ok);
    console.log(`\n${results.length - failed.length}/${results.length} checks passed` + (failed.length ? ` — ${failed.length} FAILED` : ''));
    exitCode = failed.length ? 1 : 0;
  }
  process.exit(exitCode);
}

run();
