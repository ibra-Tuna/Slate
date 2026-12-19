# Performance notes

Measured on 2026-12-20 on the owner's Windows machine, Phase 1 baseline (overlays lazy-loaded).
Every row names how it was measured; unmeasured rows are listed at the end rather than guessed.
Re-measure after any build that touches the entry chunk, the boot path, chat, or the file tree.

## 1. Bundle (frontend, production build)

`npm run build`, then read `dist/`; gzip from `npm run check:size`.

| Metric | Value | Method |
|---|---|---|
| Entry JS, gzip | 230.7 KB (9.3 KB under the 240 KB gate; was 239.9 KB before Phase 1) | `check-size` (index + vendor-react + uid) |
| All JS, raw | 1,519.8 KB across 75 files | summed `dist/assets/**/*.js` |
| Largest lazy chunk | `vendor-highlight` 277 KB raw / 105.5 KB gzip | sorted `dist/assets` |
| Largest app chunk | `SettingsView` 50.4 KB raw / 17.1 KB gzip | same listing |
| All CSS, raw | 262.7 KB across 21 files | summed `dist/assets/**/*.css` |
| `dist/` total | 2.07 MB across 110 files | summed `dist/**` |

Phase 1 moved CommandPalette (cmdk), ConfirmDialog, ShortcutsSheet, ImageViewer and Toaster
out of the entry chunk via `lazyPreload` + `Suspense`; all five still prefetch during boot, so
opening them stays synchronous. Entry chunks (gzip): `vendor-react` 65.9 KB, `index` 64.4 KB,
`dist-lP` (Radix popover/focus) 13.9 KB, `AnimatedIcon` 12.0 KB, `uid` (animated icon bodies)
10.4 KB, `ContextMenu` 6.4 KB, `Combination` 5.4 KB, `ErrorBlock` 4.9 KB, `dist-D62` 4.4 KB,
`IconButton` 4.4 KB, plus shared shell chunks. The entry budget now has 9.3 KB of slack.

The file tree's windowing added 1.2 KB raw (3.3 KB → lazy `FilesPane` chunk) and nothing to the
entry. Phase 8 should keep new runtime code out of the entry and inside budget.

## 2. Boot (`e2e/boot.spec.ts`, mock dev build)

Numbers come from the in-page `performance.mark` entries (`boot:start`, `boot:shell`,
`boot:ready`), not from a test-side timer.

| Path | Measured | Contract |
|---|---|---|
| Warm start | 617 ms | ≥600 ms floor, ≤1500 ms |
| Reduced motion | 367 ms | ≤500 ms |
| First run (full intro) | 1517 ms | ≥1500 ms floor, ≤3000 ms cap |

Warm marks: start 2934, shell 3138, ready 3551 ms after navigation. This is the Vite dev server
plus the mock backend; the packaged WebView2 numbers belong to the release smoke step below.

## 3. Chat

| Metric | Value | Method |
|---|---|---|
| Stream commits | 427 deltas → 105 stream commits over 111 frames (max 2/frame) | `e2e/chat-perf.spec.ts` (`__slateStore` probe, one worker) |
| 500-turn scroll | 122 frames in 2017 ms, 0 frames over 50 ms | same spec, `content-visibility` on older turns |
| Store selectors | 97 `useAppStore` calls; 14 `useShallow`; 0 fresh-object selectors without shallow | `src/**/*.tsx` scan (P7-A1) |

The selector audit found no object selector that rebuilds on every store tick: multi-key reads use
`useShallow` (shell, drawers, tabs, terminal), the rest return primitives, actions, or references
held in state. A React Profiler capture of a packaged build is still the missing proof for
"no transcript re-render"; the frame counters above bound the visible cost.

## 4. File tree with 2,000 files (`e2e/tree-perf.spec.ts`)

`localStorage['slate.mock.tree'] = 2000` makes the mock return a 2,000-entry root. An empty folder
is not a stress case; this one is.

| Metric | Before windowing | After windowing |
|---|---|---|
| Row elements mounted | 2,000 | 46 (window + overscan) |
| Main-thread tasks on open | 93 ms and 251 ms | none over 50 ms |
| Longest main-thread task while scrolling 20 steps | not measured separately | 6.76 ms (CDP `RunTask` trace, production mock build) |
| Frame p95 during 20 scroll steps | — | 17 ms (60 Hz vsync is 16.7 ms) |
| Open action (lazy chunk + first paint) | — | one 14.6 ms task, including the `FilesPane` chunk |

Method: the spec seeds the folder, mounts the pane and asserts the window size, `aria-setsize`,
`aria-posinset` and a keyboard `End` jump to the real last row. The trace numbers come from a
local CDP run (`Tracing.start`, `devtools.timeline`, longest `RunTask` on the renderer main
thread) against `npm run build:mock` served by `vite preview`; they are reproducible but not a CI
gate, because trace parsing is slower and noisier than the long-task assertion.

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
