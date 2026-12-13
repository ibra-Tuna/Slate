# Slate. v0.1.0 release plan

Status as of 2026-12-12 (after PR #3 and repo cleanup):

1. Done: app source merged to `main` of ibra-Tuna/Slate (PR #1, merged). Demo repo Slate-UI-Demo was removed by Hadi.
2. Done: release workflow `.github/workflows/release.yml` builds an NSIS `setup.exe` on Windows and publishes a GitHub release on tags `v*`.
3. Done: "revamped UI". Verified 2026-12-12 by rendering the build at 1600 x 900 and 760 x 800 and comparing against `docs/screenshots`: the floating panels, pill title bar, icon rail, Threads cards, capsule composer and Review inspector in the screenshots are the current build, not a target it lags.
4. Done: every trace of the old name removed. The default model folder is `C:\Users\<you>\Documents\Slate-Models`. Point Slate at your own folder with `SLATE_MODEL_ROOT` (see docs/LOCAL_MODELS.md).
5. Done: README, logo, banner and screenshots (`docs/screenshots/`). The README now carries a screenshot gallery. `16-narrow-760.png` predates the title-bar fix and should be re-shot when the capture tooling is next available.
6. Done: `v0.1.0` is released with `Slate_0.1.0_x64-setup.exe` (https://github.com/ibra-Tuna/Slate/releases/tag/v0.1.0). The first attempt had failed on a `tauri-plugin-opener` crate/npm version mismatch (2.5.5 vs 2.7.3); PR #3 aligned them and a `workflow_dispatch` dry run went green on `windows-latest` (about 10 minutes cold).
7. Open: run the Windows installer once on a real machine and use the app against real Ollama. CI proves the build, not the installed app. **2026-12-13:** the owner installed `Slate_0.1.0_x64-setup.exe`; it has not been launched or used against real Ollama yet. That manual run is a blocker for tagging `v0.2.0`.

Repo notes:
- The repository moved from `ibra-Tuna/Slate.` to `ibra-Tuna/Slate` (a trailing dot in the old name broke `gh` remote detection). Clone the canonical URL.
- Merged work branches are deleted; `main` is the only branch.

Known risks:
- Windows `drop_kills_job_tree_windows` test was fixed (ping instead of timeout.exe). It is green on hosted runners.
- Entry JS budget: 200 KB gzip (`scripts/check-size.mjs`). Currently 199.4 KB. Keep new panels lazy-loaded.
- Local models: PowerShell import scripts and real-Ollama runs are untested (see docs/SETUP.md).
- Workflow edits were **cut** on 2026-12-13: the local `gh` token lacks the `workflow` scope, so
  any push touching `.github/workflows/` is rejected. That removed two planned edits: the
  `checkout@v5` / `setup-node@v5` bump (Node 20 deprecation warnings stay) and the release
  `--notes` line pointing at `docs/PROVIDERS.md`. Run `gh auth refresh -s workflow`, then apply
  both in one commit.

## v0.2.0 - "bring your own key"

Scope: provider model discovery, honest key test, provider guide, free-plan Groq preset.

- [x] `provider_models` command: key read in Rust, per-call egress allow, OpenAI/Anthropic envelopes.
- [x] Settings **Fetch models** with four result states; disabled without a key.
- [x] Provider guide in Settings and `docs/PROVIDERS.md` (verified 2026-12-13).
- [x] Groq preset ships free-plan ids only (`openai/gpt-oss-20b`, `openai/gpt-oss-120b`, `qwen/qwen3.8-27b`).
- [x] Tagged `v0.2.0`, CI green, release published with `Slate_0.2.0_x64-setup.exe`
      (2026-12-13, commit `5888be4`). Tagged before the manual smoke by owner decision;
      any defect found there ships as `v0.2.1`.
- [ ] Live Groq run on the owner's machine (free-plan model only; rotated key).
- [ ] Install `Slate_0.2.0_x64-setup.exe`, launch, one turn against real Ollama.
- [ ] Fill the "not measured yet" rows in `docs/PERF.md` from that build.

Manual results (date, machine, outcome) go here as they happen.