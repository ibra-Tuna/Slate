# Screenshots

The README shows `01-empty-state.png`, captured from the current build running against the mock
backend (`npm run dev:mock`) at **1600×900**. The mock backend replays the real IPC contract, so
the shell, composer and suggested prompts are the shipping UI; only the replies and workspace
contents are canned. Refreshed 2026-12-21 after the empty-state headline/subline cleanup.

![Empty workspace](screenshots/01-empty-state.png)

**01 · Empty workspace.** Threads pane, the compact monogram hero at rest (the `slate.` wordmark),
the capsule composer and suggested prompts.

## Regenerating

The captures come from `e2e/gallery.spec.ts`, which is skipped unless `SLATE_GALLERY=1` so a
normal `npm run test:e2e` never rewrites committed images. Playwright starts the mock dev server
(`npm run dev:mock` on port 1420) on demand. To refresh only the committed README screenshot:

```powershell
# PowerShell (Windows)
$env:SLATE_GALLERY='1'
$env:SLATE_SHOTS_DIR='docs/screenshots'
npx playwright test e2e/gallery.spec.ts --project=chromium --no-deps --workers=1 --reporter=list -g "empty workspace"
```

```sh
# bash
SLATE_GALLERY=1 SLATE_SHOTS_DIR=docs/screenshots \
  npx playwright test e2e/gallery.spec.ts --project=chromium --no-deps --workers=1 --reporter=list -g "empty workspace"
```

`SLATE_SHOTS_DIR` defaults to `test-results/shots` (git-ignored review artifacts). The spec parks
the pointer off interactive elements and waits for the boot intro to settle before each capture.
