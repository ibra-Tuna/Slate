# Performance notes

Measured on 2026-12-20 on the owner's Windows machine, motion-pass closeout (Phases 1–5).
Every row names how it was measured; unmeasured rows are listed at the end rather than guessed.
Re-measure after any build that touches the entry chunk, the boot path, chat, or the file tree.

## 1. Bundle (frontend, production build)

`npm run build`, then read `dist/`; gzip from `npm run check:size` (powers of 1024, labelled KB).

| Metric | Value | Method |
|---|---|---|
| Entry JS, gzip | **234.0 KB** (6.0 KB under the 240 KB gate; Phase 1 baseline was 230.7 KB) | `check-size` (index + vendor-react + shared preloaded chunks) |
| All JS, raw | 1,534.0 KB across 78 files | summed `dist/assets/**/*.js` |
| Largest lazy chunk | `vendor-highlight` 277.0 KB raw / 105.5 KB gzip | sorted `dist/assets` |
| Largest app view chunk | `SettingsView` 49.6 KB raw / 16.8 KB gzip (`ModelsView` 22.0 / 8.3) | same listing |
| Largest motion chunks (lazy) | `motionFeatures` (lazy `domMax`) 75.3 KB raw / 24.3 KB gzip; `visual-element` 49.5 KB raw / 19.5 KB gzip | same listing |
| All CSS, raw | 273.4 KB across 22 files | summed `dist/assets/**/*.css` |
| `dist/` total | 2.09 MB (2,142.0 KB) across 113 files | summed `dist/**` |

Phase 1 moved CommandPalette (cmdk), ConfirmDialog, ShortcutsSheet, ImageViewer and Toaster out
of the entry chunk via `lazyPreload` + `Suspense`; all five still prefetch during boot, so opening
them stays synchronous. The motion phases added lazy Motion chunks and kept the entry inside
budget. Entry chunks (gzip): `index` 67.2 KB, `vendor-react` 65.9 KB, `dist-lP` (Radix
popover/focus) 13.9 KB, `AnimatedIcon` 12.0 KB, `uid` (animated icon bodies) 10.4 KB,
`ContextMenu` 6.4 KB, `Combination` 5.4 KB, `ErrorBlock` 4.9 KB, `dist-D62` 4.4 KB, `IconButton`
4.4 KB, plus shared shell chunks. `@number-flow/react` loads lazily through `Odometer` when a
screen renders counters. The entry budget has **6.0 KB** of slack.

The file tree's windowing added 1.2 KB raw (to the lazy `FilesPane` chunk) and nothing to the
entry. Keep new runtime code out of the entry and inside budget.

## 2. Boot (`e2e/boot.spec.ts`, mock dev build)

Numbers come from the in-page `performance.mark` entries (`boot:start`, `boot:shell`,
`boot:ready`), not from a test-side timer. Local run 2026-12-20: Chromium headless at 1440×900
against `npm run dev:mock`, three warm runs plus one reduced-motion run via a throwaway script.

| Path | Measured | Contract |
|---|---|---|
| Warm start | ready − start 189–199 ms (3 runs); marks: start 221–233 ms after navigation, shell +99–103 ms | readiness-driven; `e2e/boot.spec.ts` holds the gate while a readiness route is delayed and asserts Escape does not skip it |
| Reduced motion | ready − start 194 ms; overlay removed with no 150 ms fade | same readiness gate; fade skipped |

The fixed floors/intro were removed with the single-gate boot (`8a47810`); there is no separate
first-run intro. These are Vite dev-server + mock-backend numbers; packaged WebView2 numbers
belong to the release smoke step below.

## 3. Chat

| Metric | Value | Method |
|---|---|---|
| Stream commits | 427 deltas → 104 stream commits over 112 frames (max 2/frame) | `e2e/chat-perf.spec.ts` (`__slateStore` probe, one worker, 2026-12-20) |
| 500-turn scroll | 122 frames in 2009 ms, 0 frames over 50 ms | same spec, `content-visibility` on older turns |
| Store selectors | 100 `useAppStore(` references, 25 `useShallow` references in `src/**/*.tsx` | `git grep`, 2026-12-20; P7-A1 audit found 0 fresh-object selectors without shallow |

A React Profiler capture of a packaged build is still the missing proof for "no transcript
re-render"; the frame counters above bound the visible cost.

## 4. File tree with 2,000 files (`e2e/tree-perf.spec.ts`)

`localStorage['slate.mock.tree'] = 2000` makes the mock return a 2,000-entry root. An empty folder
is not a stress case; this one is.

| Metric | Before windowing | 2026-12-20 run |
|---|---|---|
| Row elements mounted | 2,000 | 47 (window + overscan; gate < 80) |
| Main-thread tasks on open | 93 ms and 251 ms | none over 50 ms (long tasks `[]`) |
| Frame p95 during 20 scroll steps | — | 19 ms (gate < 50 ms) |
| Longest task / open action (CDP trace) | not measured | not re-run this phase; P7 baseline: 6.76 ms longest scroll task, 14.6 ms open task against `build:mock` |

Method: the spec seeds the folder, mounts the pane, observes `longtask` entries and scrolls 20
steps of 400 px, then asserts the mounted window size, `aria-setsize`, `aria-posinset` and a
keyboard `End` jump to the real last row. The CDP trace rows come from the earlier P7 local
`Tracing.start` run (`devtools.timeline`, longest `RunTask`) on `npm run build:mock` + `vite
preview`; they are reproducible but not a CI gate.

`read_directory` still returns one whole folder per call (depth 1), so this is renderer-side
windowing, not backend paging. A `limit/offset` command would remove the last big payload; it is
listed in `docs/UI-CONTRACT.md` §5 and would change `src-tauri`.

## 5. Not measured yet

These need the installed 0.3.0 build and a real model, so they belong to the release smoke step:

- Cold start to first paint (installed app, WebView2).
- First-token latency, local model (`slate-chat`) and Groq free model.
- Idle RSS after one conversation.
- React Profiler capture of a streaming reply in a packaged build.

Record them here once measured; do not copy numbers from a different build.

## 6. Gate snapshot (motion-pass closeout, 2026-12-20)

| Gate | Result | Method |
|---|---|---|
| Typecheck | pass | `npm run typecheck` |
| Unit tests | 48 files / 347 passed | `npm test -- --run` |
| E2E chromium | 99 passed, 13 skipped (gallery gated on `SLATE_GALLERY=1`); 112 total incl. 4 perf | `npx playwright test --project=chromium` |
| Spacing harness | 62/62 checks | `node scripts/measure-spacing.mjs` |
| Token lint | ok (57 CSS files, 12 themes) | `npm run check:tokens` |
| Icon gate | ok (137 static + 117 animated/pixel = 254) | `npm run check:icons` |
| Build + size | pass; entry JS gzip 234.0 KB / 240 KB | `npm run build && npm run check:size` |
| 12-theme sweep | 12/12 themes pass (boot/switch, monogram canvas palette `--ink-rgb`/`--muted-rgb`, surface tokens, contrast, no console errors) | throwaway Chromium script, artifacts in `test-results/theme-pass` (git-ignored) |
| WebKit | not run locally; CI job present but non-blocking | `playwright install --list` (binary not installed here); `.github/workflows/ci.yml` has a non-blocking `webkit` job (`continue-on-error: true`) running layout/motion/composer/chat specs with `--project=webkit --no-deps`; make it blocking once verified green in CI |
