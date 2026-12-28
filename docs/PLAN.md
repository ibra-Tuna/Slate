# Slate. plan and status

Last updated 2026-12-28 (v0.5.4 unified local model and quieter UI beta pre-release; v0.5.3 UI
polish, launch model warm-up and calmer loading release remains `releases/latest` until the beta
is promoted).
status document. `docs/ROADMAP.md` is the historical implementation plan (tasks 0.1 to 5.4), and
`docs/RELEASE-PLAN.md` records what shipped in each release.

## Released

**v0.5.0** — tag `14afe95`, published 2026-12-24. GitHub release:
https://github.com/ibra-Tuna/Slate/releases/tag/v0.5.0 — asset `SlateSetup.exe` (63,343,616 bytes,
unsigned; SHA-256 `604d0321143e2ccef599dc4cad8aad16a178fb726d65849a38359652bfd160b0`).

What v0.5.0 contains:

| Area | What shipped |
|---|---|
| Local voice | Parakeet Ultra ONNX speech-to-text (`parakeet-rs`, FP16 encoder accepted, 15–24 s silence chunker) and Chatterbox Nano v2 ONNX text-to-speech (four FP32 graphs, embedded MIT default voice) in Rust through ONNX Runtime DirectML. Composer dictation inserts into the draft without sending; `Ctrl+M` opens the voice stage. Legacy whisper/Piper code, engine ids and env vars are removed; old settings migrate to parakeet/chatterbox. |
| Local model catalog | Read-only `modelRoot` scan (`model_catalog`) for Parakeet/Chatterbox ONNX, custom `slate-model.json`, loopback OpenAI-compatible `local-servers.json` and Ollama; Settings → Voice pickers use the catalog. |
| OS-aware actions | Agent/chat/router receive live OS/shell/workspace context; `create_folder`, `open_app`, `open_path` and approval-gated `run_shell` with allowed-root policy, once/session/always approval rules and target/argv shown on approval cards. |
| Agent, files, terminal, UI | Rust agent loop and tool policy, approval cards (with proposed edit preview), checkpoints/history, Changes pane, windowed file tree and preview, PTY terminal, 12 themes, settings search, accessibility gate, full OpenCode gap matrix in `docs/OPENCODE-GAP-MATRIX.md`. |
| Installer | Custom branded per-user `SlateSetup.exe` with WebView2/Ollama detection, shortcuts, Add/Remove Programs registration, clean uninstall, embedded `DirectML.dll`, `LICENSE` and generated `THIRD-PARTY-NOTICES.txt`. |
| Quality gates | Typecheck, unit tests (Vitest), full Chromium browser suite, WebKit subset, accessibility check, Rust tests on Linux/Windows, installer tests/fmt/clippy, secret scan, release live ONNX round-trip and catalog scan. Figures are recorded in `docs/RELEASE-PLAN.md` and `docs/PERF.md`. |

## Open work

1. **Audit remediation (shipped in v0.5.1 Beta).** The 2026-12-25 third-party audit (`Slate_Audit.md`, 216 findings) is recorded finding by finding in `AUDIT_REMEDIATION.md`: **207 Fixed, 9 Partial, 0 Not changed**. The 9 partials are external owner steps (code-signing certificate, Penpot export, named second maintainer, legal review) or explicitly deferred follow-ups (restore preview/keep-new-files, opt-in weekly update check, UI-error log forwarding/crash notice, in-app licence list, GPU-required error kind, gallery screenshot refresh, full label audit). v0.5.1 is published as a **beta pre-release** (tag `v0.5.1`, release title `Slate v0.5.1 (Beta)`); v0.5.0 remains the newest stable release.
2. **v0.5.2 startup/memory/workspace (published in v0.5.2 Beta).** Hidden theme-coloured window
   shown on paint with `--safe-mode` and WebView cache reset recovery; trimmed boot gate;
   VRAM-fit auto context (default on) and `low`/`balanced`/`keep` memory profile with idle voice
   engine eviction; active-tab-only conversation restore and LRU conversation bodies; `%USERPROFILE%`
   workspace support with `HOME_SKIP`/`.slateignore` exclusions; built-in slash commands, per-tab
   Plan mode and per-tab model override. Plan in
   `docs/plans/2026-12-26-v0.5.2-startup-memory-workspace.md`; tag `v0.5.2` was the current release
   until v0.5.3 (published 2026-12-26T15:45:51Z, asset `SlateSetup.exe` 65,842,176 bytes,
   SHA-256 `bac9be513d952e1466b2326538bd3d04be53f4ae7534aad2853bad14540cda77`).
3. **v0.5.3 UI polish and launch model warm-up (published in v0.5.3 Beta).** Unified heading/icon
   polish; workspace strip + searchable project picker; profile avatars; clickable attachment
   previews; expandable cloud cards; duplicate settings and empty-chat folder buttons removed;
   skeleton placeholders removed; the boot gate now loads and warms every installed local Ollama
   model (helpers unload after warming, default model last with the configured keep-alive) and the
   local Parakeet/Chatterbox engines before clearing, with a bounded timeout and watchdog
   extension. Plan in `docs/plans/2026-12-27-v0.5.3-ui-polish-and-launch-warmup.md`; tag `v0.5.3`
   is the current release (`releases/latest`, published 2026-12-27T09:14:05Z, asset
   `SlateSetup.exe` 65,929,216 bytes, SHA-256
   `df865a17a8632d91bdea8ef8f2c04bf036d0d903150559ea24f4b0d982bd4ecb`).
4. **v0.5.4 unified local model and quieter UI (published as a beta pre-release).** One local
   multimodal `slate-unified` model (Qwen3.5-4B Q4_K_M + HauhauCS BF16 projector, verified
   projector + completion/vision/tools/thinking) covers chat/tools/vision/coding; `slate-router`
   stays on the 230M gatekeeper; `slate-chat`/`slate-tool`/`slate-vision` are zero-copy
   compatibility aliases; all raw GGUFs are kept and no official Ollama fallback is used.
   Settings → Models embeds the full model manager (Default model + Model folder moved there);
   voice mode becomes an in-flow composer panel with `Type instead` mute/resume and title-bar
   pill off-chat; explicit Reduced uses a slow breathing visualizer pulse while System/Full
   animate; the Latest pill becomes a composer-width Jump to latest bar; Settings/Models headers
   use a 14/13/12 ladder and the title-bar BrandMark is smaller. Plan in
   `docs/plans/2026-12-28-unified-model-and-ui-overhaul.md`. Measured on the owner's GTX 1060:
   4096/8192 context 100% GPU with the voice stack warm (see `docs/PERF.md` §12).
5. **Installed-app manual acceptance.** Real microphone capture/dictation and interactive approval
   clicks in the packaged WebView were not automated; AMD/Intel GPU probes, a live cloud-provider
   turn, the 200% zoom/screen-reader pass, packaged white-screen/safe-mode smoke, a large
   home-folder workspace smoke and cold-start/first-token/React Profiler/resource matrix
   measurements (`docs/PERF.md`) from a packaged build remain open.
5. **Signing and distribution.** Releases are unsigned until a code signing certificate is
   obtained and the workflow secrets are configured; each release now publishes a SHA-256 file and
   a GitHub build attestation.
6. **Voice performance and VRAM.** Warm TTS first chunk was 3.58 s / RTF 1.28 against 700 ms / 1.0
   targets (recorded in `docs/PERF.md`). The full VRAM lease broker (unload/reload around TTS and
   voice tenants in GPU telemetry) is not implemented; STT/TTS jobs share one inference permit;
   the `parakeet-rs` preset still includes ORT's CPU fallback EP and strict node-placement
   enforcement remains follow-up work.
7. **Not built yet.** Dev-server runner, preview server and reverse proxy, element picker, worktree tabs, skills and MCP host, shortcuts recorder, runtime subagents. Cloud models are chat-only for now; the agent and images need a local model. Update checks are on demand in **Settings → About** (weekly automatic opt-in checks are not implemented yet).
8. **Local model import script.** The GGUF import scripts and the PowerShell preflight are
   covered by DryRun/parser checks where available, but a clean run on another machine with real
   Ollama remains a manual acceptance step; `slate-unified` is required and `slate-router` is
   optional.

## Known gaps and risks

- `git::identical_tree_is_skipped_and_gc_keeps_checkpoints` (`src-tauri/tests/git.rs`) is flaky on the Linux runner: the dedupe assertion occasionally sees a different tree between two identical checkpoints. It passes on rerun; the cause is not diagnosed yet.
- Sandbox I/O uses cap-std handles; the Windows `GetFinalPathNameByHandleW` check compiled in isolation only. macOS `F_GETPATH` untested.
- `AgentRunRequest.history` trims by a bytes/3 token estimate; check it against real token counts.
- Old checkpoints and snapshots can be pruned (History → Delete old checkpoints keeps the newest 50; `prune_old_snapshots` removes unused snapshot copies older than 30 days at startup).
- Entry JS is 238.4 KB gzip against a 240 KB gate (v0.5.3; 1.6 KB headroom); lazy-load every new panel, and trim an entry glyph set before adding code. See `docs/PERF.md` for the measured chunk breakdown.
- Ollama owns the blob/manifest store (`OLLAMA_MODELS` or `%USERPROFILE%\.ollama\models`); Slate never sets `OLLAMA_MODELS`, including when it spawns `ollama serve`. The `modelRoot` setting is read by the manifest re-verify panel, the local model catalog and the local voice engines; it never imports models or configures Ollama. The import script reads `-ModelRoot` / `SLATE_MODEL_ROOT` or auto-discovers `Documents\*\models` and is the only import path (`import_local_models` is allowlist/ACL-only with no Rust handler).
- The axe gate covers the booted shell only; focus order, 200% zoom and screen-reader announcements stay in the manual acceptance pass.
- Dependency advisories: CI runs `cargo audit` (src-tauri and installer) and `npm audit --audit-level=high` weekly and on changes; the v0.5.1 dependency upgrades bring both audits green (only unmaintained-dependency warnings remain in Rust).

## How to work on it

- Checks before every push: `npx tsc -b`, `npm test -- --run`, `node scripts/check-tokens.mjs`, `node scripts/build-icons.mjs --check`, `node scripts/check-bindings.mjs`, `npm run build && node scripts/check-size.mjs`, `cargo fmt --check`, `cargo clippy --all-targets -- -D warnings`, `cargo test` (in `src-tauri`), `npx playwright test --project=chromium --no-deps`, `node scripts/scan-secrets.mjs --all`. CI runs the same set (including the full Chromium suite and a weekly dependency audit).
- Add a Rust command in four places: the `#[tauri::command]`, `collect_commands!` in `lib.rs`, `allowlist.rs`, and `capabilities/main.json`; then regenerate bindings with `cargo test` and run `node scripts/check-bindings.mjs`.
- UI rules live in `AGENTS.md` and `DESIGN.md`: tokens only, split components, settings registry, reduced motion respected. The design skill is `.opencode/skills/slate-design`.
- Where to read: `docs/RELEASE-PLAN.md` (release history), `docs/ARCHITECTURE.md` (decisions), `docs/SETUP.md` (build and voice models), `docs/LOCAL_MODELS.md`, `docs/ROADMAP.md` (historical spec), `Slate_Audit.md` (audit findings).
