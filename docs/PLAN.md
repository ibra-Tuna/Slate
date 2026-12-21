# Slate. plan and status

Last updated 2026-12-21 (stabilization closeout). The full spec is `docs/ROADMAP.md` (tasks 0.1 to 5.4); this file says where the build stands
so you can continue from any machine. "Verified" means checked against the mock backend in the local Windows
build or in CI; the installed app and a real Ollama remain the manual acceptance pass.

## Done (all verified on Linux unless noted)

| Area | Roadmap | What exists |
|---|---|---|
| Scaffold, config, CI | 0.1 | Tauri v2, React 19, TypeScript strict, Vite 8, Vitest, Playwright, size and token checks |
| IPC contract | 0.2 | Rust models, `AppError`, specta bindings in `src/shared/bindings.ts` (52 commands), allowlist and capability checks |
| Ollama client | 0.3 | version floor 0.9.0, capability detection, daemon health, process guard |
| Design system | 0.4, 0.5 | 12 themes, tokens, rounded radius scale, primitives, overlay layer stack |
| Icons | 0.6 | `icons/src` sources, generated React set in `src/design/icons`, animated variants |
| Local models | 0.8 | `scripts/import-local-models.{ps1,sh}`, Modelfiles, preflight, manifest re-verify. PowerShell unrun |
| Persistence | 1.1 | atomic versioned storage, conversations, tabs, logging, diagnostics bundle |
| Chat | 1.2 to 1.4 | request builder with context trimming, NDJSON stream bridge, thinking parser, chat UI, composer with attachments, @ and / menus, queue, edit and resend, version switcher |
| Telemetry | 1.5 | runtime chip, context ring, tok/s, Session pane, GPU status (nvidia-smi) |
| Models and settings | 1.6, 1.7 | pull with progress, delete, unload, default model, settings persisted to disk |
| Files | 2.0 to 2.5 | cap-std sandbox (Windows final-path check written, not run), file tree and watcher, grep_search, snapshots and revert, previewer |
| Agent | 3.1 to 3.6, 3.8 | Rust agent loop, tool policy and approvals, shell tool, loop guards, JSON repair, git checkpoints with undoable restore, History pane, Changes pane with hunk revert |
| Terminal | 4.1 | PTY manager in Rust (batched output, tree kill). Frontend is a small VT screen, mock-tested only |
| UI revamp (`ui/revamp`) | 5 | static boot shell + milestone loader, splitter/panel rules, stream/scroll budgets, gated inspector Run, settings registry + search, tokenised motion, icon matrix, windowed 2,000-file tree, axe gate. Evidence in `docs/UI-REVAMP.md` (historical baseline) |
| Motion pass (Phases 1–5) | | lazy overlays for bundle headroom, `motion/react` (`LazyMotion` + `m.*`) primitives, Open Props spacing/easing tokens, authored monogram hero, pill math, scroll masks, 12-theme verification. Evidence in `DECISIONS.md` and `docs/PERF.md` |
| Post-motion stabilization | | composer trigger-menu portal and paperclip/press fixes, symmetric panel/terminal reveal with persistent drawer panes, empty-state visible headline/subline removed, optional Pixel Cascade hero preset (Ambient Wave rejected, documented), Ollama ownership docs + non-blocking WebKit CI job. Evidence in `DECISIONS.md` and `docs/PERF.md` |
| Branding | | logo, banner, installer icons, screenshots in `docs/screenshots` (regenerated 2026-12-20 via `e2e/gallery.spec.ts`; `01-empty-state.png` updated 2026-12-21), README |

## Not done, in suggested order

1. **Run on real hardware (see `docs/LOCAL_MODELS.md` → Real Ollama verification matrix).** Install/start Ollama, run `scripts/preflight.ps1`, set `SLATE_MODEL_ROOT` or pass `-ModelRoot` to `scripts/import-local-models.ps1 -DryRun` and then the import (Ollama copies weights into its own `OLLAMA_MODELS`/default store; Slate's Model folder setting is only for `MANIFEST.json` re-verify), then `npm run tauri:dev`. Fix whatever Windows and real Ollama reveal. Manually verify model list/load/unload, a real `slate-chat` first-token turn, tool approval + execution (the chat model's tool support; `slate-tool` is unused), and check Qwen3.5 tool calling (upstream bug reports exist) and the vision model import (separate mmproj file is unverified).
2. **Release build** (4.6). v0.3.0 (UI revamp) is tagged and `release.yml` publishes the installer; v0.2.0 remains the last "bring your own key" build. Remaining: install the v0.3.0 setup, run `npm run preflight`, use a real Ollama turn and the Groq path (see 1 and `RELEASE-PLAN.md`).
3. **Voice** (4.7, 4.8). Pipeline in Rust with ONNX Runtime (Parakeet STT, Chatterbox TTS), then the voice UI. The model files are on disk (`stt\parakeet-ultra\`, `tts\chatterbox-nano-v2\`) but the ORT modules are future-only in `services/mod.rs`, there are no voice command handlers yet, and the mic button is disabled. GPU spike 0.7 must run on the GTX 1060.
4. **Dev server runner, preview server and reverse proxy** (4.2, 4.3), element picker (4.3b).
5. **Skills and MCP stdio host** (4.4), shortcuts recorder (4.5). The `/` menu reads skills from a stub.
6. **Worktree tabs** (3.7).
7. **Hardening** (5.1, 5.2, 5.4): e2e matrix on Windows, daemon lifecycle, acceptance pass, `InferenceProvider` adapters (5.3, optional).

## Known gaps and risks

- `git::identical_tree_is_skipped_and_gc_keeps_checkpoints` (`src-tauri/tests/git.rs`) is flaky on the Linux runner: the dedupe assertion occasionally sees a different tree between two identical checkpoints. It passes on rerun; the cause is not diagnosed yet.
- Sandbox I/O uses cap-std handles; the Windows `GetFinalPathNameByHandleW` check compiled in isolation only. macOS `F_GETPATH` untested.
- `AgentRunRequest.history` trims by a bytes/3 token estimate; check it against real token counts.
- Snapshots and checkpoints are never garbage-collected (checkpoints keep the newest 50 per tab).
- Title bar at 760 px and narrower: fixed — the search pill hides below 900 px, so the tab strip no longer collides with it (verified at 760 x 800 against the running build).
- Entry JS is 235.1 KB gzip against a 240 KB gate (4.9 KB headroom): lazy-load every new panel, and trim an entry glyph set before adding code. See `docs/PERF.md` for the measured chunk breakdown.
- Ollama owns the blob/manifest store (`OLLAMA_MODELS` or `%USERPROFILE%\.ollama\models`); Slate never sets `OLLAMA_MODELS`, including when it spawns `ollama serve`. Settings `modelRoot` is read only by `verify_model_manifest` (Re-verify local manifest panel; requires `MANIFEST.json` in the root or its parent and fails cleanly when absent). The import script reads `-ModelRoot` / `SLATE_MODEL_ROOT` or auto-discovers `Documents\*\models`, copies weights into Ollama's store via `ollama create`, and is the only import path (`import_local_models` is allowlist/ACL-only with no Rust handler).
- `docs/screenshots` was refreshed 2026-12-20 from the motion-pass build (17 captures, 1600×900; narrow 760×900); `01-empty-state.png` was updated 2026-12-21 after the empty-state cleanup. Review captures still land in `test-results/shots` (5 widths x 2 tones).
- The axe gate covers the booted shell only; focus order, 200% zoom and screen-reader announcements stay in the manual acceptance pass.

## How to work on it

- Checks before every push: `npx tsc -b`, `npm test -- --run`, `node scripts/check-tokens.mjs`, `node scripts/build-icons.mjs --check`, `node scripts/check-bindings.mjs`, `npm run build && node scripts/check-size.mjs`, `cargo fmt --check`, `cargo clippy --all-targets -- -D warnings`, `cargo test` (in `src-tauri`), `npx playwright test --project=chromium` (the axe spec alone: `npx playwright test e2e/a11y.spec.ts --project=chromium --no-deps`).
- Add a Rust command in three places: `collect_commands!` in `lib.rs`, `allowlist.rs`, `capabilities/main.json`; then regenerate bindings with `cargo test`.
- UI rules: tokens only (no raw hex, px radii or font sizes), radii from `--r-*`, icons from `src/design/icons`, panels lazy-loaded, reduced motion respected.
- Where to read: `docs/ARCHITECTURE.md` (decisions), `docs/SETUP.md`, `docs/LOCAL_MODELS.md`, `docs/ROADMAP.md` (spec, per-task tests).
