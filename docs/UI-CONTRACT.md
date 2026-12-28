# UI ↔ core contract

Status: **implemented through Phase 8 on `ui/revamp` (final review pending); motion pass + stabilization closeout 2026-12-21.** Source of truth for what the window may
assume. If a capability is not in this file, the UI must not pretend it exists.

Rules:
1. The UI renders five resource states and nothing else: `idle`, `loading`, `ready`,
   `partial`, `error` (plus `offline`, a degradation of `ready`).
2. Every control maps to a key in `settings` and an effect that survives restart, or it is
   gated by a capability flag with a written reason.
3. Errors are typed, not string-matched. The window shows the message; it may branch on `kind`.
4. Optimistic UI is allowed only where this file says so, with a rollback path.
5. No command returns a secret. `secret_status` returns `{ stored, hint }` only.

## 1. Resource state

```ts
type Resource<T> =
  | { state: 'idle' }
  | { state: 'loading'; since: number; slow?: boolean }   // slow after 1.5 s
  | { state: 'ready'; data: T; stale?: boolean }
  | { state: 'partial'; data: T; missing: string[] }      // some pages failed
  | { state: 'error'; kind: AppErrorKind; message: string; retry?: () => void };
```

Rules:
- No skeleton placeholders: launch loads local models, capabilities, telemetry and panel data
  before the boot gate clears, and mounted views render real content or honest empty/error states.
- `slow` adds "Still working…" plus a cancel affordance; it is not a second spinner.
- `partial` is for paged resources: show what arrived, name what did not.
- `error` is inline for a pane, a banner for the whole app, a toast for a failed action.
  Never a modal for a recoverable read.
- Nothing polls. Push via Tauri events or Channel; refetch on focus only where the file says so.

## 2. Capability flags

The window reads these once from settings/capabilities and gates UI. Defaults are `false`
until the backend proves them.

| Flag | True when | Gates |
|---|---|---|
| `cloud` | keychain + provider adapters shipped | Settings → Cloud (true in 0.2.0) |
| `cloudTools` | cloud turns carry tools | the "Text only" chip, cloud tool rows |
| `voice` | capture + playback pipeline exists (true in 0.5.0: Parakeet/Chatterbox ONNX via Rust/ort DirectML) | Settings → Voice, composer voice panel, title-bar pill, composer dictation |
| `devServer` | a preview/proxy command exists | inspector → Run tab |
| `skills` | skill discovery/enable commands exist | skill menu, `enabledSkills` |
| `mcp` | MCP server commands exist | MCP section, approval rows |
| `worktrees` | git worktree commands exist | title-bar worktree menu |
| `fileTreePaging` | `read_directory` accepts `cursor`/`limit` | paged tree rendering |

Every flag that is `false` must have a visible, non-interactive state with a reason
("Not available yet"), never a silent no-op. Current gaps: `cloudTools`, `devServer`, `skills`,
`mcp`, `worktrees`, `fileTreePaging`.

The frontend side lives in `src/lib/capabilities.ts`: one `CAPABILITIES` record with
`{ available, reason }`, `isAvailable()` and `unavailableReason()`. Flip a flag only together
with the command, its caller and a test. `devServer` is the first gated consumer
(inspector → Run, `GatedPane`); the rest gate their controls as those phases land.

## 3. Error taxonomy

`AppError` kinds are the only branch points.

| kind | UI treatment |
|---|---|
| `Config` | inline field error, keep the user's input |
| `Secret` | inline error on the cloud card; never echo the key |
| `PermissionDenied` | inline error naming the blocked path/URL |
| `Http` | pane/banner error with retry; show message, not status code alone |
| `NotFound` | empty state, not an error state |
| `ModelNotFound` | picker empty state + "pull it" affordance |
| `Internal` | banner + "Copy diagnostics" (`diagnostics_bundle`) |
| `Timeout` (add if missing) | slow state → retry |

Rules: no `alert()`; no raw stack traces in the UI; every error message is a sentence a
person can act on. A failed write never leaves the optimistic value in place.

## 4. Commands the UI relies on today

Verified against `src/shared/bindings.ts` (52 commands, 0.2.0):

- Boot/workspace: `load_workspace`, `save_workspace`, `get_settings`, `update_settings`.
- Health/models: `health_check`, `ollama_version`, `list_models`, `show_model`,
  `list_running_models`, `pull_model`, `unload_model`, `delete_model`.
- Chat/agent: `stream_chat`, `abort_stream`, `agent_run`, `agent_resolve_approval`,
  `agent_abort`.
- Files/search: `read_directory`, `read_file`, `watch_workspace`, `grep_search`, `list_changes`.
- Git: `git_status`, `list_checkpoints`, `create_checkpoint`, `restore_checkpoint`,
  `revert_file`, `revert_hunk`, `revert_session`.
- Terminal: `spawn_terminal`, `write_terminal`, `resize_terminal`, `kill_terminal`.
- Cloud: `secret_set`, `secret_status`, `secret_delete`, `provider_models`.

## 5. Commands and events the UI needs next

Missing, required by the revamp (UI must gate until they exist):

1. **Paged tree** — `read_directory(path, cursor?, limit?)` returning
   `{ entries, nextCursor, truncated }`; 5k nodes must first-paint in ≤150 ms. Today one
   payload (`D-16`).
2. **Diff hunks** — `list_changes` must return hunks with stable ids for partial revert at
   1024 px; today the UI derives hunks from full text.
3. **Dev server** — start/stop/status + URL for the inspector Run tab (`capabilities.devServer`).
4. **Voice** — shipped in 0.5.0: device list, capture start/stop, level stream, ONNX STT/TTS and composer dictation (`capabilities.voice = true`).
5. **Skills** — list/enable/disable (`capabilities.skills`).
6. **Boot timing** — `warm_models` waits for the local Ollama daemon and warms every installed
   local model + voice engines (bounded; failures logged), then the model list/capabilities and
   telemetry load before the boot gate clears. Core answers `load_workspace` within 800 ms
   (settings gate); a slow or unavailable daemon degrades to `health='down'`.
7. **Terminal lifecycle event** — one event (`terminal:exit`) instead of polling the PTY.

Event contract (when added): `{ event: string, payload }` typed in `bindings.ts`; no string
parsing on the window side.

## 6. Optimistic and rollback rules

| Action | Optimistic? | Rollback |
|---|---|---|
| Settings change | yes, debounce 300 ms | restore previous value, toast |
| Theme/density/motion | yes, immediate paint | restore previous `<html>` data |
| Panel width/height | yes, local until pointer-up | restore persisted width |
| Send message | yes, append with `pending` state | mark failed, keep text, offer retry |
| Approve tool | no | wait for `agent_resolve_approval` |
| Revert file/hunk | no | confirmation dialog first (`ui.confirmDestructive`) |
| Cloud key save | no | inline error, key field cleared only on success |

## 7. Boot contract (frontend-owned) — implemented in `src/boot/boot.ts`

| Milestone | Source | Weight | Gates? | Failure |
|---|---|---|---|---|
| `boot:start` | `startBoot()` in `main.tsx` | - | - | - |
| fonts / icons / chunks | fonts, sprite, preloaded panel/overlay chunks | 0.37 | yes | `boot.fail` overlay error + reload link |
| bootstrap | `bootstrap()` + `hydrate()` settings/active tab | 0.13 | yes | defaults stand; toast |
| shell | `App` effect (`onShellReady`) -> `boot:shell` mark | 0.15 | yes | `boot.fail` overlay error + reload link |
| prefetch | panel data (changes, git status, checkpoints, root directory) | 0.15 | yes | logged, boot continues |
| models | local Ollama daemon, warm-up of every installed local model + voice engines, model list/capabilities, telemetry | 0.20 | yes | logged, boot continues |
| `boot:ready` | every step settled -> `boot:ready` mark | - | - | - |

Progress is the weighted sum of the real readiness steps and maps to the six letters of Slate
(0 to 6). The overlay and its pre-module watchdog (`public/boot-watchdog.js`) show a Reload /
`--safe-mode` failure panel when startup throws or exceeds 15 s; the watchdog is extended while
the bounded launch model warm-up runs. `e2e/boot.spec.ts` holds the gate while readiness routes
are delayed or a model warm-up is pending and asserts Escape does not skip it. At `boot:ready` the
shell takes input, the overlay fades for 150 ms (removed immediately under reduced motion) and the
static HTML title bar is removed. Rust creates the main window hidden with the saved theme's page
colour, shows it on `app_boot_event("painted" | "ready")`, and has a 2.5 s fallback timer.

Startup restores only the active tab's conversation body; other restored tabs keep their summary
and load their body when selected.

## 8. Settings registry contract

Implemented in `src/components/settings/registry.ts` (P5). One entry per row, not per key:

```ts
interface SettingRowSpec {
  id: string;                 // 'general.defaultModel'; also the DOM anchor
  section: SettingsSection;
  label: string;
  hint?: string;
  keys: string[];             // persisted keys this row edits; [] for read-only/action rows
  gate?: { capability: CapabilityName } | { reason: string };
  keywords?: string;          // extra search terms
}
```

Rules:
- Every persisted leaf key is owned by exactly one row, or listed in `NON_ROW_KEYS` with a
  written reason (shell-driven keys, keys with no control). `registry.test.ts` fails otherwise.
- Rows read label, hint and availability from the registry; they do not repeat copy at the call
  site. A gated row renders "Not available yet" + the reason and puts its control in a disabled
  `<fieldset>`; capability gates resolve through `src/lib/capabilities.ts`.
- Defaults stay in `src/store/defaults.ts`, the mirror of `AppSettings::default()`; the registry
  points at keys, it does not restate values.
- Round-trip test per key: `updateSettings` → debounced `persistSettings` → hydrate a fresh
  store → read the path back.
- Search reads the same registry (label, hint, keywords, keys) across sections, then clears the
  query, switches section and focuses `rowDomId(id)`. A miss is a sentence, never an empty panel.

## 9. Performance budget the UI owns

| Metric | Budget |
|---|---|
| click → visual response | ≤100 ms |
| panel open animation | ≤320 ms, no chat reflow |
| stream commits | ≤1 per frame |
| settings save round-trip | ≤80 ms optimistic |
| main-thread action | ≤8 ms; move work to Rust past that |
| entry JS gzip | ≤240 KB (gate; currently 235.1 KB, 4.9 KB headroom — see `docs/PERF.md`) |

Numbers go into `docs/PERF.md` with a method. Unmeasured stays unmeasured.

## 10. Chat transcript contract

- The transcript is one `role="log"` scroller with `aria-live="off"` and `aria-busy` while a reply
  is in flight. Tokens must never be announced.
- Exactly one polite status region (`chat-status`) announces state changes: replying, complete,
  stopped, failed, and "N approvals waiting". Approvals take precedence over "replying".
- The activity tray is a labelled `role="group"`, not a second live region.
- The last two turns render with `content-visibility: visible`; older turns use `auto` so a
  500-turn transcript scrolls at frame rate. A live reply must never be size-contained.
- Streaming commits are batched to one store update per animation frame (`streamController`).

## 11. Motion and icon vocabulary

- Every duration and easing comes from `tokens.css` (`--dur-*`, `--ease-*`). `scripts/motion-lint.test.ts`
  fails on a literal time or raw easing in a shipped stylesheet; a new loop gets a loop token.
- `motion.css` is the only file allowed to turn motion down or off: `html[data-motion="reduce"]`,
  `prefers-reduced-motion`, the theme-switch freeze and `html[data-anim-paused]`. A hidden window
  pauses every animation; it resumes on visibility/focus/resize, and the attribute is removed on
  cleanup.
- Under reduced motion a loop ends in one 1 ms pass at its base pose; it is never slowed down.
- Icons come from the vendored sprite (`index.html`), validated by `npm run check:icons` and
  `scripts/icons-matrix.test.ts`. An icon-only control needs an `aria-label`; add a `title` when the
  glyph alone is ambiguous. An animated icon that names a `replaces` rest pose must keep it.

## 12. Accessibility gate and review captures

- `e2e/a11y.spec.ts` scans the booted shell with axe (`@axe-core/playwright`, dev dependency only)
  under `wcag2a`, `wcag2aa`, `wcag21aa` and `wcag22aa`, in dark and light, after reduced motion,
  fonts and two committed frames. Rules are never disabled; `KNOWN_EXCLUSIONS` is empty, and a
  future node exclusion must carry its written reason. The CI `a11y` job runs this one spec.
- Axe does not replace `npm run check:tokens` or the manual pass: focus order, 200% zoom reflow,
  screen-reader announcements and contrast pairs it cannot sample still need a person.
- Review captures come from the surface specs through `e2e/shots.ts` (default `test-results/shots`,
  `SLATE_SHOTS_DIR` overrides): 1920x1080, 1440x900, 1280x800, 1024x700 and 760x800, dark and light.
  They are review artifacts, not committed pixel baselines; `docs/screenshots` is the committed
  1600×900 gallery (760×900 narrow), regenerated 2026-12-20 by `e2e/gallery.spec.ts`
  (`SLATE_GALLERY=1`), with `01-empty-state.png` refreshed 2026-12-21.

