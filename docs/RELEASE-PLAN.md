# Slate. v0.1.0 release plan

Status as of 2026-12-12 (build thread and release thread):

1. Done: app source merged to `main` of ibra-Tuna/Slate (PR #1, merged). Demo repo Slate-UI-Demo was removed by Hadi.
2. Done: release workflow `.github/workflows/release.yml` builds an NSIS `setup.exe` on Windows and publishes a GitHub release on tags `v*`.
3. Open: "revamped UI" from `/mnt/project-files/refference.jpg`. Build thread owns it. Needs a new bundle from the build thread.
4. Done: every trace of the old name removed. The default model folder is now `C:\Users\<you>\Documents\Slate-Models`. Point Slate at your own folder with `SLATE_MODEL_ROOT` (see docs/LOCAL_MODELS.md).
5. Open: README, logo, banner and screenshots (repo `docs/images/`). Screenshots come from the revamped UI, after step 3.
6. In progress: tag `v0.1.0` on the release branch to produce the setup.exe release. Run `workflow_dispatch` first if the tag step needs a retry.
7. Open: run the Windows installer once on a real machine. The release workflow has not been run on Windows with `tauri build` yet.

Known risks:
- Windows `drop_kills_job_tree_windows` test was fixed (ping instead of timeout.exe). It is green on hosted runners.
- Entry JS budget: 200 KB gzip (`scripts/check-size.mjs`). Currently about 186 KB. Keep new panels lazy-loaded.
- Local models: PowerShell import scripts and real-Ollama runs are untested (see docs/SETUP.md).

Hand-off: `/mnt/project-files/slate-project.zip` contains the repo with its git history (branch claude/release-v0.1.0, all commits). Unzip it and run `git status` to continue from your machine.
