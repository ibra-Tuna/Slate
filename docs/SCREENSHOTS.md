# Screenshots

The gallery is captured from the current build running against the mock backend
(`npm run dev:mock`) at **1600×900** (the last one at 760×900 for the narrow layout). The mock
backend replays the real IPC contract, so the panels, menus, diffs and composer are the shipping
UI; only the replies and workspace contents are canned. Regenerated 2026-12-20 for the motion
pass; `01-empty-state.png` was refreshed 2026-12-21 after the empty-state headline/subline
cleanup (the caption below matches the committed image).

The README shows one image; the rest live here.

| | |
|---|---|
| ![Empty workspace](screenshots/01-empty-state.png) | ![Chat with a streamed reply](screenshots/02-chat.png) |
| **01 · Empty workspace.** Threads pane, the compact monogram hero at rest (the `slate.` wordmark), the capsule composer and suggested prompts. | **02 · Chat.** Streamed reply with a thinking row, Markdown, a syntax-highlighted code block and the thread list. |
| ![Agent approvals](screenshots/03-agent-approval.png) | ![Finished agent run](screenshots/04-agent-done.png) |
| **03 · Agent approvals.** `edit_file` and `run_terminal_command` wait for Approve / Deny / Always; the tray shows how many are pending. | **04 · Agent run done.** Tool rows, inline diff with two hunks, and the result summary. |
| ![Review inspector](screenshots/05-review-changes.png) | ![Models view](screenshots/06-models.png) |
| **05 · Review.** Per-file and per-hunk revert, unified/split toggle, Reject / Approve footer. | **06 · Models.** Pull by name, installed models with capabilities, and the local-models import card. |
| ![Settings — General](screenshots/07-settings.png) | ![Settings — Appearance](screenshots/08-settings-appearance.png) |
| **07 · Settings.** Default model, Ollama address, model folder, context size and keep-loaded policy. | **08 · Appearance.** Twelve themes, follow-system, font size, density, motion, message alignment and code font. |
| ![Settings — Cloud](screenshots/09-settings-cloud.png) | ![Cloud provider form](screenshots/10-cloud-provider.png) |
| **09 · Cloud.** Add a provider; keys live in the OS keychain and never cross the window. | **10 · Cloud provider.** Name, wire kind, API key, base URL and the model list. |
| ![History pane](screenshots/11-history.png) | ![Files and preview](screenshots/12-files-preview.png) |
| **11 · History.** Checkpoints with a pre-restore safety copy and one-click Restore. | **12 · Files.** File tree and read-only code preview in the inspector. |
| ![Command palette](screenshots/13-command-palette.png) | ![Session telemetry](screenshots/14-session.png) |
| **13 · Command palette.** `Ctrl+K`; grouped commands with their shortcuts. | **14 · Session pane.** Context meter, speed, token counts and GPU rows. |
| ![Light theme](screenshots/15-theme-light.png) | ![Nord theme](screenshots/16-theme-nord.png) |
| **15 · Light theme.** The same conversation in the light tone. | **16 · Nord theme.** One of the tinted dark themes. |
| ![Narrow window](screenshots/17-narrow-760.png) | |
| **17 · Narrow window (760 px).** Narrow overlay shell, single-column transcript, icon-only composer chips. | |

## Regenerating

The captures come from `e2e/gallery.spec.ts`, which is skipped unless `SLATE_GALLERY=1` so a
normal `npm run test:e2e` never rewrites committed images. Playwright starts the mock dev server
(`npm run dev:mock` on port 1420) on demand.

```powershell
# PowerShell (Windows)
$env:SLATE_GALLERY='1'
$env:SLATE_SHOTS_DIR='docs/screenshots'
npx playwright test e2e/gallery.spec.ts --project=chromium --no-deps --workers=1 --reporter=list
```

```sh
# bash
SLATE_GALLERY=1 SLATE_SHOTS_DIR=docs/screenshots \
  npx playwright test e2e/gallery.spec.ts --project=chromium --no-deps --workers=1 --reporter=list
```

`SLATE_SHOTS_DIR` defaults to `test-results/shots` (git-ignored review artifacts); pointing it at
`docs/screenshots` writes the committed set. The spec parks the pointer off interactive elements
and pins the transcript to the bottom before each capture so hover rings and clipped cards do not
end up in the images.
