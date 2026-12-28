# Slate — Full Implementation Roadmap (revised 2026-12-11)

> **Historical planning document, not the current status.** This is the original build plan and
> per-task specification. It says "no product code has been written" because that was true when
> the plan was written, not today. For what actually shipped and what is still open, see
> `docs/PLAN.md` (current status) and `docs/RELEASE-PLAN.md` (release history).

> **For agentic workers:** REQUIRED SUB-SKILL: Use `superpowers:subagent-driven-development` (recommended) or `superpowers:executing-plans` to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build a local-first Tauri v2 desktop AI workspace named **Slate** where Rust owns all Ollama traffic, the agent loop and every tool policy, streams tokens to React through typed IPC channels, sandboxes agent file access, and provides undoable Git-backed editing plus an embedded terminal and preview/dev-server viewer. The GUI follows the polished **Slate** prototype (§5).

**Architecture:** Rust is the single source of truth for IPC types (`specta` → generated `src/shared/bindings.ts`) and for all HTTP, process, filesystem, Git **and agent/approval** work. React owns transient UI state in Zustand and delegates every durable or mutating action through typed Tauri commands. Ollama streams NDJSON through `tauri::ipc::Channel<OllamaStreamChunk>`; agent runs stream `Channel<AgentEvent>`; terminals and voice use their own channels. Long-lived state uses `Arc<tokio::sync::RwLock>` and `DashMap` inside `tauri::State`.

**Tech Stack (pins resolved in the Phase 0 probe on 2026-12-11, see Appendix A):** Tauri **2.13** (`tauri 2.13.0`, `tauri-build 2.8.0`, `wry 0.58.2`, `@tauri-apps/api`/`@tauri-apps/cli 2.13.0`), Rust 1.97 (edition 2024), React **19** (resolved 19.3.1), TypeScript strict (resolved 6.0.3), Vite **8** (Rolldown; resolved 8.4.2) + `@vitejs/plugin-react` 6, Zustand 5, `specta =2.0.0-rc.29`, `tauri-specta =2.0.0-rc.30`, `specta-typescript =0.0.16`, reqwest (`stream`,`json`, rustls), tokio, tokio-util, axum 0.8 + tower-http 0.7, notify 9 + notify-debouncer-full 0.8, portable-pty `=0.9.0`, process-wrap 11, cap-std 4, dunce, git CLI via one hardened `GitCmd` builder, `ort =2.0.0-rc.15` (voice only), CodeMirror 6, xterm.js 6 (`@xterm/*`), `react-markdown` + `remark-gfm`, `diff` (jsdiff), Radix Primitives + Floating UI, Vitest 4 + React Testing Library, Playwright, `cargo test` + proptest.

**Spec:** Original blueprint + guardrail addendum + doc-verified corrections (Ollama VRAM-tiered context defaults, `/api/show` thinking values, `/api/ps` `size_vram`, Tauri CSP/asset scope) + the 2026-12-11 backend review (C-01…C-42) and GUI review (Parts A–I) merged in place.

**Status (historical, at planning time):** Planning artifact. No product code had been written yet when this plan was drafted; v0.5.0 has since shipped — see `docs/PLAN.md`. A throw-away scaffold (`npm create tauri-app`, React-TS template) was compiled in the Linux build container to verify pins (Appendix A).

---

## What changed from the original and why

One line per change. Codes refer to the reviews (C-xx = backend review, GUI-n = GUI review Part A row n).

**Build and versions**
- `tauri-specta =2.0.0-rc.27` → `=2.0.0-rc.30`, `specta` → `=2.0.0-rc.29`, add `specta-typescript =0.0.16`: rc.27 was never published, so day-1 build would fail (C-01).
- Bindings are exported by a `cargo test` (`export_bindings`) and checked for drift in CI, not by launching `tauri dev` (C-01, C-32).
- specta BigInt behaviour set to `Number` (all u64 values < 2^53): u64 fields would otherwise fail export (C-02).
- `#[specta::specta]` dropped: tauri-specta rc.30 reads Tauri ≥ 2.13 command metadata (C-01).
- Cargo feature `protocol-asset` must match `app.security.assetProtocol.enable` in `tauri.conf.json`: the probe's `cargo check` failed on exactly this mismatch (Appendix A).
- `tauri-plugin-persisted-scope` dropped; workspace files never go through the asset protocol (C-12).
- `tauri-plugin-log` and `tauri-plugin-single-instance` added, pinned to `"2"` because crates.io's newest are `3.0.0-alpha` for Tauri v3 (C-23, C-24, probe).
- `panic = "abort"` → `panic = "unwind"` with a crash-file panic hook; one parser panic must not kill the app mid-edit (C-14).
- Vite 8: `manualChunks` → Rolldown `codeSplitting` groups; chunk test checks `dist/assets`, not config shape (GUI-9).
- Size target applies to `slate.exe` only, ORT loaded dynamically; GPU runtime pack budgeted separately (C-33).
- Bundle targets: Windows NSIS tier 1, Linux deb/AppImage tier 2, **macOS dropped from v1** (NVIDIA-only GPU rule) (C-34).
- CI moves from Task 5.1 to Task 0.1; 5.1 becomes the e2e/live-GPU extension (C-28).

**GPU, models, voice**
- New Task 0.7 GPU/ORT spike on the owner's machine decides the execution provider: ORT ≥ 1.27 GPU builds default to CUDA 13, which dropped Pascal (C-03).
- Never bundle CUDA 13 libraries; ship CUDA 12.x + cuDNN 9 or DirectML; driver pinned to the R580 branch (last with Pascal) (C-03).
- "Lease manager" rewritten as `GpuBroker` with external (Ollama) and in-process (ORT) tenants; asserts `size_vram == size` after every Ollama load (C-04).
- Fallback ladder: "host-RAM LRU" tier removed (the OS page cache owns it); driver sysmem fallback kept only as a documented user option (C-04).
- VRAM budget subtracts Slate's own ORT CUDA context; LLM + TTS co-residency is not assumed (C-05).
- "No CPU inference" defined precisely: every neural-network compute node on the GPU EP, pre/post-processing allowed on CPU, enforced at session creation (C-22).
- New Task 0.8 model registry and import: Modelfiles + `ollama create` for the local GGUFs; nothing imported them before (C-06).
- Router and tool models deferred past v1; files stay in the manifest (C-06, C-38).
- `num_ctx`: effective context = min(setting, model max, probed fit); default probe starts at 16384, not a fixed 32768 (C-20).
- Ollama spawned with tuned env (`OLLAMA_NUM_PARALLEL=1`, `OLLAMA_MAX_LOADED_MODELS=1`, …) and adopts an existing daemon on "address in use" (C-31).
- Model root becomes a setting (`modelRoot`) validated against `MANIFEST.json`, defaulting to the documented path (C-29).
- New Task 4.7 voice pipeline (Rust/ORT): no task built STT or TTS before; voice commands pointed at the shortcuts task (C-15).
- Voice transport moves from global events to `Channel<VoiceEvent>`; legacy event names kept as variant names (C-15).
- Voice UI rebuilt as stage + title-bar pill (`VoiceStage`, `VoicePill`, …) in new Task 4.8; dictation strip removed (GUI-7).

**Security**
- Agent loop, tool policy, approvals, frozen system prompt and tool schemas move from the webview into Rust (`services/agent/`); the webview can no longer call mutating tools directly (C-07).
- Custom-command surface restricted with `tauri_build::AppManifest::commands` and `main`-window capabilities (C-07).
- Sandbox rewritten: works for new files, `cap-std` handles, deny list (`.git/**`, Slate dirs, credential stores), ADS/device/UNC/NUL rejection, hardlink refusal; moved before the file tasks as Task 2.0 (C-08).
- Every git call goes through `GitCmd` with fsmonitor/hooks/gpg/pager/credential overrides ("GitSpawn" RCE) (C-09).
- Checkpoints anchored as commits under `refs/slate/checkpoints/<tabId>/<id>` so `git gc` can't prune them (C-10).
- Restore uses a temporary index two-tree merge; the real index is never touched and files added later are removed (they live in the safety checkpoint) (C-11).
- CSP: `connect-src` no longer allows `http://127.0.0.1:*`; `asset:` added to `img-src`; asset scope narrowed to `$APPLOCALDATA/attachments/**` (C-12).
- Preview proxy: one `127.0.0.1:0` listener per session with WebSocket upgrade, Host check and cookie auth; file preview serves only server-registered ids (C-13).
- Prompt-injection taint rule: after untrusted tool output, auto-approve for shell and out-of-mention edits is suspended for the turn (C-25).
- New shell tool spec (timeout, output cap, env scrub, metachar-free allowlist) (C-26).
- `HttpEgress` allows only the Ollama URL and enabled providers; non-loopback Ollama needs an explicit toggle (C-27).
- `secret_get` (raw key to JS) replaced by `secret_status`; keyring 4.2 (C-16).

**Persistence, ops, tests**
- Conversation commands, `schemaVersion` + migrations, `.corrupt-<ts>` recovery, fsync'd atomic writes, single instance (C-23).
- `tracing` + `tauri-plugin-log` with a redaction layer; `diagnostics_bundle()` (C-24).
- Bulk data in `$APPLOCALDATA`, settings in `$APPCONFIG` (not Roaming) (C-29).
- Skill enable state stored in settings, never by renaming `SKILL.md` (C-30).
- Test pyramid with mock Ollama, proptest for NDJSON/sandbox, real git, `@tauri-apps/api/mocks`, Playwright on a mock backend, live GPU tests behind `SLATE_LIVE=1` (C-32, GUI-24).
- `grep_search` uses `ignore` + `grep-searcher` with caps (C-40); `AppError` variants extended and all carry messages (C-41).
- Ollama tool calls: Rust generates `callId`, typed `ApiMessage` with `thinking`, `toolName`, attachment ids (C-19); `prompt_eval_cached_count` treated as optional (C-42).
- PTY: ConPTY-safe reader/exit threads, raw-byte `Channel<TermEvent>`, job assignment after spawn (C-17); process guard moved into Task 0.3 using `process-wrap` (C-18).
- Inspector DOM picker deferred to Task 4.3b (v1.1); plain proxy ships first (C-36). Worktree tabs moved last in Phase 3 (C-37).

**GUI (§5 replaced by the Slate-based reference)**
- §5 rewritten from the Slate prototype; references to an external "visual contract" removed (GUI-1).
- Color rule: neutral by default, hue never carries meaning alone; Dark/Light/OLED strictly neutral, 12 themes (GUI-2).
- `AppSettings.themeMode/accentColor` → `appearance`, `ui`, `voice` groups (GUI-3).
- Right drawer tabs → Changes · Preview · Run · Session; checkpoints move to the left History pane (GUI-4).
- `ChatMessage` gains `status`, `error`, `variants`/`activeVariant`, `source` (GUI-5).
- Slate layout: brand + menus + project tabs + voice pill in the title bar; full-width terminal (GUI-6).
- QA bug IDs (CHAT-*, VIS-*, VOICE-*, A11Y-*, …) become test names (GUI-8).
- New file map with primitives, overlays, voice, hooks, slice stores; `accentTokens.ts`, `smoothWheelScroll.ts`, `TopStatusBar.tsx`, `ModelsPanel.tsx` removed (GUI-10, GUI-11, GUI-23).
- Rail: Threads · History · Files … Settings; no hover-open; models live in Settings + runtime popover (GUI-12).
- Composer: Enter sends (setting for Ctrl+Enter), IME guard, queue while streaming, token-start triggers, 200px cap (GUI-13).
- MessageItem: two-tier tool rendering, "Thought for Ns", stopped/error rows, variants, edit, clean copy (GUI-14).
- `useStickToBottom` normative scroll rules (GUI-15); focused-card approval keys (GUI-16).
- New Tasks 0.5 primitives/overlays and 0.6 animated-icon pipeline (GUI-17, GUI-18); new Task 1.7 Settings view.
- Status table with tokens; crosshatch dropped (GUI-19).
- Terminal collapse ≠ kill; PTY lives until tab close/Restart/exit (GUI-20).
- rAF-batched stream controller (GUI-21); docked panels ≥1061px with a 420px chat minimum (GUI-22).
- Settings sections, search, boot splash ≤600ms, Inter + JetBrains Mono, brand strings in `brand.ts` (GUI-25…28).

**Task renumbering:** Phase 1 swaps 1.2 (now request builder) and 1.3 (now stream bridge). Sandbox is Task 2.0; slot 2.2 is now grep. New: 0.5, 0.6, 0.7, 0.8, 1.7, 3.7 (worktrees), 3.8 (shell tool), 4.3b, 4.7, 4.8. Review Focus pins are updated to the new numbers.

---

## Open decisions

Each has a default already applied in this document (marked inline as **Decision (default chosen): …**). The owner can flip any of them; the listed sections are what changes.

| # | Decision | Default chosen | Alternative | Touches |
|---|---|---|---|---|
| D-1 | Color rule | Neutral by default; 12 themes; three status hues only alongside icon + text + border; Dark/Light/OLED strictly neutral | Strict monochrome, only Dark/Light/OLED, no status hues | §1, §5.2–5.3, §5.7, `check-tokens` |
| D-2 | ONNX execution provider for STT/TTS | Decided by Task 0.7 benchmarks: CUDA 12.x EP (+cuDNN 9) is the reference; DirectML wins if within 1.5× of CUDA on the voice gates. Never CUDA 13 | Fix one EP now | §1.1, 0.7, 4.6, 4.7 |
| D-3 | Voice-turn VRAM sequencing | Sequential: the reply finishes, then TTS is leased; if `/api/ps` shows LLM + TTS don't fit, the LLM is unloaded (`keep_alive:0`) before TTS and reloaded on the next turn | FP16 TTS conversion at build time; or streaming TTS during generation | §1.1, 4.7 |
| D-4 | Model set | Keep the owner's local GGUF inventory (`slate-chat`, `slate-vision`); router/tool deferred past v1. **Updated 2026-12-28 (v0.5.4):** the owner explicitly chose one local `slate-unified` model built from their own Qwen3.5-4B GGUF + the HauhauCS BF16 projector from Hugging Face (qwen3.5 renderer/parser, tools/thinking/vision) plus the local LFM2.5-230M `slate-router`; no official Ollama library model is used or pulled as a fallback. `slate-chat`/`slate-tool`/`slate-vision` remain zero-copy compatibility aliases for one release. | Use the official `qwen3.5:4b` (vision + tools + thinking in one model) and drop the separate vision model | §1.1, 0.8 |
| D-5 | Mic capture path | Frontend `getUserMedia` (echo cancellation for barge-in) → raw-body `audio_chunk` IPC, as in the original voice contract | Rust `cpal` capture/playback; frontend gets levels/transcripts only | §4, §5.6 Voice, 4.7, 4.8 |
| D-6 | Change review model | Edits apply immediately; review = keep or Revert, per file and per hunk (`revert_file(changeId, hunkIndex?)`) | Slate-style Accept/Reject before applying | §3.2, 2.3, 3.3 |
| D-7 | Voice scope in v1 | Conversational voice mode only (stage + pill); no dictation, no screen share | Add push-to-talk dictation and/or share | §5.6, 4.8 |
| D-8 | API providers / API Keys UI in v1 | Local-only UI; provider trait frozen in 1.2; secrets + OpenAI-compatible adapter in Task 5.3 behind a flag | Ship providers in Phase 1 | 1.2, 5.3, §5.6 Settings |
| D-9 | Profiles | Dropped from v1; the rail avatar slot opens About/Settings | Local profiles as separate settings sets | §5.6 LeftRail |
| D-10 | Headless UI library | Radix Primitives + Floating UI | Hand-rolled primitives | 0.5 |
| D-11 | Mono font | JetBrains Mono default; Google Sans Code optional | Google Sans Code default | §5.2 |
| D-12 | Brand mark | Port Slate's dot-matrix wordmark/squircle as "slate." | New mark | 0.4, `brand.ts` |
| D-13 | Native context menu | Suppressed except in text inputs and the terminal | Keep WebView default | 0.5 |
| D-14 | Inspector DOM picker | Deferred to Task 4.3b (v1.1); "Pick element" hidden behind an `inspector` flag | Ship in v1 | 4.3, §5.6 Run |
| D-15 | Release optimisation | `opt-level = "s"` (size target; inference runs in Ollama/ORT, not Slate's code) | `opt-level = 3` (scaffold default) | 4.6 |
| D-16 | macOS | Out of v1 (no NVIDIA GPU path); macOS-specific title-bar rules kept in §5 for later | Ship a CPU-less, voice-less macOS build | 4.6, 5.1 |

---

## Phase 0 build order for this container

The build container is Linux (Ubuntu 24.04, x86_64, no GPU). It has Rust 1.97, Node 22.23, git, and `libwebkit2gtk-4.1-dev 2.52.6`. A scaffolded Tauri 2.13 app **type-checks and builds** here (Appendix A: `cargo check` and a debug `cargo build` succeed, linking against WebKitGTK, once the `protocol-asset` feature matches `tauri.conf.json`). The owner's Windows machine (GTX 1060 6 GB, driver 582.78, model backup on disk) is the only place GPU, ONNX and model-path work can be proven.

**Build and test here (Linux), in this order**
1. Task 0.1 scaffold + CI skeleton: `cargo check`/`cargo test`, `npm test -- --run`, `vite build` (chunk test), `check-tokens`. Keep `protocol-asset` in sync with `assetProtocol.enable`.
2. Task 0.2 contract + `export_bindings` test + bindings drift check.
3. Task 0.3 Ollama client against the **axum mock Ollama** (all fixtures), process guard (Unix `ProcessSession` path, `PR_SET_PDEATHSIG`).
4. GUI Tasks 0.4 → 0.5 → 0.6 against `vite --mode mock` + Vitest + Playwright (Chromium; WebKit project as a WebKitGTK stand-in).
5. Phase 1–4 backend logic that is OS-neutral: persistence/migrations, request builder, NDJSON parser (proptest), sandbox (Unix cases), grep, snapshots, attachments, `GitCmd` + checkpoints + restore (real git in temp dirs), agent loop with mock Ollama, preview server/proxy, MCP stdio stub, PTY with `sh`.
6. `npm run tauri build` for deb/AppImage (tier 2) and a headless smoke via `tauri-driver` + `xvfb-run` if WebKitWebDriver is installed.
7. Optional: install `ollama` (Linux, CPU) **only** to test the HTTP contract and import flow with a tiny model. This never validates GPU rules and is not a product path.

**Only on the owner's Windows machine**
- Task 0.7 GPU/ORT spike: `nvidia-smi` static probe, FP16-vs-FP32 matmul, CUDA 12 vs DirectML EP, node-to-EP assignment logging, STT/TTS/LLM gates (§1.1).
- Task 0.8 model import from `C:\Users\you\Documents\Slate-Models\models` (Modelfiles, `ollama create`, `/api/show` capabilities, `size_vram == size`).
- `MANIFEST.json` / `manifest.json` SHA-256 verification against the real files (the logic is unit-tested here with fixtures).
- Job Object / `CREATE_NO_WINDOW` / ConPTY tests (`#[cfg(windows)]`), NTFS ADS and device-name sandbox cases, `pwsh` shell tool.
- Task 4.7 voice pipeline live tests, `GpuBroker` spill tests, sustained-throttle gates; results go to `docs/PERF.md`.
- NSIS installer build, WebView2 behaviour (mic permission, Ctrl+W/Ctrl+N interception), GPU runtime pack layout.

**Rule:** anything that needs the GPU, ORT CUDA/DirectML, Ollama with real models, or the owner's paths sits behind `SLATE_LIVE=1` / the `gpu-tests` cargo feature, so the Linux CI stays green and honest.

---

## 0. How To Use This Document

There are two parallel workstreams:

1. **Backend agent** — owns everything under `src-tauri/**`, generates `src/shared/bindings.ts`, exposes the commands/channels/events listed in §4, and owns the agent runtime (tool schemas, system prompt, approvals) in `src-tauri/src/services/agent/`.
2. **GUI agent** — owns `src/design/**`, `src/primitives/**`, `src/overlays/**`, `src/components/**`, `src/voice/**`, `src/hooks/**`, `src/lib/**`, `src/store/**`, `src/chat/**`, `src/agent/agentClient.ts`, `src/shared/uiTypes.ts`, `src/dev/**`, `e2e/**`, and consumes the generated bindings. **Never hand-edit `src/shared/bindings.ts`.**

Both workstreams must agree on the Shared Contract in §3 and the Command/Channel/Event API in §4 before writing feature code. This document is the contract.

**Recommended execution:** Subagent-driven. Each task below has its own test cycle and commit. A fresh reviewer checks each task before the next starts. The Rust↔TS interfaces are tightly coupled and the sandbox/process/Git/agent code is security-sensitive, so per-task review is worth the cost.

**Design reference:** the Slate prototype (`slate_workspace.html`, `app.js`, `styles.css`) is copied into `docs/design-reference/` with screenshots at 1440×900 and 1024×700, dark and light. Port the design, not the code (§5, Task 0.4).

---

## 1. Global Constraints

Every task implicitly inherits these. Exact values are copied from the spec and verified against current Ollama/Tauri docs and crates.io/npm on 2026-12-11.

- Tauri **v2** (`tauri = "2.13"`); never let a crate pull the `3.0.0-alpha` line (`tauri-plugin-log`/`-single-instance` must be pinned to `"2"`). `specta =2.0.0-rc.29`, `tauri-specta =2.0.0-rc.30`, `specta-typescript =0.0.16`. Prove `Channel<T>` export on Day 1 (Task 0.2). If the export breaks, fall back to typed Tauri events and record the decision in `docs/ARCHITECTURE.md`.
- specta-typescript BigInt export behaviour is `Number`. Every u64 crossing IPC (`sizeBytes`, `sizeVramBytes`, `*DurationNs`, `maxContextLength`) is documented as < 2^53. A binding test pins this.
- React **19**, Vite **8**, `tsconfig.json` strict. `src/shared/bindings.ts` is generated by a `cargo test` and never hand-edited; CI fails on drift.
- Ollama base URL default **`http://localhost:11434`**, Ollama **≥ 0.40**, NVIDIA driver **≥ 570 in the R580 branch** (the last that supports Pascal). **All** Ollama HTTP happens in Rust through the `HttpEgress` wrapper, which only allows the Ollama base URL and enabled provider endpoints. A non-loopback Ollama URL needs an explicit "remote" toggle with a warning. No telemetry. Shell and MCP children are not egress-controlled in v1 (documented).
- Context length: `AppSettings.contextLength` (default **`32768`**) is a **ceiling**. Every request sends explicit `options.num_ctx = effectiveContext = min(setting, /api/show model_info.<family>.context_length, fitContext)`. `fitContext` is probed once per model (start 16384, halve until `/api/ps size_vram == size`) and persisted per model; keep it stable between turns so prefix caching survives. Ollama docs recommend **`64000`** for coding/agent tasks — documented as a hint only, since it will not fit a 4.4 GiB budget with the 4B model.
- Thinking: use `/api/show` → `thinking.values` / `thinking.default`; send the exact supported `think` value (`null` for model default). `values: [false]` means "no thinking": hide the toggle. Keep a dual parser for both `message.thinking` and split `<think>...</think>` inside `message.content`. Send assistant `thinking` back in history.
- Capabilities: `/api/show` → `capabilities` array (`tools`, `thinking`, `vision`, `completion`) drives model badges and agent/image guards.
- Telemetry: `/api/ps` exposes `size_vram` and `context_length`; tok/s = `eval_count / (eval_duration_ns / 1e9)` (null when duration is 0); context meter uses **only the latest call** (`promptEvalCount + evalCount`), with cached tokens shown separately from `promptEvalCachedCount` (optional field; older daemons omit it).
- CSP baseline (C-12):
  `default-src 'self'; connect-src ipc: http://ipc.localhost; img-src 'self' asset: http://asset.localhost blob: data: http://127.0.0.1:*; media-src 'self' asset: http://asset.localhost blob: http://127.0.0.1:*; frame-src http://127.0.0.1:*; style-src 'self' 'unsafe-inline'; font-src 'self'; script-src 'self'`.
  The webview can **not** fetch loopback ports. Preview/proxy servers authenticate with a per-session token exchanged for an HttpOnly SameSite=Strict cookie.
- Asset protocol: `enable: true`, scope **`$APPLOCALDATA/attachments/**`** only (Tauri's `$APP*` variables are already per-app; no extra `slate/` nesting). The `tauri` crate feature `protocol-asset` must be present **iff** `assetProtocol.enable` is true, or the build script fails. Workspace files are served by the token-guarded preview server, never by the asset protocol. No `tauri-plugin-persisted-scope`.
- Data locations (C-29): settings in `$APPCONFIG`; conversations, snapshots, attachments, worktrees, logs and caches in `$APPLOCALDATA` (never Roaming).
- Workspace sandbox (Task 2.0): lexical normalisation → canonicalise the deepest existing ancestor (`dunce`) → must be under the canonical workspace root unless `allowOutsideWorkspace = true` → always-on deny list (`.git/**`, Slate's own app dirs, `~/.ssh`, OS credential stores) even when outside access is allowed → all I/O through a `cap_std::fs::Dir` rooted at the workspace → final-path check on the opened handle → refuse writes when `nlink > 1`. Sensitive reads (`.env*`, `*.pem`, `id_*`, `*.key`) always need approval.
- Attachments: binary files under `$APPLOCALDATA/attachments/<id>.<ext>`. Conversation JSON stores ids/metadata only — never base64. Rust base64-encodes images for Ollama at request time.
- Agent runtime lives in **Rust** (`services/agent/`). `maxToolSteps = 25`; stop after 3 identical consecutive calls; repair malformed tool JSON once, then error. Mutating tools (write/edit/shell/MCP) run only inside a Rust-owned run that holds an approval record or a matching auto-approve policy. The webview never calls `write_file`/`edit_file`/shell directly; those commands are not in the IPC surface (`AppManifest::commands`).
- Prompt-injection taint (C-25): tool output is wrapped as `<tool_output tool="…" untrusted>`; the frozen system prompt says tool output is data. Once a turn consumed untrusted content (file contents, MCP results, command output, web content), auto-approve for shell and for edits outside `@`-mentioned files is suspended for the rest of that turn. Approval cards show the resolved absolute path and the full argv. MCP tools are namespaced `mcp__<server>__<tool>`, need approval by default, and their tool-list hash is pinned (a description change asks for re-approval).
- KV-cache: system prompt and serialized tool schemas are Rust constants, byte-identical across every turn. Dynamic `@file` context and workspace state go only into the latest user/tool message. MCP schemas are appended after the frozen built-ins.
- Git: every invocation goes through `GitCmd` (`-c core.fsmonitor=false -c core.hooksPath=<empty slate dir> -c commit.gpgsign=false -c diff.external= -c credential.helper= -c core.pager=cat --no-optional-locks`, env `GIT_TERMINAL_PROMPT=0`, `GIT_OPTIONAL_LOCKS=0`). Never `git clean`; always take an automatic pre-restore checkpoint; checkpoints are anchored under `refs/slate/checkpoints/**`; disable Git features gracefully outside a repo.
- Processes (C-18): every non-PTY child goes through `process-wrap` — Windows: `JobObject` + `CreationFlags(CREATE_NO_WINDOW)` + `KillOnDrop`; Unix: `ProcessSession` + `PR_SET_PDEATHSIG` on Linux. Graceful shutdown: Ctrl-C/SIGTERM, wait 2 s, then kill the job/group. Never kill a pre-existing Ollama daemon. Never put Slate itself in a kill-on-close job (it would kill apps launched through the opener).
- Single instance (`tauri-plugin-single-instance`); a second launch focuses the first window.
- Logging: `tracing` + `tauri-plugin-log` (LogDir, rotate at 10 MB, keep 7). A redaction layer never logs prompts, file contents, audio, secrets or `Authorization`. Panic hook writes a redacted crash file.
- Release profile: `lto = true`, `codegen-units = 1`, `strip = true`, `panic = "unwind"`, `opt-level = "s"` (**Decision (default chosen): D-15**). Target: **`slate.exe` 10–18 MB** with ORT loaded dynamically (`load-dynamic`). The GPU runtime pack (CUDA 12 + cuDNN ≈ 1 GB, or DirectML ≈ 20 MB) and the NSIS installer (WebView2 bootstrap) have separate budgets. Models and the GPU pack are never stored in the install dir.
- No list virtualization until a thread exceeds **80 messages**; use `React.memo` + CSS `content-visibility: auto` and an rAF-batched stream controller first.
- Color (**Decision (default chosen): D-1**): neutral by default; hue never carries meaning alone. Dark, Light and OLED are strictly neutral (OKLCH chroma < 0.01 except `--status-*`). Tinted themes only tint surfaces. Status hues come only from `--status-ok/warn/danger` and always with icon + text + border. Enforced by `scripts/check-tokens.mjs`.
- **No Python in the shipped app.** Runtime inference must use Rust, C++, GGML/GGUF, or ONNX Runtime. Python is allowed only as a build-time conversion tool, never as a runtime dependency.
- Platforms (**Decision (default chosen): D-16**): Windows 10/11 x64 is tier 1; Linux x64 (deb/AppImage, WebKitGTK ≥ 2.44) is tier 2 with voice gated on CUDA; macOS is out of v1.
- Verification commands: `cargo test --manifest-path src-tauri/Cargo.toml`, `npm test -- --run`, `npm run test:e2e` (Playwright, mock mode), `node scripts/check-tokens.mjs`, `node scripts/check-bindings.mjs`, `npm run tauri dev`, `npm run tauri build`. Live suites: `SLATE_LIVE=1 cargo test --features gpu-tests` (owner's machine only).

### 1.1 Local Model Inventory

All local weights live under the **`modelRoot`** setting, defaulting to:

`C:\Users\you\Documents\Slate-Models\models`

`modelRoot` is validated against `MANIFEST.json` at startup; an invalid root disables voice/vision with a typed error and a Settings link instead of crashing.

| Role | Path | Notes |
|---|---|---|
| Primary LLM | `llm\chat-Qwen3.5-4B-Uncensored-Aggressive-Q4_K_M.gguf` | 2.71 GB GGUF chat model |
| Router | `router\router-LFM2.5-230M-Q8_0.gguf` | 246.6 MB intent/router model |
| Tool calling | `tool\tool-LFM2.5-1.2B-Nova-Function-Calling-Q4_K_M.gguf` | 730.9 MB function-calling model |
| Vision | `vision\Qwen2.5-VL-3B-Instruct-Q4_K_M.gguf` + `vision\mmproj-Qwen2.5-VL-3B-Instruct-Q8_0.gguf` | 1.93 GB + 0.84 GB |
| STT | `stt\parakeet-ultra\` | **Parakeet Ultra** (moondream post-train of NVIDIA `parakeet-tdt-0.6b-v3`), 0.6B FastConformer TDT, CC-BY-4.0; Slate uses **English only**. `encoder-model.fp16.onnx` (1,218,263,142), `decoder_joint-model.onnx` (72,522,409, prediction net + TDT joint fused), `vocab.txt` (8,193 lines), `config.json` (`nemo-conformer-tdt`, 128 features, subsampling 8), `LICENSE` |
| TTS | `tts\chatterbox-nano-v2\` | Chatterbox Nano 110M (Resemble AI, MIT), English, zero-shot cloning, 4-graph ONNX in `onnx\`; `tokenizer.json` + `tokenizer_config.json` at folder root; `manifest.json`, `SHA256SUMS`, `LICENSE` alongside |

**Backup layout:** the tree is `models\{llm,router,tool,vision,stt,tts}` with kebab-case folders (no spaces). `MANIFEST.json` at the backup root covers all 21 files with byte length + SHA-256 and is the integrity source of truth; re-verify it at startup and on every model swap. Kokoro and the faster-whisper tree have both been deleted.

**TTS decision:** Kokoro is retired. Chatterbox **Nano** (110M) was chosen over Turbo (350M) for VRAM and latency on the 6 GB GTX 1060. Resemble publishes no official ONNX for Nano, so use the community export **`KitsuMate/chatterbox-nano-v2-onnx`**, which is built from the exact upstream checkpoint (`71ccd1d`) and is the only Nano export offering both an FP32 and an INT8 layout of the same 4-graph interface. The old `models\kokoro\kokoro-v1.0.onnx` and `models\kokoro\voices\voices-v1.0.bin` are retired.

**Nano vs Turbo quality:** Nano is smaller/quicker but weaker on prosody and long-utterance stability than Turbo. If voice quality becomes a blocker, swapping in `ResembleAI/chatterbox-turbo-ONNX` is a drop-in at the graph level (same 4 roles), only weights and sizes change.

**No-Python runtime:** the app must not ship or invoke Python. TTS runs through ONNX Runtime from Rust (`ort`) behind `start_voice_session` / `stop_voice_session`. The Nano package is a 4-graph contract — `speech-encoder`, `embed-tokens`, `language-model`, `conditional-decoder` — which mirrors the Turbo ONNX export, so one Rust runner covers both. Reference implementations: `nishkmg/chatterbox-nano-api` (4-graph runner), `4-alokk/chatterbox-go-nano` (Go + ORT), `DDATT/Chatterbox-turbo-cpp`, `srv1n/cbx` (Rust CLI). Run the installed FP32 graphs on the GTX 1060; there is no CPU inference path.

**Chatterbox Nano ONNX set:** repo `KitsuMate/chatterbox-nano-v2-onnx`, on disk at `models\tts\chatterbox-nano-v2\`, both layouts share `tokenizer.json` + `tokenizer_config.json`.
- **FP32 / GPU layout — installed (~1.885 GB):** `onnx/speech_encoder.onnx` (552,215,036), `onnx/embed_tokens.onnx` (174,611,039), `onnx/language_model.onnx` (385,957,429), `onnx/conditional_decoder.onnx` (1,889,468) + `onnx/conditional_decoder.onnx_data` (768,593,792). All verified against upstream SHA-256.
- **INT8 / CPU layout — not installed (~0.525 GB extra):** adds `onnx/language_model_int8_mixed.onnx` (39,357) + `.onnx.data` (208,307,372) and `onnx/conditional_decoder_int8.onnx` (4,739,674) + `.onnx.data` (312,292,224), reusing the same speech encoder and embeddings. Not installed and not planned — there is no CPU inference path.
- Verify every file against `manifest.json` (SHA-256 + byte length) before session creation. Do not download the PyTorch `s3gen.safetensors`, `s3gen_meanflow.safetensors`, `conds.pt`, `ve.safetensors`, or `t3_nano_v1.safetensors` files.


**GPU-only constraint (hard):** every model runs on the GPU. No CPU inference, no CPU fallback, no CPU-quantized artifacts. The target is a single NVIDIA GTX 1060 6 GB, compute capability 6.1 (Pascal), driver 582.78 (R580 branch, the last that supports Pascal — do not upgrade past R580). Usable VRAM is ~6,144 MiB minus ~1,262 MiB held by the desktop and ~300 MiB of CUDA context/allocator overhead — budget **~4.4 GiB**, not 6 GiB. Slate's own process adds a **second** CUDA context for ORT (~250–300 MiB) whenever an STT/TTS session exists; the broker subtracts it.

**What "no CPU inference" means (C-22):** every **neural-network compute node** (MatMul, Gemm, Conv, Attention, LSTM, and fused equivalents) runs on the GPU execution provider. Pre- and post-processing — mel frontend, tokenisation, sampling, resampling, shape/control ops that ORT always places on the CPU EP — are allowed on the CPU. Enforcement: at ORT session creation, log node-to-EP assignment (verbose log or profiling) and **fail session creation** if any compute node lands on the CPU EP. For Ollama, enforcement is `size_vram == size` in `/api/ps` after every load (a CPU/GPU layer split shows up as `size_vram < size`).

Weight footprint, and why not everything can be resident:

| Model | Weights (GiB) |
|---|---|
| Chat LLM (Qwen3.5-4B Q4_K_M) | 2.52 |
| Router (LFM2.5-230M Q8_0) | 0.23 |
| Tool (LFM2.5-1.2B Q4_K_M) | 0.68 |
| Vision (Qwen2.5-VL-3B Q4_K_M + mmproj) | 2.59 |
| STT (Parakeet Ultra) | 1.20 |
| TTS (Chatterbox Nano FP32) | 1.75 |
| **All six** | **8.97** |


So the GPU is a **cache, not a home**. The **`GpuBroker`** (C-04) owns the budget and knows two kinds of tenant:

- **External tenants — Ollama models** (chat LLM, vision, later router/tool). Their weights live inside the Ollama process, not Slate's. Slate steers them only through `keep_alive`, explicit unload (`/api/generate` with `keep_alive:0`), `num_ctx`, and `/api/ps`. After every load the broker asserts `size_vram == size`. If not: step `num_ctx` down to the next fit level, or evict in-process tenants, then reload. If that still fails, refuse with `AppError::GpuBudget` (never silently run split on CPU).
- **In-process tenants — ORT sessions** (STT Parakeet, TTS Chatterbox Nano). Created on demand and dropped to free VRAM. The OS page cache keeps their files warm, so recreating a session is mostly a PCIe upload (~0.2 s per 2.5 GB at PCIe 3.0 x16) plus session init — measured in Task 0.7.

Residency policy:

- **Resident:** the chat LLM (2.52 GiB + KV) is the only long-lived tenant — reloading it per turn is the one cost that cannot be hidden.
- **Leased:** STT is created on capture and dropped before the LLM turn if the budget needs it; TTS is created on speak and dropped before the next capture.
- **Exclusive:** Vision needs 2.59 GiB, so it evicts the chat LLM while an image is being analysed and restores it afterwards. Do not promise concurrent chat + vision.
- **Voice turns** (**Decision (default chosen): D-3**): LLM 2.52 GiB + KV/compute (~0.4) + TTS 1.75 GiB + ORT context/arena (~0.3) ≈ 5.0 GiB, above the 4.4 GiB budget. So the default is **sequential**: the reply finishes, then TTS is leased; when the broker sees the two don't fit, the LLM is unloaded before TTS and reloaded on the next user turn (+1–3 s, measured in 0.7). Streaming TTS during generation is only enabled if Task 0.7 proves both fit.
- **Router/tool** models are deferred past v1 (C-38): no task, no VRAM reservation; files stay in the manifest.

**Pascal FP16 warning:** compute capability 6.1 runs FP16 arithmetic at 1/64 of FP32. The installed Parakeet encoder is FP16-only, and the Nano TTS graphs are FP32. Benchmark STT encoder latency before assuming it is fast; if FP16 is the bottleneck, the fix is a different encoder export, not a CPU downgrade.

**Runtime prerequisites (none currently installed):** no CUDA toolkit, no cuDNN, no Rust toolchain, no Ollama, no Python on the target machine. Required for v1: Ollama ≥ 0.40 (its CUDA v12 runner supports compute 5.0+ with driver ≥ 570), the NVIDIA R580 driver, and the **GPU runtime pack** chosen by Task 0.7 (**Decision (default chosen): D-2**):
- (a) ORT CUDA EP built for **CUDA 12.x** (`ORT_CUDA_VERSION=12`) plus `cudart`, `cublas`/`cublasLt` and **cuDNN 9 for CUDA 12** DLLs shipped next to the app (≈ 1 GB, separate download), or
- (b) ORT **DirectML** EP (still GPU, D3D12; ≈ 20 MB, no CUDA DLLs). Preferred if it is within 1.5× of CUDA on the STT/TTS gates. Check DirectML's current maintenance status during the spike before committing to it.
- **Never bundle CUDA 13 libraries**: CUDA 13 has no Pascal (sm_61) kernels, and ORT ≥ 1.27 GPU packages default to CUDA 13, so the default download fails at runtime on a GTX 1060.
- The pack is loaded with `ort`'s `load-dynamic`. A missing or wrong pack surfaces a typed error in Settings → Voice; it never degrades to CPU.

**Measured host facts:** PCIe 3.0 x16 (max and current), 15.75 GB/s theoretical, ~12–13 GB/s real — so a 2.5 GB weight upload is ~0.2 s. Driver reports CUDA 13.0. SM max clock 1,911 MHz, memory 4,004 MHz, 140 W power limit, Pascal architecture.

### GPU memory fallback ladder

Never degrade to CPU inference. When VRAM runs out, spill downward but keep executing on the GPU:

1. **Evict a tenant.** Cheapest fix. Drop the least-recently-used in-process tenant (TTS/STT), or unload an idle Ollama model (vision), then retry the allocation/load. Preferred whenever the missing amount is smaller than the evicted model.
2. **Lower `num_ctx`.** Step the chat model to the next fit level (16384 → 8192 → 4096) and reload; record the new `fitContext`. Shown in the Session pane, never silent.
3. **Refuse and report.** If 1–2 fail, return `AppError::GpuBudget` and surface "GPU memory exhausted, close other GPU apps" with a designed error row and toast. Do not silently switch to CPU, and do not accept an Ollama CPU/GPU split.

**User option, not a tier:** the Windows driver policy `CUDA - Sysmem Fallback Policy` = *Prefer Sysmem Fallback* (NVIDIA Control Panel → Manage 3D settings) lets the driver page VRAM into system RAM while still executing on the GPU (3–10× slower on the spilled portion). Document it in Settings → Models & Runtime and diagnostics; Slate does not rely on it. The old "host-RAM LRU" tier is removed — the OS page cache owns host RAM.

Log which tier was used per turn (`SpillEvent { tier, model, at }`) so the Session pane can show spill events instead of hiding them.

### GPU speed validation (Pascal, compute 6.1)

FP16 arithmetic on Pascal runs at **1/64 of FP32** — GTX 1060 is roughly 4.4 TFLOPS FP32 and ~0.07 TFLOPS FP16, so FP16 tensors save memory but do not accelerate math. Validate in three passes, cheapest first.

1. **Static probe (no toolchain needed).** `nvidia-smi --query-gpu=compute_cap,clocks.max.sm,pcie.link.gen.current,pcie.link.width.current --format=csv` and confirm `6.1`, PCIe 3.0 x16. If any of those differ, the budget in this section is wrong.
2. **Synthetic FP16-vs-FP32 probe.** Once `ort` is wired up, run one 4096×4096 matmul in FP32 and the same in FP16 through the CUDA EP, timed over ≥50 iterations after a warmup. Expect FP32 near 4 TFLOPS and FP16 far *below* it. If FP16 matches or beats FP32, the EP is promoting to FP32 internally — fine for memory, but it means FP16 graphs buy nothing but VRAM.
3. **Real-model gates.** Measure with the GPU under load and `nvidia-smi dmon -s um` running:
   - STT: real-time factor on 10 s and 20 s clips. Gate: **RTF ≤ 0.5** (10 s audio decoded in ≤ 5 s).
   - TTS: time to first audio chunk and RTF. Gate: **first chunk ≤ 700 ms**, RTF ≤ 1.0.
   - LLM: tok/s with a 4K-token context in use. Gate: **≥ 20 tok/s** for acceptance, ≥ 12 tok/s usable.
   - Sustained: 5 minutes of continuous inference, watching `clocks.sm` — Pascal throttles from 1,911 MHz toward ~1,500 MHz under load. Gates are measured at the throttled clock, not the boost clock.

Record all results in `docs/PERF.md` so a regression is visible when the model or driver changes.

**STT runtime:** Parakeet Ultra runs from Rust through ONNX Runtime (`ort`), or via `parakeet-rs` / `onnx-asr`, which already accept this exact v3-style graph set. It is one offline transducer — encoder, decoder+joiner — for 16 kHz mono audio. No Python, no CTranslate2, no `model.bin`.

- **Provenance (verified byte-for-byte):** the folder is exactly `beshkenadze/parakeet-ultra-onnx`, whose encoder and `vocab.txt` are copied unmodified from `Olicorne/parakeet-tdt-0.6b-v3-ultra-onnx` rev `2255ffe645eb3fa5aca3dd7856b81c5bd4a42c93` and whose decoder is that repo's fp32 decoder merged with its external `.onnx.data` (outputs bit-identical, no weight changed). `vocab.txt` is also byte-identical to upstream `csukuangfj/sherpa-onnx-nemo-parakeet-tdt-0.6b-ultra/tokens.txt`.
- **Mel frontend is part of the contract:** 128-bin log-mel the NeMo way — `floor(samples / 160)` frames, 400-sample window centered inside a 512-point FFT. Emitting one extra frame drops words at the end of a chunk.
- **Chunking:** split on silence into 15–24 s segments with ~2 s overlap. Never use fixed windows; whole-clip decoding degrades badly and grows memory (37.65% WER and +2.3 GB RSS on a 184 s clip versus 9.54% at 15 s chunks).
- **Language default:** Slate ships **English only**. The model is multilingual (25 languages) but no language routing, no additional STT model, and no language detection are implemented.
- **Frozen model set:** the current `encoder-model.fp16.onnx` + `decoder_joint-model.onnx` + `vocab.txt` + `config.json` are final. No v2 model, no INT8 tarball, no replacements — do not add or remove model files.
- **Naming quirk:** runtimes that look for `encoder-model.onnx` want the fp16 file under that name — pass the explicit path or add an NTFS hardlink rather than copying 1.2 GB.
- **Licence:** CC-BY-4.0 requires visible attribution to NVIDIA (`parakeet-tdt-0.6b-v3`), moondream (`parakeet-ultra`), Olicorne (ONNX export) and the re-host; surface it in the app's About/licences screen and ship the `LICENSE` file.

Whisper/faster-whisper is no longer part of the stack; do not reintroduce `model.bin` CTranslate2 weights.

The voice contract is unchanged in content and changed in transport: 16 kHz PCM16LE mono input in 100 ms chunks (`audio_chunk`, raw IPC body), `transcription_delta` for STT, `speech_audio_chunk` for TTS, fixed 24-value `audio_level`, and no persisted audio. The three outputs are now variants of one `Channel<VoiceEvent>` per voice session instead of global events (C-15, §4.3).

---

## 2. Review Focus

Eight failure modes the spec implies but that no single feature task fully covers. Each has a pinning test in its owning task.

1. **Split/partial NDJSON, `<think>` split across chunks, tool calls split across chunks, malformed tool JSON.** Expected: no crash, no lost tokens, tool JSON repaired once then surfaced as an error block. Pinned in **Task 1.3** (proptest: split at every byte boundary) and **Task 3.2**.
2. **Model or injected file asks to read/write `~/.ssh`, `.gitconfig`, `.git/hooks/*`, Slate's own settings, or escapes via `..`/symlink/hardlink/ADS/device name/UNC; new-file creates through a symlinked parent.** Expected: rejected by Rust before any I/O. Pinned in **Task 2.0**.
3. **Context meter summing `promptEvalCount` across a 10-step agent turn.** Expected: shows only the latest call. Pinned in **Task 1.5** and **Task 3.2**.
4. **Checkpoint restore in a dirty repo, with staged changes, files added after the checkpoint, or a non-repo folder; checkpoint older than `gc.pruneExpire`.** Expected: pre-restore checkpoint first, real index untouched, untracked `.env` preserved, later-added tracked files removed (recoverable from the safety checkpoint), never `git clean`, refs survive `git gc --prune=now`, graceful disable outside Git. Pinned in **Task 3.4** and **Task 3.5**.
5. **App exit (or crash) with spawned `pwsh.exe`/`node.exe`/MCP/Ollama.** Expected: child trees die, pre-existing Ollama survives. Pinned in **Task 0.3**, **Task 4.1**, **Task 4.2**, **Task 5.2**.
6. **Opening a hostile repo** (`core.fsmonitor`, `core.hooksPath`, `diff.external`, `gpg.program` set in `.git/config`). Expected: none of them executes on any Slate git call. Pinned in **Task 3.4**.
7. **Webview compromise / prompt injection** (XSS in rendered markdown, a preview iframe, or tool output telling the model to run a shell command). Expected: the webview cannot invoke a mutating tool without a Rust-held approval; taint suspends auto-approve for the turn. Pinned in **Task 3.1** and **Task 3.8**.
8. **Audio persistence.** Expected: no PCM, `AudioChunk` or base64 audio in conversation JSON, snapshots, logs or crash reports. Pinned in **Task 4.7** and **Task 4.8** (VOICE-PERSIST).

---

## 3. File Map & Shared Contract

### 3.1 File Map

```text
slate/
├── package.json, vite.config.ts, tsconfig.json, index.html, vitest.config.ts, playwright.config.ts
├── scripts/check-bindings.mjs, scripts/check-size.mjs, scripts/check-tokens.mjs, scripts/build-icons.mjs
├── .github/workflows/ci.yml
├── README.md, docs/ARCHITECTURE.md, docs/PERF.md, docs/design-reference/ (Slate prototype + screenshots)
├── models/modelfiles/                  # generated Modelfiles (Task 0.8); weights stay under modelRoot
├── e2e/                                # Playwright (ported qa/scripts), runs against vite --mode mock
├── src/
│   ├── main.tsx, App.tsx, bootstrap.ts
│   ├── shared/
│   │   ├── bindings.ts                    # GENERATED — DO NOT EDIT
│   │   └── uiTypes.ts                     # frontend-only transient UI state (§3.3)
│   ├── design/
│   │   ├── tokens.css, themes.css, density.css, motion.css, fonts.css, base.css
│   │   ├── themes.ts                      # THEMES[] {id,label,tone,swatch}
│   │   ├── applyAppearance.ts             # data-theme/tone/density/font-size/motion; themechange event
│   │   ├── brand.ts                       # product strings
│   │   └── icons/                         # GENERATED (Task 0.6): sprite.svg, Icon.tsx, AnimatedIcon.tsx, names.ts, animated.css
│   ├── store/
│   │   ├── createAppStore.ts              # slices combined; factory for tests
│   │   ├── slices/{workspace,settings,layout,chat,stream,composer,approvals,models,voice,toasts}.ts
│   │   └── persistenceMiddleware.ts       # debounced save_workspace / update_settings / conversation_save
│   ├── agent/
│   │   └── agentClient.ts                 # agent_run + Channel<AgentEvent> → store; agent_resolve_approval (loop lives in Rust)
│   ├── chat/                              # non-visual chat logic
│   │   ├── streamController.ts            # Channel → rAF batch → store
│   │   ├── parseTrigger.ts                # @ and / token rules (CHAT-4)
│   │   └── telemetry.ts                   # tokensPerSecond, contextFraction
│   ├── voice/
│   │   ├── useVoiceSession.ts, micCapture.ts, ttsPlayer.ts, visualizer/{orb,wave,pillars}.ts
│   │   └── components/{VoiceStage,VoicePill,VoiceControls,VoiceSettingsPopover,VoiceVisualizer,VoiceStatus}.tsx
│   ├── hooks/
│   │   ├── useStickToBottom.ts, useComposerHeight.ts, useFocusReturn.ts, useInert.ts
│   │   ├── useGlobalShortcuts.ts, useTauriEvent.ts (await listen + cleanup), usePanelSizes.ts, useAppearance.ts
│   ├── lib/
│   │   ├── commands.ts                    # one command registry (palette, menus, shortcuts sheet, tooltips)
│   │   ├── shortcuts.ts                   # ShortcutRegistry: register, record, detectConflicts, format per-OS
│   │   ├── confirmOrUndo.ts, clipboard.ts, platform.ts (os, isMac)
│   ├── primitives/                        # behavior + token CSS modules
│   │   ├── Button, IconButton, Toggle, Select, Slider, TextField, Kbd, Chip, Badge, ProgressBar, ContextRing
│   │   ├── Tooltip, Menu, ContextMenu, Popover, Tabs, Dialog, Splitter, VisuallyHidden
│   │   └── LayerStack.ts
│   ├── overlays/
│   │   ├── CommandPalette.tsx, ShortcutsSheet.tsx, ConfirmDialog.tsx, Toaster.tsx, ImageViewer.tsx
│   ├── components/
│   │   ├── brand/{Wordmark,BrandMark,BootSplash}.tsx
│   │   ├── layout/{TitleBar,TitleMenus,ProjectTabs,WindowControls,LeftRail,LeftDrawer,RightDrawer,BottomTerminal,TerminalView}.tsx
│   │   ├── drawer/{ThreadsPane,HistoryPane,FilesPane,FileTree}.tsx
│   │   ├── chat/
│   │   │   ├── ChatStage.tsx, ChatHeader.tsx, MessageList.tsx, MessageItem.tsx, EmptyState.tsx, LatestPill.tsx, DropOverlay.tsx
│   │   │   ├── PromptCapsule.tsx, MentionMenu.tsx, SkillMenu.tsx, RuntimeChip.tsx, RuntimePopover.tsx, AttachmentChips.tsx, QueuedChip.tsx
│   │   │   ├── ToolApprovalCard.tsx, ActivityTray.tsx
│   │   │   └── blocks/{ThinkingBlock,TextBlock,CodeBlock,ToolCallRow,ToolCallCard,ToolResultBlock,FileDiffBlock,ImageBlock,StoppedRow,ErrorRow,VariantSwitcher,MessageActions,MessageFooter}.tsx
│   │   ├── workspace/{SessionChanges,DiffView,FilePreviewer,LiveViewer,SessionPane}.tsx
│   │   └── settings/
│   │       ├── SettingsView.tsx, SettingRow.tsx, keywords.ts
│   │       └── sections/{General,Appearance,ModelsRuntime,Voice,Permissions,Extensions,Workspace,Shortcuts,About}.tsx
│   ├── dev/mockBackend.ts                 # vite --mode mock only: replays Slate flows over the commands/channels/events surface
│   └── test/{setup.ts,ipc.ts,render.tsx}
└── src-tauri/
    ├── Cargo.toml, build.rs (AppManifest::commands allowlist), tauri.conf.json, capabilities/main.json
    ├── tests/
    │   ├── common/mod.rs                 # mock Ollama (axum), temp git repos, fixture trees
    │   ├── bindings.rs                   # export_bindings + drift check
    │   ├── ollama_parser.rs, request_builder.rs
    │   ├── sandbox.rs, grep.rs, snapshots.rs
    │   ├── git_checkpoint.rs, git_hostile_repo.rs
    │   ├── agent_loop.rs, shell_tool.rs
    │   ├── preview_proxy.rs, pty.rs, process_guard.rs, mcp.rs
    │   └── live_gpu.rs                   # #[cfg(feature = "gpu-tests")], SLATE_LIVE=1
    └── src/
        ├── main.rs, lib.rs, models.rs, error.rs, state.rs
        ├── commands/
        │   ├── mod.rs, ollama.rs, workspace.rs, conversations.rs, fs.rs, attachments.rs
        │   ├── agent.rs, git.rs, terminal.rs, server.rs, skills_mcp.rs, voice.rs, diagnostics.rs, secrets.rs
        └── services/
            ├── ollama_bridge.rs, ollama_meta.rs, ollama_daemon.rs, model_registry.rs
            ├── provider.rs, request_builder.rs, http_egress.rs
            ├── persistence.rs, migrations.rs, logging.rs
            ├── sandbox.rs, file_watcher.rs, grep.rs, snapshots.rs
            ├── git.rs (GitCmd, checkpoints, restore, worktrees)
            ├── agent/{mod.rs, run.rs, registry.rs, policy.rs, approvals.rs, repair.rs, prompt.rs, tools/{fs.rs, shell.rs, mcp.rs}}
            ├── preview_server.rs, proxy.rs, dev_server.rs, pty_manager.rs
            ├── process_guard.rs, mcp_host.rs, skills.rs
            ├── gpu_broker.rs
            └── voice/{session.rs, mel.rs, stt_parakeet.rs, tts_chatterbox.rs, chunker.rs, ort_env.rs}
```

Removed from the original map: `src/utils/accentTokens.ts`, `src/utils/smoothWheelScroll.ts`, `layout/TopStatusBar.tsx`, `layout/ModelsPanel.tsx` (now `settings/sections/ModelsRuntime.tsx` + `RuntimePopover`), `src/agent/toolRegistry.ts` and `src/agent/agentLoop.ts` (moved to Rust `services/agent/`).

### 3.2 Shared Contract — `src-tauri/src/models.rs`

All types derive `Serialize, Deserialize, Clone, Debug, specta::Type` and carry `#[serde(rename_all = "camelCase")]`. Every persisted root type carries `schemaVersion: u32`.

```rust
AppSettings {
  schemaVersion: u32,
  ollamaBaseUrl: String = "http://localhost:11434",
  allowRemoteOllama: bool = false,         // non-loopback base URL needs this (HttpEgress)
  defaultModel: Option<String>,
  contextLength: u32 = 32768,              // ceiling; effective = min(this, model max, fitContext)
  thinkingSetting: Option<String>,         // "default"|"off"|"on"| exact /api/show named value
  modelRoot: String,                       // default: documented backup path; validated against MANIFEST.json
  autoApproveReads: bool,
  autoApproveEdits: bool,
  autoApproveShell: bool,
  shellAllowlist: Vec<String>,             // exact argv prefixes, e.g. "npm test", "cargo test", "git status"
  allowOutsideWorkspace: bool = false,
  maxToolSteps: u32 = 25,
  shortcuts: HashMap<String, String>,
  enabledSkills: HashMap<String, String>,  // skill path -> content hash (C-30)
  appearance: Appearance,
  ui: UiPrefs,
  voice: VoicePrefs,
  // REMOVED: themeMode, accentColor
}
Appearance {
  theme: String,          // ThemeId: dark|light|oled|nocturne|moss|dusk|espresso|nord|oceanic|sand|mist|lavender
  followSystem: bool,     // pair = last dark + last light theme
  density: String,        // compact|comfortable|spacious  (default comfortable)
  fontSize: u8,           // 13|14|15|16 (default 14)
  reduceMotion: String,   // system|reduce|full (default system)
  monoFont: String,       // "JetBrains Mono" (default) | "Google Sans Code"
  userAlign: String,      // right|left (default right)
}
UiPrefs {
  drawerOpen: bool, drawerWidth: u16, leftPane: String,          // threads|history|files
  inspectorOpen: bool, inspectorWidth: u16,
  terminalOpen: bool, terminalHeight: u16,
  sendKey: String,        // enter|ctrlEnter
  confirmDestructive: bool, showHints: bool, language: String,
  startup: String,        // restoreLast|newSession
}
VoicePrefs { inputDeviceId: Option<String>, outputDeviceId: Option<String>, micGain: f32, style: String /*orb|wave|pillars*/, startMinimized: bool }

ProjectTabState {
  id: String,
  title: String,
  workspaceRoot: String,
  isWorktree: bool,
  worktreeBranch: Option<String>,
  activeConversationId: Option<String>,
  openFilePath: Option<String>,
  rightDrawerTab: "changes" | "preview" | "run" | "session",   // was preview|changes|live|checkpoints
  bottomTerminalOpen: bool,
}

ChatMessage {
  id: String,
  role: "user" | "assistant" | "tool",
  timestamp: String,                // RFC3339 via chrono
  model: Option<String>,            // the model that produced it (SET-3), never the current setting
  blocks: Vec<MessageBlock>,
  tokenUsage: Option<TokenUsage>,
  attachmentIds: Vec<String>,
  status: "complete" | "stopped" | "error",   // default complete
  error: Option<AppErrorView>,                 // { kind, message }
  variants: Vec<String>, activeVariant: u32,   // sibling assistant replies for Regenerate
  source: "typed" | "voice",
}
Conversation { schemaVersion, id, tabId, title, createdAt, updatedAt, pinned: bool, messages: Vec<ChatMessage> }
ConversationSummary { id, tabId, title, updatedAt, pinned, preview: String, status: Option<String> }

MessageBlock =
  Thinking { id, content, durationMs: Option<u64>, isComplete: bool }
| Text { id, content }
| ToolCall { id, callId, name, argumentsJson, status: ToolCallStatus, category: "read"|"edit"|"shell"|"mcp", resolvedTarget: Option<String> }
| ToolResult { id, callId, output, isError: bool, truncated: bool }
| FileDiff { id, changeId, filePath, preEditHash, hunks: Vec<DiffHunk> }
| ImageAttachment { id, attachmentId, fileName, mimeType }

ToolCallStatus = "pendingApproval" | "running" | "completed" | "denied" | "error"

DiffHunk { oldStart, oldLines, newStart, newLines, lines: Vec<DiffLine> }
DiffLine { kind: "context" | "add" | "remove", text: String }
TokenUsage { promptEvalCount, promptEvalCachedCount: Option<u32>, evalCount, totalDurationNs, evalDurationNs }

AudioChunk { seq: u32, pcmBase64: String, sampleRate: u32, channels: 1, isLast: bool }
// TTS output frames to the frontend (24 kHz PCM16LE mono from Chatterbox; ≤32KB per payload).
// Never persisted. Microphone input does NOT use this type: it is a raw IPC body (§4.1 audio_chunk).

OllamaStreamChunk =
  ThinkingDelta(String)
| TextDelta(String)
| ToolCallRequest { callId, name, argumentsJson }   // callId generated by Rust (Ollama sends none)
| Done(TokenUsage)
| Error(AppErrorView)

ApiToolCall { function: { name: String, arguments: serde_json::Value } }
ApiMessage {
  role: String,                       // system|user|assistant|tool
  content: String,
  thinking: Option<String>,           // assistant thinking sent back in history
  images: Vec<String>,                // attachment ids; Rust base64-encodes at request time
  toolCalls: Option<Vec<ApiToolCall>>,
  toolName: Option<String>,           // for role "tool"
}
ChatRequest {                         // plain chat (no tools); agent runs use AgentRunRequest
  tabId: String,
  conversationId: String,
  model: String,
  messages: Vec<ApiMessage>,
  contextLength: u32,                 // ceiling; Rust computes effectiveContext
  think: Option<serde_json::Value>,
}
// systemPrompt and toolsJson are no longer sent from the frontend: they are Rust constants (services/agent/prompt.rs).

AgentRunRequest { tabId, conversationId, model, userMessage: ApiMessage, mentions: Vec<String>, think: Option<serde_json::Value> }
AgentEvent =
  Stream(OllamaStreamChunk)
| ToolCall { callId, name, argumentsJson, category, resolvedTarget: Option<String>, status: ToolCallStatus }
| ApprovalRequired { callId, name, category, argumentsJson, resolvedTarget: Option<String>, argv: Option<Vec<String>>, tainted: bool }
| ToolResult { callId, output, isError, truncated }
| FileChanged(FileChangeRecord)
| Checkpoint(CheckpointRecord)
| StepLimitExceeded { steps: u32 }
| ToolLoopDetected { name: String }
| Finished { status: "complete" | "stopped" | "error", usage: Option<TokenUsage> }
ApprovalDecision = "allowOnce" | "allowSession" | "deny"

ModelCapabilities {
  name: String,
  capabilities: Vec<String>,                 // completion|thinking|vision|tools
  thinkingValues: Vec<serde_json::Value>,    // bool or named strings
  thinkingDefault: Option<serde_json::Value>,
  maxContextLength: Option<u64>,
  fitContext: Option<u32>,                   // probed + persisted per model (C-20)
  parameterSize: Option<String>,
  quantizationLevel: Option<String>,
}
RunningModel { name, sizeBytes, sizeVramBytes, contextLength, expiresAt, fullyOnGpu: bool }
ModelSummary { name, modifiedAt, sizeBytes, details }
PullProgress { model, status, completed: Option<u64>, total: Option<u64>, digest: Option<String>, error: Option<String> }
ModelImportReport { name, sourcePath, sha256Ok: bool, capabilities: Vec<String>, sizeVramOk: bool, notes: Vec<String> }
SpillEvent { tier: u8, model: String, at: String, detail: String }
GpuStatus { budgetMib: u32, usedMib: u32, tenants: Vec<String>, lastSpill: Option<SpillEvent>, ep: Option<String> }

FileNode { path, name, isDir, children: Option<Vec<FileNode>> }
FileRead { path, content, startLine, totalLines, truncated: bool }
GrepHit { path, line, column, text }
FileChangeRecord { id, tabId, conversationId, filePath, snapshotPath, preEditHash, timestamp, hunks: Vec<DiffHunk> }
CheckpointRecord { id, tabId, commitSha, treeSha, refName, createdAt, label, isPreRestore: bool }
AttachmentMeta { id, fileName, mimeType, relativePath, sizeBytes }
SkillInfo { name, description, path, enabled, contentHash, frontmatter: HashMap<String,String> }
McpServerConfig { id, name, command, args: Vec<String>, env: HashMap<String,String>, enabled, toolsHash: Option<String> }
McpServerStatus { id, running: bool, toolCount: u32, needsReapproval: bool, lastError: Option<String> }
SecretStatus { stored: bool, hint: Option<String> }   // last 4 chars only

WorkspaceSnapshot { schemaVersion, tabs: Vec<ProjectTabState>, settings: AppSettings, drafts: HashMap<String,String>, conversations: Vec<ConversationSummary>, notices: Vec<String> }
GitStatus { isRepo: bool, branch: Option<String>, changedFiles: Vec<String> }
DevServerInfo { url: String, pid: u32 }
PreviewSession { id: String, baseUrl: String, authUrl: String }   // authUrl = baseUrl + "/__slate/auth?t=<one-time token>"
PreviewItem { id: String, url: String, mimeType: String }          // server-registered file/attachment id
DiagnosticsBundle { path: String }

AppErrorView { kind: String, message: String }
AppError =
  NotAGitRepo(String) | PathEscape(String) | Io(String) | Http(String) | StreamAborted(String)
| JsonRepairFailed(String) | ToolLoopDetected(String) | StepLimitExceeded(String) | PermissionDenied(String)
| Config(String) | OllamaUnavailable(String) | ModelNotFound(String) | GpuBudget(String)
| ApprovalRequired(String) | Busy(String) | Secret(String) | Migration(String) | Internal(String)
```

`AppError` serializes as `{ "kind": "...", "message": "..." }` via `#[serde(tag = "kind", content = "message")]`. Every variant carries a message; `From` impls redact URLs that contain credentials (C-41).

### 3.3 Frontend Transient Types — `src/shared/uiTypes.ts`

```ts
import type { AppErrorView, TokenUsage } from './bindings';

export type ThemeId = 'dark' | 'light' | 'oled' | 'nocturne' | 'moss' | 'dusk'
  | 'espresso' | 'nord' | 'oceanic' | 'sand' | 'mist' | 'lavender';
export type Tone = 'dark' | 'light';
export type Density = 'compact' | 'comfortable' | 'spacious';
export type FontSize = 13 | 14 | 15 | 16;
export type MotionPref = 'system' | 'reduce' | 'full';

export type LeftPane = 'threads' | 'history' | 'files';
export type RightPane = 'changes' | 'preview' | 'run' | 'session';
export type LayerId = 'settings' | 'palette' | 'shortcuts' | 'dialog' | 'imageViewer' | 'menu' | 'popover' | 'voiceStage';

export interface PanelLayout {
  drawerOpen: boolean; drawerWidth: number; drawerMode: 'docked' | 'overlay'; // mode derived from viewport
  inspectorOpen: boolean; inspectorWidth: number; inspectorMode: 'docked' | 'overlay';
  terminalOpen: boolean; terminalHeight: number;
}

export type StreamStatus = 'idle' | 'streaming' | 'stopping' | 'error';
export interface StreamState {
  status: StreamStatus;
  tabId: string | null;
  conversationId: string | null;
  runId: string | null;           // agent run id from agent_run
  messageId: string | null;       // the live assistant message
  chunkCount: number;
  startedAt: number | null;
  firstTokenAt: number | null;    // TTFT
  lastChunkAt: number | null;
  error: AppErrorView | null;
}

export type ApprovalCategory = 'read' | 'edit' | 'shell' | 'mcp';
export type ApprovalScope = 'once' | 'session';
export interface PendingApproval {   // the authoritative record lives in Rust; this is the view model
  runId: string; callId: string; tabId: string; conversationId: string;
  toolName: string; category: ApprovalCategory; argumentsJson: string;
  resolvedTarget: string | null; argv: string[] | null; tainted: boolean; requestedAt: number;
}

export interface ContextMeterState {
  used: number;    // promptEvalCount + evalCount (latest call only)
  cached: number;  // promptEvalCachedCount ?? 0
  limit: number;   // effective num_ctx
}
export const tokensPerSecond = (u: TokenUsage): number | null =>
  u.evalDurationNs > 0 ? u.evalCount / (u.evalDurationNs / 1e9) : null;

export interface ComposerTrigger { kind: '@' | '/'; start: number; query: string; activeIndex: number; }
export interface PendingAttachment {
  localId: string; fileName: string; mimeType: string; sizeBytes: number;
  kind: 'image' | 'file' | 'pastedText';
  status: 'uploading' | 'ready' | 'error'; attachmentId?: string; error?: string;
}
export interface QueuedMessage { text: string; attachments: PendingAttachment[]; queuedAt: number; }
export interface ComposerState {
  draft: string; attachments: PendingAttachment[]; trigger: ComposerTrigger | null; queued: QueuedMessage | null;
}

export interface ScrollFollowState { following: boolean; showLatest: boolean; }

export interface MentionCandidate { path: string; name: string; isDir: boolean; }
export interface InspectorSelection { selector: string; outerHTML: string; origin: string; }

export interface Toast {
  id: string; message: string; tone: 'neutral' | 'success' | 'danger';
  action?: { label: string; run: () => void }; ms: number;
}

export interface CommandDef {
  id: string; label: string; group: 'Navigation' | 'Actions' | 'Editing' | 'Voice' | 'View' | 'Session';
  keywords?: string; shortcut?: string;       // canonical 'Mod+Shift+K'
  scope?: 'global' | 'composer' | 'voiceStage' | 'approval';
  when?: () => boolean; run: () => void;
}

export type VoiceState = 'idle' | 'requesting' | 'connecting' | 'listening' | 'userSpeaking'
  | 'thinking' | 'speaking' | 'error';
export type VoiceErrorKind = 'denied' | 'noDevice' | 'worker' | 'gpu' | 'connection';
export interface VoiceSessionState {
  state: VoiceState;
  view: 'stage' | 'minimized';
  muted: boolean;
  sessionId: string | null;
  ownerTabId: string | null;
  ownerConversationId: string | null;
  startedAt: number | null;
  partial: string;                      // full current partial (replace, never append)
  style: 'orb' | 'wave' | 'pillars';
  error: { kind: VoiceErrorKind; message: string } | null;
  droppedFrames: number;
  // audio_level is NOT stored here: it goes straight to the visualizer through a ref
}
```

---

## 4. Command, Channel & Event API — GUI Contract

The generated `bindings.ts` exports a `commands` object with camelCase methods. Use it instead of raw `invoke` wherever possible. For `Channel<T>`, create the channel manually and pass it. High-throughput streams (tokens, agent events, terminal bytes, voice) use channels, never global events (Tauri guidance: events are not for high throughput).

```ts
import { Channel } from '@tauri-apps/api/core';
import { commands, type AgentEvent } from '../shared/bindings';

const channel = new Channel<AgentEvent>();
channel.onmessage = (ev) => streamController.push(ev);   // rAF-batched into the store
const runId = await commands.agentRun(request, channel);
// later: await commands.agentResolveApproval(runId, callId, 'allowOnce');
```

The command allowlist is enforced at build time with `tauri_build::AppManifest::commands(&[...])` and `capabilities/main.json` scoped to the `main` window only. Preview iframes get no capability (on Linux, Tauri cannot distinguish iframe IPC from the main window, which is another reason mutating tools are not commands).

### 4.1 Commands (invoke names are camelCase in generated bindings)

| Command | Params | Returns | Owning task |
|---|---|---|---|
| `health_check` | — | `boolean` | 0.3 |
| `list_models` | — | `ModelSummary[]` | 0.3 |
| `show_model` | `model: string` | `ModelCapabilities` | 0.3 |
| `list_running_models` | — | `RunningModel[]` | 0.3 |
| `unload_model` | `model: string` | `void` | 0.3 |
| `gpu_status` | — | `GpuStatus` | 0.7 |
| `import_local_models` | `channel: Channel<ModelImportReport>` | `void` | 0.8 |
| `verify_model_manifest` | — | `ModelImportReport[]` | 0.8 |
| `pull_model` | `model: string`, `channel: Channel<PullProgress>` | `void` | 1.6 |
| `cancel_pull` | `model: string` | `void` | 1.6 |
| `delete_model` | `model: string` | `void` | 1.6 |
| `stream_chat` | `request: ChatRequest`, `channel: Channel<OllamaStreamChunk>` | `void` | 1.3 |
| `abort_stream` | `tabId: string` | `void` | 1.3 |
| `load_workspace` | — | `WorkspaceSnapshot` | 1.1 |
| `save_workspace` | `snapshot: WorkspaceSnapshot` | `void` | 1.1 |
| `update_settings` | `settings: AppSettings` | `void` | 1.1 |
| `conversation_list` | `tabId: string` | `ConversationSummary[]` | 1.1 |
| `conversation_load` | `id: string` | `Conversation` | 1.1 |
| `conversation_save` | `conversation: Conversation` | `void` | 1.1 |
| `conversation_delete` | `id: string` | `void` | 1.1 |
| `open_workspace_tab` | `path: string` | `ProjectTabState` | 1.1 |
| `close_tab` | `tabId: string` | `void` | 1.1 |
| `diagnostics_bundle` | — | `DiagnosticsBundle` | 1.1 |
| `read_directory` | `tabId`, `path`, `depth?: number\|null` | `FileNode[]` | 2.1 |
| `read_file` | `tabId`, `path`, `startLine?`, `endLine?` | `FileRead` (user-initiated preview; sandboxed) | 2.1 |
| `grep_search` | `tabId`, `query`, `path?` | `GrepHit[]` | 2.2 |
| `revert_file` | `changeId: string`, `hunkIndex?: number\|null` | `void` | 2.3 |
| `revert_session` | `tabId`, `conversationId` | `void` | 2.3 |
| `list_changes` | `tabId`, `conversationId` | `FileChangeRecord[]` | 2.3 |
| `attachment_put` | `fileName`, `mimeType`, raw bytes body | `AttachmentMeta` | 2.4 |
| `attachment_url` | `id: string` | `string` (asset URL) | 2.4 |
| `preview_register` | `tabId`, `path` | `PreviewItem` | 4.3 |
| `agent_run` | `request: AgentRunRequest`, `channel: Channel<AgentEvent>` | `string` (runId) | 3.1 |
| `agent_resolve_approval` | `runId`, `callId`, `decision: ApprovalDecision` | `void` | 3.1 |
| `agent_abort` | `runId: string` | `void` | 3.2 |
| `git_status` | `tabId: string` | `GitStatus` | 3.4 |
| `create_checkpoint` | `tabId`, `label` | `CheckpointRecord` | 3.4 |
| `list_checkpoints` | `tabId: string` | `CheckpointRecord[]` | 3.4 |
| `restore_checkpoint` | `tabId`, `checkpointId` | `CheckpointRecord` (the new safety checkpoint) | 3.5 |
| `create_worktree` | `tabId`, `branch: string` | `ProjectTabState` | 3.7 |
| `spawn_terminal` | `tabId`, `cols`, `rows`, `channel: Channel<TermEvent>` | `void` (cwd = tab root) | 4.1 |
| `write_terminal` | `tabId`, `data` | `void` | 4.1 |
| `resize_terminal` | `tabId`, `cols`, `rows` | `void` | 4.1 |
| `kill_terminal` | `tabId: string` | `void` | 4.1 |
| `start_dev_server` | `tabId`, `command?: string\|null` | `DevServerInfo` | 4.2 |
| `stop_dev_server` | `tabId: string` | `void` | 4.2 |
| `create_proxy_session` | `tabId`, `targetUrl` (loopback only) | `PreviewSession` | 4.3 |
| `stop_proxy_session` | `sessionId: string` | `void` | 4.3 |
| `list_skills` | — | `SkillInfo[]` | 4.4 |
| `toggle_skill` | `path`, `enabled` | `SkillInfo` | 4.4 |
| `list_mcp_servers` | — | `McpServerStatus[]` | 4.4 |
| `upsert_mcp_server` | `config: McpServerConfig` | `void` | 4.4 |
| `remove_mcp_server` | `id: string` | `void` | 4.4 |
| `start_mcp_server` | `id: string` | `void` | 4.4 |
| `stop_mcp_server` | `id: string` | `void` | 4.4 |
| `approve_mcp_tools` | `id: string`, `toolsHash: string` | `void` | 4.4 |
| `start_voice_session` | `tabId`, `conversationId`, `channel: Channel<VoiceEvent>` | `string` (sessionId) | 4.7 |
| `audio_chunk` | `sessionId` (header), raw PCM16LE body (100 ms, 16 kHz mono) | `void` | 4.7 |
| `voice_interrupt` | `sessionId` | `void` (stops TTS; barge-in) | 4.7 |
| `stop_voice_session` | `sessionId` | `void` | 4.7 |
| `secret_set` | `provider`, `secret` | `void` | 5.3 |
| `secret_status` | `provider` | `SecretStatus` | 5.3 |
| `secret_delete` | `provider` | `void` | 5.3 |

Removed from the IPC surface: `write_file`, `edit_file`, `mcp_call_tool`, `start_preview_server(paths)` (arbitrary paths) and `secret_get`. Writes, edits, shell and MCP calls exist only as agent tools inside Rust (§1). `create_inspector_proxy` became `create_proxy_session`.

### 4.2 Events emitted by Rust (low-frequency only)

| Event | Payload | Consumer | Task |
|---|---|---|---|
| `FS_CHANGED` | `{ tabId, path, kind: 'created' \| 'modified' \| 'removed' \| 'renamed' }` (debounced 150 ms) | FilesPane | 2.1 |
| `SERVER_LOG` | `{ tabId, level, line }` | Run pane log | 4.2 |
| `GPU_SPILL` | `SpillEvent` | Session pane, toast | 0.7 |
| `APP_NOTICE` | `{ level, message }` (migration, corrupt-file recovery, read-only mode) | Toaster | 1.1 |

### 4.3 Channels

| Channel | Variants | Created by | Task |
|---|---|---|---|
| `Channel<OllamaStreamChunk>` | §3.2 | `stream_chat` | 1.3 |
| `Channel<AgentEvent>` | §3.2 | `agent_run` | 3.1 |
| `Channel<PullProgress>` | — | `pull_model` | 1.6 |
| `Channel<TermEvent>` | `Data(bytes)` (raw `Uint8Array`, batched every 16 ms or 64 KB), `Exited { code }` | `spawn_terminal` | 4.1 |
| `Channel<VoiceEvent>` | `State(String)`, `TranscriptionDelta(String)` (full current partial; replace, never append), `TranscriptFinal(String)`, `SpeechAudioChunk(AudioChunk)`, `AudioLevel([f32; 24])` (~30 Hz, normalized), `Error(AppErrorView)` | `start_voice_session` | 4.7 |

Voice (**Decision (default chosen): D-5**): microphone capture stays in the frontend (`getUserMedia` with echo cancellation and noise suppression, needed for barge-in while TTS plays) → AudioWorklet → 100 ms PCM16LE mono 16 kHz frames → `audio_chunk` as a **raw IPC body** (no base64, no JSON). If more than 5 calls are in flight, drop the oldest frame and increment a counter rather than blocking the audio thread. Audio is ephemeral: no PCM, transcript audio, or `AudioChunk` may be written to conversation JSON, snapshots, logs, or crash reports. `AudioLevel` is fixed at 24 values; smaller equalizers take the max of each group. Alternative (owner may flip): Rust-side `cpal` capture and playback, with the frontend receiving only levels, transcripts and state.

Always `await listen(...)` and call the returned unlisten in component cleanup (`useTauriEvent`). Channels are closed by the matching stop/abort command or when the run finishes.

---

## 5. GUI Reference: layout, tokens, states, components

This section is the GUI agent's visual and behavioral contract. **The design reference is the Slate prototype**, kept in `docs/design-reference/` with screenshots at 1440×900 and 1024×700, dark and light. When the prototype and this text disagree, this text wins. When this text is silent, match the prototype.

### 5.1 Layout

```text
+----------------------------------------------------------------------------------------------+
| TitleBar 44px  [mark] File View Session | [tab ▾][tab][+]  ·drag·   [voice pill]   [_][□][×] |
+------+------------------+----------------------------------------+---------------------------+
| Rail | LeftDrawer       | ChatHeader  title · branch · status    | RightDrawer               |
| 52px | 272px (240–420)  +----------------------------------------+ 344–396 (300–480)         |
|      | Threads|History| | MessageList (role=log), column ≤780px  | [Changes|Preview|Run|     |
| ◉ T  | Files            |   user bubble ▸ right                  |  Session]                 |
| ◷ H  | search           |   assistant: thinking / text / tools / |                           |
| ▤ F  | groups           |   diff / approval / footer             |                           |
|      |                  |                         (Latest ↓)     |                           |
|  ⚙   |                  |  [ActivityTray: approval · queued]     |                           |
|  ◯   |                  |  [PromptCapsule ≤780px]                |                           |
+------+------------------+----------------------------------------+---------------------------+
| BottomTerminal: bar 36px (shell · status · cwd · Clear · Restart · ⌄), open 240px (120–480) |
+----------------------------------------------------------------------------------------------+
```
- **Minimum window:** 1024×700. **Docked panels:** ≥1061px wide, as long as the chat column keeps ≥ `--center-min` (420px).
  - If opening the inspector would break that, auto-collapse the drawer and show a toast: "Threads hidden to make room · Ctrl+B".
  - ≤1060px: drawer and inspector are overlays above a scrim. Esc closes them, and so does clicking the scrim.
- **No hover-open.** The drawer opens and closes by clicking the active rail icon, with Ctrl+B, or Ctrl+1/2/3. The old pinned/unpinned semantics are removed.
- **Splitters:** drawer, inspector and terminal are resizable. Double-click or Enter resets. Arrow keys move 16px. Sizes persist in `settings.ui`.
- **Panel motion:** animate `transform` or `clip-path` with the inner content at a fixed width. **Never animate `width` or `height`**, because chat text must not re-wrap per frame. The terminal opens with `grid-template-rows: 0fr→1fr` and its content stays mounted.
- **Title bar:**
  - `data-tauri-drag-region` on the empty strip and the tab strip background. Tabs, menus, pill and buttons are not drag regions.
  - Double-clicking the empty strip toggles maximize.
  - macOS: `titleBarStyle: "Overlay"`, hidden title, 72px left inset for the native traffic lights, and no custom window controls.
  - Windows/Linux: custom Minimize, Maximize/Restore and Close (46×44px, Close hover `--status-danger`).
- **Project tabs:** title, worktree badge (`branch` icon + name), close on hover or focus, and middle-click closes. The strip scrolls when it overflows, with a ▾ overflow menu. The active tab uses the `--surface-canvas` fill and primary text. A stream running in a background tab shows the animated `streaming` icon in the tab.
- **Reading column:** messages and composer share one width variable, `min(var(--read-w), 100% − 2·gutter)`. Gutter is 24px, 16px ≤1180px. The composer is never wider than the message column (QA P3).
- **Composer dock:** a solid canvas strip under the composer, with a 24px fade above it. The stream mask is fully transparent for the bottom `var(--composer-h) + 24px` (VIS-1). The chat header is transparent and masks the text under it (VIS-2).

### 5.2 Design tokens
`src/design/tokens.css` (theme-independent) and `themes.css` (12 color blocks). Exact contents are in §5.2.1–5.2.4 below; copy them as written. Rules:
- Components use tokens only. `check-tokens` (stylelint + undefined-variable + contrast + neutral-chroma checks) runs in `npm test`.
- Use `data-tone` for every light/dark fork. Never list theme names in CSS or JS.
- Use `--z-*` layers only.
- Use `--fs-*` steps only. The floor is 11px at the default size.
- `content-visibility: auto; contain-intrinsic-size: auto 320px` on each MessageItem, except the last two.

#### 5.2.1 `src/design/` layout
```
src/design/
  tokens.css        # theme-independent: space, radii, type scale, motion, z layers, layout sizes
  themes.css        # 12 × [data-theme] blocks: ONLY color tokens (surfaces, borders, text, ink, status, shadow, ambient)
  themes.ts         # THEMES: { id, label, tone: 'dark'|'light', swatch: {...} }[] — single source for Settings cards + JS readers
  density.css       # [data-density] → --row-py, --row-px, --turn-gap, --control-h
  motion.css        # [data-motion="reduce"] + @media (prefers-reduced-motion) — one place
  fonts.css         # @font-face Inter Variable, JetBrains Mono Variable (local files)
  base.css          # reset, scrollbars, ::selection, :focus-visible ring, .sr-only
  icons/            # generated (Task 0.6)
  brand.ts          # product name, wordmark text, placeholder copy
```
Rules:
- `<html data-theme data-tone data-density data-font-size data-motion>` is set by `applyAppearance()` **before first paint**. The values come from a `localStorage` mirror of `settings.appearance`, which Rust's `load_workspace` then confirms. **Use `data-tone` for every light/dark fork.** Slate's `:is([data-theme=light],[data-theme=sand],…)` lists already missed themes twice (found in the prototype research).
- JS never hard-codes colors. Canvas renderers (voice orb, boot) read `getComputedStyle(root).getPropertyValue('--ink-rgb')` on theme change, using a `themechange` event from `applyAppearance`.
- Component CSS: **CSS Modules** (`*.module.css`, native in Vite). They may only reference tokens; `stylelint` enforces this (C.4).
- Theme switch: add `.theme-switching { * { transition: none !important } }` for one frame to avoid a color sweep. The circle-wipe View Transition is optional and is skipped when `data-motion="reduce"` (RM-1).

#### 5.2.2 `tokens.css` (ready to paste)
```css
:root {
  /* spacing — 4px grid */
  --space-0: 2px; --space-1: 4px; --space-2: 8px; --space-3: 12px; --space-4: 16px;
  --space-5: 20px; --space-6: 24px; --space-8: 32px; --space-10: 40px; --space-16: 64px;
  /* radii */
  --r-xs: 4px; --r-sm: 6px; --r-md: 8px; --r-lg: 12px; --r-xl: 16px; --r-pill: 9999px;
  /* type (font-size setting rewrites the four base steps) */
  --font-sans: "Inter Variable", Inter, ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif;
  --font-mono: "JetBrains Mono Variable", "JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, monospace;
  --fs-xs: 11px; --fs-sm: 12px; --fs-md: 13px; --fs-body: 14px; --fs-lg: 16px; --fs-xl: 20px; --fs-2xl: 24px;
  --fs-code: calc(var(--fs-body) - 1px);
  --lh-ui: 1.5; --lh-prose: 1.6; --lh-code: 1.55;
  --fw-regular: 400; --fw-medium: 500; --fw-semibold: 600;
  /* motion */
  --ease-out: cubic-bezier(.25, 1, .5, 1);      /* out-quart, default */
  --ease-snap: cubic-bezier(.16, 1, .3, 1);     /* out-expo: menus, modals, stage */
  --ease-in: cubic-bezier(.4, 0, 1, 1);         /* exits */
  --ease-io: cubic-bezier(.65, 0, .35, 1);      /* loops */
  --ease-spring: cubic-bezier(.34, 1.56, .64, 1); /* toggles/knobs only */
  --dur-1: 120ms; --dur-2: 200ms; --dur-3: 320ms; --dur-4: 480ms;
  --tip-delay: 600ms;
  /* layout */
  --title-h: 44px; --rail-w: 52px;
  --drawer-w: clamp(272px, 21vw, 320px); --drawer-min: 240px; --drawer-max: 420px;
  --insp-w: clamp(344px, 26vw, 396px);   --insp-min: 300px;   --insp-max: 480px;
  --center-min: 420px; --read-w: 780px; --settings-w: 720px;
  --term-bar-h: 36px; --term-h: 240px; --term-min: 120px; --term-max: 480px;
  --composer-max-input: 200px; --composer-h: 112px; /* runtime-updated by ResizeObserver */
  --hit-min: 28px; --hit-touch: 40px;
  /* layers — the ONLY z-index values allowed */
  --z-base: 0; --z-sticky: 10; --z-panel-scrim: 19; --z-panel-overlay: 20;
  --z-settings: 30; --z-voice-stage: 40; --z-titlebar: 50; --z-popover: 60;
  --z-dialog-scrim: 69; --z-dialog: 70; --z-menu: 80; --z-toast: 90; --z-tooltip: 100; --z-boot: 1000;
  /* focus */
  --focus-w: 2px; --focus-offset: 2px;
}
html[data-font-size="13"] { --fs-body: 13px; --fs-md: 12px; --fs-sm: 11px; --fs-xs: 10.5px; }
html[data-font-size="15"] { --fs-body: 15px; --fs-md: 14px; --fs-sm: 13px; --fs-xs: 12px; }
html[data-font-size="16"] { --fs-body: 16px; --fs-md: 15px; --fs-sm: 13px; --fs-xs: 12px; }
html[data-density="compact"]     { --row-py: 4px; --row-px: 8px;  --turn-gap: 20px; --control-h: 28px; }
html, html[data-density="comfortable"] { --row-py: 6px; --row-px: 10px; --turn-gap: 28px; --control-h: 32px; }
html[data-density="spacious"]    { --row-py: 10px; --row-px: 12px; --turn-gap: 36px; --control-h: 36px; }
```
Notes:
- The layer order fixes three QA bugs. The title bar sits above the voice stage and Settings, so the pill stays usable (VOICE-9). Tooltips sit above everything and render in a portal, so `overflow:hidden` can't clip them (LAYOUT-4). Dialog scrim and dialog are adjacent, so there's no one-frame flash under a backdrop.
- `--fs-xs` floor is 11px at default size; nothing smaller (research P1-11: Slate had 7.5–9.5px labels).
- Prefer the native top layer for `<dialog>`. Then `--z-dialog` only orders the non-native layers.

#### 5.2.3 `themes.css` contract and `check-tokens`
`--surface-{rail,inset,sidebar,canvas,elevated,hover,active}`, `--bg-page`, `--border-{subtle,default,strong}`, `--text-{primary,secondary,muted,faint}`, `--text-inverse`, `--ink`, `--ink-rgb`, `--muted-rgb`, `--status-{ok,warn,danger}`, `--status-{ok,warn,danger}-soft` (12% fills), `--shadow-{pop,modal}`, `--ambient` (a background-image value or `none`), `--diff-add-bg`, `--diff-del-bg`, `--selection`, `--scrollbar-thumb`.
Values: copy them from `styles.css` lines 7–100 and 3485–3830 as they are now, including the THEME-1 faint fixes.

Replace `check-monochrome` with **`scripts/check-tokens.mjs`**, run in CI:
1. `stylelint` with these rules:
   - `color-no-hex` and `function-disallowed-list: [rgb, rgba, hsl]`, except in `themes.css`.
   - `declaration-no-important`, except `motion.css` and the theme-switch rule.
   - `z-index` values only as `var(--z-*)`.
   - `font-size` only as `var(--fs-*)`.
2. A parser that fails on any `var(--x)` with no definition.
3. Contrast: for each theme, compute WCAG ratios. `text-primary/secondary/muted` must be ≥4.5:1 on canvas, sidebar and elevated. `text-faint` must be ≥4.5:1 on sidebar and canvas. Status glyphs and borders must be ≥3:1 on canvas. The script fails with the theme and pair.
4. **Neutral themes** (`dark`, `light`, `oled`): every color token has chroma < 0.01 in OKLCH, except `--status-*`. This keeps the owner's monochrome promise where it matters.
5. Grep `src/**/*.tsx` for inline `style={{ color:` / `background:` → fail (tokens only).

Ambient glow: keep it static, and remove Slate's `ambientBreath` animation, which ran forever with `will-change`. It is skipped on `oled`, and when `data-motion="reduce"` it is not animated anyway.

#### 5.2.4 Values extracted from Slate (`styles.css`)
**Surfaces (dark default):** rail `#070709` · inset `#0B0B0E` · sidebar `#0D0D10` · canvas `#101013` · elevated `#17171C` · hover `#212128` · active `#2A2A32` · page `#070709`.
**Borders (alpha on ink):** subtle `.12` · default `.18` · strong `.28`. Light uses `rgba(9,9,11, .10/.16/.28)`.
**Text, 4 tiers:** primary `#FAFAFA` · secondary `#D4D4D8` · muted `#A1A1AA` · faint `#92929D`. Light: `#09090B / #3F3F46 / #52525B / #686870`.
**Ink:** `--ink` + `--ink-rgb` (used for selection, focus and inverse buttons). `--muted-rgb`.
**Status:** green `#4ADE80` / red `#F87171` / amber `#FBBF24`. Light: `#16A34A / #DC2626 / #D97706`. Light-tone themes darken them, for example mist amber is `#A86207` for ≥3:1.
**Radii:** xs 4 · sm 6 · md 8 · lg 12 · xl 16 (plus the duplicate alias `--radius-sm/md` in the voice block, which should be folded).
**Spacing:** 4 · 8 · 12 · 16 · 20 · 24 (`--space-1..6`). Research adds 32 / 40 / 64 for layout.
**Type:** Inter / JetBrains Mono. Scale driven by `data-font-size` 13/14/15: `--fs-body 14 · --fs-md 13 · --fs-sm 12 · --fs-xs 11`. Line height 1.5 (UI), 1.6 (messages). Mono labels 11px +.02em.
**Motion:** `--ease-out-quart cubic-bezier(.25,1,.5,1)` (default `--ease`) · `--ease-out-expo cubic-bezier(.16,1,.3,1)` (`--ease-snap`) · `--ease-in-fast cubic-bezier(.4,0,1,1)` · `--ease-spring cubic-bezier(.34,1.56,.64,1)` · `--dur-fast 120` · `--dur-base 200` · `--dur-slow 320` (the voice block redefines fast as 130; fold it).
**Shadows:** `--shadow-pop` and `--shadow-modal`, with per-theme alpha.
**Layout:** rail 52 · drawer `clamp(284px,21vw,320px)` · inspector `clamp(344px,26vw,396px)` · title 44 · terminal bar 36 · reading column 780 · settings column 720 · composer cap 176.
**z-index:** 26 distinct values (0–200, two 9999). They have to be collapsed into named layers (C.3).
**Breakpoints:** 15 distinct widths (380…1180). For a desktop app with a 1024 minimum, keep **1060** (overlay panels) and **1180** (tighter gutters) plus container queries on the composer (LAYOUT-3).
**Undefined or alias tokens found:** `--bg`, `--accent-glow`, `--hold-stream-w` and `--hold-composer-w` are read but never defined. `--text-inverse`, `--status-error`, `--border-focus`, `--btn-h` and `--radius-*` are defined only in a nested voice scope. Fix this in the port: the token linter must fail on any read of an undefined variable.

**Themes (12).** Tone dark: `dark` (default), `oled`, `nocturne` (blue-slate), `moss` (green-grey), `dusk` (violet-grey), `espresso` (warm brown), `nord`, `oceanic` (teal-grey). Tone light: `light`, `sand`, `mist`, `lavender`. Each theme sets the 7 surfaces, 3 borders, 4 text tiers, ink and ink-rgb, page, and (for light tones) status hues and shadows. It also sets an ambient radial glow on `.app::before` and `.vm-shell::before`. The THEME-1 fixes have already raised `--text-faint` to ≥4.5:1 on sidebar, canvas and elevated in all 12. Carry those exact values over.

### 5.3 Themes and appearance
- Themes (`THEMES` in `design/themes.ts`):
  - dark tone: **Dark** (default), **OLED**, Nocturne, Moss, Dusk, Espresso, Nord, Oceanic;
  - light tone: **Light**, Sand, Mist, Lavender.
- Dark, Light and OLED are strictly neutral (chroma < 0.01, except status tokens). The other themes tint surfaces only.
- Settings → Appearance:
  - theme cards with a mini preview built from tokens;
  - "Follow system" pairs, i.e. last dark plus last light, switched by `prefers-color-scheme`;
  - density (Compact / Comfortable / Spacious);
  - font size (13/14/15/16);
  - mono font;
  - message alignment (user bubble right or left);
  - reduce motion (System / On / Off);
  - keyboard hints on tooltips (on/off).
- `applyAppearance()` runs before React renders, from a `localStorage` mirror. Rust settings are confirmed after `load_workspace`.
- Theme switch: one frame of `transition:none`. Optional circle wipe through View Transitions where they're supported and motion is allowed.

### 5.4 Motion
| Interaction | Duration | Easing | Movement |
|---|---|---|---|
| Hover color | `--dur-1` | `--ease-out` | none |
| Press | 120 down / 200 up | `--ease-out` | scale .97 |
| Send ↔ Stop | `--dur-1` | `--ease-out` | animated icon morph (`send-stop`) |
| Tooltip | 600ms delay (0 within 300ms of the last), 120 in, 80 out | `--ease-out` | fade + 4px |
| Menu / popover | 160 in, 100 out | `--ease-snap` | scale .96→1 from the trigger. No animation when opened by keyboard. |
| Dialog / palette / settings | 200 in, 140 out | `--ease-snap` | scale .97→1 + fade. Visible at once on open, so focus works (A11Y-1). |
| Drawer / inspector / terminal | `--dur-2` | `--ease-out` | transform/clip, fixed inner width |
| User message entry | `--dur-2` | `--ease-snap` | translateY 6px + fade, **new messages only**, never on restore |
| Assistant entry | none | | streaming is the entrance. The thinking row becomes the reply row in place (VIS-3). |
| Thinking shimmer | 1.6s loop | `--ease-io` | collapses 1s after done |
| Composer growth | instant | | |
| Voice stage ↔ pill | `--dur-3` | `--ease-snap` | fade + scale toward the title bar. The visualizer keeps running (no re-init). |
| Toast | 320 in, 4s hold (8s with action), 200 out | `--ease-snap` | 16px from bottom-right |
| Copy | 120 swap, 2s hold | `--ease-out` | `copy-check` once icon |
| Spring | toggles and knobs only | `--ease-spring` | |
| **Reduced motion** | ≤120ms | linear | opacity only. No canvas animation. Static rest poses. |

A `.preload` class on `<html>` disables transitions until the first rAF after mount (MOTION-4). No permanent `will-change`. Canvases pause when hidden.

### 5.5 Layers
Order from bottom to top: content → sticky (Latest pill, composer) → panel scrim and overlay panels → Settings view → voice stage → **title bar (always interactive, holds the voice pill)** → popovers → dialog scrim and dialog → menus and context menus → toasts → tooltips → boot. `LayerStack` tracks open layers. The topmost layer gets Esc and focus, everything under it becomes `inert`, and focus returns to the opener on close.

### 5.6 Components
Props are indicative. Behavior is normative.

#### TitleBar (`TitleBar`, `TitleMenus`, `ProjectTabs`, `WindowControls`)
- Brand mark (dot-matrix squircle). Clicking it opens the File menu.
- Menus are built from `lib/commands.ts`:
  - **File:** New session, New project tab, Open folder…, Export thread, Settings.
  - **View:** Toggle threads, inspector and terminal; Theme ▸; Font size ▸; Fullscreen.
  - **Session:** Clear thread, Compact thread, Save checkpoint, Keyboard shortcuts.
- Menus use ←/→ to move between menus and switch on hover once one is open.
- `VoicePill` sits right of centre (§5.6 Voice).
- Window controls call `getCurrentWindow().minimize()/toggleMaximize()/close()`. Capabilities: `core:window:allow-minimize`, `allow-toggle-maximize`, `allow-close`, `allow-start-dragging`.

#### LeftRail
- Buttons: Threads (`chat`), History (`history`), Files (`files`), spacer, Settings (`settings`, Ctrl+,), Profile avatar (**Decision (default chosen): D-9** — no profiles in v1; the avatar opens About/Settings).
- The active pane has `aria-current="page"` and the sliding pill. The pill is shown **only while the drawer is open**. When the drawer is closed, the icon is outlined only (QA P3).
- Far travel (to Settings): fade and jump instead of a 700px sweep.
- Each button has a tooltip with its shortcut.

#### LeftDrawer
- **Threads:**
  - Search filters titles and previews. A Pinned group, then Today / Yesterday / Previous 7 days / Older (collapsed after 20 items, with "Show all").
  - Row: status slot (animated `streaming` spinner / `needs-input` / `×` failed / unread dot) + title + time.
  - Inline rename (F2 / double-click; the input fills the row width). Delete goes through `confirmOrUndo`. Context menu: Rename, Pin, Export, Delete.
  - Selecting a row sets `activeConversationId` and keeps the previous thread's scroll position.
- **History (checkpoints):**
  - List from `list_checkpoints`, newest first. The current checkpoint shows a filled dot, and pre-restore checkpoints get a **safety** badge.
  - Restore → confirm dialog ("Restore *label*? A safety checkpoint is taken first. Untracked files are kept.") → `restore_checkpoint` → toast "Restored *label*" with Undo, which restores the safety checkpoint.
  - "Save checkpoint" button at the top. Outside a git repo: an empty state saying "Checkpoints need a Git repository" with an "Initialize…" hint and no actions.
- **Files:**
  - Lazy tree from `read_directory`. Skips `.git` and `node_modules` (a "Show ignored" toggle is P2). `FS_CHANGED` invalidates that subtree only.
  - Keyboard tree navigation (`role="tree"`). Context menu: Open in Preview, Add to prompt (inserts an `@file` token), Copy path, Copy relative path.
  - Dragging a file onto the composer inserts the token. Image files open in `ImageViewer`.

#### ChatStage, ChatHeader, MessageList
- **ChatHeader:** editable title, branch or worktree chip (from `git_status`; hidden outside a repo), and run status ("Working · 12s · Esc to stop" after 10s).
- **MessageList:**
  - `role="log"`. Memoized items. `content-visibility` per item. Virtualize only above 80 messages (§1).
  - Empty state: centred composer, wordmark and 3–4 suggestion chips. The chips come from skills or recent files, never hard-coded marketing copy.
- **`useStickToBottom` (normative):**
  1. On open, thread switch and first load, jump to the bottom with `behavior:'instant'` (CHAT-1).
  2. `following = gap < 80px`. Wheel-up, PageUp, ArrowUp or a scrollbar drag sets `following=false` at once (CHAT-7).
  3. While streaming and following, write `scrollTop` instantly once per frame. **No CSS `scroll-behavior: smooth` on the log.**
  4. The Latest pill is visible iff `!following && scrollHeight > clientHeight + 1`. It is re-checked by a `ResizeObserver` on the content and by `--composer-h` changes, not only on scroll (CHAT-3).
  5. The pill is placed at `bottom: calc(var(--composer-h) + 12px)` via CSS. Clicking it smooth-scrolls once (instant under reduced motion), sets `following=true` and moves focus to the composer.
  6. Message action rows reserve their height during streaming (`visibility:hidden` on the live message only). Ending a reply never changes layout height (CHAT-2).
  7. When a new send starts, `following=true`.

#### MessageItem
- **User turn:**
  - Bubble on the right (setting: left). `max-width: min(80%, 60ch)`, `overflow-wrap:anywhere; min-width:0` (CHAT-6).
  - Content is Markdown-lite: fenced code and inline code, with line breaks preserved (CHAT-9).
  - Attachment chips and thumbnails sit above the text. Voice turns carry a "· voice" tag.
  - Hover or focus actions: **Edit** (pencil; opens inline editing, Enter re-sends, and the old branch is kept as a variant), **Copy**, **Restore checkpoint to here** (if a checkpoint exists before this turn). Messages after a restore point are ghosted at 50% until the next send.
- **Assistant turn:** no bubble, small mark, then blocks in order:
  - **Thinking:** "Thinking…" shimmer (animated `thinking` icon) while `isComplete=false`. It collapses to "Thought for 4s" 1s after completion. Click or Enter toggles it (`aria-expanded`). The content is muted prose.
  - **Text:** `react-markdown` + `remark-gfm`. Completed blocks are memoized, and only the tail block re-parses while streaming. Links open externally through the opener plugin and confirm unknown schemes.
  - **CodeBlock:**
    - Sticky header with the language label on the left, plus Copy (`copy-check`) and, for html/svg/md, a **Preview** tab that renders through the preview server.
    - Body in 13px mono with Lezer highlighting. Long blocks collapse after 30 lines with "Show all".
    - The header is never "typed out" during streaming.
  - **Tool calls, two tiers:**
    - Read-type calls (`read_file`, `list_directory`, `grep_search`) render as one muted row each. Consecutive rows merge ("Explored 4 files · 2 searches", expandable).
    - Edit, write and shell calls render as cards. The verb tense carries state: "Edit src/a.ts" (pending) → "Editing…" (running) → "Edited src/a.ts +12 −3" (completed).
    - A pending approval renders **ToolApprovalCard** inline.
  - **ToolResult:** collapsible `<pre>`, 5-line preview. Errors use the error treatment (§5.7).
  - **FileDiff:** path, +/− counts, hunk count, unified/split toggle, Revert, "Open in Changes".
  - **ImageAttachment:** thumbnail via `attachment_url`. Clicking it opens `ImageViewer`.
  - **Footer:** model name (from the message, never the current setting; SET-3) · tok/s · context use at that call. Shown on hover, and always on the last reply.
  - **Actions:** Copy (the Markdown source, CHAT-10), Regenerate (adds a variant, `< 1/2 >` switcher, CHAT-11/12), Fork (new conversation from here), Rewind (removes later turns; `confirmOrUndo`). 28px icon buttons. Visible on hover or focus, and always on the last reply and on touch (THEME-2).
  - **Stopped:** the partial reply is kept, with a "Stopped" row plus Continue and Regenerate.
  - **Error:** one cause and one action ("Model not loaded · Retry"). Focus moves to Retry. The `kind` maps from `AppError`. `ToolLoopDetected` and `StepLimitExceeded` get specific copy with "Continue anyway".

#### ToolApprovalCard
- Category chip: Read / Edit / Shell. Tool name, plus the target path or command in mono. Arguments go in a collapsible JSON viewer (CodeMirror read-only, lazy).
- Buttons are **Allow** (primary, neutral), **Deny** and a scope menu (Only this time · Allow for this session). "Always" is only reachable through Settings → Permissions.
- Keys apply only while the card is focused: Enter = Allow, Esc = Deny. Ctrl+Shift+A focuses the oldest pending card.
- The card is announced in the log ("Needs approval: …"). The thread row and the project tab show the `needs-input` status.
- Several pending cards stack in the **ActivityTray** above the composer: "2 approvals · Review", followed by queued messages.

#### PromptCapsule
- **Layout:**
  - Attachments row.
  - Textarea that auto-grows to `--composer-max-input` (200px) and then scrolls. The height is never animated. Its height is published as `--composer-h`.
  - Bar: `@file` · `/skill` · Attach · (palette) · flex · **RuntimeChip** · **Voice** (`audio-lines`, "Voice mode · Ctrl M"; while live it shows a green dot and "Show voice · Ctrl M") · **Send/Stop**.
- **Keys:** Enter sends (setting: Ctrl+Enter). Shift+Enter makes a newline. IME composition is respected. Esc closes a menu, otherwise stops the stream. ↑ in an empty field edits the last message.
- **Triggers (`parseTrigger`, CHAT-4):**
  - `@` or `/` opens a menu only at the start of a token (`(^|\s)[@/]`). The query is the text from the trigger to the caret.
  - Whitespace or zero matches close the menu. Selecting replaces from the token start to the caret.
  - Enter is taken over only while a visible item is active.
  - The `@file` menu shows `MentionCandidate[]` filtered with a 120ms debounce, and inserts `[file:<path>]` rendered as a chip. `/` lists skills from `list_skills` (enabled only).
- **Streaming:** with an empty input, Send becomes Stop. With text typed, Enter **queues** the message: QueuedChip with "Send now" (which stops the stream, then sends) and Remove. The queued message is sent automatically on `Done` (CHAT-8).
- **Attachments:**
  - Paste, drop (DropOverlay on the chat) or the Attach button. Each file is read once and sent through `attachment_put`.
  - Images on a model without `vision` show a warning (`!` + text + dotted border) and keep Send disabled until removed.
  - Send is enabled with attachments only (CHAT-14). A paste over 4,000 characters becomes a text chip ("Show in field").
  - Backspace in an empty field removes the last chip.
- **RuntimeChip:**
  - Health dot, model, mode (thinking level), and a 16px context ring that stays muted until 85%, then switches to warn.
  - Uses container queries: the meta part hides before the model name does (LAYOUT-3).
- **RuntimePopover:**
  - Model list with capability badges (`tools`, `think`, `vision`, `ctx 32k`) and last tok/s.
  - Thinking level from `thinkingValues`.
  - Context meter (`used/limit`) with a cached segment, plus "Compact thread" and "Clear" (`confirmOrUndo`).
  - Link to "Manage models…", which opens Settings → Models & Runtime.
  - Shows the "does not advertise tool calling" warning when agent mode is on.
- Disclaimer line under the composer, `--fs-xs` faint: "Slate runs locally and can make mistakes. Review changes before keeping them."

#### RightDrawer (Changes · Preview · Run · Session)
- Tabs (`role="tablist"`, roving focus) drive `tab.rightDrawerTab`. Panes are wrapped in `<Activity>` so state survives tab switches.
- **Changes (`SessionChanges`):**
  - Scopes: This session · Last turn.
  - File list with +/− counts. Each file expands to `DiffView` (jsdiff hunks; unified/split; split uses `@codemirror/merge`, lazy).
  - Revert per hunk and per file, plus "Revert all" (confirm; it takes a checkpoint first).
  - Empty state: "No changes yet".
  - The badge on the inspector toggle shows the changed file count.
- **Preview (`FilePreviewer`, lazy):**
  - CodeMirror read-only (text and code), Markdown, CSV table (first 1,000 rows), SVG (sanitized, inline), image (`attachment_url` or a preview token URL), PDF and media through the range server.
  - Header: path, "Open in Changes" (if changed), Copy path.
- **Run (`LiveViewer`):**
  - URL bar with `DevServerInfo.url`, Start/Stop dev server, Reload. The iframe loads through a per-session proxy (Task 4.3).
  - Pick element (validates `origin` and `source:'slate-inspector'`) is hidden behind the `inspector` flag until Task 4.3b (**Decision (default chosen): D-14**).
  - Log pane from `SERVER_LOG` (virtualized ring buffer of 5k lines).
  - A selected element adds a context chip to the composer.
- **Session:**
  - Runtime (model, provider, health), context meter with cached segment, tok/s (latest and average), TTFT.
  - VRAM: `list_running_models`, polled every 2s only while this pane is visible, plus spill tier events (§1.1).
  - Session counts (messages, tool calls, approvals, reverts), voice time. Activity log is P2.

#### BottomTerminal
- **Bar (36px, always visible):** `terminal` icon, shell name, status (running / exited N), cwd (mono, truncated in the middle), Clear, Restart, and a collapse chevron. Clicking the bar or pressing Ctrl+J toggles it. The bar is focusable (`button` semantics).
- **Open (240px default, 120–480):**
  - xterm 6 (`@xterm/xterm` + fit + webgl with DOM fallback + web-links + search), lazy-loaded on first open.
  - Theme comes from tokens.
- **Lifecycle:**
  - `spawn_terminal` on first open per project tab. `TERM_DATA` → `term.write`. Input → `write_terminal`. Fit → `resize_terminal`, debounced 50ms.
  - **Collapse keeps the PTY and xterm alive** (`<Activity mode="hidden">`). Closing the project tab, Restart or app exit → `kill_terminal`.
- Wheel inside `.xterm` is never intercepted.

#### SettingsView (full-page layer over the workspace; the title bar stays visible)
- Left nav plus search. The search matches section, group heading, row label and keywords (SET-4), and clears the nav selection while results show.
- Each section opens scrolled to the top, with its heading focused (SET-1). Esc or "Back" closes the view and returns focus to the opener.
- **Sections:**
  1. **General:**
     - startup (restore last session / new session);
     - language;
     - send key;
     - confirm destructive actions;
     - keyboard hints;
     - Data: Export all, Clear all local threads (danger dialog; clears the list and opens a new session, SET-2);
     - About and licences (app version, Parakeet CC-BY-4.0 attribution, model list from `MANIFEST.json`).
  2. **Appearance:** §5.3.
  3. **Models & Runtime:**
     - Ollama base URL (validated with `new URL()`) with a Test button showing the health state;
     - default model;
     - context length (8192 / 16384 / 32768 / 64000 / 131072, clamped to the model max, with the 64000 hint for agents);
     - thinking level;
     - **model list** (pull input with progress and cancel, delete with confirm, unload when loaded, capability badges);
     - max tool steps.
  4. **Voice:** input and output device, mic gain plus a live input meter (real level), visual style (Orb / Wave / Pillars), start minimized, a note that audio is never stored, and the STT/TTS model status.
  5. **Permissions:**
     - auto-approve Reads / Edits / Shell;
     - `allowOutsideWorkspace` with warning text ("The agent can read and write any file your user account can.");
     - workspace root display.
  6. **Extensions:** Skills (list with toggle and description, from frontmatter) and MCP servers (add, edit, remove, start/stop, status, tools count).
  7. **Workspace:** Git status, worktree branch input, shell path, dev-server command override.
  8. **Shortcuts:** filterable list from the registry, recorder with conflict list, reset to default.
  - API Keys: hidden unless the `providers` flag is on (**Decision (default chosen): D-8**, Task 5.3). It shows `secret_status` (stored + last 4 chars) only; keys are never returned to JS.
- Every control persists through `update_settings` (debounced 300ms) and survives a restart.

#### Overlays and primitives
- **CommandPalette (Ctrl+K):**
  - Native `<dialog>` and a combobox listbox (`aria-activedescendant`), with groups (Navigation, Actions, Threads, Files, Settings).
  - Fuzzy search over label and keywords. Rows show the shortcut on the right.
  - Selection scrolls into view (A11Y-4). Enter runs, Esc closes. Recent commands come first.
- **ShortcutsSheet (?):** rendered from the registry, with a filter. Focus goes to the filter on open, in every run (A11Y-1).
- **ConfirmDialog:** title, short body, Cancel, and Confirm (`danger` variant uses `--status-danger` fill and text "Delete" or "Clear"; never just "OK"). `confirmOrUndo(action)` uses the dialog when `confirmDestructive` is on, otherwise acts at once and shows an Undo toast.
- **Toaster:** bottom-right, max 3, newest on top. Pauses on hover or focus. Action button. `role="status"` (errors use `role="alert"`).
- **Tooltip:** portal with Floating UI flip/shift. Inter, not mono. It contains the label plus the shortcut. Never a substitute for `aria-label`.
- **Menu / ContextMenu / Popover:** Radix + Floating UI. They always fit the viewport (`size` middleware), with `max-height` and scroll.
- **Splitter:** `role="separator"` with `aria-valuenow/min/max`, focusable, keyboard-resizable.
- **ImageViewer:** zoom (wheel, +/−, 0 to reset), pan, Esc closes, focus returns to the opener.

#### Voice (`voice/`)
- **One session object** (`useVoiceSession`) owns:
  - state: `idle → requesting → connecting → listening ⇄ userSpeaking → thinking → speaking → listening …`, plus `error`;
  - view (`stage | minimized`), `muted`, `ownerConversationId`/`ownerTabId`, `startedAt`, `partial` transcript;
  - the mic capture, TTS player and visualizer handles.
  Minimize is a layout mode, never a teardown.
- **Entry points:**
  - The composer Voice button, Ctrl+M, the palette and the in-chat CTA all call `open()`.
  - If no session exists, `open()` starts one in the current thread. If one is live, `restore()` switches to the owner thread and shows the stage (VOICE-1). There is only one session at a time.
- **VoiceStage** (over the chat column and drawers; the title bar stays usable):
  - Top left: live chip (dot, state word, timer). It shows "Sharing screen · Stop" only while sharing, if share is in scope.
  - Top right: sliders button → **VoiceSettingsPopover** (opens downward, right-aligned, always inside the viewport): microphone, speaker, mic gain, input level (the real level, or "No microphone"), visual style.
  - Centre: **VoiceVisualizer** (dot-matrix Orb / Wave / Pillars) driven by `audio_level` (24 values, about 30Hz) through a ref. Under reduced motion it becomes a static glyph.
  - Caption: the last heard partial (`transcription_delta` replaces it, never appends), or the reply text while speaking.
  - Bottom row, 40px round buttons: **Mute** (outline; inverted plus "Unmute" when muted; `aria-pressed`) · **Minimize** (`chevron-down`) · **End** (the only `--status-danger` button).
  - On open, focus goes to Mute. On minimize or End, focus returns to where the user was. Rail and workspace are `inert` while the stage is up.
- **VoicePill** (title bar, visible over Settings and in every thread):
  - Equalizer bars, state word and timer. Clicking it restores the stage. It also has Mute and End.
  - The tooltip names the owner thread when another thread is open.
  - **Single-letter keys do nothing while minimized.**
- **Keys:**
  - Ctrl+M starts, minimizes or expands, and never ends.
  - Esc minimizes, after any open layer has handled it.
  - M mutes and Space interrupts, only while the stage is visible and focus isn't in a text field.
  - Ctrl+Shift+E ends.
- **Turns:**
  - Voice turns go to the owner conversation, even while another thread is shown or after a new session starts. If the owner thread is deleted, the session moves to the open thread.
  - User voice turns carry `source:'voice'`.
  - The thread gets a "Voice conversation · 4:12" row at the end.
- **Errors (replaces PermissionNotice):**
  - mic denied: "Allow microphone access in system settings" + Retry + End;
  - no device;
  - worker or model error (message from Rust);
  - GPU exhausted (§1.1 tier 4).
  All of them show a static visualizer.
- **Privacy:** no audio in conversation JSON, snapshots, logs or crash reports (§4.2). The settings pane says so.
- **Mic capture (`micCapture.ts`):**
  - `getUserMedia` (echo cancellation and noise suppression per settings) → AudioWorklet → PCM16LE 16 kHz mono, 100ms frames → `audio_chunk` as a raw IPC body (**Decision (default chosen): D-5**). At most 5 in flight; drop the oldest and count it.
  - Outputs arrive on the session's `Channel<VoiceEvent>` (`State`, `TranscriptionDelta`, `TranscriptFinal`, `SpeechAudioChunk`, `AudioLevel`, `Error`).
  - After every await, check that the session is still live, and stop the tracks if not (VOICE-4).
  - Barge-in: stop TTS playback before capture resumes.
  - On End, stop the tracks and suspend the `AudioContext`.
- **Screen share:** out of scope for v1 (**Decision (default chosen): D-7**; no dictation either). If kept: hide it where `getDisplayMedia` is missing, and a cancelled picker shows "Screen share cancelled." with no sharing state (VOICE-5).

### 5.7 Status language
Hue is never the only signal. Every state has an icon, a word, and a border or fill treatment. Status hues come only from `--status-ok/warn/danger` (and the `-soft` fills). Dark, Light and OLED are otherwise neutral.

| State | Icon (animated where noted) | Text | Treatment |
|---|---|---|---|
| Streaming / running | `streaming` (dot-matrix loop) | "Responding…", "Editing…", "Running…" | solid border, title-bar tab icon |
| Thinking | `thinking` (pixel loop) | "Thinking…" → "Thought for 4s" | shimmer on the label |
| Needs approval | `needs-input` (circled !, pulse once) | "Needs approval" | dashed `--border-strong` + `--status-warn` icon |
| Completed | `check` (draws once) | "Edited", "Done" | solid subtle border |
| Stopped | `square` | "Stopped" | dotted subtle border |
| Denied | `x` | "Denied" | solid border, muted text |
| Error | `alert` / `x` | one-line cause + action | solid `--status-danger` border + `--status-danger-soft` header fill |
| Warning | `alert` | sentence | dotted `--border-strong`, `--status-warn` icon |
| Offline / unhealthy | hollow dot | "Ollama offline · Retry" | hollow ring |
| Healthy | filled dot (`--status-ok`) | "Connected" (tooltip) | |
| Listening | `audio-lines` (bars follow level) | "Listening" | mic ring |
| Speaking | `audio-lines` | "Speaking · Space to interrupt" | |
| Muted | `mic-off` (state morph) | "Muted · M to unmute" | inverted Mute button |
| Safety checkpoint | `shield` | "safety" badge | outline badge |

Text uses `--text-primary/secondary/muted/faint`. Never lower opacity to express state (ghosted turns after a restore point are the only exception, at 50%, and they also carry an "after restore point" label for screen readers).

### 5.8 State machines
```text
stream.status (per tab):
  idle ──send──> streaming ──Done(no tools)──> idle
                    │  ├─ToolCallRequest─> (auto-approved? run : pendingApproval) ──> streaming
                    │  ├─Stop/Esc──> stopping ──> stopped(idle; message.status=stopped)
                    │  ├─Error────> error(idle; message.status=error; focus Retry)
                    │  └─Enter with text──> queued (composer) ──Done──> send(queued)
toolCall.status: pendingApproval ─Allow→ running → completed | error;  pendingApproval ─Deny→ denied
voice.state: idle → requesting → connecting → listening ⇄ userSpeaking → thinking → speaking → listening
             any → error;  muted is an orthogonal flag;  view ∈ {stage, minimized} orthogonal;  End → idle
layout: drawer {open|closed} × mode {docked|overlay} (derived from width);  inspector same;  terminal {collapsed|open}
overlay stack: [] | [settings] | [... , palette|shortcuts|dialog|imageViewer|menu]  (top gets Esc/focus)
```
- Never mutate `SYSTEM_PROMPT` or tool schema serialization on state changes.
- On each `Done`, replace `message.tokenUsage` (no accumulation). The context meter reads the latest call only.

### 5.9 Keyboard and accessibility
Normative.

#### Requirements
1. **WCAG 2.2 AA.** Text contrast ≥4.5:1 (all tiers incl. faint, in all 12 themes), non-text ≥3:1 (status glyphs, focus ring, input borders on focus), enforced by `check-tokens` + e2e CONTRAST.
2. **Target size ≥24×24 CSS px** (WCAG 2.5.8), 28px for icon buttons in the transcript and toolbars, 40px for voice stage controls and Send/Stop. QA listed several controls below 24px (message actions, code tabs, terminal buttons, 20px drawer close, toggles).
3. **Focus:** `:focus-visible` ring only (2px `--focus-ring`, 2px offset). Never remove outlines without a replacement. Every layer:
   - captures its opener;
   - focuses its first meaningful control **synchronously** on open (A11Y-1);
   - returns focus on close (A11Y-3);
   - makes everything behind it `inert`, or uses the native `<dialog>` top layer.
   The title bar stays interactive over the voice stage.
4. **Hidden ≠ invisible.** Collapsed panels use `<Activity mode="hidden">`, `hidden` or `inert`, never just width 0 or opacity 0 (A11Y-2).
5. **Landmarks:**
   - `header` for the title bar;
   - `nav[aria-label="Sections"]` for the rail;
   - `aside[aria-label="Threads|History|Files"]` for the drawer;
   - `main` for the chat;
   - `aside[aria-label="Inspector"]` with a `tablist`;
   - `region[aria-label="Terminal"]`.
   Add a skip link "Skip to prompt".
6. **Live regions:**
   - The message list is `role="log" aria-live="polite" aria-relevant="additions"`. It announces **state changes**, not tokens: "Slate is responding", "Response complete", "Stopped", "Needs approval: write_file src/a.ts".
   - Errors use a separate `role="alert"` region.
   - Voice state goes in a polite region ("Listening", "Speaking, press Space to interrupt", "Muted").
   - Toasts use `role="status"`.
   - Carets and decorative animations are `aria-hidden`.
7. **Reduced motion:** `settings.appearance.reduceMotion` is `system | reduce | full` and maps to `data-motion`. When reduced:
   - no translate, scale or blur;
   - fades ≤120ms;
   - no circle wipe;
   - streamed text appears per block, not per word;
   - static voice orb glyph and label;
   - animated icons show their rest pose;
   - no boot animation;
   - smooth scrolling off.
8. **Status never by color alone** (§5.7). Every state has an icon, a word and a border or fill treatment.
9. **Screen-reader names:** every icon-only button has `aria-label`, and tooltips repeat it with the shortcut. The rail uses `aria-current="page"` on the active pane. Toggles use `aria-pressed` (Mute) or `aria-expanded` (menus, thinking, drawer).
10. **Text scaling:** the layout holds at font size 16 and at 200% WebView zoom (Ctrl+= in Tauri) at 1280×800, with no clipped controls.
11. **Language:** `<html lang>` follows the Language setting (QA P3).

#### Keyboard model
Scopes are evaluated top-down through the layer stack: **text input** > **topmost layer** (dialog, palette, menu, popover) > **voice stage** > **focused region** (approval card, terminal, editor) > **global**. Esc always goes to the topmost scope only.

| Key (Win/Linux; macOS uses ⌘ for Ctrl) | Action | Scope / notes |
|---|---|---|
| Enter / Shift+Enter | Send (or queue while streaming) / newline | composer. Setting: Ctrl+Enter sends. Ignored during IME composition. |
| Esc | Close menu or popover → else Stop streaming → else blur composer | composer |
| ↑ in empty composer | Edit last user message | composer |
| Ctrl+K | Command palette | global |
| Ctrl+, | Settings | global |
| ? (Shift+/) | Shortcuts sheet | global, not in text fields |
| Ctrl+N | New session | global |
| Ctrl+T / Ctrl+W | New project tab / close tab | global (Tauri; in a browser these would be the browser's) |
| Ctrl+Tab / Ctrl+Shift+Tab | Next / previous project tab | global |
| Ctrl+B | Toggle left drawer | global |
| Ctrl+1 / 2 / 3 | Threads / History / Files pane (opens the drawer) | global |
| Ctrl+I | Toggle inspector | global |
| Ctrl+J (also Ctrl+`) | Toggle terminal (focus it when opening) | global |
| Ctrl+Shift+A | Focus the oldest pending approval | global |
| Enter / Esc | Allow / Deny | focused approval card |
| Ctrl+M | Start voice → minimize ↔ expand (never ends) | global |
| Esc | Minimize the voice stage | voice stage (after layers) |
| M | Mute / unmute | voice stage visible, not typing |
| Space | Interrupt while Slate speaks | voice stage visible, not typing |
| Ctrl+Shift+E | End voice | global while voice is live (also End buttons) |
| F11 | Fullscreen | global (View menu) |
| F6 / Shift+F6 | Cycle regions: rail → drawer → chat → composer → inspector → terminal | global (VS Code convention) |
| ←/→, ↑/↓, Home/End | Roving focus in rail, tabs, menus, lists, tree. Tree: → expands, ← collapses. | region |
| Shift+F10 / Menu key | Open the context menu for the focused item | region |
| Ctrl+Shift+C | Copy the last assistant reply | chat |

Rules:
- No global single-letter keys outside the voice stage.
- All bindings live in one registry (`lib/commands.ts`), which renders the sheet, the palette hints and tooltip text, and checks conflicts in the recorder.
- In Tauri, register keys in the webview (not OS-global shortcuts).
- Reserve nothing that the WebView intercepts before JS, and test Ctrl+W, Ctrl+N and F5 on all three platforms.

### 5.10 Icons
- Source is the project's `icons/` folder (`icons/SPEC.md`: a static sprite plus self-animating icons). Task 0.6 generates `src/design/icons/`:
  - `sprite.svg`, inlined once in `index.html`;
  - `Icon.tsx` (`<Icon name size />` → `<svg class="icon"><use href="#i-name"/></svg>`, with a typed `IconName` union);
  - `AnimatedIcon.tsx` (inline markup; props `name`, `state?`, `play?` counter, `paused?`);
  - `animated.css`.
- Stroke 1.6 in 24 units with optical compensation at 12–14px, from `--icon-stroke`.
- **Animated icons:** the icon's own geometry animates (stroke draw, morph or dot-matrix pulse). Moving or spinning the whole icon doesn't count. Required set and placement:

| Icon | Trigger | Where |
|---|---|---|
| `send-stop` | state (send / stop) | composer Send ↔ Stop |
| `copy-check` | once | every Copy |
| `thinking` | loop | Thinking block, voice "thinking" |
| `streaming` | loop | assistant row while streaming, project tab, thread row |
| `needs-input` | once + static | approval card, thread row, tab |
| `check-draw` | once | tool completed, toast success |
| `mic` ⇄ `mic-off` | state | voice Mute, pill |
| `audio-lines` | loop (level-driven via CSS vars) | composer Voice button while live, pill |
| `panel-left` / `panel-right` | state (open/closed) | drawer and inspector toggles |
| `terminal` | hover (cursor blink) | terminal bar |
| `chevron` | state (rotate parts) | thinking, tree, collapsibles |
| `sun-moon` | state | theme toggle |
| `trash` | hover (lid) / once | delete actions |
| `refresh` | once | Regenerate, Retry, Restart |
| `branch` | hover | worktree, Fork |
| `spinner-dots` | loop | generic loading (pull, start dev server) |

- Under reduced motion every animated icon renders its static rest pose. Loops show a fixed lit/dim pattern.
- `AnimatedIcon` respects `data-motion`. Tests snapshot the rest pose.

### 5.11 GUI acceptance checklist
- [ ] Title bar: drags from the empty strip only. Double-click maximizes. Window controls work (traffic lights on macOS). Tabs: middle-click closes, overflow menu, background-stream indicator.
- [ ] Layout at 1024×700, 1280×800, 1440×900 and 1920×1080: no horizontal overflow, chat column ≥420px, auto-collapse rule works, overlays ≤1060px close on Esc and on scrim.
- [ ] Panels and terminal animate without re-wrapping chat text. Collapsed panels are out of the Tab order.
- [ ] Opening chat or switching thread lands at the bottom. The Latest pill is correct on every content change and never covered. Scrolling up mid-stream sticks. No layout jump at the end of a stream. Thinking → reply never shows two rows (CHAT-1/2/3/7, VIS-3).
- [ ] No text visible under the composer. The chat header is transparent (VIS-1/2).
- [ ] Composer: CHAT-4 trigger rules, Enter-while-streaming queues (CHAT-8), attachments-only send (CHAT-14), IME safe, vision guard, 200px cap.
- [ ] Messages: long words wrap (CHAT-6), user code fences render (CHAT-9), Copy gives clean Markdown (CHAT-10), Regenerate keeps variants (CHAT-11/12), destructive actions honor the setting (CHAT-13), model label is correct after reload (SET-3).
- [ ] Thinking streams separately and collapses to "Thought for Ns". Tool rows merge. Approval cards appear only when not auto-approved, and Allow/Deny resolve the loop. Focused-card keys work and don't clash with send.
- [ ] Approval cards show the resolved absolute path / full argv, and a tainted turn shows why auto-approve was suspended.
- [ ] Context meter ≤100% with a cached segment. tok/s shown per reply. Session pane VRAM polls only while visible.
- [ ] `@file` injects content only into the latest user message. The system prompt is byte-identical across turns.
- [ ] File tree updates on external change without a full reload. Attachments are binary files, with no base64 in the JSON.
- [ ] RightDrawer tabs keep state. Hunk and file revert work. Checkpoint restore creates a safety checkpoint and offers Undo.
- [ ] Terminal opens lazily, resizes, survives collapse and tab switch, and dies on tab close and app exit.
- [ ] Run pane: the dev app loads through the per-session proxy with working HMR. (Task 4.3b) The element picker ignores foreign `postMessage`s.
- [ ] Settings persist across restart. Search finds rows by keyword. Sections open at the top. Clear all clears.
- [ ] Palette and shortcuts sheet are focused on open, every time. Focus returns after every layer closes. Arrow keys work in menus, tabs, tree and palette.
- [ ] Voice:
  - one control per job;
  - Esc and Ctrl+M never end, only End does;
  - restore always targets the owner thread;
  - the pill is visible over Settings;
  - no mic leak on a quick open+close;
  - the popover is inside the viewport;
  - audio is never persisted.
- [ ] 12 themes pass `check-tokens` (contrast ≥4.5:1 for all text tiers, ≥3:1 for status glyphs). Dark, Light and OLED are neutral. No color-only status.
- [ ] Reduced motion: no translate, scale or blur, no wipe, static orb and icons, no boot animation, no smooth scroll.
- [ ] No transitions on first paint. No stuck half-opacity after rapid toggles. No console errors.

### 5.12 GUI test catalogue
Test IDs reuse the QA IDs, so a regression maps back to the original bug and screenshot.

#### D.1 Test harness
- `vitest.config.ts`: environment `jsdom`, setup file with `@testing-library/jest-dom`, `window.crypto.getRandomValues` polyfill (Tauri docs note jsdom lacks WebCrypto), `ResizeObserver` and `matchMedia` stubs, and `mockIPC(handler, { shouldMockEvents: true })` per test + `clearMocks()` in `afterEach`.
- `src/test/ipc.ts`: `mockCommands({...})` helper over `mockIPC`. `emitChannel(channelId, chunks)` drives a `Channel<T>` by invoking `onmessage` the way the Tauri docs show for shell `spawn`. `emitEvent('FS_CHANGED', payload)`.
- `src/test/render.tsx`: `renderWithStore(ui, { state })`. It creates a fresh store per test with `createAppStore()`. Stores are factories, never module singletons, so tests stay isolated.
- Prefer RTL `user-event` v14. Use fake timers only for debounce tests (120ms mention menu, 250ms etc.).
- Layout-dependent checks (scroll positions, popover clipping, contrast, animation frames) **can't** run in jsdom. They go to Playwright (D.3). Optional: Vitest 4 Browser Mode (stable since 4.0, Playwright provider) for component-level layout tests.

#### D.2 Component tests (Vitest + RTL)
| ID | Component | Test |
|---|---|---|
| CHAT-4a | `useComposerTrigger` | `"please check src/design/"` + `" now"` + Enter → `onSend("please check src/design/ now")`, no popover. `"me@example.com"` + Enter sends unchanged. |
| CHAT-4b | PromptCapsule | `"/tes"` filters skills to `/test`. Enter inserts `/test ` replacing `/tes` (from token start to caret). Whitespace or no match closes the menu, and Enter then sends. |
| CHAT-8 | PromptCapsule | With `stream.status='streaming'` and a non-empty draft, Enter enqueues: a "Queued" chip with Send now and Remove appears, and `abort_stream` is **not** called. An empty draft shows Stop. Esc stops. |
| CHAT-14 | PromptCapsule | Attachment only, empty text → Send enabled. Click → `onSend('', [att])`. |
| VIS-GUARD | PromptCapsule | The model lacks `vision`. Pasting an image shows the warning (`role="alert"`, `!` icon + text) and disables Send until the image is removed. |
| IME | PromptCapsule | `keydown Enter` with `isComposing: true` → no send. |
| PASTE-4K | PromptCapsule | A paste of 4,001 characters becomes a text attachment chip. "Show in field" restores it. |
| CHAT-6 | MessageItem | A 300-character unbroken word: the bubble has class/style `overflow-wrap:anywhere` (snapshot of the computed class). The visual part is checked in e2e. |
| CHAT-9 | MessageItem | A user message with a fenced code block renders a `<pre><code>`, and Shift+Enter line breaks are preserved. |
| CHAT-10 | MessageItem | Copy → clipboard text equals the Markdown source. It contains no "Code", "Preview" or "copy" labels. |
| CHAT-11/12 | MessageItem + chatStore | Regenerate adds a variant (`< 2/2 >`) and keeps v1. Rewind on an assistant message removes only the later turns. Destructive Rewind asks for confirmation if `confirmDestructive`, otherwise shows an Undo toast. |
| CHAT-13 | all destructive actions | One `confirmOrUndo(action)` helper: the setting is honored in every entry point (palette, context menu, runtime Clear). |
| THINK-1 | MessageItem | Thinking with `isComplete=false` shows the shimmer label "Thinking…" and is expanded. On complete it collapses to "Thought for 4s". Clicking toggles it, with `aria-expanded` kept in sync. |
| TOOL-1 | MessageItem | `pendingApproval` renders ToolApprovalCard with Allow and Deny. Clicking calls `onApprove(callId)`. Status text is present for every `ToolCallStatus` (icon + text). |
| TOOL-2 | agent policy (Rust, mocked over IPC) + store | `autoApproveReads=true` → `read_file` never renders a card. `autoApproveEdits=false` → `write_file` card. Allow calls `agent_resolve_approval(runId, callId, 'allowOnce')`. |
| TOOL-3 | ToolApprovalCard | Focused card: Enter → approve, Esc → deny. Unfocused: Enter in the composer still sends. |
| STREAM-1 | streamController | 300 `TextDelta` chunks within one frame → exactly 1 store commit (rAF mocked). `Done` replaces `tokenUsage` (no sum). |
| STREAM-2 | streamController | `Error(kind)` → message `status='error'` + error row with one action. `abort` → `status='stopped'` + "Stopped" + Continue/Regenerate. |
| CTX-1 | `contextFraction` | 10-step history uses only the latest `TokenUsage`. The result is capped at 1. The cached segment is ≤ used. |
| TPS-1 | `tokensPerSecond` | `{evalCount:58, evalDurationNs:1e9}` → 58. `evalDurationNs:0` → null (no `Infinity`). |
| SET-1 | SettingsView | Switching section resets the scroll container (the `.settings-canvas` equivalent) to 0. The heading is focused. |
| SET-2 | SettingsView | "Clear all local threads" uses the danger dialog. Confirm → the conversations list is empty and a new session opens. |
| SET-3 | bootstrap | Saved `defaultModel='qwen3-coder'` → the runtime chip and popover title show it on first render. Replies are labelled with the model that produced them. |
| SET-4 | SettingsView search | "theme" finds the Appearance theme row via keywords. The nav selection clears while results show. |
| THEME-3 | Appearance | Two quick theme clicks → the selected card equals `document.documentElement.dataset.theme`. |
| A11Y-1 | Dialog/Palette | Opening → `document.activeElement` is the input **synchronously** after open (no timers). |
| A11Y-3 | Layer stack | Closing palette, shortcuts, settings, dialog or image preview returns focus to the opener, or to the menu trigger for menu-launched layers. |
| A11Y-4 | Palette | ArrowDown past the visible list calls `scrollIntoView({block:'nearest'})` on the active option. `aria-activedescendant` is updated. |
| A11Y-5 | Menus/tabs | Title-bar menus: Left/Right moves between menus and hover switches once one is open. Items have `role="menuitem"`. Tabs: roving tabindex with arrow keys. |
| SHORT-1 | ShortcutRegistry | Duplicate combo → conflict. Recorder captures `Ctrl+Shift+K`. Bare single-letter combos are rejected unless scoped (voice M). |
| MENTION-1 | MentionMenu | Typing `@src/` (debounced 120ms) filters files. Selecting `a.ts` inserts `[file:src/a.ts]`. `buildAgentRequest` puts the content only in the last user message, and the system prompt is unchanged (byte-equal). |
| PULL-1 | Models settings | Pull channel `{completed:10,total:100}` → progressbar `aria-valuenow=10`. Cancel → command called, row returns to idle. |
| FS-1 | FilesPane | `FS_CHANGED {kind:'created', path:'src/x.ts'}` → only that subtree's `read_directory` is called again. |
| CHG-1 | SessionChanges | Hunk Revert → `revert_file(changeId, hunkIndex)` (D-6). File Revert → all hunks. Unified/split toggle persists per session. |
| CP-1 | HistoryPane | Restore → confirm → `restore_checkpoint`. The new safety checkpoint shows the "safety" badge. An Undo toast restores the safety checkpoint. |
| TERM-1 | BottomTerminal | Opening lazily imports xterm (dynamic import spy). Collapsing does **not** call `kill_terminal`. Closing the tab does. `TERM_EXITED` shows "exited (code)" + Restart. |
| RUN-1 | LiveViewer | A `postMessage` from a foreign origin or with the wrong `source` is ignored. The valid one sets `InspectorSelection`. |
| VOICE-1 | useVoiceSession | Minimize → switch thread → Ctrl+M → stage opens **for the owner thread** (`activeConversationId` switches back). Every restore path calls one `restore()`. |
| VOICE-2/7 | useVoiceSession | Thread switch or new session while minimized → the session keeps going, and turns go to the owner conversation (no "paused" state). |
| VOICE-4 | micCapture | `start()` then `end()` before `getUserMedia` resolves → the resolved tracks are stopped and `active=false`. |
| VOICE-6/8 | voice keys | Esc with a menu, popover or dialog open closes that layer only. Esc on the stage minimizes. Ctrl+M on the stage minimizes. Nothing but End ends the session. |
| VOICE-M | voice keys | M toggles mute only when the stage is visible and focus isn't in a text field. While minimized, single-letter keys do nothing. |
| VOICE-PERSIST | chatStore / persistence | After a voice session, the serialized `WorkspaceSnapshot` and conversations contain no `pcm`, `AudioChunk` or base64 audio (regex check). |
| RM-1 | applyAppearance | `data-motion="reduce"` → `startViewTransition` is not called on theme change. |
| ICON-1 | AnimatedIcon | `state` prop sets `data-state`. `play()` re-adds `si-play`. Under reduced motion the static rest pose is rendered (snapshot). |

#### D.3 Playwright e2e (against `vite --mode mock`)
Port `qa/scripts/lib.mjs` + `p1-retest.mjs` to `e2e/`. The viewport matrix for the desktop app is 1024×700, 1280×800, 1440×900 and 1920×1080, at DPR 1 and 2. Run dark, light and OLED for the visual checks, and all 12 themes for contrast.

| ID | Check |
|---|---|
| CHAT-1 | After boot, `stream.scrollTop + clientHeight ≥ scrollHeight − 2`, and the Latest pill is hidden. The same holds after a thread switch with reduced motion on. |
| CHAT-2 | Record the scrollHeight and the last message's bottom per frame through the end of a stream (rAF sampler). There's no frame-to-frame jump of more than 4px, and the last line ends above the composer's top edge. |
| CHAT-3 | Switch to a thread that can't scroll → pill hidden. Pill bottom ≥ composer top + 8px. With the voice pill in the title bar, the pill is never covered (`elementFromPoint` at the pill's center returns the pill). |
| CHAT-7 | Mid-stream, wheel up 300px → after 1s, `scrollTop` hasn't returned to the bottom. The Latest pill shows. Clicking it scrolls to the bottom and follows again. |
| VIS-1 | Screenshot crop of the strip between the composer and the terminal bar: no text pixels (pixel variance below a threshold over a long thread). |
| VIS-2 | The chat header background is transparent. There's no luminance step at the splitter columns (sample 3 points per side). |
| VIS-3 | Between thinking and the first token, there's never more than one assistant row for the turn (frame sampler). |
| LAYOUT-1/4 | Every popover, menu and tooltip opened at 1024×700 lies fully inside the viewport (bounding-box check) and its text isn't truncated. |
| LAYOUT-3 | Runtime chip at 1024 and 1280: the model name isn't ellipsized when ≥ 90px is free (container query). |
| VOICE-3 | The voice settings popover is fully inside the viewport at 1024×700. |
| VOICE-9 | Settings open while voice runs → the title-bar pill is visible and its Mute and End work. |
| VOICE-5 | Share: picker cancelled (mock rejects `getDisplayMedia`) → "Screen share cancelled." and no sharing chip. (Out of v1 per D-7; keep the test parked.) |
| A11Y-1 | Ctrl+K ×10 then typing: the palette input has the text every time. |
| A11Y-2 | With the drawer and inspector collapsed, Tab through the app never focuses a control inside them. |
| MOTION-1 | Open and close each layer 10× quickly: no element left with `opacity` between 0 and 1, and no stuck `inert`. |
| MOTION-2 | Theme switch ×10: no frame shows mixed old and new surface colors (screenshot pair diff), and no circle wipe with reduced motion on. |
| MOTION-3 | Opening the drawer or inspector: the chat text doesn't re-wrap during the transition (line count of the first message is constant across frames). Panels animate `transform`/`clip-path`, not `width`. |
| MOTION-4 | Reload: no transition runs on first paint (`.preload` class removed after the first rAF). |
| CONTRAST | For 12 themes, compute contrast of sampled text tiers from computed styles. This is the same rule as `check-tokens` but applied to the rendered DOM. |
| FOCUS-VIS | A mouse click on a button shows no focus ring. Tab shows a 2px ring with 2px offset (`:focus-visible`). |

**Real-app smoke (P2, Windows + Linux):** use WebdriverIO with `tauri-driver`. `tauri-driver` doesn't support macOS WKWebView. Checks: the window launches, the title bar drags (`startDragging` is called), min/max/close work, `health_check` renders a status, the terminal echoes `hi`, and the app exits cleanly. Alternative: the community `tauri-plugin-playwright` (bridge mode, all OSes, behind an `e2e-testing` cargo feature). It's newer, so treat it as an experiment.

### 5.13 Porting the prototype
1. **Port the design, not the code.** `app.js` mixes DOM building, mocks and state in one closure with about 220 functions. Rewrite the behavior as stores and hooks. Copy three things nearly verbatim:
   - the **CSS of each component**, with the computed result of the override layers folded into one module;
   - the **voice visualizer canvas model** (Orb/Wave/Pillars, about 480 lines), wrapped in a class;
   - the **brand wordmark generator**.
2. Port in visual order, so every step can be screenshot-compared with Slate. Use a `vite --mode mock` build next to `slate_workspace.html` and a Playwright pixel diff at 1440×900 dark/light with a tolerance, per region: title bar, rail, drawer, composer, inspector, terminal, settings.
3. Delete the Slate files from the Slate repo after the port. Keep them only under `docs/design-reference/` for screenshots.

#### Drop from Slate (mocks and fakes)
- Canned replies, `THREADS` / `DIFF_FILES` / `sessionStats` / speed maps, the fake terminal (`#termBody`, Clear/Restart timers), the simulated voice turns (`vmSimTurnTimer`, `speechSynthesis`, `SpeechRecognition`), "workspace context" share mock, cosmetic device lists, hard-coded `design-system.fig` attach, `_silentHeaderFlash`/`_silentStatus` no-ops, `localStorage` store (settings go through `update_settings`), API Keys provider mock (unless Q9 says yes), Retry/"Good" fake spinners.
- Dead CSS named in research §9: `.voice-stage.is-overlay`, `.vm-mini-*`, the stacked "ROUND n / QA" override layers, about 200 raw hex values and about 90 `!important`. **Port the computed result, not the layers.**
- Keep the mocks for development and tests only: move the canned flows into `src/dev/mockBackend.ts`. It implements the `commands` surface plus Channel and event emission, is loaded only when `import.meta.env.MODE === 'mock'`, and is used by Playwright (Part D.3). That way the demo flows stay useful without shipping.

#### `app.js` section → Slate module
| `app.js` section (line) | Becomes | Notes |
|---|---|---|
| helpers, `store` localStorage (15–118) | `src/lib/dom.ts` (tiny), `settingsStore` via `update_settings` | `localStorage` only as an appearance mirror for the first paint. |
| action feedback, `showToast` (119) | `stores/toastStore.ts` + `overlays/Toaster.tsx` | Action and Undo support. `role="status"`, and `role="alert"` for errors. |
| BRAND + CANVAS LOGO (157–513) | `components/brand/Wordmark.tsx`, `BrandMark.tsx` | Keep 1 of 8 animation presets. |
| BOOT (514) | `components/brand/BootSplash.tsx` | ≤600ms, skippable, none under reduced motion. |
| THEME (592) | `design/applyAppearance.ts`, `hooks/useAppearance.ts` | `data-tone`. The JS list of light themes is replaced by `THEMES[].tone`. |
| DRAWER / RAIL (714) | `layout/LeftRail.tsx`, `layout/LeftDrawer.tsx`, `drawer/{ThreadsPane,HistoryPane,FilesPane}.tsx`, `stores/layoutStore.ts` | The mock `THREADS` is replaced by conversations from `load_workspace`. |
| STREAM / MESSAGES (1168) | `chat/ChatStage.tsx`, `chat/MessageList.tsx`, `chat/MessageItem.tsx`, `chat/blocks/*`, `hooks/useStickToBottom.ts`, `chat/streamController.ts`, `stores/chatStore.ts` | One delegated click handler is not needed: React event handlers fix CHAT-5 by construction. **Never** `innerHTML` snapshots. |
| CHAT STATES (1904) | `chatStore` actions `regenerate`, `continue`, `rewind`, `editAndResend` + `blocks/StoppedRow`, `ErrorRow`, `VariantSwitcher` | Needs the §3.2 additions (A #5). |
| INSPECTOR (2102) | `layout/RightDrawer.tsx` + `workspace/{SessionChanges,FilePreviewer,LiveViewer,SessionPane}.tsx` | The mock `DIFF_FILES`/`sessionStats` are replaced by `FileChangeRecord` and `TokenUsage`/`RunningModel`. |
| COMPOSER / POPOVERS (2398), queued (2591) | `chat/PromptCapsule.tsx`, `chat/MentionMenu.tsx`, `chat/SkillMenu.tsx`, `chat/RuntimeChip.tsx` + `RuntimePopover.tsx`, `chat/AttachmentChips.tsx`, `hooks/useComposerTrigger.ts`, `stores/composerStore.ts` | The CHAT-4 trigger rules live in one pure function, `parseTrigger(text, caret)`. |
| FOCUS HELPERS (3001) | `primitives/LayerStack.ts`, `hooks/useFocusReturn.ts`, `hooks/useInert.ts` | The opener is captured at open. Focus is synchronous. `<Activity>` hides panels. |
| TERMINAL (3237) | `layout/BottomTerminal.tsx` (+ lazy `TerminalView.tsx`) | The fake terminal is dropped. The header bar markup and CSS are kept. |
| SPLITTERS (3276) | `primitives/Splitter.tsx`, `hooks/usePanelSizes.ts` | Limits from tokens. Persisted in `settings.ui` through a debounced `update_settings`. Keyboard: arrows move it 16px, Home/End go to min/max, Enter resets. |
| SHORTCUTS (3419) | `lib/commands.ts` (one registry), `lib/shortcuts.ts` (`ShortcutRegistry`), `overlays/ShortcutsSheet.tsx` | Commands are the single source of truth for the palette, menus, sheet and tooltips. |
| PALETTE (3536) | `overlays/CommandPalette.tsx` | Listbox with `aria-activedescendant`. |
| MODAL (3662) | `overlays/ConfirmDialog.tsx` + `confirmOrUndo()` | Native `<dialog>`. |
| VOICE (3850–5159) | `voice/useVoiceSession.ts` (store and state machine), `voice/micCapture.ts` (getUserMedia + AudioWorklet → PCM16LE 16 kHz → `audio_chunk` raw body), `voice/VoiceVisualizer.tsx` (canvas class ported verbatim, driven by `audio_level` through a ref, not React state), `voice/VoiceStage.tsx`, `voice/VoicePill.tsx`, `voice/VoiceControls.tsx`, `voice/VoiceSettingsPopover.tsx` | Drop `SpeechRecognition`, `speechSynthesis` and the sim turns. TTS playback = `SpeechAudioChunk` (VoiceEvent) → WebAudio queue. Barge-in = stop the queue before capture. Keep the VOICE-4 guard pattern. Suspend the `AudioContext` on End (P3). |
| SETTINGS (5160) | `settings/SettingsView.tsx`, `settings/sections/*.tsx`, `settings/SettingRow.tsx`, `settings/keywords.ts` (`SETTING_KEYWORDS` ported) | |
| GLOBAL EVENTS (6278) | `hooks/useGlobalShortcuts.ts` | One keydown handler, routed through the layer stack (topmost layer gets Esc first). |
| ANIMATION LOOP (6359) | none (a global loop is removed) | Each canvas owns a rAF that runs only while visible (`IntersectionObserver` + `document.hidden`). |
| INIT (6398) | `main.tsx` → `bootstrap.ts` | applyAppearance (mirror) → render shell → `load_workspace` + `health_check` in parallel → hydrate stores. |
| CONTEXT MENU (6766) | `primitives/ContextMenu.tsx` | |

#### Stores (Zustand 5, slices, factory)
- `createAppStore()` combines slices: `workspace` (tabs, activeTabId, conversations index), `settings` (`AppSettings` mirror + `update(partial)` → debounced `update_settings`), `layout` (panels, panes, overlay stack), `chat` (messages by conversation, normalized), `stream` (per tab `StreamState`), `composer` (per tab draft, attachments, trigger, queued), `approvals` (view model of pending approvals; the authoritative record and resolver live in Rust, Task 3.1), `voice`, `toasts`, `models` (summaries, capabilities cache, running, pulls).
- Middleware: `subscribeWithSelector` (roadmap) + `devtools` in dev only. **No `persist` middleware**: Rust owns persistence (Task 1.1). One `persistenceMiddleware.ts` subscribes to tabs and drafts and calls `save_workspace` debounced 400ms, then flushes on `beforeunload` / `RunEvent::ExitRequested`. Conversations save through `conversation_save`.
- Selector rule (Zustand v5): selectors that return new objects or arrays **must** use `useShallow`, or v5 throws a "Maximum update depth" loop. Lint for it in review.
- High-frequency data (token chunks before the frame commit, `audio_level`, terminal data, pull progress at ≥10Hz) never goes through React state per message. Use refs and `store.subscribe` to write to the canvas or xterm directly.

### 5.14 Frontend stack notes (checked 2026-12-11)
| Lib | Current | What changes for the roadmap |
|---|---|---|
| **React** | 19.x (the Phase 0 probe resolved `^19.1.0` to 19.3.1; `<Activity>` and `useEffectEvent` are available since 19.2) | Use **`<Activity mode>`** for hidden panes (RightDrawer tabs, Settings, the collapsed terminal, LeftDrawer panes). It keeps state, defers updates and unmounts effects, and hidden content isn't focusable, which fixes A11Y-2 by construction. Use **`useEffectEvent`** for Channel and `listen()` callbacks, so subscriptions don't resubscribe on every render. `useId` now emits `_r_` prefixes (valid in selectors and view-transition names). `eslint-plugin-react-hooks` v6 flat config `recommended`. **React Compiler 1.0** is opt-in through `@vitejs/plugin-react` v6 `reactCompilerPreset`. Recommend enabling it from Task 0.1, while keeping the explicit `React.memo(MessageItem)` the roadmap requires. |
| **Vite** | 8.x (Rolldown + Oxc; 8.4.2 resolved in the probe). Node 20.19+ / 22.12+ | `build.rollupOptions` → `build.rolldownOptions`. **Object `manualChunks` removed, function form deprecated → Rolldown `codeSplitting`.** `@vitejs/plugin-react` v6 drops Babel (Oxc refresh). Default target is now Chrome/Edge 111, Safari 16.4, Firefox 114. That is fine for WebView2 and recent WKWebView, but **WebKitGTK on older Linux distros** must be checked in CI (Ubuntu 22.04 ships WebKitGTK 2.4x). |
| **Zustand** | 5.x (5.1 line on npm) | `create<T>()(…)` curried for TS. `useShallow` for object selectors (v5 behavior change). `subscribeWithSelector` is still the way to drive side effects. No default exports. |
| **CodeMirror 6** | `@codemirror/view` 6.43 (May 2026), `state` 6.6, `language` 6.12 | Lazy-load languages through `@codemirror/language-data`. Theme via `EditorView.theme` using `var(--token)` values, so theme switches need no reconfigure. Use `@codemirror/merge` for the split diff in Preview (it reuses the CM chunk). Read-only previewer: `EditorState.readOnly` + `EditorView.editable.of(false)`. `EditorView.contentAttributes.of({'aria-label': path})`. Use the Lezer highlighter for Markdown code blocks in chat (`highlightCode` + `classHighlighter`). |
| **xterm.js** | `@xterm/xterm` 6.0 (6.1 in beta) | **Canvas renderer removed**: use `@xterm/addon-webgl` with the DOM fallback on context loss. The old `xterm` package is deprecated; scoped `@xterm/*` addons: `addon-fit`, `addon-search`, `addon-web-links`, `addon-unicode11`. The viewport/scrollbar was rewritten: re-check styling. Removed options: `windowsMode`, `fastScrollModifier`. The Alt→Ctrl+Arrow hack was removed, so add keybindings yourself if wanted. Supports DEC 2026 synchronized output (smoother TUI redraws). Theme the terminal from tokens and update `term.options.theme` on `themechange`. |
| **Vitest** | 4.x (4.0 Oct 2025, Browser Mode stable, visual regression `toMatchScreenshot`; 4.1 out) | Unit tests in jsdom. Optional Browser Mode (Playwright provider) for layout-sensitive components. |
| **Tauri JS** | `@tauri-apps/api` 2.x (2.13.0 resolved in the probe, matching `tauri 2.13`) | `@tauri-apps/api/mocks`: `mockIPC`, `mockWindows`, `clearMocks`. `shouldMockEvents: true` (since 2.7) makes `listen`/`emit` work in tests. `emitTo` isn't supported. |
| **E2E** | Playwright (`@playwright/test`), WebdriverIO + `tauri-driver` | `tauri-driver` supports Windows and Linux only. `tauri-plugin-playwright` (community, 0.3) bridges all OSes. |
| **Added** | `@floating-ui/react` (positioning), Radix Primitives (`@radix-ui/react-dropdown-menu`, `-context-menu`, `-tooltip`, `-tabs`), `react-markdown` + `remark-gfm`, `diff` (jsdiff), `@fontsource-variable/inter`, `@fontsource-variable/jetbrains-mono`, `stylelint` | Each replaces hand-rolled code that produced a QA bug. Total gzip cost about 45–60 KB (Radix and Floating UI share code). Lazy-load Markdown and diff in their vendor chunks. |

Engine note: Tauri renders with WebView2 (Chromium) on Windows, WKWebView on macOS and WebKitGTK on Linux. Avoid features that aren't in all three, or gate them:
- CSS anchor positioning: use Floating UI instead.
- The `d:` CSS property in icons (the icon spec already bans it).
- `@starting-style`: use it only as progressive enhancement.
- The View Transitions API: feature-detect it, since it arrived in WebKit only recently. Without it, the theme simply swaps.
- The Popover API: fine with a fallback, but Radix doesn't need it.

---

## 6. Task-by-Task Implementation Plan

Every task follows the same cycle: write failing tests → run them (FAIL) → implement → run them (PASS) → commit. Tasks marked **[Windows]** can only be completed on the owner's machine; tasks marked **[Linux ok]** are fully buildable and testable in the Linux container.

# Phase 0 — Scaffold, Contract Proof & Foundations

### Task 0.1 — Scaffold Tauri v2 + React 19 + config + test harness + CI [Linux ok]

**Files:**
- Create: `package.json`, `vite.config.ts`, `tsconfig.json`, `index.html`, `vitest.config.ts`, `playwright.config.ts`, `src/main.tsx`, `src/App.tsx`, `src/test/{setup.ts,ipc.ts,render.tsx}`
- Create: `src-tauri/Cargo.toml`, `src-tauri/build.rs`, `src-tauri/tauri.conf.json`, `src-tauri/capabilities/main.json`, `src-tauri/src/main.rs`, `src-tauri/src/lib.rs`, `src-tauri/src/state.rs`
- Create: `.gitignore`, `.github/workflows/ci.yml`, `scripts/check-bindings.mjs`, `scripts/check-size.mjs`

**Interfaces:**
- Consumes: nothing.
- Produces: `run()` in `lib.rs` with `tauri::Builder::default().manage(AppState::default()).run(...)`; npm scripts `test`, `test:e2e`, `test:bindings`, `check:tokens`, `tauri:dev`, `tauri:build`; CI jobs `rust` (Linux + Windows), `web` (Linux), `bindings-drift`.

- [ ] **Step 1: Initialize repo and scaffold with Tauri v2 + React/TS**

Run: `npm create tauri-app@latest slate -- --template react-ts`, then `cd slate && git init`. Copy the Slate prototype into `docs/design-reference/`.

- [ ] **Step 2: Write the failing smoke tests**

`src/App.test.tsx`: `expect(render(<App/>).getByText('Slate')).toBeTruthy()` (uses `mockIPC` from `@tauri-apps/api/mocks`, `clearMocks()` in `afterEach`).
`src-tauri/src/lib.rs`: `#[cfg(test)] mod tests { #[test] fn smoke() { assert_eq!(2+2,4); } }`
`scripts/check-config.test.ts`: `tauri.conf.json` `assetProtocol.enable === true` **iff** `Cargo.toml` `tauri` features contain `protocol-asset`; CSP `connect-src` does not contain `127.0.0.1`.

- [ ] **Step 3: Run tests to verify they fail**

Run: `npm test -- --run` and `cargo test --manifest-path src-tauri/Cargo.toml`. Expected: module/scripts missing.

- [ ] **Step 4: Configure dependencies and configs**

`Cargo.toml` (edition 2024):
```toml
[build-dependencies]
tauri-build = { version = "2.8", features = [] }

[dependencies]
tauri = { version = "2.13", features = ["protocol-asset"] }   # must match assetProtocol.enable
tauri-plugin-opener = "2"
tauri-plugin-dialog = "2"
tauri-plugin-log = "2"                   # NOT 3.0.0-alpha (Tauri v3)
tauri-plugin-single-instance = "2"       # NOT 3.0.0-alpha
specta = { version = "=2.0.0-rc.29", features = ["derive", "serde_json", "chrono", "uuid"] }  # check exact feature names for rc.29
tauri-specta = { version = "=2.0.0-rc.30", features = ["derive", "typescript"] }
specta-typescript = "=0.0.16"
serde = { version = "1", features = ["derive"] }
serde_json = "1"
thiserror = "2"
uuid = { version = "1", features = ["v4", "serde"] }
chrono = { version = "0.4", features = ["serde"] }
dashmap = "6"
dunce = "1"
reqwest = { version = "0.12", default-features = false, features = ["stream", "json", "rustls-tls"] }
tokio = { version = "1", features = ["full"] }
tokio-util = "0.7"
futures-util = "0.3"
tracing = "0.1"
tempfile = "3"
# added by later tasks: notify 9 + notify-debouncer-full 0.8 (2.1), cap-std 4 (2.0), ignore 0.4 + grep-searcher/grep-regex 0.1 (2.2),
# axum 0.8 + tower-http 0.7 (4.3), portable-pty =0.9.0 (4.1), process-wrap 11 (0.3), ort =2.0.0-rc.15 + tokenizers 0.23 (4.7), keyring 4.2 (5.3)

[dev-dependencies]
proptest = "1"
axum = "0.8"

[features]
gpu-tests = []
```
Note: `tauri 2.13` itself depends on `reqwest 0.13`; Slate may move to `reqwest 0.13` to avoid two copies (check its TLS feature names first). `portable-pty 0.9.0` still pulls `thiserror 1` — harmless.
`tauri.conf.json`: window `decorations: false` (Windows/Linux), `shadow: true`, `minWidth: 1024`, `minHeight: 700`, CSP from §1, `assetProtocol { enable: true, scope: ["$APPLOCALDATA/attachments/**"] }`, bundle targets `["nsis","deb","appimage"]`, NSIS `installMode: "currentUser"`.
`build.rs`: `tauri_build::try_build(tauri_build::Attributes::new().app_manifest(tauri_build::AppManifest::new().commands(&[/* §4.1 list */])))`.
`capabilities/main.json`: `windows: ["main"]`; `core:window:allow-minimize`, `allow-toggle-maximize`, `allow-close`, `allow-start-dragging`, `dialog:allow-open`, `opener:allow-open-url`, and the §4.1 commands. Do **not** expose raw shell to the frontend.
`vite.config.ts`: Vite 8 `build.rolldownOptions` with `codeSplitting` groups `vendor-react`, `vendor-codemirror`, `vendor-xterm`, `vendor-markdown`; `@vitejs/plugin-react` v6 (optionally `reactCompilerPreset`).
`package.json` dev deps: `vitest@4`, `jsdom`, `@testing-library/react`, `@testing-library/user-event@14`, `@testing-library/jest-dom`, `@playwright/test`.
`ci.yml`: Ubuntu job installs `libwebkit2gtk-4.1-dev build-essential libssl-dev libayatana-appindicator3-dev librsvg2-dev`, runs `cargo test`, `npm test -- --run`, `vite build`, bindings drift; Windows job runs `cargo test` (Windows-specific tests included, no GPU).

- [ ] **Step 5: Run tests to verify they pass**

Run: `npm test -- --run` → PASS; `cargo test --manifest-path src-tauri/Cargo.toml` → PASS; CI green on both OSes.

- [ ] **Step 6: Commit**

`git add . && git commit -m "chore: scaffold Slate Tauri v2 workspace with CI"`

---

### Task 0.2 — Rust models, AppError, Specta export + Channel proof [Linux ok]

**Files:**
- Create: `src-tauri/src/models.rs`, `src-tauri/src/error.rs`, `src-tauri/src/commands/mod.rs`, `src-tauri/tests/bindings.rs`
- Modify: `src-tauri/src/lib.rs`
- Generate: `src/shared/bindings.ts`
- Test: `scripts/check-bindings.mjs`

**Interfaces:**
- Consumes: `AppState` shell from Task 0.1.
- Produces: every type in §3.2; `AppError` serialized as `{kind,message}`; `specta_builder()` returning the `tauri_specta::Builder` used by both `run()` and the export test; stub `stream_chat` with `Channel<OllamaStreamChunk>`.

- [ ] **Step 1: Write failing binding checks**

`tests/bindings.rs::export_bindings` writes `src/shared/bindings.ts` via `specta_builder().export(Typescript::default().bigint(BigIntExportBehavior::Number), path)`.
`scripts/check-bindings.mjs` asserts the file contains `export type OllamaStreamChunk`, `export type AgentEvent`, a `Channel<OllamaStreamChunk>` parameter (or equivalent generated form), `sizeVramBytes: number` (not `bigint`), and that `git diff --exit-code src/shared/bindings.ts` is clean after export (drift).

- [ ] **Step 2: Run it to verify it fails**

Run: `cargo test --test bindings && node scripts/check-bindings.mjs`. Expected: missing types.

- [ ] **Step 3: Implement models/error and Specta export**

Define all §3.2 types in `models.rs`. Implement `AppError` with `thiserror` and `#[serde(tag="kind", content="message")]`. Commands use `#[tauri::command]` only (tauri-specta rc.30 reads Tauri ≥ 2.13 command metadata; no `#[specta::specta]`). In `run()`, `#[cfg(debug_assertions)]` export before `tauri::Builder` as a convenience; CI relies on the test. Add stub `async fn stream_chat(request: ChatRequest, channel: Channel<OllamaStreamChunk>) -> Result<(), AppError>` that sends one `TextDelta("probe")`.

- [ ] **Step 4: Generate and verify bindings**

Run `cargo test --test bindings`, then `node scripts/check-bindings.mjs`. Expected: PASS. If `Channel<T>` breaks the export, switch `stream_chat` to typed events and record the decision in `docs/ARCHITECTURE.md`; update the check accordingly.

- [ ] **Step 5: Commit**

`git commit -am "feat: define Rust IPC contract and prove specta Channel export"`

**Sync point:** the §3.2 `appearance`, `ui`, `voice`, message status and `rightDrawerTab` shapes land here, because Task 0.4 already consumes `AppSettings`.

---

### Task 0.3 — Ollama metadata client, capability detection, daemon health, process guard [Linux ok; Windows job-object tests on Windows CI]

**Files:**
- Create: `src-tauri/src/services/ollama_meta.rs`, `src-tauri/src/services/ollama_daemon.rs`, `src-tauri/src/services/process_guard.rs`, `src-tauri/src/services/http_egress.rs`
- Create: `src-tauri/tests/common/mod.rs`, `src-tauri/tests/process_guard.rs`
- Modify: `src-tauri/src/commands/ollama.rs`, `src-tauri/src/commands/mod.rs`

**Interfaces:**
- Consumes: `AppSettings`, `AppError`.
- Produces: `list_models()`, `show_model(model)`, `list_running_models()`, `unload_model(model)`, `health_check()`; `OllamaDaemon::ensure_running(base_url, app_handle) -> Result<Ownership, AppError>` (`Owned` | `Adopted`); `ProcessGuard::spawn(cmd) -> GuardedChild` (job/session-wrapped, graceful-then-kill shutdown); `HttpEgress::client_for(url)`.

- [ ] **Step 1: Write failing tests**

`tests/common/mod.rs`: helper `mock_ollama(routes)` using a local `axum` test server (reused by every Ollama test).
`show_model_maps_capabilities_and_context`: fixture `/api/show` returns `capabilities:["completion","thinking","vision","tools"]`, `thinking:{values:[false,true],default:true}`, `model_info:{"gemma4.context_length":131072}`. Assert `caps.tools`, `caps.vision`, `maxContextLength == Some(131072)`.
`show_model_values_false_hides_thinking`: `thinking:{values:[false]}` → `thinkingValues == [false]`.
`ps_maps_vram`: fixture `/api/ps` with `size:5333539264, size_vram:5333539264, context_length:4096` → `fullyOnGpu == true`; `size_vram < size` → `false`.
`unreachable_daemon_is_spawned_only_when_local`: non-local base URL returns error without spawn.
`address_in_use_adopts_daemon`: spawn exits with "address already in use" → re-ping succeeds → `Ownership::Adopted`.
`egress_rejects_other_hosts`: `HttpEgress` refuses `http://example.com` and a non-loopback Ollama URL unless `allowRemoteOllama`.
`process_guard.rs`: spawn `sh -c 'sleep 60 & sleep 60'` (Unix) / `cmd /c start /b timeout 60` (Windows); drop guard → whole tree gone within 3 s; a child started outside the guard survives.

- [ ] **Step 2: Run tests to verify they fail**

Run: `cargo test --manifest-path src-tauri/Cargo.toml`. Expected: unresolved modules.

- [ ] **Step 3: Implement meta client, daemon and guard**

`reqwest::Client` via `HttpEgress` with timeouts; `POST /api/show`, `GET /api/tags`, `GET /api/ps`; parse `model_info` by scanning keys ending `.context_length`. `unload_model`: `POST /api/generate` with `keep_alive:0`, empty prompt. Daemon: ping `/api/tags`; if unreachable and host is loopback, spawn `ollama serve` through `ProcessGuard` with env `OLLAMA_HOST=127.0.0.1:11434`, `OLLAMA_NUM_PARALLEL=1`, `OLLAMA_MAX_LOADED_MODELS=1`, `OLLAMA_KEEP_ALIVE=30m` (`OLLAMA_FLASH_ATTENTION` / `OLLAMA_KV_CACHE_TYPE=q8_0` only if Task 0.7 shows a gain on Pascal); poll 20×250 ms; `Owned` only on our spawn. For an adopted daemon, diagnostics show the recommended env vars. `ProcessGuard` uses `process-wrap` (`JobObject` + `CreationFlags(CREATE_NO_WINDOW)` + `KillOnDrop` on Windows; `ProcessSession` + `PR_SET_PDEATHSIG` on Linux); shutdown sends Ctrl-C/SIGTERM, waits 2 s, then kills the job/group.

- [ ] **Step 4: Run tests to verify they pass**

Expected: all PASS. Pins part of Review Focus #5.

- [ ] **Step 5: Commit**

`git commit -am "feat: add Ollama capability/context/PS client, daemon adoption and process guard"`

---

### Task 0.4 — Design system, appearance, store skeleton, shell [Linux ok]

**Files:**
- Create: `src/design/{tokens,themes,density,motion,fonts,base}.css`, `src/design/{themes,applyAppearance,brand}.ts`
- Create: `src/shared/uiTypes.ts`, `src/store/createAppStore.ts`, `src/store/slices/{workspace,settings,layout}.ts`
- Create: `src/components/layout/{TitleBar,TitleMenus,ProjectTabs,WindowControls,LeftRail}.tsx`, `src/components/brand/{Wordmark,BrandMark,BootSplash}.tsx`
- Create: `scripts/check-tokens.mjs`, `src/dev/mockBackend.ts` (skeleton)
- Modify: `src/App.tsx` (grid shell with empty panes), `index.html` (inline appearance-mirror script)

**Interfaces:**
- Consumes: generated `bindings.ts` (`AppSettings.appearance/ui`).
- Produces: `createAppStore()` with `tabs`, `activeTabId`, `conversations`, `settings`, `setActiveTab`, `addTab`, `closeTab`; `applyAppearance(appearance)` + `themechange` event; `THEMES[]`; TitleBar/rail behavior per §5.6.

- [ ] **Step 1: Write failing tests**

Store: add two tabs, close one → length 1 and active fallback.
TitleBar: drag region on the empty strip but not on tabs, menus, pill or controls; three window controls on non-mac; one tab per input; middle-click closes.
`applyAppearance({theme:'sand'})` sets `data-theme="sand"` and `data-tone="light"`.
`check-tokens` passes on all 12 themes and fails on an injected `#fff` in a CSS module, an undefined `var(--x)`, a raw `z-index: 5`, and a neutral-theme token with chroma ≥ 0.01.
MOTION-4: no transition runs on first paint (`.preload` removed after the first rAF).

- [ ] **Step 2: Run tests to verify they fail**

Expected: modules missing.

- [ ] **Step 3: Implement tokens/store/shell**

Tokens and themes exactly as §5.2.1–5.2.4 (copy the Slate values including the THEME-1 contrast fixes). Zustand 5 `create<T>()(subscribeWithSelector(...))` factory; `useShallow` for object selectors. Fonts via `@fontsource-variable/inter` and `@fontsource-variable/jetbrains-mono` (local, no CDN). Theme mirror in `localStorage` applied by `index.html`'s inline script before the bundle loads. Brand strings in `brand.ts` (**Decision (default chosen): D-12** — "slate." dot-matrix wordmark). BootSplash ≤ 600 ms, none under reduced motion. TitleBar calls `getCurrentWindow().minimize()/toggleMaximize()/close()`.

- [ ] **Step 4: Run tests to verify they pass**

Expected: PASS.

- [ ] **Step 5: Commit**

`git commit -am "feat: design tokens, 12 themes, appearance, root store, title bar and rail"`

---

### Task 0.5 — Primitives and overlay system [Linux ok]

**Files:**
- Create: `src/primitives/*`, `src/primitives/LayerStack.ts`, `src/overlays/{ConfirmDialog,Toaster,CommandPalette,ShortcutsSheet,ImageViewer}.tsx`
- Create: `src/lib/{commands,shortcuts,confirmOrUndo,clipboard,platform}.ts`, `src/hooks/{useFocusReturn,useInert,useGlobalShortcuts,useTauriEvent,usePanelSizes}.ts`, `src/store/slices/toasts.ts`

**Interfaces:**
- Consumes: tokens (0.4).
- Produces: layer stack (topmost layer gets Esc and focus, everything under it `inert`, focus returns to the opener), `<Dialog>` (native `<dialog>`), Menu/ContextMenu/Tooltip/Tabs (**Decision (default chosen): D-10** — Radix Primitives + Floating UI flip/shift/size), Popover, Splitter, Toaster, `confirmOrUndo(action)`, one command registry.

- [ ] **Step 1: Write failing tests**

A11Y-1 (synchronous focus on open), A11Y-3 (focus return including menu-launched layers), A11Y-4 (palette `scrollIntoView` + `aria-activedescendant`), A11Y-5 (menu arrows and roles, roving tabs), Esc goes to the topmost layer only, `confirmOrUndo` honors `ui.confirmDestructive`, SHORT-1, Splitter keyboard resize (arrows 16 px, Home/End, Enter resets), Tooltip renders in a portal, the WebView default context menu is suppressed except in text inputs and the terminal (**Decision (default chosen): D-13**).
e2e: LAYOUT-1/4 (every popover/menu/tooltip at 1024×700 lies inside the viewport), MOTION-1 (rapid open/close leaves no half-opacity or stuck `inert`).

- [ ] **Step 2: Run tests to verify they fail**

Expected: FAIL.

- [ ] **Step 3: Implement**

Per §5.5 and §5.6 "Overlays and primitives"; CSS Modules referencing tokens only; motion per §5.4.

- [ ] **Step 4: Run tests to verify they pass**

Expected: PASS.

- [ ] **Step 5: Commit**

`git commit -am "feat: layer stack, dialogs, menus, palette, toasts, shortcuts registry"`

---

### Task 0.6 — Icon pipeline with self-animating icons [Linux ok]

**Files:**
- Create: `scripts/build-icons.mjs` (reads the project's `icons/` sources per `icons/SPEC.md`), generated `src/design/icons/{sprite.svg,names.ts,Icon.tsx,AnimatedIcon.tsx,animated.css}`

**Interfaces:**
- Consumes: `icons/SPEC.md` and sources.
- Produces: `<Icon name size />` (typed `IconName` union, `<use href="#i-name"/>`), `<AnimatedIcon name state? play? paused? />` with the §5.10 set (`send-stop`, `copy-check`, `thinking`, `streaming`, `needs-input`, `check-draw`, `mic`⇄`mic-off`, `audio-lines`, `panel-left`/`panel-right`, `terminal`, `chevron`, `sun-moon`, `trash`, `refresh`, `branch`, `spinner-dots`). The icon's own geometry animates (stroke draw, morph, dot-matrix pulse) — moving or spinning the whole icon doesn't count.

- [ ] **Step 1: Write failing tests**

Every `IconName` exists in the sprite; every §5.10 animated icon exists; `AnimatedIcon state` sets `data-state`; `play` restarts `si-play`; ICON-1 (reduced motion renders the static rest pose; snapshot); no CSS `d:` property in `animated.css` (WebKit gap).

- [ ] **Step 2: Run tests to verify they fail**

Expected: FAIL.

- [ ] **Step 3: Implement**

Generator inlines the sprite once in `index.html`; stroke 1.6 in 24 units with optical compensation at 12–14 px via `--icon-stroke`; animated icons use transforms/stroke-dashoffset/opacity on inner parts only, respecting `data-motion`.

- [ ] **Step 4: Run tests to verify they pass**

Expected: PASS.

- [ ] **Step 5: Commit**

`git commit -am "feat: generated icon components with animated icons"`

---

### Task 0.7 — GPU / ONNX Runtime spike and speed validation [Windows]

**Files:**
- Create: `src-tauri/src/services/gpu_broker.rs`, `src-tauri/src/services/voice/ort_env.rs`, `src-tauri/tests/live_gpu.rs`, `docs/PERF.md`
- Create: `src-tauri/examples/ort_probe.rs` (FP16 vs FP32 matmul, EP comparison)

**Interfaces:**
- Consumes: `modelRoot`, `MANIFEST.json`, Ollama client from 0.3.
- Produces: the EP decision (D-2) recorded in `docs/ARCHITECTURE.md`; `GpuBroker` (budget, tenants, `assert_fully_on_gpu`, eviction order, `SpillEvent`s, `GPU_SPILL` event); `gpu_status()`; `ort_env::create_session(path, ep) -> Result<Session, AppError>` that fails if a compute node lands on the CPU EP.

- [ ] **Step 1: Write failing tests**

Unit (Linux ok): `GpuBroker` with fake tenants — budget 4.4 GiB minus ORT context; requesting TTS while LLM resident and over budget → evicts LLM per D-3 and emits a tier-1 `SpillEvent`; nothing fits → `Err(GpuBudget)`. EP-assignment parser: a verbose ORT log fixture with a `MatMul` on `CPUExecutionProvider` → error; `Shape`/`Gather` on CPU → allowed.
Live (`#[cfg(feature="gpu-tests")]`, `SLATE_LIVE=1`): static probe parses `nvidia-smi --query-gpu=compute_cap,clocks.max.sm,pcie.link.gen.current,pcie.link.width.current,driver_version --format=csv` → `6.1`, gen 3, x16, driver in R580; STT and TTS sessions create on the chosen EP with zero CPU compute nodes.

- [ ] **Step 2: Run tests to verify they fail**

Expected: FAIL (modules missing).

- [ ] **Step 3: Implement and measure**

`ort = { version = "=2.0.0-rc.15", features = ["load-dynamic", "cuda", "directml", "api-24"] }` with `ORT_CUDA_VERSION=12` (check the exact `api-*` flag name for the ORT build in the runtime pack). Run the §1.1 three-pass validation: static probe → synthetic FP16-vs-FP32 matmul (≥ 50 iterations after warmup) on CUDA 12 EP and DirectML EP → real-model gates (STT RTF ≤ 0.5 on 10 s/20 s clips; TTS first chunk ≤ 700 ms, RTF ≤ 1.0; LLM ≥ 20 tok/s at 4K context through Ollama; 5 min sustained at throttled clock). Also measure: LLM unload/reload time (for D-3), ORT session create/drop time, VRAM of LLM + TTS together (`nvidia-smi`), and whether `OLLAMA_FLASH_ATTENTION`/`q8_0` KV help on Pascal. Try `session.disable_cpu_ep_fallback=1`; expect it to reject graphs with CPU-only shape ops, so the node-assignment check is the real gate. Pick the EP: DirectML if within 1.5× of CUDA on the voice gates, else CUDA 12. Record everything in `docs/PERF.md`.

- [ ] **Step 4: Run tests to verify they pass**

Expected: unit tests PASS on Linux CI; live tests PASS on the owner's machine with numbers recorded.

- [ ] **Step 5: Commit**

`git commit -am "feat: GPU broker, ORT environment and measured EP decision"`

---

### Task 0.8 — Model registry & local GGUF import [Windows for real files; logic Linux ok]

**Files:**
- Create: `src-tauri/src/services/model_registry.rs`, `models/modelfiles/{slate-chat,slate-vision}.Modelfile.tmpl`
- Modify: `src-tauri/src/commands/ollama.rs`

**Interfaces:**
- Consumes: `modelRoot`, `MANIFEST.json`, Ollama client (0.3), `GpuBroker` (0.7).
- Produces: `verify_model_manifest()`, `import_local_models(channel)`; Modelfiles with `FROM <abs gguf>` (+ `ADAPTER`/projector line for vision if supported), `TEMPLATE` and `PARAMETER`s copied from the upstream chat template so tools and thinking work.

**Decision (default chosen): D-4** - import the owner's local GGUFs as `slate-chat` (Qwen3.5-4B Q4_K_M) and `slate-vision` (Qwen2.5-VL-3B + mmproj). The router (`LFM2.5-230M`) and tool (`LFM2.5-1.2B`) models are not imported in v1. If importing Qwen2.5-VL with a separate mmproj GGUF does not work on Ollama's engine, the fallback is the official `qwen3.5:4b` (it reports vision, tools and thinking) - record the result and ask the owner before switching.

> **Update 2026-12-28 (v0.5.4):** the owner explicitly chose a single local `slate-unified` model built from their own Qwen3.5-4B Uncensored Aggressive Q4_K_M GGUF plus the HauhauCS BF16 mmproj downloaded from Hugging Face, with `RENDERER`/`PARSER qwen3.5` (projector + completion/tools/thinking/vision verified on Ollama 0.40.22). `slate-router` stays on the local LFM2.5-230M gatekeeper. No official Ollama model is pulled or used as a fallback; `slate-chat`, `slate-tool` and `slate-vision` are zero-copy compatibility aliases for one release and all raw GGUFs stay on disk. Slate's role defaults resolve chat/tool/vision to `slate-unified`; `docs/LOCAL_MODELS.md` records the measured smoke and VRAM results.

- [ ] **Step 1: Write failing tests**

Unit (Linux ok, fixtures): manifest parser verifies byte length + SHA-256 for 21 entries; a wrong hash → report `sha256Ok=false`; Modelfile renderer produces absolute Windows paths and the expected `TEMPLATE`. Mock Ollama: `/api/create` stream → `ModelImportReport` with capabilities from `/api/show`.
Live: after import, `/api/show slate-chat` lists `completion`, `tools`, `thinking`; a 1-token chat loads with `size_vram == size`.

- [ ] **Step 2: Run tests to verify they fail**

Expected: FAIL.

- [ ] **Step 3: Implement**

Hash files with a streaming SHA-256 (no full-file reads into memory). Re-verify at startup (size + mtime cache, full hash on change) and on every model swap. `ollama create` via `/api/create`. Never copy weights; never write into `modelRoot`.

- [ ] **Step 4: Run tests to verify they pass**

Expected: PASS (unit on CI, live on the owner's machine).

- [ ] **Step 5: Commit**

`git commit -am "feat: verify model manifest and import local GGUF models into Ollama"`

**Milestone 0 check:** bindings generated by test and drift-checked in CI; Slate shell renders all 12 themes with the Slate layout in mock mode; Ollama is detected/adopted/spawned; GPU EP decided with numbers in `docs/PERF.md`; local models imported and fully on GPU.

---

# Phase 1 — Persistence, Streaming Chat, Model UX & Telemetry

### Task 1.1 — Persistence, schema migrations, conversations, tabs, logging, single instance [Linux ok]

**Files:**
- Create: `src-tauri/src/services/persistence.rs`, `src-tauri/src/services/migrations.rs`, `src-tauri/src/services/logging.rs`, `src-tauri/src/commands/workspace.rs`, `src-tauri/src/commands/conversations.rs`, `src-tauri/src/commands/diagnostics.rs`
- Create: `src/store/persistenceMiddleware.ts`
- Modify: `src-tauri/src/commands/mod.rs`, `src-tauri/src/lib.rs`, `src/store/createAppStore.ts`

**Interfaces:**
- Consumes: `ProjectTabState`, `AppSettings`, `Conversation`.
- Produces: `load_workspace() -> WorkspaceSnapshot`, `save_workspace(snapshot)`, `update_settings(settings)`, `conversation_list/load/save/delete`, `open_workspace_tab(path)` (moved here from 3.4: tabs need roots in Phase 2), `close_tab`, `diagnostics_bundle()`. Files: `$APPCONFIG/settings.json`; `$APPLOCALDATA/{tabs.json, prompts.json, conversations/<id>.json, snapshots/, attachments/, logs/}`.

- [ ] **Step 1: Write failing tests**

Rust `persistence_atomic_test`: write to temp dir, inject failure mid-write, assert original file intact and no temp file left after retry.
`migration_test`: a v1 `settings.json` with `themeMode:"light"` migrates to `appearance.theme:"light"`; a `.bak-v1` copy exists first.
`corrupt_file_test`: unparseable `tabs.json` → moved to `tabs.json.corrupt-<ts>`, defaults loaded, `notices` contains a message.
`newer_schema_test`: `schemaVersion` above known → workspace opens read-only (saves refused with `AppError::Migration`).
`single_instance_test` (integration, Linux ok): second launch exits and focuses the first.
`log_redaction_test`: a log line containing a prompt, `Authorization: Bearer x` and an API key pattern is redacted.
TS middleware test: fake timers, mutate store 10×, assert exactly 1 `save_workspace` after 400 ms and one extra on `flushNow()`.

- [ ] **Step 2: Run tests to verify they fail**

Expected: FAIL.

- [ ] **Step 3: Implement persistence, migrations and logging**

Writes go through `tempfile::NamedTempFile::new_in(dir)` → write → `sync_all` → `persist` (atomic rename), with a short retry loop for Windows AV/indexer locks. Every root file carries `schemaVersion`; `migrations.rs` runs ordered migrations after copying `.bak-v<N>`. `tauri-plugin-single-instance` registered first. `tracing` subscriber + `tauri-plugin-log` targets (LogDir, rotation `KeepSome(7)`, 10 MB) behind the redaction layer. Panic hook writes a redacted crash file to the log dir. `diagnostics_bundle()` zips versions, GPU probe output, `/api/ps`, settings (secrets excluded) and the last log tail. Middleware debounces 400 ms, exposes `flushNow()`, hooks `beforeunload` and Rust `RunEvent::ExitRequested`.

- [ ] **Step 4: Run tests to verify they pass**

Expected: PASS.

- [ ] **Step 5: Commit**

`git commit -am "feat: atomic versioned persistence, conversations, logging and single instance"`

---

### Task 1.2 — Request builder: effective num_ctx, frozen prefix, exact think value, provider trait [Linux ok]

**Files:**
- Create: `src-tauri/src/services/request_builder.rs`, `src-tauri/src/services/agent/prompt.rs`, `src-tauri/src/services/provider.rs` (trait only), `src-tauri/tests/request_builder.rs`
- Modify: `src-tauri/src/commands/ollama.rs`

**Interfaces:**
- Consumes: `AppSettings`, `ModelCapabilities`, `ChatRequest`, attachments store.
- Produces: `build_payload(req, caps, fit) -> serde_json::Value`; `prompt::SYSTEM_PROMPT: &str` and `prompt::TOOLS_JSON: &str` (Rust constants, frozen); `trait InferenceProvider` frozen here so the command signature never changes when providers land in 5.3 (**Decision (default chosen): D-8**).

- [ ] **Step 1: Write failing tests**

Rust: setting `32768` + max `8192` → `options.num_ctx == 8192`; max `131072`, fit `16384` → `16384`; no fit yet → `min(setting, max)`. `think:"on"` with values `[false,true]` → `true`; `"high"` with values `["low","high"]` → `"high"`; `"on"` with values `[false]` → field omitted. System prompt and tools JSON are byte-identical across 10 builds with different dynamic context; dynamic `@file` block appears only in the last user message. Images: attachment ids are base64-encoded by Rust into `images`; the request JSON that came from the frontend contained no base64. History assistant messages keep `thinking`; tool results go back as `role:"tool"` with `tool_name`.

- [ ] **Step 2: Run tests to verify they fail**

Expected: FAIL.

- [ ] **Step 3: Implement builder**

System prompt prepended as `{role:"system",content:SYSTEM_PROMPT}` unmodified; tools passed as the frozen raw JSON (MCP tools appended after built-ins in 4.4); dynamic context never enters the system prompt. Map `think`: `"default"`→`null`, `"off"`→`false`, `"on"`→`true`, else the exact named string if in `thinkingValues`. Always send explicit `options.num_ctx = effectiveContext`.

- [ ] **Step 4: Run tests to verify they pass**

Expected: PASS.

- [ ] **Step 5: Commit**

`git commit -am "feat: request builder with effective num_ctx and byte-identical KV-cache prefix"`

---

### Task 1.3 — Ollama NDJSON stream bridge, cancellation, dual thinking parser, tool-call accumulation [Linux ok]

**Files:**
- Create: `src-tauri/src/services/ollama_bridge.rs`
- Modify: `src-tauri/src/commands/ollama.rs`, `src-tauri/src/state.rs` (`AppState.streams: DashMap<String, CancellationToken>`)
- Test: `src-tauri/tests/ollama_parser.rs`

**Interfaces:**
- Consumes: `build_payload` (1.2), `OllamaStreamChunk`, `TokenUsage`.
- Produces: `stream_chat(request, channel)`, `abort_stream(tabId)`; pure `parse_line(line: &str, state: &mut ParserState) -> Vec<OllamaStreamChunk>`; `OllamaNative: InferenceProvider`.

- [ ] **Step 1: Write failing parser tests**

Feed lines in this order:

```text
{"message":{"thinking":"Let me "}}
{"message":{"thinking":"think."}}
{"message":{"content":"<th"}}
{"message":{"content":"ink>internal reasoning</think>Answer"}}
{"message":{"tool_calls":[{"function":{"index":0,"name":"read_file","arguments":{"path":"a.ts"}}}]}}
{"done":true,"prompt_eval_count":12,"prompt_eval_cached_count":5,"eval_count":9,"eval_duration":1000000000,"total_duration":1200000000}
```

Assert: two `ThinkingDelta`s; `<think>` tag and its body are never emitted as `TextDelta` (the body becomes `ThinkingDelta`); `TextDelta("Answer")`; exactly one `ToolCallRequest` emitted when the message finishes, with a Rust-generated UUID `callId` and `argumentsJson` serialized from the arguments **object**; `Done` carries all token fields; a `done` line without `prompt_eval_cached_count` gives `None`. Proptest: the same byte stream split at every byte boundary (including inside UTF-8 sequences and inside `<think>`) yields an identical chunk sequence. A cancelled token yields `Err(AppError::StreamAborted)`. HTTP 404 model → `Error({kind:"ModelNotFound"})`.

- [ ] **Step 2: Run tests to verify they fail**

Run: `cargo test --test ollama_parser`. Expected: FAIL.

- [ ] **Step 3: Implement bridge**

`reqwest` POST `/api/chat` with `stream:true`; `bytes_stream()` into a byte-level line splitter (no lossy UTF-8 per chunk); `ParserState { in_inline_think, pending_tag_prefix, tool_calls: Vec<ApiToolCall> }`; register `CancellationToken` keyed by `tabId`; `tokio::select!` on stream and `token.cancelled()`.

- [ ] **Step 4: Run tests to verify they pass**

Expected: PASS. Pins Review Focus #1.

- [ ] **Step 5: Commit**

`git commit -am "feat: stream Ollama NDJSON with cancellation, dual thinking parser and tool-call accumulation"`

---

### Task 1.4 — Chat UI: ChatStage, MessageList, MessageItem, PromptCapsule [Linux ok]

**Files:**
- Create: `src/components/chat/*` (ChatStage, ChatHeader, MessageList, MessageItem, `blocks/*`, PromptCapsule, MentionMenu, SkillMenu, AttachmentChips, QueuedChip, LatestPill, EmptyState, DropOverlay)
- Create: `src/chat/{streamController,parseTrigger}.ts`, `src/hooks/{useStickToBottom,useComposerHeight}.ts`, `src/store/slices/{chat,stream,composer}.ts`
- Modify: `src/App.tsx`, `src/dev/mockBackend.ts`

**Interfaces:**
- Consumes: `ChatMessage`, `MessageBlock`, `ModelCapabilities`, `stream_chat`/`abort_stream` (plain chat until 3.1 adds `agent_run`), store actions.
- Produces: component behavior per §5.6; `streamController.push(chunk)` (one store commit per animation frame); `parseTrigger(text, caret)`.

- [ ] **Step 1: Write failing tests**

Vitest + RTL (§5.12 D.2): THINK-1, TOOL-1, STREAM-1/2, CHAT-4a/b, CHAT-8, CHAT-14, IME, PASTE-4K, CHAT-6/9/10/11/12/13, VIS-GUARD.
Playwright (mock mode, §5.12 D.3): CHAT-1/2/3/7, VIS-1/2/3.

- [ ] **Step 2: Run tests to verify they fail**

Expected: FAIL.

- [ ] **Step 3: Implement UI per §5.6**

`React.memo(MessageItem)` keyed by id and version, `content-visibility:auto`, rAF batching, `react-markdown` + `remark-gfm` (lazy `vendor-markdown`), Lezer highlighting (`@lezer/highlight` `highlightCode` + `classHighlighter`) for code blocks, only the tail block re-parses while streaming. No virtualization below 80 messages. No smooth-wheel.

- [ ] **Step 4: Run tests to verify they pass**

Expected: PASS.

- [ ] **Step 5: Commit**

`git commit -am "feat: chat stage, message blocks, composer with queue and triggers"`

---

### Task 1.5 — Telemetry: runtime chip, context ring/meter, tok/s, Session pane [Linux ok]

**Files:**
- Create: `src/chat/telemetry.ts`, `src/components/chat/{RuntimeChip,RuntimePopover}.tsx`, `src/components/workspace/SessionPane.tsx`, `src/primitives/ContextRing.tsx`
- Modify: `src/components/chat/blocks/MessageFooter.tsx`

**Interfaces:**
- Consumes: `TokenUsage`, `RunningModel`, `GpuStatus`, `SpillEvent`, effective context.
- Produces: `tokensPerSecond(usage)`, `contextFraction(usage, limit)`.

- [ ] **Step 1: Write failing tests**

TPS-1: `tokensPerSecond({evalCount:58,evalDurationNs:1_000_000_000,...}) === 58`; `evalDurationNs:0` → `null`.
CTX-1: `contextFraction` with a 10-step history uses only the last `TokenUsage` passed, not a sum; result capped at 1; cached ≤ used.
VRAM polling starts when SessionPane becomes visible and stops when hidden (fake timers + mocked `list_running_models`/`gpu_status`). A `GPU_SPILL` event renders a spill row with the tier.
e2e LAYOUT-3: container query hides chip meta before the model name.

- [ ] **Step 2: Run tests to verify they fail**

Expected: FAIL.

- [ ] **Step 3: Implement telemetry UI**

Poll `list_running_models()`/`gpu_status()` every 2 s only while the Session pane or runtime popover is visible. Footer shows `58.4 tok/s`. Meter shows `promptEvalCount + evalCount` over the effective `num_ctx` plus a cached segment. A model with `fullyOnGpu=false` shows a warning row (icon + text), never a color-only signal.

- [ ] **Step 4: Run tests to verify they pass**

Expected: PASS. Pins Review Focus #3.

- [ ] **Step 5: Commit**

`git commit -am "feat: tok/s, context ring and meter with cached segment, session telemetry"`

---

### Task 1.6 — Models management: pull progress, delete, unload, capability badges [Linux ok]

**Files:**
- Modify: `src-tauri/src/commands/ollama.rs`
- Create: `src/components/settings/sections/ModelsRuntime.tsx`, `src/store/slices/models.ts`
- Modify: `src/components/chat/RuntimePopover.tsx`

**Interfaces:**
- Consumes: `ModelSummary`, `ModelCapabilities`, `PullProgress`.
- Produces: `pull_model(model, channel)`, `cancel_pull(model)`, `delete_model(model)`, `list_models()`.

- [ ] **Step 1: Write failing tests**

Rust: mock `/api/pull` NDJSON `{status:"downloading",completed:10,total:100}` then success; assert two `PullProgress` sends; `cancel_pull` stops the stream.
RTL PULL-1: progressbar `aria-valuenow=10`; Cancel → command called, row back to idle. Delete asks for confirmation. Unload shown only when `/api/ps` lists the model. The "does not advertise tool calling" warning shows icon + text + dotted border when agent mode is on.

- [ ] **Step 2: Run tests to verify they fail**

Expected: FAIL.

- [ ] **Step 3: Implement drawer and commands**

`/api/pull` through Channel; per-pull `CancellationToken` in `AppState.streams` under `pull:<model>`; badges from `ModelCapabilities` (`tools`, `think`, `vision`, `ctx 32k`); local imports (0.8) show a "local" badge and a "Re-verify" action.

- [ ] **Step 4: Run tests to verify they pass**

Expected: PASS.

- [ ] **Step 5: Commit**

`git commit -am "feat: model pull/delete/unload and capability badges"`

---

### Task 1.7 — Settings view [Linux ok]

**Files:**
- Create: `src/components/settings/{SettingsView,SettingRow,keywords}.tsx|ts`, `src/components/settings/sections/{General,Appearance,Permissions,About}.tsx` (Voice, Extensions, Workspace and Shortcuts are filled by their feature tasks)

**Interfaces:**
- Consumes: `AppSettings`, `update_settings`, `conversation_delete`, `verify_model_manifest` (About).
- Produces: §5.6 SettingsView behavior.

- [ ] **Step 1: Write failing tests**

SET-1, SET-2, SET-4, THEME-3, RM-1 (§5.12 D.2). Settings persist through a mocked `update_settings`, then a re-render from a fresh `load_workspace`. About lists the Parakeet CC-BY-4.0 attribution (NVIDIA, moondream, Olicorne, re-host) and Chatterbox MIT notice.

- [ ] **Step 2: Run tests to verify they fail**

Expected: FAIL.

- [ ] **Step 3: Implement**

Sections per §5.6; every control persists through `update_settings` debounced 300 ms; search over section, heading, row label and `SETTING_KEYWORDS`.

- [ ] **Step 4: Run tests to verify they pass**

Expected: PASS.

- [ ] **Step 5: Commit**

`git commit -am "feat: settings view with search, appearance, general, permissions and about"`

**Milestone 1 check:** `npm run tauri dev` → frameless Slate launches with the Slate layout, restores the last session, detects/adopts/starts Ollama, lists models with badges, streams thinking + text token-by-token, Stop keeps a "Stopped" partial reply, tok/s and context meter render, settings persist across restart.

---

# Phase 2 — Sandbox, File Explorer, Snapshots & Preview

### Task 2.0 — Workspace path sandbox (critical guardrail; moved before all file tasks) [Linux ok; Windows cases on Windows CI]

**Files:**
- Create: `src-tauri/src/services/sandbox.rs`, `src-tauri/tests/sandbox.rs`

**Interfaces:**
- Consumes: `AppSettings.allowOutsideWorkspace`, `ProjectTabState.workspaceRoot`, Slate's app dirs.
- Produces: `Sandbox::for_tab(tabId) -> Sandbox`; `sandbox.resolve(path, Intent::{Read, Create, Write, List}) -> Result<Resolved, AppError>`; `sandbox.open_read/open_write/create(resolved) -> cap_std::fs::File`; `Resolved { abs: PathBuf, rel: Option<PathBuf>, sensitive: bool }`.

- [ ] **Step 1: Write failing tests**

`tests/sandbox.rs` (temp workspace):
- `../secret.txt` → `Err(PathEscape)`; absolute path outside root → `Err(PathEscape)`.
- symlink inside workspace pointing to `~/.ssh/id_rsa` → `Err(PathEscape)`; **create** `newdir/file.txt` where `newdir` is a symlink to outside → `Err(PathEscape)`; create of a non-existent nested path inside the root → `Ok`.
- `.git/config`, `.git/hooks/pre-commit` → `Err(PermissionDenied)` for Write **even with** `allowOutsideWorkspace=true`; Slate's `$APPCONFIG/settings.json` → denied for Write and Read even with outside access.
- `.env`, `server.pem`, `id_ed25519` → `Ok` with `sensitive=true` (the agent policy forces approval).
- a hardlinked file (`nlink > 1`) → Write refused.
- NUL byte in path → error. Symlink swapped between resolve and open (TOCTOU) → the open through the `cap_std::fs::Dir` fails or the final-path check rejects it.
- `#[cfg(windows)]`: `a.txt:evil` (ADS), `CON`, `NUL.txt`, `\\server\share\x`, `\\?\C:\outside` → rejected; `\\?\`-prefixed path **inside** the root → `Ok`.
- `allowOutsideWorkspace=true` + `/tmp/x` → `Ok(abs)` (deny list still applies).
- proptest: random `..`/`.`/separator/unicode sequences never resolve outside the root when outside access is off.

- [ ] **Step 2: Run tests to verify they fail**

Expected: FAIL.

- [ ] **Step 3: Implement**

1. Reject NUL, ADS (`:` after the drive letter), DOS device names, UNC and verbatim prefixes pointing outside. 2. Lexically normalise against the root (no filesystem access). 3. For existing paths `dunce::canonicalize`; for creates canonicalise the **deepest existing ancestor** and re-append the remaining components (each checked to be a plain name). 4. Require `starts_with(canonical_root)` unless outside access is on. 5. Apply the always-on deny list. 6. Do all I/O through a `cap_std::fs::Dir` opened on the root (which refuses `..` and absolute symlink escapes at open time); for outside access use a `Dir` on the resolved parent. 7. After opening, re-check the handle's final path (`GetFinalPathNameByHandleW` on Windows, `/proc/self/fd` on Linux) and `nlink` for writes. Call inside **every** path-taking command and agent tool before any I/O.

- [ ] **Step 4: Run tests to verify they pass**

Expected: PASS. Pins Review Focus #2.

- [ ] **Step 5: Commit**

`git commit -am "feat: capability-based workspace sandbox with deny list and create-safe resolution"`

---

### Task 2.1 — File tree, file reader, debounced watcher [Linux ok]

**Files:**
- Create: `src-tauri/src/services/file_watcher.rs`
- Modify: `src-tauri/src/commands/fs.rs`, `src/components/drawer/{FilesPane,FileTree}.tsx`

**Interfaces:**
- Consumes: `Sandbox` (2.0).
- Produces: `read_directory(tabId,path,depth?)`, `read_file(tabId,path,startLine?,endLine?)` (2 MB cap, `truncated` flag, binary detection); event `FS_CHANGED`.

- [ ] **Step 1: Write failing tests**

Rust temp tree with `.git/`, `node_modules/`, `src/a.ts`; assert ignored dirs absent; a path outside the root → `PathEscape` (sandbox is called). Watcher: write file → exactly one `FS_CHANGED` after the 150 ms debounce; rename → one `renamed`. RTL FS-1: `FS_CHANGED {kind:'created', path:'src/x.ts'}` re-reads only that subtree.

- [ ] **Step 2: Run tests to verify they fail**

Expected: FAIL.

- [ ] **Step 3: Implement**

`notify = "9"` + `notify-debouncer-full = "0.8"` watcher per tab (150 ms), mapped to the four `kind`s, `AppHandle::emit`. Frontend invalidates the subtree on event; keyboard tree (`role="tree"`), context menu per §5.6.

- [ ] **Step 4: Run tests to verify they pass**

Expected: PASS.

- [ ] **Step 5: Commit**

`git commit -am "feat: add file tree, reader and debounced FS watcher"`

---

### Task 2.2 — `grep_search` with a gitignore-aware walker [Linux ok]

**Files:**
- Create: `src-tauri/src/services/grep.rs`, `src-tauri/tests/grep.rs`
- Modify: `src-tauri/src/commands/fs.rs`

**Interfaces:**
- Consumes: `Sandbox`.
- Produces: `grep_search(tabId, query, path?) -> GrepHit[]` (also the agent's `grep_search` tool in 3.1).

- [ ] **Step 1: Write failing tests**

Fixture repo with `.gitignore` (`dist/`), a 3 MB file, 600 matches: ignored files are skipped; the large file is skipped; results capped at 500; a 5 s budget returns partial results with a flag; invalid regex → typed error; `path` outside the root → `PathEscape`.

- [ ] **Step 2: Run tests to verify they fail**

Expected: FAIL.

- [ ] **Step 3: Implement**

`ignore` (`WalkBuilder`, respects `.gitignore`, skips `.git`/`node_modules`) + `grep-regex` + `grep-searcher`; caps 500 hits, 2 MB per file, 5 s total; runs on a blocking thread.

- [ ] **Step 4: Run tests to verify they pass**

Expected: PASS.

- [ ] **Step 5: Commit**

`git commit -am "feat: gitignore-aware grep with caps"`

---

### Task 2.3 — Pre-edit snapshots, change records, file/hunk/session revert [Linux ok]

**Files:**
- Create: `src-tauri/src/services/snapshots.rs`, `src-tauri/tests/snapshots.rs`
- Modify: `src-tauri/src/services/persistence.rs`, `src-tauri/src/commands/fs.rs`

**Interfaces:**
- Consumes: `Sandbox`, `FileChangeRecord`.
- Produces: internal `apply_write(tab, conv, path, content)` and `apply_edit(tab, conv, path, target, replacement)` used **only** by agent tools (3.1), returning `FileChangeRecord` with hunks; commands `revert_file(changeId, hunkIndex?)`, `revert_session(tabId,conversationId)`, `list_changes`. Snapshot path: `$APPLOCALDATA/snapshots/<tabId>/<timestamp>_<sha256(file bytes)>`.

**Decision (default chosen): D-6** — edits apply immediately; review means keep or Revert per file and per hunk.

- [ ] **Step 1: Write failing tests**

Rust: write on an existing file creates a snapshot whose name contains the original sha256; revert restores exact bytes; `preEditHash` equals snapshot hash. Per-hunk revert of hunk 1 of 2 leaves hunk 0's change in place; if the file changed since (hash mismatch on the hunk context) → typed conflict error, nothing written. `revert_session` replays newest-first. A file created by the agent is deleted on revert (snapshot records "did not exist"). `edit_file` with a `targetBlock` that matches 0 or 2+ times → error, file untouched.

- [ ] **Step 2: Run tests to verify they fail**

Expected: FAIL.

- [ ] **Step 3: Implement**

Copy original bytes to the snapshot before mutation (fsync), write through the sandbox handle, compute hunks (`similar` crate or an equivalent unified-diff generator), insert `FileChangeRecord`, emit `AgentEvent::FileChanged`.

- [ ] **Step 4: Run tests to verify they pass**

Expected: PASS.

- [ ] **Step 5: Commit**

`git commit -am "feat: add pre-edit snapshots and file/hunk/session revert"`

---

### Task 2.4 — Attachment storage as binary files [Linux ok]

**Files:**
- Create: `src-tauri/src/commands/attachments.rs`
- Modify: `src-tauri/src/models.rs`, `src/components/chat/{PromptCapsule,AttachmentChips}.tsx`

**Interfaces:**
- Consumes: `AttachmentMeta`, `MessageBlock::ImageAttachment`.
- Produces: `attachment_put(fileName, mimeType, raw body)`, `attachment_url(id)`; path `$APPLOCALDATA/attachments/<id>.<ext>`.

- [ ] **Step 1: Write failing tests**

Rust: `attachment_put` writes bytes, returns id, and serialized `WorkspaceSnapshot`/`Conversation` do not contain `iVBOR`; a 50 MB+ upload is refused; the extension is derived from the sniffed MIME, not the filename. RTL: pasted image calls `attachment_put` once and inserts `ImageAttachment` with `attachmentId`, not base64 content.

- [ ] **Step 2: Run tests to verify they fail**

Expected: FAIL.

- [ ] **Step 3: Implement**

Raw IPC body (`tauri::ipc::Request` → `InvokeBody::Raw`), write binary atomically, store only metadata. Thumbnail URL via `convertFileSrc` (asset scope `$APPLOCALDATA/attachments/**`).

- [ ] **Step 4: Run tests to verify they pass**

Expected: PASS.

- [ ] **Step 5: Commit**

`git commit -am "feat: store attachments as binary files and keep JSON lean"`

---

### Task 2.5 — FilePreviewer (lazy) + CSP/asset scope completion [Linux ok]

**Files:**
- Create: `src/components/workspace/FilePreviewer.tsx`
- Modify: `src-tauri/tauri.conf.json`, `vite.config.ts`, `src/App.tsx`

**Interfaces:**
- Consumes: `FileRead`, `attachment_url`, `preview_register` (4.3; until then media/PDF show "Preview available after Task 4.3").
- Produces: lazy `FilePreviewer` per §5.6.

- [ ] **Step 1: Write failing tests**

Chunk test: after `vite build`, `dist/assets` contains `vendor-codemirror-*.js` and `vendor-markdown-*.js`, and the entry chunk doesn't import them statically. Config test: CSP `connect-src` is exactly `ipc: http://ipc.localhost`; `img-src` contains `asset: http://asset.localhost`; `media-src`/`frame-src` contain `http://127.0.0.1:*`; asset scope is `$APPLOCALDATA/attachments/**`. SVG sanitizer strips `<script>` and `on*` attributes.

- [ ] **Step 2: Run tests to verify they fail**

Expected: FAIL.

- [ ] **Step 3: Implement**

Renderers wrapped in `Suspense` with a skeleton; CodeMirror read-only (`EditorState.readOnly` + `EditorView.editable.of(false)`) themed via token variables; `@codemirror/language-data` lazy languages; Markdown; CSV table (first 1,000 rows); sanitized inline SVG; images via `attachment_url` or a preview URL; PDF/media via the range server (4.3).

- [ ] **Step 4: Run tests to verify they pass**

Expected: PASS.

- [ ] **Step 5: Commit**

`git commit -am "feat: add lazy file previewer and complete CSP/asset scope"`

---

### Task 2.6 — `@file` mention autocomplete with dynamic context at end [Linux ok]

**Files:**
- Modify: `src/components/chat/{PromptCapsule,MentionMenu}.tsx`, `src/chat/parseTrigger.ts`, `src-tauri/src/services/request_builder.rs`

**Interfaces:**
- Consumes: `read_directory`, `parseTrigger` (1.4), `AgentRunRequest.mentions`.
- Produces: `MentionMenu` inserting `[file:<path>]` (rendered as a chip); Rust expands mentions into the latest user message only.

- [ ] **Step 1: Write failing tests**

RTL MENTION-1: typing `@src/` (debounced 120 ms) filters files; selecting `a.ts` inserts `[file:src/a.ts]`; Backspace removes the whole chip. Rust: the built request's last user message contains the file content (sandboxed read, 2 MB cap); the system prompt is byte-equal to the constant; a mention outside the root → error block, not a silent read.

- [ ] **Step 2: Run tests to verify they fail**

Expected: FAIL.

- [ ] **Step 3: Implement**

Debounced tree search (120 ms); mentions sent as paths in `AgentRunRequest.mentions`; Rust reads through the sandbox and appends a structured context block to the final user message. Mentioned files define the "in-mention" set for the taint rule (§1).

- [ ] **Step 4: Run tests to verify they pass**

Expected: PASS.

- [ ] **Step 5: Commit**

`git commit -am "feat: add @file mentions that preserve KV-cache prefix"`

**Milestone 2 check:** restart app → tabs/drafts/chats intact; a corrupted file is recovered with a notice; external edits update the tree live; `@file` injects content; attachments don't bloat JSON; every sandbox test passes on Linux and Windows CI.

---

# Phase 3 — Agent Runtime (Rust), Diffs & Git Checkpoints

### Task 3.1 — Agent runtime in Rust: tool registry, policy, approvals, taint + approval UI [Linux ok]

**Files:**
- Create: `src-tauri/src/services/agent/{mod.rs,run.rs,registry.rs,policy.rs,approvals.rs,tools/fs.rs}`, `src-tauri/src/commands/agent.rs`
- Create: `src/agent/agentClient.ts`, `src/components/chat/{ToolApprovalCard,ActivityTray}.tsx`, `src/store/slices/approvals.ts`
- Modify: `src/components/chat/MessageItem.tsx`, `src/chat/streamController.ts`

**Interfaces:**
- Consumes: `AppSettings.autoApproveReads/Edits/Shell`, `shellAllowlist`, `Sandbox`, snapshots (2.3), grep (2.2), request builder (1.2), bridge (1.3).
- Produces: built-in tools exactly `read_file`, `write_file`, `edit_file`, `list_directory`, `grep_search`, `run_terminal_command` (implemented in 3.8; until then it returns "not available"); `agent_run(request, Channel<AgentEvent>) -> runId`; `agent_resolve_approval(runId, callId, decision)`; policy `classify(tool, args, resolved, taint) -> Auto | Ask`.

- [ ] **Step 1: Write failing tests**

Rust: schema names set matches exactly and `TOOLS_JSON` is byte-stable. Policy: `autoApproveReads=true` → `read_file` on a normal file is `Auto`, on `.env` is `Ask` (sensitive); `autoApproveEdits=false` → `write_file` emits `ApprovalRequired` and blocks until `agent_resolve_approval(..., allowOnce)`; `deny` → `ToolCall{status:denied}` + a tool message telling the model it was denied; `allowSession` → the same tool+category is auto for the rest of the run's tab session (in memory, cleared on restart). **Taint:** after a `read_file` result in the same turn, an `autoApproveEdits=true` edit to a file **not** in `mentions` becomes `Ask` with `tainted:true`, and `autoApproveShell=true` shell becomes `Ask`. Resolving an unknown `callId` or a callId from another run → `Err(PermissionDenied)`. There is no command that can write a file outside a run (`AppManifest` test: `write_file` is not invokable).
RTL: TOOL-2, TOOL-3 (focused-card keys; Enter in the composer still sends); ActivityTray shows "2 approvals · Review"; Ctrl+Shift+A focuses the oldest card; the card shows `resolvedTarget` (absolute path) and full argv.

- [ ] **Step 2: Run tests to verify they fail**

Expected: FAIL.

- [ ] **Step 3: Implement**

Permission classification: reads→`autoApproveReads`, writes/edits→`autoApproveEdits`, terminal→`autoApproveShell` (+ allowlist, 3.8), MCP→always ask unless approved per tool hash (4.4). Pending approvals are `oneshot` senders in a `DashMap<(runId, callId), Sender<ApprovalDecision>>` in Rust; the frontend store only holds the view model. Tool results are wrapped as `<tool_output tool="…" untrusted>…</tool_output>`; the turn's taint flag is set when any untrusted output is appended.

- [ ] **Step 4: Run tests to verify they pass**

Expected: PASS. Pins Review Focus #7.

- [ ] **Step 5: Commit**

`git commit -am "feat: Rust-owned agent runtime with tool policy, approvals and taint"`

---

### Task 3.2 — Agent loop: step limit, loop detection, JSON repair, meter accuracy [Linux ok]

**Files:**
- Create: `src-tauri/src/services/agent/repair.rs`, `src-tauri/tests/agent_loop.rs`
- Modify: `src-tauri/src/services/agent/run.rs`, `src-tauri/src/commands/agent.rs` (`agent_abort`)

**Interfaces:**
- Consumes: bridge, policy, tools, mock Ollama.
- Produces: the loop inside `agent_run`; `repair_tool_json(raw) -> Result<Value, AppError>`; `detect_repeated_call(history) -> bool`; `agent_abort(runId)`.

- [ ] **Step 1: Write failing tests**

With the axum mock Ollama scripted per step:
- 26 tool calls → ends with `StepLimitExceeded` event and no 26th call.
- the same `{name:"read_file",arguments:{"path":"a.ts"}}` three consecutive times → `ToolLoopDetected`.
- malformed `{"path":"a.ts",}` (string-typed arguments from a model that emits text) repaired once and executes; second malformed → `JsonRepairFailed` block.
- 10-step run → the `Finished.usage` and every emitted meter value equal the **last** `TokenUsage`, not a sum.
- `agent_abort` mid-stream → `Finished{status:"stopped"}`, partial text kept, no further tool calls.
- every step's request has a byte-identical system prompt + tools prefix.

- [ ] **Step 2: Run tests to verify they fail**

Expected: FAIL.

- [ ] **Step 3: Implement**

Loop: build request with the frozen prefix → stream → forward `Stream` events → accumulate tool calls → gate/execute each → append `role:"tool"` results (with `tool_name`) and `FileDiff` events → check limits → repeat only if new tool calls. Repair strips code fences and trailing commas, retries once. Dynamic @file/workspace state only in the latest user/tool message.

- [ ] **Step 4: Run tests to verify they pass**

Expected: PASS. Pins Review Focus #1 and #3.

- [ ] **Step 5: Commit**

`git commit -am "feat: implement guarded multi-step agent loop in Rust"`

---

### Task 3.3 — Inline diffs + SessionChanges hunk viewer + revert [Linux ok]

**Files:**
- Create: `src/components/workspace/{SessionChanges,DiffView}.tsx`, `src/components/chat/blocks/FileDiffBlock.tsx`
- Modify: `src/components/chat/MessageItem.tsx`

**Interfaces:**
- Consumes: `FileChangeRecord` (with hunks), `revert_file(changeId, hunkIndex?)`, `list_changes`.
- Produces: `SessionChanges` per §5.6; `onRevert(changeId, hunkIndex?)`.

- [ ] **Step 1: Write failing tests**

RTL CHG-1: hunk Revert → `revert_file(changeId, hunkIndex)`; file Revert → all hunks; unified/split toggle persists per session; "Revert all" asks for confirmation and calls `create_checkpoint` first when in a repo. Inline `FileDiff` shows path, +/− counts, hunk count, Revert, "Open in Changes".

- [ ] **Step 2: Run tests to verify they fail**

Expected: FAIL.

- [ ] **Step 3: Implement**

Hunks come from Rust (no client-side diffing of snapshots); `diff` (jsdiff) only for display transforms; split view via `@codemirror/merge` (lazy, reuses the CodeMirror chunk). Scopes: This session · Last turn.

- [ ] **Step 4: Run tests to verify they pass**

Expected: PASS.

- [ ] **Step 5: Commit**

`git commit -am "feat: add inline diffs and session changes with per-hunk revert"`

---

### Task 3.4 — Git service: hardened GitCmd, status, anchored checkpoints [Linux ok]

**Files:**
- Create: `src-tauri/src/services/git.rs`, `src-tauri/src/commands/git.rs`, `src-tauri/tests/git_checkpoint.rs`, `src-tauri/tests/git_hostile_repo.rs`

**Interfaces:**
- Consumes: `ProjectTabState`, `AppError::NotAGitRepo`, `ProcessGuard`.
- Produces: `GitCmd::new(repo).args(..).run()`; `git_status`, `create_checkpoint`, `list_checkpoints`; an automatic checkpoint before every agent run that may edit.

- [ ] **Step 1: Write failing tests**

`tests/git_hostile_repo.rs`: temp repo whose `.git/config` sets `core.fsmonitor` to a script that touches a sentinel file, `core.hooksPath` to a dir with a `post-checkout` hook, `diff.external` and `gpg.program` likewise → run `git_status`, `create_checkpoint`, `restore_checkpoint` → sentinel never exists.
`tests/git_checkpoint.rs`: temp repo with staged changes → checkpoint returns a commit SHA under `refs/slate/checkpoints/<tabId>/<id>` and the real `.git/index` bytes and mtime are unchanged; two checkpoints with an identical tree → the second is skipped (returns the previous record); after `git -c gc.pruneExpire=now gc --prune=now` the checkpoint commit still resolves; more than 50 checkpoints → oldest refs pruned; inside a linked worktree the temp index path comes from `git rev-parse --git-path index`; non-repo → `Err(NotAGitRepo)`.

- [ ] **Step 2: Run tests to verify they fail**

Expected: FAIL.

- [ ] **Step 3: Implement**

`GitCmd` always adds `-c core.fsmonitor=false -c core.hooksPath=<empty slate dir> -c commit.gpgsign=false -c diff.external= -c credential.helper= -c core.pager=cat --no-optional-locks`, env `GIT_TERMINAL_PROMPT=0`, `GIT_OPTIONAL_LOCKS=0`, and runs through `ProcessGuard` with a timeout. Checkpoint: copy the index to a temp `GIT_INDEX_FILE` → `git add -A` → `git write-tree` → `git -c user.name=Slate -c user.email=slate@localhost commit-tree <tree> [-p <previous checkpoint>] -m <label>` → `git update-ref refs/slate/checkpoints/<tabId>/<id> <commit>`. Never call `git clean`. Detect repo via `git rev-parse --is-inside-work-tree`; typed error otherwise so the UI disables Git features cleanly.

- [ ] **Step 4: Run tests to verify they pass**

Expected: PASS. Pins Review Focus #4 (part) and #6.

- [ ] **Step 5: Commit**

`git commit -am "feat: hardened git command builder and gc-safe checkpoints"`

---

### Task 3.5 — Restore with pre-restore safety checkpoint (temporary-index two-tree merge) [Linux ok]

**Files:**
- Modify: `src-tauri/src/services/git.rs`, `src-tauri/src/commands/git.rs`, `src/components/drawer/HistoryPane.tsx`

**Interfaces:**
- Consumes: `CheckpointRecord`, `create_checkpoint`.
- Produces: `restore_checkpoint(tabId,checkpointId) -> CheckpointRecord` where the result is the **new pre-restore checkpoint**.

- [ ] **Step 1: Write failing tests**

Temp repo with untracked `.env` (gitignored), staged change in `b.ts`, modified `a.ts`, and `new.ts` created after the target checkpoint: restore → `.env` still exists and is unchanged; `a.ts` matches the target tree; `new.ts` is removed from the working tree and present in the safety checkpoint; the real `.git/index` is byte-identical before and after (staged `b.ts` kept in the index); `list_checkpoints()` has a new record with `isPreRestore:true`; restoring the safety checkpoint brings everything back. Assert no `clean` call via a `git` shim on PATH. Non-repo → refused.

- [ ] **Step 2: Run tests to verify they fail**

Expected: FAIL.

- [ ] **Step 3: Implement**

Always `create_checkpoint(tabId,"pre-restore")` first → `preTree`. Then `GIT_INDEX_FILE=<tmp> git read-tree <preTree>` and `GIT_INDEX_FILE=<tmp> git read-tree -m -u <preTree> <targetTree>`: the working tree moves exactly from pre to target; ignored files are never touched; the real index is untouched. Refuse outside a repo. Surface the restored checkpoint and an Undo toast in the UI (CP-1).

- [ ] **Step 4: Run tests to verify they pass**

Expected: PASS. Pins Review Focus #4.

- [ ] **Step 5: Commit**

`git commit -am "feat: make checkpoint restores undoable, index-safe and non-destructive"`

---

### Task 3.6 — RightDrawer integration + History (checkpoints) pane [Linux ok]

**Files:**
- Modify: `src/components/layout/RightDrawer.tsx`, `src/components/drawer/HistoryPane.tsx`, `src/store/slices/layout.ts`

**Interfaces:**
- Consumes: `tab.rightDrawerTab`, `SessionChanges`, `SessionPane`, checkpoint commands, Run placeholder.
- Produces: panes Changes · Preview · Run (placeholder until 4.2) · Session, each in `<Activity>`; `setRightDrawerTab(tab)`; checkpoints in LeftDrawer → History.

- [ ] **Step 1: Write failing tests**

RTL: tab switching keeps pane state (a Preview scroll position survives a switch); CP-1; the non-repo empty state shows when `GitStatus.isRepo=false`; the inspector toggle badge shows the changed-file count.

- [ ] **Step 2: Run tests to verify they fail**

Expected: FAIL.

- [ ] **Step 3: Implement**

Wire panes with roving-focus tabs; History pane per §5.6 (safety badge, Save checkpoint, restore confirm, Undo toast).

- [ ] **Step 4: Run tests to verify they pass**

Expected: PASS.

- [ ] **Step 5: Commit**

`git commit -am "feat: integrate right drawer panes and history checkpoints"`

---

### Task 3.7 — Worktree tabs (moved last in Phase 3) [Linux ok]

**Files:**
- Modify: `src-tauri/src/services/git.rs`, `src-tauri/src/commands/git.rs`, `src/components/layout/ProjectTabs.tsx`

**Interfaces:**
- Produces: `create_worktree(tabId, branch) -> ProjectTabState`; worktrees under `$APPLOCALDATA/worktrees/<slug>`.

- [ ] **Step 1: Write failing tests**

Worktree test creates the directory with the branch checked out via `GitCmd`; an existing branch name → typed error; checkpoints inside the worktree use its own index path; the tab shows the worktree badge.

- [ ] **Step 2: Run tests to verify they fail**

Expected: FAIL.

- [ ] **Step 3: Implement**

`git worktree add <dir> -b <branch>` through `GitCmd`; new tab with `isWorktree=true`. Removing a worktree tab asks before `git worktree remove` (never `--force` without confirmation).

- [ ] **Step 4: Run tests to verify they pass**

Expected: PASS.

- [ ] **Step 5: Commit**

`git commit -am "feat: worktree project tabs"`

---

### Task 3.8 — Shell tool (`run_terminal_command`) [Linux ok; pwsh path on Windows CI]

**Files:**
- Create: `src-tauri/src/services/agent/tools/shell.rs`, `src-tauri/tests/shell_tool.rs`

**Interfaces:**
- Consumes: `Sandbox` (cwd), `ProcessGuard`, policy (3.1), `shellAllowlist`.
- Produces: the `run_terminal_command { command, cwd? }` tool.

- [ ] **Step 1: Write failing tests**

cwd outside the root → `PathEscape`; output > 64 KB → head + tail with a `truncated` marker; a `sleep 300` → killed at the 120 s default timeout (test uses a 1 s override) and the process tree is gone; env passed to the child has no `*_KEY`, `*_TOKEN`, `*SECRET*`, `AWS_*` or provider keys; allowlist: `npm test` auto-approves only when `autoApproveShell` policy allows and the string has no shell metacharacters (`; & | < > $ \`` or newline) — `npm test; rm -rf x` → `Ask`; tainted turn → `Ask` regardless.

- [ ] **Step 2: Run tests to verify they fail**

Expected: FAIL.

- [ ] **Step 3: Implement**

`pwsh -NoProfile -NonInteractive -Command` on Windows, `sh -c` on Unix, through `ProcessGuard` (Job Object / process session). Default is always ask. The approval card shows the full argv and the resolved cwd.

- [ ] **Step 4: Run tests to verify they pass**

Expected: PASS. Pins Review Focus #7.

- [ ] **Step 5: Commit**

`git commit -am "feat: sandboxed shell tool with timeout, caps, env scrub and strict allowlist"`

**Milestone 3 check:** agent reads/edits with approval through Rust, diffs appear inline, a checkpoint precedes every editing run, restore is undoable and index-safe, a hostile repo cannot execute code, prompt-injected tool output cannot auto-approve shell, no `git clean`.

---

# Phase 4 — PTY, Preview/Dev Server, Skills/MCP, Voice & Packaging

### Task 4.1 — Portable PTY manager + lazy BottomTerminal [Linux ok; ConPTY tests on Windows CI]

**Files:**
- Create: `src-tauri/src/services/pty_manager.rs`, `src-tauri/src/commands/terminal.rs`, `src-tauri/tests/pty.rs`
- Create: `src/components/layout/{BottomTerminal,TerminalView}.tsx`

**Interfaces:**
- Consumes: `ProcessGuard` (0.3), tab root.
- Produces: `spawn_terminal(tabId, cols, rows, Channel<TermEvent>)`, `write_terminal`, `resize_terminal`, `kill_terminal`.

- [ ] **Step 1: Write failing tests**

Rust: spawn the default shell, write `echo hi\r`, assert a `TermEvent::Data` chunk contains `hi`; output split across reads mid-UTF-8 is delivered as raw bytes (no lossy decode); resize updates winsize; kill ends the child and emits `Exited`; `#[cfg(windows)]`: child assigned to the Job Object right after spawn and the tree killed with `TerminateJobObject`; dropping the session does not hang when nobody drains output.
RTL TERM-1: opening lazily imports xterm (dynamic import spy); collapsing does **not** call `kill_terminal`; closing the tab does; `Exited` shows "exited (code)" + Restart; fit triggers `resize_terminal` debounced 50 ms; theme updates on `themechange`.

- [ ] **Step 2: Run tests to verify they fail**

Expected: FAIL.

- [ ] **Step 3: Implement**

`portable-pty =0.9.0` pool in `DashMap<tabId,PtySession>`. Drop `pair.slave` after spawn. Reader on a dedicated thread → batch raw bytes every 16 ms or 64 KB → `Channel<TermEvent>` (xterm.js accepts `Uint8Array`). Exit detected through `child.wait()` on another thread, which then drops master and writer — never from the reader thread. Windows: `OpenProcess(pid)` + `AssignProcessToJobObject` immediately after spawn. One PTY per project tab, alive until tab close, Restart or app exit (§5.6). Frontend: lazy `@xterm/xterm` 6 + `addon-fit` + `addon-webgl` (DOM fallback on context loss) + `addon-web-links` + `addon-search`; xterm kept mounted inside `<Activity mode="hidden">` when collapsed.

- [ ] **Step 4: Run tests to verify they pass**

Expected: PASS. Pins Review Focus #5 for PTY.

- [ ] **Step 5: Commit**

`git commit -am "feat: ConPTY-safe terminal over a raw byte channel with job-object cleanup"`

---

### Task 4.2 — Dev server runner + Run pane (no orphans) [Linux ok]

**Files:**
- Create: `src-tauri/src/services/dev_server.rs`
- Modify: `src-tauri/src/commands/server.rs`, `src/components/workspace/LiveViewer.tsx`

**Interfaces:**
- Consumes: `ProcessGuard`, `AppHandle`.
- Produces: `start_dev_server(tabId, command?)`, `stop_dev_server`; event `SERVER_LOG`.

- [ ] **Step 1: Write failing tests**

Fixture `package.json` with only `dev` → detected; only `start` → detected; stdout `Local: http://localhost:5173/` → URL captured (also `127.0.0.1`, IPv6 `[::1]`); command override from Settings → Workspace wins. Kill test: spawn, drop guard, assert process tree gone. RTL: Start/Stop toggles; log ring buffer keeps the last 5,000 lines.

- [ ] **Step 2: Run tests to verify they fail**

Expected: FAIL.

- [ ] **Step 3: Implement**

Prefer `dev`, then `start`, then `preview`; regex `https?://(localhost|127\.0\.0\.1|\[::1\]):\d+`; child under `ProcessGuard`; stop on tab close/app exit. Run pane shows the URL bar, Reload, Start/Stop and the log; the iframe loads through a proxy session (4.3).

- [ ] **Step 4: Run tests to verify they pass**

Expected: PASS. Pins Review Focus #5 for dev servers.

- [ ] **Step 5: Commit**

`git commit -am "feat: add dev server runner and run pane with process cleanup"`

---

### Task 4.3 — Preview server (registered ids, Range 206) + per-session reverse proxy [Linux ok]

**Files:**
- Create: `src-tauri/src/services/preview_server.rs`, `src-tauri/src/services/proxy.rs`, `src-tauri/tests/preview_proxy.rs`
- Modify: `src-tauri/src/commands/server.rs`, `src/components/workspace/{LiveViewer,FilePreviewer}.tsx`, `src-tauri/tauri.conf.json`

**Interfaces:**
- Consumes: `Sandbox`, attachments, dev server URL.
- Produces: `preview_register(tabId, path) -> PreviewItem` (sandboxed; only registered ids are served), `create_proxy_session(tabId, targetUrl) -> PreviewSession`, `stop_proxy_session(sessionId)`.

- [ ] **Step 1: Write failing tests**

Preview server: `GET /item/<id>` with `Range: bytes=100-199` → 206 + `Content-Range: bytes 100-199/<size>`; unregistered id → 404; no auth cookie → 401; `Host: evil.com` → 403 (DNS rebinding).
Proxy: each session binds its own `127.0.0.1:0`; `GET /src/main.tsx` and `/@vite/client` are forwarded to the target root-relatively; a WebSocket upgrade (Vite HMR) is passed through; `X-Frame-Options: DENY` and CSP `frame-ancestors` are stripped; upstream requests carry `Accept-Encoding: identity`; `/__slate/auth?t=<one-time token>` sets an HttpOnly SameSite=Strict cookie and redirects to `/` without the token (no token in `Referer`); a second use of the token → 401; a non-loopback `targetUrl` → refused.

- [ ] **Step 2: Run tests to verify they fail**

Expected: FAIL.

- [ ] **Step 3: Implement**

`axum 0.8` + `tower-http 0.7` (`ServeFile` handles Range → 206; never load whole files); one listener per proxy session; tokens from `uuid::Uuid::new_v4()`; sessions die with their tab. The Run pane's "Pick element" stays hidden behind the `inspector` flag (**Decision (default chosen): D-14**).

- [ ] **Step 4: Run tests to verify they pass**

Expected: PASS.

- [ ] **Step 5: Commit**

`git commit -am "feat: token-guarded range server and per-session loopback reverse proxy"`

### Task 4.3b — Inspector element picker (v1.1, behind `inspector` flag) [Linux ok]

- [ ] Test: proxy injects the inspector `<script>` only into `text/html` responses; message handler ignores `event.origin !== session.baseUrl` or `source !== 'slate-inspector'` (RUN-1); a picked element adds a context chip to the composer.
- [ ] Run tests → FAIL.
- [ ] Implement: inject a script posting `{source:'slate-inspector',type:'element-picked',selector,outerHTML}` to the parent; validate origin and source; cap `outerHTML` at 16 KB.
- [ ] Run tests → PASS.
- [ ] Commit `feat: inspector element picker through the proxy`.

---

### Task 4.4 — Skills and MCP stdio host [Linux ok]

**Files:**
- Create: `src-tauri/src/services/mcp_host.rs`, `src-tauri/src/services/skills.rs`, `src-tauri/src/services/agent/tools/mcp.rs`, `src-tauri/src/commands/skills_mcp.rs`, `src-tauri/tests/mcp.rs`
- Modify: `src/components/settings/sections/Extensions.tsx`, `src/components/chat/SkillMenu.tsx`

**Interfaces:**
- Consumes: `SkillInfo`, `McpServerConfig`, `ProcessGuard`, agent policy.
- Produces: list/toggle/upsert/remove/start/stop/approve commands from §4.1; MCP tools exposed to the agent as `mcp__<server>__<tool>`.

- [ ] **Step 1: Write failing tests**

Rust: fixture `SKILL.md` frontmatter → `name`/`description`/`contentHash`; toggling writes `settings.enabledSkills` and **never renames or touches the skill file** (mtime unchanged); an edited skill (hash change) shows as changed. MCP: stdio stub responds to `initialize` and `tools/list`; assert newline-delimited JSON-RPC 2.0; tools are namespaced; a changed tool description changes `toolsHash` → `needsReapproval=true` and its tools are withheld from the agent until `approve_mcp_tools`; MCP calls always produce `ApprovalRequired` by default; MCP output is tainted.

- [ ] **Step 2: Run tests to verify they fail**

Expected: FAIL.

- [ ] **Step 3: Implement**

JSON-RPC 2.0 over child stdin/stdout; child under `ProcessGuard`; env from config only (scrubbed of Slate's own secrets); MCP tool schemas appended after the frozen built-in prefix (the built-in bytes never change).

- [ ] **Step 4: Run tests to verify they pass**

Expected: PASS.

- [ ] **Step 5: Commit**

`git commit -am "feat: settings-backed skill toggles and namespaced MCP stdio tool host"`

---

### Task 4.5 — Shortcuts recorder and keyboard model [Linux ok]

**Files:**
- Modify: `src/lib/shortcuts.ts`, `src/components/settings/sections/Shortcuts.tsx`, `src/hooks/useGlobalShortcuts.ts`

**Interfaces:**
- Consumes: `AppSettings.shortcuts`, `lib/commands.ts`.
- Produces: `ShortcutRegistry` with `register`, `record`, `detectConflicts`, per-OS formatting; the §5.9 keyboard table.

- [ ] **Step 1: Write failing tests**

SHORT-1: duplicate combo returns a conflict; recorder captures `Ctrl+Shift+K`; bare single-letter combos rejected unless scoped (voice M). Each global binding in §5.9 runs its command. No single-letter global keys outside the voice scope. Esc routes through the layer stack.

- [ ] **Step 2: Run tests to verify they fail**

Expected: FAIL.

- [ ] **Step 3: Implement**

One registry drives the palette, menus, shortcuts sheet, tooltips and recorder. Keys registered in the webview (not OS-global). `smoothWheelScroll` and `accentTokens` do not exist.

- [ ] **Step 4: Run tests to verify they pass**

Expected: PASS.

- [ ] **Step 5: Commit**

`git commit -am "feat: shortcut registry, recorder and keyboard model"`

---

### Task 4.6 — Release build, bundle verification, size check [Linux ok for deb/AppImage; NSIS on Windows]

**Files:**
- Modify: `src-tauri/Cargo.toml`, `vite.config.ts`, `src-tauri/tauri.conf.json`
- Modify: `scripts/check-size.mjs`

**Interfaces:**
- Consumes: all commands in the `AppManifest` allowlist.
- Produces: NSIS `.exe` (tier 1), `.deb`, `.AppImage` (tier 2). No `.dmg` (**Decision (default chosen): D-16**).

- [ ] **Step 1: Write failing size/config check**

`check-size.mjs` asserts the app binary (`slate.exe` / `slate`) is 10–18 MB with ORT loaded dynamically (no ORT/CUDA DLL linked in), and that bundle artifacts exist. It reports the GPU runtime pack and installer sizes separately against their own budgets. It fails if any CUDA 13 DLL (`*64_13*.dll`) is present in the pack.

- [ ] **Step 2: Run it to verify it fails**

Run: `node scripts/check-size.mjs`. Expected: artifact missing.

- [ ] **Step 3: Configure release profile and chunks**

`[profile.release] lto = true; codegen-units = 1; strip = true; panic = "unwind"; opt-level = "s"`. Rolldown `codeSplitting` groups exactly `vendor-react`, `vendor-codemirror`, `vendor-xterm`, `vendor-markdown`. NSIS `installMode: "currentUser"`. Generate the updater minisign keypair now and store the private key outside the repo (updater plugin comes after v1). Models and the GPU pack live outside the install dir.

- [ ] **Step 4: Build and verify**

Run: `npm run tauri build`. Expected: bundles produced; `node scripts/check-size.mjs` PASS.

- [ ] **Step 5: Commit**

`git commit -am "feat: configure release profile and verify bundles"`

---

### Task 4.7 — Voice pipeline (Rust / ONNX Runtime) [logic Linux ok; GPU gates Windows]

**Files:**
- Create: `src-tauri/src/services/voice/{session.rs,mel.rs,chunker.rs,stt_parakeet.rs,tts_chatterbox.rs}`, `src-tauri/src/commands/voice.rs`

**Interfaces:**
- Consumes: `GpuBroker` + `ort_env` (0.7), `modelRoot` + manifests (0.8), agent/chat run for the owner conversation.
- Produces: `start_voice_session(tabId, conversationId, Channel<VoiceEvent>) -> sessionId`, `audio_chunk` (raw body), `voice_interrupt`, `stop_voice_session`.

- [ ] **Step 1: Write failing tests**

Unit (Linux ok, no GPU): mel frontend matches the NeMo contract — 128 bins, `floor(samples/160)` frames, 400-sample window centered in a 512-point FFT — against a golden fixture (one extra frame is a failure); silence chunker produces 15–24 s segments with ~2 s overlap and never fixed windows; the TDT greedy decoder over fixture logits yields the expected tokens with `vocab.txt`; Chatterbox tokenizer (`tokenizers` 0.23) encodes a fixture sentence to the reference ids; `AudioLevel` always has 24 values; more than 5 in-flight `audio_chunk`s drops the oldest and increments the counter; nothing in the session writes PCM to disk (VOICE-PERSIST, scans conversation/log dirs after a scripted session).
Live (`gpu-tests`): Parakeet RTF ≤ 0.5 on 10 s/20 s clips; Chatterbox first chunk ≤ 700 ms, RTF ≤ 1.0; zero CPU compute nodes; D-3 sequencing holds (LLM unloaded before TTS when needed, `SpillEvent` logged).

- [ ] **Step 2: Run tests to verify they fail**

Expected: FAIL.

- [ ] **Step 3: Implement**

STT: Parakeet Ultra `encoder-model.fp16.onnx` + `decoder_joint-model.onnx` via `ort` (or `parakeet-rs` if it accepts the explicit paths), English only, 16 kHz mono input, VAD-style silence segmentation, `TranscriptionDelta` carries the full current partial. TTS: Chatterbox Nano 4-graph runner (`speech_encoder`, `embed_tokens`, `language_model`, `conditional_decoder` + `.onnx_data`), FP32 on the GPU EP, 24 kHz output as `SpeechAudioChunk` frames ≤ 32 KB; `voice_interrupt` stops generation and drains the queue (barge-in). Verify every file against `manifest.json` / `MANIFEST.json` before session creation. Sessions are leased through `GpuBroker`. No Python, no CTranslate2, no `model.bin`.

- [ ] **Step 4: Run tests to verify they pass**

Expected: unit PASS on CI; live PASS on the owner's machine with numbers in `docs/PERF.md`.

- [ ] **Step 5: Commit**

`git commit -am "feat: Rust/ORT voice pipeline with Parakeet STT and Chatterbox Nano TTS"`

---

### Task 4.8 — Voice mode UI [Linux ok with mock backend]

**Files:**
- Create: `src/voice/**`, `src/components/settings/sections/Voice.tsx`

**Interfaces:**
- Consumes: `start_voice_session`, `audio_chunk`, `voice_interrupt`, `stop_voice_session`, `Channel<VoiceEvent>`.
- Produces: `useVoiceSession`, `VoiceStage`, `VoicePill`, `VoiceControls`, `VoiceSettingsPopover`, `VoiceVisualizer`, `micCapture`, `ttsPlayer` per §5.6 Voice (**Decision (default chosen): D-7** — voice mode only, no dictation, no share).

- [ ] **Step 1: Write failing tests**

VOICE-1, 2/7, 4, 6/8, M, PERSIST (§5.12 D.2). Visualizer reduced-motion static glyph. e2e: VOICE-3, VOICE-9, and stage ↔ pill transition frames with no double layer.

- [ ] **Step 2: Run tests to verify they fail**

Expected: FAIL.

- [ ] **Step 3: Implement**

Port the Slate canvas model into `visualizer/*.ts`, driven by `AudioLevel` through a ref. `micCapture`: `getUserMedia` → AudioWorklet → PCM16LE 16 kHz 100 ms frames → `audio_chunk` raw body; liveness check after every await (VOICE-4). `ttsPlayer`: `SpeechAudioChunk` → WebAudio queue; barge-in calls `voice_interrupt` and stops the queue before capture resumes; End suspends the `AudioContext`.

- [ ] **Step 4: Run tests to verify they pass**

Expected: PASS.

- [ ] **Step 5: Commit**

`git commit -am "feat: voice mode stage, title-bar pill, mic capture and playback"`

**Milestone 4 check:** terminal opens in the shell and survives collapse; dev server streams logs and opens in the Run pane through the proxy with HMR; media seeks with Range; MCP tools appear namespaced and ask for approval; voice mode works end-to-end on the owner's GPU within the gates; installers build and pass the size check.

---

# Phase 5 — Hardening & Release Acceptance

### Task 5.1 — CI extension: e2e matrix, real-app smoke, live suite [Linux ok + Windows]

**Files:** Modify `.github/workflows/ci.yml`; create `e2e/**`

- [ ] Add Playwright jobs (mock mode) on `ubuntu-latest` and `windows-latest` with the §5.12 D.3 viewport/theme matrix; upload screenshots on failure.
- [ ] Add a WebdriverIO + `tauri-driver` real-app smoke on Windows and Linux (`xvfb-run`): launch, drag, min/max/close, health status, terminal echoes `hi`, clean exit.
- [ ] Document the live suite (`SLATE_LIVE=1 cargo test --features gpu-tests`) and run it on the owner's machine before each release; results appended to `docs/PERF.md`.
- [ ] Run → observe missing jobs FAIL → implement → PASS.
- [ ] Commit `ci: add e2e matrix and real-app smoke`.

### Task 5.2 — Process/daemon lifecycle hardening [Linux ok + Windows]

**Files:** Modify `src-tauri/src/lib.rs`, `src-tauri/src/services/ollama_daemon.rs`, `src-tauri/src/services/process_guard.rs`

- [ ] Tests: pre-existing Ollama → `Adopted`, exit does not kill it; spawned Ollama → exit closes the job and the process dies; PTY/dev/MCP/shell children die on `RunEvent::Exit`; after a simulated crash (`kill -9` / `TerminateProcess` of Slate) owned children are gone because their job/session handles closed; apps launched through the opener survive Slate's exit.
- [ ] Run tests → FAIL.
- [ ] Implement `RunEvent::ExitRequested`/`Exit` handler: flush persistence, stop voice, abort runs, then drop guards in order (graceful signal, 2 s, kill); only tracked children are touched.
- [ ] Run tests → PASS. Pins Review Focus #5.
- [ ] Commit.

### Task 5.3 - `InferenceProvider` adapters + secrets (optional, behind `providers` flag) [Linux ok]

> Shipped in 0.2.0 default-on: the optional `providers` flag was dropped, and the cloud UI lives in Settings > Cloud rather than `sections/ApiKeys.tsx`. See `docs/PROVIDERS.md`.

**Files:** Create `src-tauri/src/commands/secrets.rs`; modify `src-tauri/src/services/provider.rs`, `ollama_bridge.rs`, `http_egress.rs`; `src/components/settings/sections/ApiKeys.tsx` (hidden unless the flag is on, D-8)

- [ ] Test: mock provider yields the same `OllamaStreamChunk` sequence as `OllamaNative`; UI-facing command signatures unchanged; `secret_status` returns `{stored, hint:last4}` and **no command returns the raw secret**; `HttpEgress` allows a provider endpoint only when that provider is enabled; a legacy `"slate"` keyring entry is migrated once to service `"slate"`.
- [ ] Run test → FAIL.
- [ ] Implement the OpenAI-compatible adapter; `keyring = "4.2"` (`Entry::new`, `set_password`, `get_password`, `delete_credential`); Rust reads keys itself when calling providers.
- [ ] Test → PASS.
- [ ] Commit.

### Task 5.4 — Final acceptance + docs

**Files:** Create/finish `README.md`, `docs/ARCHITECTURE.md`, `docs/PERF.md`

- [ ] Run all milestone checks plus `cargo test`, `npm test -- --run`, `npm run test:e2e`, `check-tokens`, `npm run tauri build`, and the live suite on the owner's machine.
- [ ] Document setup (Ollama ≥ 0.40, R580 driver, GPU runtime pack, `modelRoot`, model import, sysmem fallback option, context hint), architecture decisions (Channels, Rust agent runtime, sandbox, GitCmd + anchored checkpoints, process guard, GpuBroker, EP choice), the resolved open decisions, and known limitations (installer/GPU pack size, no macOS, no concurrent chat + vision).
- [ ] Final commit `docs: Slate architecture and acceptance criteria`.

---

## 7. Spec Coverage Check

| Blueprint / addendum / review requirement | Task |
|---|---|
| Rust-only Ollama HTTP + Channel streaming + abort | 0.2, 1.3 |
| Specta RC pins + Day-1 Channel proof + bindings drift | 0.1, 0.2 |
| `num_ctx` effective clamp + `/api/show` capabilities | 0.3, 1.2 |
| KV-cache byte-identical prefix | 1.2, 2.6, 3.2 |
| Dual thinking parser + exact `think` value + tool-call accumulation | 0.3, 1.2, 1.3 |
| Workspace path sandbox (cap-std, deny list, create-safe) | 2.0 |
| Atomic versioned persistence + migrations + debounced flush | 1.1 |
| FS watcher + file tree + grep + `@file` | 2.1, 2.2, 2.6 |
| Snapshots + inline diffs + file/hunk revert | 2.3, 3.3 |
| Attachments as files, not base64 JSON | 2.4 |
| Context meter latest-only + 25-step/loop guards + JSON repair | 1.5, 3.2 |
| Agent loop, approvals and taint in Rust | 3.1, 3.2, 3.8 |
| Token-guarded Range server + per-session loopback proxy | 4.3 (picker 4.3b) |
| Job Object / process session + no pre-existing Ollama kill | 0.3, 4.1, 4.2, 5.2 |
| Hardened git + anchored checkpoints + index-safe restore + worktrees | 3.4, 3.5, 3.7 |
| PTY + dev server + lazy xterm/CodeMirror chunks | 4.1, 4.2, 2.5 |
| Skills (settings-backed)/MCP stdio (namespaced, approved) | 4.4 |
| tok/s + `/api/ps` VRAM + spill events + model pull progress | 1.5, 1.6, 0.7 |
| GPU EP decision, broker, speed gates | 0.7 |
| Local model import + manifest verification | 0.8 |
| STT (Parakeet) + TTS (Chatterbox Nano) in Rust/ORT, no Python | 4.7 |
| Provider trait (frozen) + adapters + secrets | 1.2, 5.3 |
| Logging, redaction, crash file, diagnostics, single instance | 1.1 |
| No early virtualization | 1.4 |
| Packaging + release profile + size budgets | 4.6 |
| 12 themes, density, font size, reduced motion | 0.4, 1.7 |
| Layer stack, palette, toasts, shortcuts | 0.5, 4.5 |
| Animated icons | 0.6 |
| QA P1 regression suite | 0.5, 1.4, 1.7, 4.8 |
| Voice mode UI | 4.8 |
| GUI layout/tokens/component behavior | §5 + 0.4, 0.5, 0.6, 1.4, 1.5, 1.6, 1.7, 2.5, 2.6, 3.1, 3.3, 3.6, 4.1, 4.2, 4.5, 4.8 |

---

## 8. Workstream Split for Parallel Agents

**Backend agent:** 0.1 → 0.2 → 0.3 → 1.1 → 1.2 → 1.3 → 1.6 (Rust) → 2.0 → 2.1 → 2.2 → 2.3 → 2.4 → 3.1 (Rust) → 3.2 → 3.4 → 3.5 → 3.8 → 3.7 → 4.1 (Rust) → 4.2 (Rust) → 4.3 → 4.4 → 4.7 → 4.6 → 5.2 → 5.3. **On the owner's machine, as early as possible:** 0.7 → 0.8 (they gate 4.7 and the D-2/D-3/D-4 decisions, and do not block the rest).

**GUI agent:** 0.4 → 0.5 → 0.6 → 1.4 → 1.5 → 1.6 (UI) → 1.7 → 2.5 → 2.6 → 3.1 (UI) → 3.3 → 3.6 → 4.1 (UI) → 4.2 (UI) → 4.5 → 4.8 → 5.1 (e2e), using §5 as the visual contract and `src/dev/mockBackend.ts` until each backend task lands.

**Sync points:** after Task 0.2 (bindings exist, including appearance/ui/voice and message status), after Task 1.2 (request contract and frozen prompt), after Task 2.0 (sandbox behavior fixed), after Task 3.1 (`AgentEvent` + approval contract), after Task 3.5 (Git UI semantics fixed), after Task 4.3 (proxy origin contract fixed), after Task 4.7 (`VoiceEvent` contract).

**Golden rule for both:** if a shared name in §3.2 or §4 needs to change, update this document first, then both codebases in the same task. The mock backend is updated in the same commit as the contract.

---

## Appendix A — Phase 0 probe results (Linux build container, 2026-12-11)

Scaffold: `npm create tauri-app` React-TS template in `/root/work/slate-env/slate`, with the roadmap's dependency list added to `src-tauri/Cargo.toml`.

| Item | Declared | Resolved (Cargo.lock / node_modules) |
|---|---|---|
| `tauri` | `2` | 2.13.0 |
| `tauri-build` | `2` | 2.8.0 |
| `wry` / `tao` | (transitive) | 0.58.2 / 0.38.0 |
| `tauri-plugin-opener` / `-dialog` / `-persisted-scope` | `2` | 2.7.3 / 2.9.0 / 2.5.0 (persisted-scope to be removed) |
| `specta` / `tauri-specta` / `specta-typescript` | `=2.0.0-rc.29` / `=2.0.0-rc.30` / `=0.0.16` | same |
| `axum` | `0.8` | 0.8.9 |
| `portable-pty` | `0.9` | 0.9.0 (pulls `thiserror 1.0.69`) |
| `reqwest` | `0.12` | 0.12.28 (+ 0.13.5 pulled by `tauri 2.13`) |
| `tokio` | `1` | 1.54.1 |
| `notify` | `8` | 8.2.2 (roadmap moves to 9.0.0) |
| `dashmap` / `thiserror` | `6` / `2` | 6.2.1 / 2.0.21 |
| `react` / `react-dom` | `^19.1.0` | 19.3.1 |
| `vite` / `@vitejs/plugin-react` | `^8.0.16` / `^6.0.2` | 8.4.2 / 6.3.1 |
| `typescript` | `~6.0.3` | 6.0.3 |
| `@tauri-apps/api` / `@tauri-apps/cli` | `^2` | 2.13.0 / 2.13.0 |

Latest on crates.io at the time of writing (for crates the scaffold doesn't use yet): `notify 9.0.0`, `notify-debouncer-full 0.8.0`, `process-wrap 11.1.0`, `cap-std 4.0.3`, `ort 2.0.0-rc.15` (wraps ORT 1.31 by default — force CUDA 12 or DirectML), `keyring 4.2.0`, `tower-http 0.7.1`, `cpal 0.18.2`, `ignore 0.4.35`, `grep-searcher 0.1.18`, `tempfile 3.27.0`, `tracing 0.1.44`, `proptest 1.12.0`. Watch out: `tauri-plugin-log` and `tauri-plugin-single-instance` show `3.0.0-alpha.3` as newest (Tauri v3) — pin `"2"` (2.10.2 / 2.5.5 per the backend review). `tokenizers` shows `1.0.0-rc.6` as newest — pin the stable `0.23` line.

Toolchain and system: Rust 1.97.0, cargo 1.97.0, Node 22.23.5, Ubuntu 24.04, `libwebkit2gtk-4.1-0` / `libwebkit2gtk-4.1-dev` **2.52.6** installed.

Build results:
- `dpkg -l | grep webkit2gtk`: `libwebkit2gtk-4.1-0` and `libwebkit2gtk-4.1-dev` 2.52.6-0ubuntu0.24.04.2 installed (`/root/work/apt.log`).
- `cargo check` in `/root/work/slate-env/slate/src-tauri` **failed in Slate's own build script** (all dependencies, including `webkit2gtk-sys`, `wry` and `tauri`, checked fine): "The `tauri` dependency features on the `Cargo.toml` file does not match the allowlist defined under `tauri.conf.json`. Please run `tauri dev` or `tauri build` or remove the `protocol-asset` feature." Cause: `features = ["protocol-asset"]` with no `app.security.assetProtocol.enable: true` in the scaffold's `tauri.conf.json`. Task 0.1 now tests that the two stay in sync.
- The same crate with `protocol-asset` removed (scratch copy, same target dir): `cargo check` → **Finished, exit 0**; `cargo build` (debug) → **Finished in 2m 25s, exit 0** (links against WebKitGTK 4.1).
- Not run here: `npm run tauri dev` (needs a display; use `xvfb-run`), `tauri build` bundles, any GPU/ORT/Ollama work. The frontend `dist/` already existed from the scaffold's `vite build`.
- Conclusion: Tauri 2.13 compiles in this container. Backend tasks, the GUI against the mock backend, and deb/AppImage packaging can all be developed and tested here; GPU, ONNX, model-path and Windows-specific process work cannot (see "Phase 0 build order for this container").
