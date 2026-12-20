# Slate UI revamp — Phase 0 audit

Status: **Phases 0–8 implemented on `ui/revamp`, merged to `main` (`66f0682`) and shipping as `v0.3.0`; the hardware acceptance pass is pending.**
Baseline commit: `6b027eb` (main, v0.2.0 release). Work branch: `ui/revamp`.
Audit date: 2026-12-13, owner's Windows machine.

> **Superseded by the motion pass (2026-12-20).** The figures in this file (200 KB gate /
> 199.9 KB entry JS, 286 unit tests, 96 chromium e2e, 0.1-era gallery) are the historical
> `ui/revamp` baseline and are left as written for the record. Current budgets, measurements
> and test counts live in [`docs/PERF.md`](PERF.md) and [`docs/PLAN.md`](PLAN.md) (240 KB gate,
> 234.0 KB entry, 48 unit test files / 347 tests, gallery regenerated 2026-12-20).

This document is the contract for the revamp: what is broken, how it is proven, and the
order of repair. Every defect row names a file and line, not a feeling. Every task has an
acceptance test and an evidence column. Unmeasured numbers are labelled, never guessed.

## 0. Measured baseline

| Fact | Value | How |
|---|---|---|
| Entry JS, gzip | 199.9 KB | `npm run check:size` (gate 200 KB) after Phase 4 |
| CSS modules | 38 | `src/**/*.module.css` count |
| Static sprite symbols | 137 | `index.html` `<symbol>` count |
| Animated/pixel glyphs | 117 | `npm run check:icons` |
| Settings sections | 9 | `SETTINGS_SECTIONS` in `src/components/settings/registry.ts` |
| Persisted setting keys | 40 | `src/store/defaults.ts` (16 top, 7 appearance, 12 ui, 5 voice); every one owned by the settings registry |
| Documentation screenshots | 17 | `docs/screenshots/*.png` (0.1-era, kept as the before record) |
| Review captures | 83 images | e2e `shotPath()`: 5 widths × dark/light, `test-results/shots` |
| e2e specs | 20 | `e2e/*.spec.ts` |
| Unit tests | 286 | `npm run test -- --run` |
| Accessibility gate | 2 tones, 0 violations | `e2e/a11y.spec.ts` (axe, WCAG A/AA) |
| Boot sequence | static shell + milestone loader | `index.html`, `src/boot/boot.ts` (Phase 1) |
| Boot floors | warm 600 ms, cold intro 1.5 s, reduced 350 ms, cap 3 s | `BOOT` in `src/boot/boot.ts` |
| Boot readiness marks | `boot:start`, `boot:shell`, `boot:ready` | `performance.getEntriesByName` in `e2e/boot.spec.ts` |
| Boot, dev cold load (chromium, 1 run) | start 2578 ms, shell +138 ms, ready +1517 ms | `performance.mark` after `page.goto` |
| Boot, dev warm (chromium, 1 run) | start 141 ms, shell +99 ms, ready +617 ms | same, with `slate.boot.intro` already set |

Local e2e evidence: the chromium suite is **96 passed** (`npx playwright test --project=chromium`)
on 2026-12-13. The stream batch (427 deltas → 112–115 commits over 112–115 frames) and the
500-turn scroll (121–122 frames / 2.0 s, 0 frames over 50 ms) are measured by
`e2e/chat-perf.spec.ts` in a dev build; that spec runs in its own `perf` project with one worker
so six parallel files cannot starve the frame counter, and `--project=chromium` still runs it
first. `e2e/panels.spec.ts` measures which pane chunks load and when; `e2e/settings.spec.ts`
measures the gated rows, their disabled controls and search navigation at 1440 and 380 px.
Still unmeasured: time-to-interactive in a packaged build, panel open cost, stream commit rate
with a live model, file-tree expand, idle RSS. They are recorded as **unmeasured**, not passing.

## 1. Screen and overlay inventory

Screens are reachable from the rail and title bar; overlays from commands and context menus.
"States" lists which designed states exist today, from code.

| Surface | Entry | States today | Known gap |
|---|---|---|---|
| Boot overlay | every launch | static first paint, milestone bar, cold intro, reduced/static, error + Escape | visual matrix not captured (P0-A1) |
| Chat | default view | empty, streaming, stopped, error banner, tool approval, queued | no virtualization/content-visibility (D-13) |
| Threads drawer | rail · Threads | empty, list, search | — |
| History drawer | rail · History | empty, list, search | — |
| Files drawer | rail · Files | tree, empty | tree not paged (D-16) |
| Inspector · Review | rail · Review | per-file diff, session diff, empty | hunk state untested at 1024 |
| Inspector · Files | tab | file previewer, empty | — |
| Inspector · Terminal | tab | **permanent empty state** "No dev server running" | label collides with bottom terminal; promises a server that does not exist (D-08) |
| Inspector · Session | tab | session facts | — |
| Bottom terminal | rail/terminal toggle | open/closed, running PTY | empty/error states need a pass |
| Settings | rail · Settings | 9 sections, 40 keys | no search; 4 dead/no-op controls (D-06, D-07, D-09, D-10) |
| Model manager | Settings → Models | list, pull, delete, verify | — |
| Command palette | Mod+K | results, empty | — |
| Shortcuts sheet | ? | static list | — |
| Dialogs (danger/confirm) | destructive actions | default, danger | — |
| Menus / popovers / tooltips | right-click, title bar | open/closed | tooltip clipping unverified |
| Image viewer | attachment click | open, error | — |
| Voice stage | none | none | no pipeline; settings persist a style nothing reads (D-07) |

Screenshot capture is automated: `e2e/shots.ts` writes to `test-results/shots` (git-ignored,
override with `SLATE_SHOTS_DIR`), and the surface specs render the agent, files, history, preview
and telemetry screens at 1920×1080, 1440×900, 1280×800, 1024×700 and 760×800 in dark and light —
83 images from a full pass, with the functional assertions running at every size. `docs/screenshots`
keeps the 17 0.1-era PNGs as the before record; re-shooting that gallery at 1600×900 is the
remaining manual pass (P0-A1). Pixel-diff baselines are deliberately not a gate: text raster
differs across machines, and the value here is review coverage plus the assertions beside it.

## 2. Defect register

Severity: **S1** blocks the revamp's premise, **S2** user-visible wrongness, **S3** polish.

| ID | Sev | Defect | Evidence | Task |
|---|---|---|---|---|
| D-01 | S1 | ~~Boot is a fixed 4200 ms film, not a loader~~ **fixed P1** — milestones, floor and cap in `BOOT` | `src/boot/boot.ts` | P1-A2 |
| D-02 | S1 | ~~Splash mounts only after `bootstrap()` resolves, so it decorates an already-live shell, then covers it for 4.2 s~~ **fixed P1** — static HTML overlay, removed at `boot:ready` | `index.html`, `src/main.tsx` | P1-A2 |
| D-03 | S1 | ~~The code claims a "≤600 ms boot splash" while the splash is 4.2 s~~ **fixed P1** — warm floor is now 600 ms | `src/boot/boot.ts` | P1-A1 |
| D-04 | S1 | ~~No critical CSS or static shell in `index.html`~~ **fixed P1** — inline critical paint + static wordmark | `index.html` | P1-A1 |
| D-05 | S2 | ~~Reduced motion still waits 500 ms + 480 ms fade~~ **fixed P1** — reduced path clears at 350 ms, no canvas | `src/boot/boot.ts` | P1-A4 |
| D-06 | S2 | ~~Settings says the model folder is read by `scripts/import-local-models.ps1`; the script reads `$env:SLATE_MODEL_ROOT` or a Documents default, never `settings.modelRoot`~~ **fixed P5** — the hint now says the model manager reads it, and that the script takes `-ModelRoot` / `SLATE_MODEL_ROOT` | `registry.ts` (`general.modelRoot`), `settings.spec.ts` | P5-A2 |
| D-07 | S2 | ~~Voice visualizer Segmented persists `settings.voice.style`; no component reads it (0 readers)~~ **fixed P5** — the row is gated by the `voice` capability with its reason, and its control is natively disabled | `registry.ts` (`voice.visualizer`), `registry.test.ts` | P5-A2 |
| D-08 | S2 | ~~Inspector tab "Terminal" shows a permanent "No dev server running" empty state; the real terminal is a different panel, so the label lies twice~~ **fixed P4** — the tab is "Run" and a gated pane names the missing command | `RightDrawer.tsx` PANES + `GatedPane`, `src/lib/capabilities.ts` | P4-A1 |
| D-09 | S2 | ~~Interface → "Show hints" writes `ui.showHints` and `data-hints`, but no CSS or code consumes `[data-hints]`~~ **corrected P5** — `Tooltip.module.css` does consume it (`.keys` is hidden when off), so the control stays live; its copy now names only tooltip shortcut hints | `Tooltip.module.css:20`, `registry.ts` (`interface.hints`) | P5-A2 |
| D-10 | S2 | ~~Interface → "On startup" is disabled with a hint promising workspace restore; no restore path reads `ui.startup`~~ **fixed P5** — the row is gated with "Workspace restore is not in this build" and a disabled fieldset | `registry.ts` (`interface.startup`), `settings.spec.ts` | P5-A2 |
| D-11 | S2 | ~~No `performance.mark` for boot~~ **fixed P1** — `boot:start`, `boot:shell`, `boot:ready` + measure | `src/boot/boot.ts`, `e2e/boot.spec.ts` | P1-A3 |
| D-12 | S2 | ~~Boot canvas has no pause when `document.hidden`~~ **fixed P6** — the intro skipped drawing while hidden (P1) and every CSS animation now pauses through `html[data-anim-paused]`, written by `usePreloadGate` | `src/App.tsx`, `src/design/motion.css`, `App.test.tsx`, `e2e/motion.spec.ts` | P6-A1 |
| D-13 | S2 | Transcript has no `content-visibility` or virtualization; 500-message scroll is untested and unbounded | grep `content-visibility` 0, `virtual` 0 | P3-A3 |
| D-14 | S2 | ~~80 of 137 sprite symbols are not referenced by any literal name~~ **triaged P6** — 69 are referenced, 38 name a rest pose, 57 are vendored/reserved (§4). The sprite is generated from `icons/manifest.upstream.json`; `check:icons` requires every manifest id in the sprite and in `ICON_NAMES`, so trimming ids is a generator change, not a hand edit | `scripts/icons-matrix.test.ts`, §4 | P6-A2 |
| D-15 | S3 | ~~Only 3 `useShallow` uses in the UI; the rest are per-key selectors or object selectors~~ **audited P7** — 97 `useAppStore` calls, 14 `useShallow`, and no selector literal returns a fresh object without shallow; the rest read primitives, actions or references held in state. A packaged-build profiler capture is still on the manual list | `docs/PERF.md` §3 | P7-A1 |
| D-16 | S3 | ~~`read_directory` returns the whole tree in one payload; no paging~~ **mitigated P7 (renderer)** — a 2,000-file folder now mounts 46 rows and scrolls with no long task; `read_directory` still returns one folder per call (depth 1), so a `limit/offset` contract remains an ask in UI-CONTRACT §5 | `FileTree.tsx`, `e2e/tree-perf.spec.ts` | P7-A2 |
| D-17 | S3 | ~~Settings has no search field; the brief's "search finds rows" has nothing to use~~ **fixed P5** — search covers every registry row across sections, and picking a hit clears the query, switches section and focuses the row | `SettingsView.tsx`, `searchSettingRows`, `settings.spec.ts` | P5-A3 |
| D-18 | S3 | ~~`Run` (inspector) and `Terminal` (bottom) both exist as names; one is a placeholder~~ **fixed P4** — the inspector says "Run" and is gated; "Terminal" belongs to the bottom panel only | `RightDrawer.tsx`, `Shell.module.css:162` | P4-A1 |
| D-19 | S3 | Boot copy is 4.2 s of animation with no words; a user cannot tell loading from stuck | `BootSplash.tsx:92-99` | P1-A1 |
| D-20 | S3 | Empty-state and rail affordances rely on hover in some rows; hover-only affordances are untested | audit pending P0-A1 shots | P6-A1 |

Verified-correct (do not "fix"):
- Layout tokens already match §5.1: `--rail-w 52`, `--drawer-w clamp(272,21vw,320)`, `--insp-w clamp(344,26vw,396)`, `--read-w 780`, `--title-h 44`, `--term-bar-h 36` (`tokens.css`).
- Panel open uses translate/opacity, never width animation; overlay uses transform (`Shell.module.css:57-78`).
- `role="log"`, `aria-live="off"` on the transcript plus a polite status line already exist (`MessageList.tsx:70,78`).
- Streaming already commits once per frame (`chatController.ts:131`).
- All 12 themes pass `check:tokens`; neutral themes are token-level monochrome.

## 3. Settings inventory (control → key → effect)

Legend: **backed** = persists and visibly changes the app after restart; **partial** = wired
but effect is indirect; **dead** = persists and changes nothing.

| Section | Control | Key | Command | Effect after restart | Verdict |
|---|---|---|---|---|---|
| General | Default model | `defaultModel` | `updateSettings` | composer default | backed |
| General | Ollama address | `ollamaBaseUrl` | `updateSettings` | all Ollama calls | backed |
| General | Allow remote | `allowRemoteOllama` | `updateSettings` | egress rule | backed |
| General | Model folder | `modelRoot` | `updateSettings` | manifest verify only; hint fixed P5 to name the manager and the script's own root | **partial, hint truthful (D-06)** |
| General | Context size | `contextLength` | `updateSettings` | chat request | backed |
| General | Keep loaded | `keepAlive` | `updateSettings` | chat request | backed |
| Models | Installed / manager | — | `listModels` | view | backed |
| Cloud | Providers + keys | cloud slice + keychain | `secret_*`, `providerModels` | composer list, chat | backed |
| Appearance | Theme / follow / size / density / motion / align / mono | `appearance.*` | `setAppearance` | `<html>` attributes | backed |
| Agent | 3 approvals, allowlist, outside, steps | `autoApprove*`, `shellAllowlist`, `allowOutsideWorkspace`, `maxToolSteps` | `updateSettings` | `agentRun` gating | backed |
| Interface | Send key | `ui.sendKey` | `updateSettings` | composer Enter/Mod+Enter | backed |
| Interface | On startup | `ui.startup` | `updateSettings` | none | **dead, gated with reason (D-10)** |
| Interface | Confirm destructive | `ui.confirmDestructive` | `updateSettings` | dialog vs undo | backed |
| Interface | Show hints | `ui.showHints` | `updateSettings` | `data-hints` hides tooltip shortcut keys (`Tooltip.module.css`) | backed (copy narrowed P5) |
| Interface | Language | `ui.language` | `updateSettings` | `<html lang>` | backed |
| Profiles | create/switch/delete | localStorage profiles | — | appearance + default model | backed |
| Voice | Visualizer | `voice.style` | `updateSettings` | none | **dead, gated with reason (D-07)** |
| Voice | Start minimized | `voice.startMinimized` | `updateSettings` | none | **dead, gated with reason** |
| About | read-only | — | — | — | fine |

Key-level gaps: `settings.thinkingSetting` is read when a turn starts but no control writes it
(`NON_ROW_KEYS` in the registry). `settings.enabledSkills` and `settings.shortcuts` persist but
have no UI. `ui.leftPane`, widths, `terminalOpen/Height` are backed by the layout slice and are
listed in `NON_ROW_KEYS` with that reason, so the registry test keeps the accounting honest.

## 4. Icon inventory

`node` audit over the `index.html` sprite plus literal references in `src/**/*.{ts,tsx,css}`
(the icon module itself and `src/dev` excluded):

- **137** sprite symbols.
- **69** referenced by a literal name (`<Icon name>`, `icon=`, `{ icon: }`, `<use href="#i-…">`).
- **38** animated icons name a static rest pose through `replaces`; 27 of those are also
  referenced literally, so the union is 80 symbols.
- **57** are neither referenced nor a rest pose: `archive bot bug calendar captions-off chevron-up
  eye-off file-plus flag gauge git-commit git-merge git-pull-request globe hand hash headphones
  help home inbox info key keyboard layout log-out mic-off minus monitor-off moon more
  more-vertical package panel-bottom pause phone phone-off redo rotate scissors send server share
  sort square stop-circle sun type unlock users video video-off volume-1 volume-off wand wifi-off
  window-maximize window-restore`.

Those 57 are the vendored set, not dead code: `icons/src` + `icons/manifest.upstream.json` generate
the sprite through `scripts/build-icons.mjs`, `npm run check:icons` asserts every manifest id exists
in both the sprite and the generated `ICON_NAMES` union, and the animated set may compose a rest
glyph by name. Deleting ids by hand would fail that gate, so the set is kept and the app's own
contract is what `scripts/icons-matrix.test.ts` enforces instead: every literal name resolves,
every `replaces` target exists, and both sets stay populated.

Actions that were text-only and now carry their obvious glyph: `Use default path` (refresh),
`Create` (plus), `Switch` (arrow-right). Every icon-only `<button>` carries an `aria-label`; the
ones whose meaning is not self-evident also get a `title` (send/stop, regenerate, reply rating,
remove attachment, cancel queued message). `IconButton` cannot be used without a `label` and
renders the shared tooltip.

## 5. Motion inventory

Audit over the 46 shipped CSS files (generated icon CSS excluded):

| Metric | Count | Note |
|---|---|---|
| `transition:` declarations | 45 | every one reads `--dur-*` + `--ease-*` |
| `animation:` declarations | 33 | |
| `@keyframes` | 24 | generated pixel glyph keyframes live in `animated.css` |
| literal durations/easings outside `motion.css` | 0 | `scripts/motion-lint.test.ts` fails the build if one returns |
| infinite loops without a loop token | 0 | `--dur-loop`, `--dur-shimmer`, `--dur-skeleton` |
| `prefers-reduced-motion` blocks | 4 | `motion.css` + FileTree + ModelsView + FilePreviewer |
| `document.hidden` pauses | 2 | boot canvas (P1) and every CSS animation via `html[data-anim-paused]` (P6) |
| Width/height animations | 0 | compliant with MOTION-3 |

The vocabulary added in P6: `--dur-loop` (1.15 s), `--dur-shimmer` (1.6 s), `--dur-skeleton`
(1.2 s), `--dur-stagger` (14 ms), `--ease-step` (blink/caret) and `--ease-linear` (constant-travel
indeterminate bars). Hidden windows freeze with `animation-play-state: paused !important` — the
second and last `!important` rule in `motion.css`; `prefers-reduced-motion` still ends every loop in
one 1 ms pass at its base pose.

## 6. Contract gaps → `docs/UI-CONTRACT.md`

- Paged directory listing (today one `read_directory` payload; D-16).
- Dev-server capability for the inspector Run tab: absent, so the tab must be gated (D-08).
- Boot readiness: frontend-only; no backend command needed, but `load_workspace` and
  `health_check` timeouts must be owned by the UI.
- Voice pipeline: absent; gate the section behind `capabilities.voice`.
- Skills/MCP enablement: settings key exists, no command surface; gate behind
  `capabilities.skills`.

## 7. Task plan

Each row: task, acceptance, evidence. IDs match the brief's phase numbering.

### Phase 0 — audit (this document)
| Task | Acceptance | Evidence |
|---|---|---|
| P0-A1 | Capture every screen at 1024×700, 1280×800, 1440×900, 1920×1080, 760 px + 200 % zoom; append shot list to §1 | `docs/audit/*.png` + a table row per shot |
| P0-A2 | `docs/UI-CONTRACT.md` written; every capability flag names its command/event or "none yet" | file review |

### Phase 1 — boot — **implemented (`ui/revamp`)**
| Task | Acceptance | Evidence |
|---|---|---|
| P1-A1 | Static boot shell + critical CSS in `index.html`; first paint shows the mark without JS | `index.html` `<style>` + `#slate-boot` (wordmark, bar, status, error link); screenshot pending P0-A1 |
| P1-A2 | Splash waits on milestones, weighted; each has timeout; failures degrade to a banner; shell usable ≤3 s with daemon down | `src/boot/boot.ts`: weights, per-milestone timeouts, 3 s cap; daemon is non-gating, `refreshModels` sets `health='down'` → `SetupNotice` banner |
| P1-A3 | `boot:start`, `boot:shell`, `boot:ready` marks; warm ≤1.2 s | `src/boot/boot.ts` marks + `e2e/boot.spec.ts` (local run blocked: no Playwright browser; CI e2e job lands in P8) |
| P1-A4 | Intro only on first run/version change or toggle; compact warm loader; non-blocking once shell ready; reduced ≤500 ms | `INTRO_REVISION` in `localStorage`; warm keeps static SVG; reduced floor 350 ms; Escape skips; `e2e/boot.spec.ts` |

### Phase 2 - shell - **implemented (`ui/revamp`)**
| Task | Acceptance | Evidence |
|---|---|---|
| P2-A1 | Splitters: pointer capture, rAF, double-click/Enter reset, arrows 16 px, widths persist | `src/primitives/Splitter.tsx`: one update per rAF, commit-on-release, `lostpointercapture` ends the drag, `html[data-resizing]` locks cursor/selection. Persistence: `setDrawerWidth(v, false)` while dragging, persisted on commit. `e2e/shell.spec.ts` drags drawer/inspector/terminal; unit tests cover the frame throttle, clamp and commit |
| P2-A2 | No reflow while streaming during panel open/close; zero horizontal overflow at 1024 | `dockedMinWidth`/`dockedFitsBoth` (`layout.ts`) add the real chrome (rail 52 + shell padding 8 + four 8px gaps + 420 centre) = 1128px with default panels. `toggleInspector`/`toggleDrawer` collapse the other panel with a toast at 1120, both stay open at 1140, and a narrowing resize drops the drawer. `no-overflow` passes at 1440/1024/760/600/380; `shell.spec.ts` repeats it mid-stream with the inspector opening. Full-width trace measurement stays P7-A1 |
| P2-A3 | Persisted widths survive a restart | `hydrateLayout()` now runs after `hydrateSettings()` (`bootstrap.ts`); unit test asserts settings → live widths. Boot takes `ui.terminalHeight` (260) as the one terminal default (`DEFAULT_TERMINAL_H`) |

### Phase 3 - chat - **implemented (`ui/revamp`)**
| Task | Acceptance | Evidence |
|---|---|---|
| P3-A1 | ≤1 commit/frame under stream; profiler shows no full transcript re-render | `streamController` batches channel chunks into one rAF commit (`src/chat/streamController.ts`); `chatController.test.ts` asserts 300 deltas → 1 commit. Against the real mock channel, `e2e/chat-perf.spec.ts` measured **427 deltas → 115 commits over 115 frames** (`__slateStore` probe). A React Profiler capture in a packaged build is still unmeasured |
| P3-A2 | `role=log` + status announcements for responding/stopped/approval | One polite region owns announcements (`[data-testid=chat-status]`): "Slate is replying", "Reply complete", "Reply stopped", "N approvals waiting". The transcript is `role=log aria-live=off aria-busy`; the activity tray became a labelled `group` (it was a second polite status). Covered by the `chat.test.tsx` stop case and `e2e/chat-perf.spec.ts` + `e2e/agent.spec.ts` |
| P3-A3 | 500-message scroll stays 60 fps; content-visibility except last two | `MessageItem` gets `live` for the last two turns; `.msg[data-live]` opts out of `content-visibility`/`contain-intrinsic-size` so a growing reply and the follow-scroll keep real geometry. `e2e/chat-perf.spec.ts` seeds 500 turns through store actions: **120 frames in 2013 ms, 0 frames over 50 ms** (floor 50 fps to absorb six parallel workers), first item `content-visibility:auto`, last `visible` |

### Phase 4 - panels - **implemented (`ui/revamp`)**
| Task | Acceptance | Evidence |
|---|---|---|
| P4-A1 | Run tab gated honestly or removed; terminal naming distinct; every pane has loading/empty/error/partial | `src/lib/capabilities.ts` (flags default false with a reason; `devServer` gates the inspector). The inspector tab is **Run**, renders `GatedPane` ("Not available yet" + "No dev-server or preview proxy in this build") instead of the invented "No dev server running". Review has loading/error/Retry and a stale-data note (`SessionChanges.tsx`); Files keeps skeleton/empty/binary/truncated; Session keeps empty/partial/error; the bottom terminal names itself TERMINAL and shows a failed PTY as an alert + Retry (`BottomTerminal.tsx`). RTL: `RightDrawer.test.tsx`, `BottomTerminal.test.tsx`; e2e: `panels.spec.ts` |
| P4-A2 | Pane state survives tab switches; lazy chunks per pane | A pane mounts on first open and then stays in `<Activity>`; unopened panes render nothing. `SessionPane` is now a lazy chunk (its `SpillRows` split into `SpillRows.tsx` so the runtime chip does not pull it into the entry). `panels.spec.ts` records dev-server module requests: none before the inspector opens, `SessionChanges` only on Review, `PreviewPane` on Files, `SessionPane` on Session; leaving Session keeps its DOM and text. Entry JS stayed under the gate: 199.9 KB gzip |

### Phase 5 - settings - **implemented (`ui/revamp`)**
| Task | Acceptance | Evidence |
|---|---|---|
| P5-A1 | Registry drives rows; round-trip test per key | `src/components/settings/registry.ts` holds 36 row specs (label, hint, keys, gate, search keywords). Every static `SettingRow` takes a `setting` id, so copy and availability cannot drift; `registry.test.ts` proves all 40 persisted leaves are owned exactly once (or have a `NON_ROW_KEYS` reason) and runs one write → debounced persist → fresh-store hydrate → read test per key. `SettingsView.test.tsx` renders every registry row and checks its label and hint |
| P5-A2 | Dead controls gated with tone-warn chip + reason; modelRoot hint truthful | Gated rows: `interface.startup`, `voice.mode`, `voice.visualizer`, `voice.startMinimized`. A gated row renders the "Not available yet" warn chip (lock icon) plus the capability/literal reason and wraps its control in a disabled `<fieldset>`, so every descendant is natively disabled and out of the tab order. `general.modelRoot` now names the model manager as the reader and the script's `-ModelRoot` / `SLATE_MODEL_ROOT`. `showHints` stays live because `Tooltip.module.css` consumes `data-hints`; its copy was narrowed to tooltip shortcut hints. RTL + `e2e/settings.spec.ts` |
| P5-A3 | Settings search finds rows | A pill search field in the header filters `searchSettingRows` across every section and groups hits by section; picking one clears the query, switches section and focuses the row (`rowDomId`). Empty query shows no results; a miss is a `role=status` sentence. Unit + `e2e/settings.spec.ts`, including the 380 px layout where search takes its own row |

### Phase 6 - motion and icons - **implemented (`ui/revamp`)**
| Task | Acceptance | Evidence |
|---|---|---|
| P6-A1 | One vocabulary; pause on `document.hidden`; reduced rest pose | Every duration/easing outside `motion.css` is a token (§5): 45 transitions, 33 animations, 24 keyframes, **0 literal timings or raw easings**, enforced by `scripts/motion-lint.test.ts`. New loop/stagger tokens (`--dur-loop`, `--dur-shimmer`, `--dur-skeleton`, `--dur-stagger`) and `--ease-step`/`--ease-linear` replaced the last raw values in Brand, Message, Markdown, FilePreviewer and ModelsView. Hidden windows set `html[data-anim-paused]` from `usePreloadGate` and stop every animation (`motion.css`), covered by the `App.test.tsx` D-12 case and `e2e/motion.spec.ts` (computed `animation-play-state` paused/running, and `animation-name: none` plus a 1 ms single pass under reduced motion) |
| P6-A2 | Icon matrix complete; unused ids triaged; icon-only buttons have aria-label + tooltip | `scripts/icons-matrix.test.ts`: every literal icon reference resolves to a static or animated name, every `replaces` rest pose exists, both sets stay populated. Audit in §4: 137 sprite symbols, 69 referenced, 38 rest poses, 57 vendored/reserved with the generator contract explained; `npm run check:icons` ok (137 static, 117 animated/pixel). `Use default path`, `Create` and `Switch` gained their glyphs; icon-only buttons carry `aria-label` plus a `title` where the glyph alone is ambiguous |

### Phase 7 - performance - **implemented (`ui/revamp`)**
| Task | Acceptance | Evidence |
|---|---|---|
| P7-A1 | Selector/compiler audit; marks + Playwright trace; actuals in `docs/PERF.md` | Selector audit: 97 `useAppStore` calls, 14 `useShallow`, **0 fresh-object selectors without shallow** (§PERF 3). Boot marks from `e2e/boot.spec.ts`: warm 617 ms, reduced 367 ms, full 1517 ms. Chat: 427 deltas → 105 stream commits over 111 frames, 500 turns in 122 frames with no frame over 50 ms. The file tree was traced through CDP (`RunTask`, 6.76 ms max) as well as asserted by long-task and frame p95. All numbers and methods in `docs/PERF.md`; a packaged-build Profiler capture stays on the manual list |
| P7-A2 | Paged file tree; no >8 ms main-thread action | `FileTree` is windowed: fixed row stride (`ROW_H` 26 px, `PAD` 8 px), `OVERSCAN` 8, the focused row is pinned so it never unmounts, and `aria-posinset`/`aria-setsize` keep logical positions for assistive tech. A 2,000-file folder went from **93 ms + 251 ms long tasks and 2,000 row nodes** to 46 mounted rows, no long task, p95 frame 17 ms, and a 6.76 ms longest main-thread task across 20 scroll steps; `End` reaches the real last row. `e2e/tree-perf.spec.ts` runs in the single-worker `perf` project. Backend paging (`limit/offset`) stays a contract ask, not a behaviour change here |

### Phase 8 - QA and docs - **implemented (`ui/revamp`)**
| Task | Acceptance | Evidence |
|---|---|---|
| P8-A1 | Visual snapshots 17 screens x dark/light x 4 sizes; axe narrow matrix in CI | **Axe:** `e2e/a11y.spec.ts` boots with reduced motion, waits for fonts and two frames, then scans the shell in dark and light with `wcag2a/2aa/21aa/22aa` — **2 tests, 0 violations**; no rule is disabled and `KNOWN_EXCLUSIONS` is empty (a future exclusion must carry its reason). The CI `a11y` job installs chromium and runs only that spec (`--no-deps`, so it does not also pay for the perf project). Fixed on the way: the tab strip carried a Close button beside each tab, which axe flagged as `aria-required-children`; it is now a pointer-only span, with Delete/context menu as the keyboard path (A11Y-9). **Captures:** six surface specs write 83 images at 5 widths x 2 tones into `test-results/shots` (`SLATE_SHOTS_DIR` overrides), and all 96 chromium tests pass at those sizes. The 17-screen gallery re-shoot at 1600x900 and the 200% zoom pass remain manual (P0-A1); `docs/screenshots` is the before record |
| P8-A2 | `docs/PLAN.md`, `docs/PERF.md`, this file and `UI-CONTRACT.md` current | `docs/PLAN.md` refreshed for 0.2.0/revamp, `docs/PERF.md` carries measured bundle, boot, chat, selector and tree numbers with methods, this file closes P8, and `UI-CONTRACT.md` §12 records the a11y gate and capture contract. Hardware-only rows stay listed as unmeasured |

## 8. Definition of done for this revamp

The brief's definition of done is the gate. This audit adds one rule: a phase is not
"complete" until its row in §7 has evidence attached in the PR or this document.
