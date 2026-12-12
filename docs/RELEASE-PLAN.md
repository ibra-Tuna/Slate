# Slate. v0.1.0 release plan

Status as of 2026-12-12 (after PR #3 and repo cleanup):

1. Done: app source merged to `main` of ibra-Tuna/Slate (PR #1, merged). Demo repo Slate-UI-Demo was removed by Hadi.
2. Done: release workflow `.github/workflows/release.yml` builds an NSIS `setup.exe` on Windows and publishes a GitHub release on tags `v*`.
3. Done: "revamped UI". Verified 2026-12-12 by rendering the build at 1600 x 900 and 760 x 800 and comparing against `docs/screenshots`: the floating panels, pill title bar, icon rail, Threads cards, capsule composer and Review inspector in the screenshots are the current build, not a target it lags.
4. Done: every trace of the old name removed. The default model folder is `C:\Users\<you>\Documents\Slate-Models`. Point Slate at your own folder with `SLATE_MODEL_ROOT` (see docs/LOCAL_MODELS.md).
5. Done: README, logo, banner and screenshots (`docs/screenshots/`). The README now carries a screenshot gallery. `16-narrow-760.png` predates the title-bar fix and should be re-shot when the capture tooling is next available.
6. Done: `v0.1.0` is released with `Slate_0.1.0_x64-setup.exe` (https://github.com/ibra-Tuna/Slate/releases/tag/v0.1.0). The first attempt had failed on a `tauri-plugin-opener` crate/npm version mismatch (2.5.5 vs 2.7.3); PR #3 aligned them and a `workflow_dispatch` dry run went green on `windows-latest` (about 10 minutes cold).
7. Open: run the Windows installer once on a real machine and use the app against real Ollama. CI proves the build, not the installed app.

Repo notes:
- The repository moved from `ibra-Tuna/Slate.` to `ibra-Tuna/Slate` (a trailing dot in the old name broke `gh` remote detection). Clone the canonical URL.
- Merged work branches are deleted; `main` is the only branch.

Known risks:
- Windows `drop_kills_job_tree_windows` test was fixed (ping instead of timeout.exe). It is green on hosted runners.
- Entry JS budget: 200 KB gzip (`scripts/check-size.mjs`). Currently about 186 KB. Keep new panels lazy-loaded.
- Local models: PowerShell import scripts and real-Ollama runs are untested (see docs/SETUP.md).
