# Slate architecture notes

Living record of decisions made while implementing the roadmap (`docs/ROADMAP.md`).
The roadmap is the contract; this file records where the implementation had to pick a detail.

## Process boundary

Rust owns all Ollama traffic, the agent loop, tool policy, filesystem, process and Git work.
The webview talks to Rust only through the commands in `src-tauri/src/allowlist.rs`
(enforced at build time by `tauri_build::AppManifest::commands`, granted to the `main`
window only by `capabilities/main.json`). `write_file`, `edit_file`, shell and MCP calls are
agent tools inside Rust, never IPC commands. `scripts/check-bindings.mjs` fails if a forbidden
command appears, or if the allowlist and the capability file disagree.

## IPC contract and bindings (Task 0.2)

- Contract types: `src-tauri/src/models.rs` (§3.2), errors: `src-tauri/src/error.rs`.
- `slate_lib::specta_builder()` is the single tauri-specta builder used by `run()` (invoke
  handler, plus a debug-only export) and by `src-tauri/tests/bindings.rs`, which writes
  `src/shared/bindings.ts`. CI regenerates it and fails on any diff (`check-bindings.mjs`).
- Commands are plain `#[tauri::command]` functions; tauri-specta rc.30 reads Tauri 2.13's
  command metadata. To add a command: write it under `src-tauri/src/commands/`, add it to
  `collect_commands!` in `lib.rs`, to `allowlist.rs`, and `allow-<kebab-name>` to
  `capabilities/main.json`.
- **Channels work.** `stream_chat(request, channel: Channel<OllamaStreamChunk>)` exports as
  `streamChat(request: ChatRequest, channel: Channel<OllamaStreamChunk>)`; a Rust unit test
  and a Vitest test (`src/shared/bindings.test.ts`) prove the round trip. No fallback to typed
  events was needed.
- **BigInt.** specta-typescript 0.0.16 removed `Typescript::bigint(BigIntExportBehavior::…)`
  (the roadmap's wording). The equivalent is `Builder::dangerously_cast_bigints_to_number()`.
  Every u64 crossing IPC (`sizeBytes`, `sizeVramBytes`, `*DurationNs`, `maxContextLength`,
  pull `completed`/`total`, `durationMs`) is < 2^53. The bindings test and check script fail
  if `bigint` appears.
- **Unified serde mode** (`disable_serde_phases()`): one TS type per Rust type instead of
  `X_Serialize | X_Deserialize` unions. Consequences:
  - `Option<T>` fields export as `field?: T | null` (serde accepts a missing `Option` on
    deserialize). Rust always serializes them as `null`, so readers may treat `undefined`
    like `null` (`x ?? null`).
  - Contract types carry **no** `#[serde(default)]`, which would make the TS field optional.
    Files written by older builds are read with `models::from_json_with_defaults`, which deep-
    merges the stored JSON over `T::default()`; Task 1.1 adds versioned migrations on top.
- **Tagged unions.** `OllamaStreamChunk`, `AgentEvent` and `VoiceEvent` are adjacently tagged
  (`{ type, data }`, variants camelCase) because they have newtype variants carrying strings.
  `MessageBlock` is internally tagged (`{ type, ...fields }`). String unions from §3.2
  (`role`, `status`, `category`, `rightDrawerTab`, `ToolCallStatus`, `ApprovalDecision`,
  `DiffLine.kind`, `source`) are Rust enums with camelCase variants.
- **AppError** serializes as `{ kind: "<Variant>", message }` (PascalCase kinds, e.g.
  `"OllamaUnavailable"`). Generated command wrappers reject with that value (tauri-specta's
  default throwing mode); framework-level failures (unknown command, ACL denial) reject with
  a string. `From<reqwest::Error | io::Error | tauri::Error>` redact `user:pass@` in URLs.
- `VoiceEvent::AudioLevel` is `Vec<f32>` (always 24 values) rather than `[f32; 24]`.
- `ModelSummary.details` mirrors Ollama's `/api/tags` `details` object (`ModelDetails`).
- `AppSettings.modelRoot` defaults to an empty string; Task 0.8 resolves the documented
  backup path on the owner's machine.

## Ollama metadata, daemon and process guard (Task 0.3)

- `services/http_egress.rs`: `HttpEgress` is the only way Rust builds outbound HTTP. It holds
  one `reqwest::Client` (3 s connect timeout; loopback traffic bypasses system proxies) and
  `client_for(url)` refuses anything not under the Ollama base URL or an enabled provider
  endpoint (`PermissionDenied`). A non-loopback Ollama URL needs `allowRemoteOllama`.
  Loopback = `localhost`, `*.localhost`, 127/8, `::1`; `0.0.0.0` is not loopback.
- `services/ollama_meta.rs`: `OllamaMeta` (cheap clone, `reconfigure(egress)` after a settings
  change) implements `health_check` (`GET /api/version`, 2 s), `list_models` (`/api/tags`),
  `show_model` (`/api/show`), `list_running_models` (`/api/ps`), `unload_model`
  (`/api/generate {model, keep_alive: 0}`) and `check_version` (>= 0.9.0; the roadmap's 0.40 would reject current daemons). Context length is
  `model_info["<general.architecture>.context_length"]`, else the largest top-level
  `*.context_length`. Missing `thinking` block on a model with the `thinking` capability is
  treated as `values: [false, true]`. `CapabilityExt` adds `supports_tools()` etc. and
  `thinking_toggle_visible()` (false for `values: [false]`). Non-2xx `{error}` bodies map to
  `ModelNotFound` (404 / "not found"), `OllamaUnavailable` (502/503/504) or `Http`.
- `services/ollama_daemon.rs`: `OllamaDaemon::ensure_running(&OllamaMeta) -> Ownership`
  (the roadmap's `(base_url, app_handle)` became the meta client, which carries the base URL
  and egress). Reachable -> `Adopted`; unreachable + remote -> `OllamaUnavailable`, never
  spawned; unreachable + loopback -> `ollama serve` via `ProcessGuard` with
  `OLLAMA_HOST=<loopback>:<port>`, `OLLAMA_NUM_PARALLEL=1`, `OLLAMA_MAX_LOADED_MODELS=1`,
  `OLLAMA_KEEP_ALIVE=30m`, polled 20 x 250 ms -> `Owned`; the child exiting with "address
  already in use" (or the Windows WSAEADDRINUSE text) -> re-ping -> `Adopted`. `shutdown()`
  stops only an owned daemon. `OllamaDaemon::recommended_env()` is for diagnostics (1.1) on an
  adopted daemon. `run()` calls `ensure_running` from `setup` (async task) and `shutdown` on
  `RunEvent::Exit`; `health_check` never spawns.
- `services/process_guard.rs`: `ProcessGuard::spawn(tokio Command) -> GuardedChild` via
  process-wrap 11: Windows `CreationFlags(CREATE_NO_WINDOW)` + `JobObject` + `KillOnDrop`;
  Unix `ProcessSession` (+ `PropagateThreadDeath` = `PR_SET_PDEATHSIG` on Linux). Dropping the
  guard kills the whole group/job; `shutdown(grace)` sends SIGTERM to the group, waits
  `grace` (default 2 s), then kills. On Windows a `CREATE_NO_WINDOW` child has no console for
  Ctrl-C, so shutdown terminates the job directly. PDEATHSIG fires when the spawning
  *thread* exits: spawn from async tasks on the multi-thread runtime, never `spawn_blocking`.
- Tests: `tests/common/mod.rs` (`mock_ollama(router)`, axum on 127.0.0.1:0 - never a real
  Ollama), `tests/ollama_meta.rs`, `tests/process_guard.rs` (Windows job test runs on Windows
  CI only; the `cfg(windows)` code was checked with `cargo clippy --target
  x86_64-pc-windows-gnu`).

## State

`AppState` (`src-tauri/src/state.rs`) holds the `OllamaMeta` client and `OllamaDaemon`
(built from defaults, then reconfigured in `setup` from the stored settings; a rejected URL
falls back to the default with a notice), a per-model `/api/show` cache, and per-key cancellation tokens with a generation id:
`begin(key)` cancels any previous run for that key, `finish(key, &run)` removes only its own
generation, `cancel(key)` backs `abort_stream` / `agent_abort`.

## Build configuration

- The `tauri` crate feature `protocol-asset` is present iff `app.security.assetProtocol.enable`
  is true (asset scope `$APPLOCALDATA/attachments/**` only). `scripts/check-config.test.ts`
  pins this and the CSP rule that `connect-src` never allows loopback ports.
- Vite 8 `build.rolldownOptions.output.codeSplitting` groups produce `vendor-react` etc.;
  `scripts/check-size.mjs` checks the real `dist/` output.

## Persistence, workspace, logging (Task 1.1)

- Files: `$APPCONFIG/settings.json`; `$APPLOCALDATA/{tabs.json, prompts.json (drafts),
  conversations/<id>.json, snapshots/, attachments/, logs/, diagnostics/}`. Logs go to
  Tauri's `LogDir` (tauri-plugin-log), not `$APPLOCALDATA/logs`, which stays for later use.
- `services/persistence.rs`: every write is `NamedTempFile` in the same dir → `sync_all` →
  rename, retried up to 8x on Windows sharing/AV errors (5/32/33). Root files carry
  `schemaVersion`; missing = v1. Older → `<file>.bak-v<N>` copy, `migrations.rs` steps on raw
  JSON, rewrite. Newer → **read-only**: the value is read best-effort and every save
  (`update_settings`, `save_workspace`, `conversation_save/delete`) fails with `Migration`.
  Unparseable → `<file>.corrupt-<ts>` + defaults + notice. A corrupt conversation is moved
  aside the same way and skipped in lists.
- Settings schema is now **v2** (`themeMode`/`accentColor` → `appearance`). Rust stamps
  `schemaVersion` on every save, so a stale value from the webview is harmless.
- Notices: queued until the first `load_workspace` (`WorkspaceSnapshot.notices`), then emitted
  live as the `APP_NOTICE` event (`AppNotice { level, message }`).
- `services/workspace.rs` (`WorkspaceStore`, managed as `Arc<WorkspaceStore>`): Rust owns
  settings and each tab's `workspaceRoot`. Roots come only from `open_workspace_tab(path)`
  (absolute, existing directory, `dunce`-canonicalised, not a filesystem root, not Slate's own
  data dirs; an already-open root returns its tab). `save_workspace` takes order and UI fields
  from the webview, keeps Rust's root/worktree fields, saves unknown (webview-created) tabs
  root-less and never drops a rooted tab — closing one is `close_tab` (also aborts the tab's
  stream and drops its draft; conversations stay). `snapshot.settings`/`conversations` are
  ignored by `save_workspace`. `update_settings` validates (`HttpEgress`, context 512–1M, tool
  steps 1–200), saves, and reconfigures the Ollama client + clears the `/api/show` cache when
  the URL changes. `tab_root(tabId)` is the hook for the Phase 2 sandbox.
- Conversations: ids `[A-Za-z0-9_-]{1,128}` (no traversal). `conversation_list(tabId)` is
  served from an in-memory index built lazily from disk: pinned first, then `updatedAt` desc.
  `preview` = last non-empty text block, whitespace-collapsed, 140 chars; `status` is
  `"stopped"`/`"error"` when the last message ended that way, else null.
- Flush on close: closing the main window emits `FLUSH_REQUESTED` (no payload), waits for the
  next `save_workspace` (max 800 ms), then closes. The webview should listen and flush its
  debounced saves.
- Logging (`services/logging.rs`): `log` + tauri-plugin-log (stdout + LogDir `slate.log`, 10 MB,
  keep 7); `tracing` events reach it through tracing's `log` feature (no separate subscriber).
  The plugin formatter runs `redact()` on every line: credentials in URLs, `Authorization`/
  `x-api-key`/cookie headers, `Bearer` tokens, common API key shapes (`sk-`, `ghp_`, AKIA, AIza,
  `xox?-`, `hf_`, JWT) and values of content keys (`prompt`, `content`, `thinking`, `messages`,
  `arguments`, `output`, `audio`, `password`, `api_key`, ...). The panic hook writes a redacted
  `crash-<ts>.log` into the log dir and chains to the default hook.
- `diagnostics_bundle()` writes `$APPLOCALDATA/diagnostics/slate-diagnostics-<ts>.zip`:
  `versions.txt` (Slate, Tauri, WebView, OS, Ollama version, daemon ownership, recommended env),
  `api-ps.json`, `gpu.txt` (`nvidia-smi` via `ProcessGuard`, 5 s), `settings.json` (redacted),
  `log-tail.txt` (last 256 KB, redacted). No conversations, prompts, attachments or audio.
- Not covered by an automated test: the single-instance focus (needs two real app launches
  with a display; `tauri-plugin-single-instance` is registered first in `run()`).

## Design system, store and shell (Tasks 0.4 / 0.5)

- `src/design/`: `tokens.css` (spacing, radii, type, motion, layout, `--z-*` layers), `themes.css`
  (12 color blocks; raw colors live only here), `density.css` (font-size steps, floor 10.5px at 13),
  `motion.css` (the only `!important`: `.preload`, `.theme-switching`, reduced motion), `base.css`,
  `fonts.css` (@fontsource Inter Variable; one universal Slate sans stack, no CDN). Forks use `data-tone`, never theme names.
- First paint: `public/appearance-mirror.js` is a classic blocking script (CSP `script-src 'self'`
  forbids inline scripts) that applies the `slate.appearance` localStorage mirror to `<html>` and
  adds `.preload`; `App` removes `.preload` after the first rAF (MOTION-4). `bootstrap.ts` seeds
  `settings.appearance` from the mirror until `load_workspace` (Task 1.1) confirms it.
- `scripts/check-tokens.mjs` (dependency-free): raw hex/rgb outside themes.css, `!important`
  outside motion.css, `z-index` only `var(--z-*)`, `font-size` only `var(--fs-*)`, undefined
  `var(--x)` (vars set from TSX via `'--x':` count as defined), WCAG contrast per theme, OKLCH
  chroma < 0.01 for dark/light/oled, inline style colors in TSX. Tests: `scripts/check-tokens.test.ts`.
- Store: `createAppStore()` (Zustand 5 vanilla + `subscribeWithSelector`) with slices workspace,
  settings, layout, toasts; `StoreProvider`/`useAppStore` in React. Settings persist through a
  `backend.persistSettings` seam (debounced 300 ms) that Task 1.1 wires to `update_settings`.
  Panel visibility lives in `settings.ui`; ≤1060px panels are transient overlays (`overlayPanel`).
  Splitter widths are `null` (= token clamp) until resized; a stored width equal to Rust's
  `UiPrefs` default (280 / 420) is read as "token default".
- Overlays: `primitives/LayerStack.ts` (one per app via `LayerStackProvider`) takes Esc in the
  capture phase for the topmost layer only, captures the opener at push and refocuses it when the
  top layer pops; a layer opened from a menu returns focus to the menu trigger. Dialogs are native
  `<dialog>` + `showModal()` with a Tab trap; menus/menubar/context menu/popover/tooltip/tabs are
  Radix (Floating UI underneath, collision padding 8). `ContextMenu` uses `passEscape` (Radix keeps
  it uncontrolled). The WebView context menu is suppressed except in text fields and `.xterm` (D-13).
- Commands: `lib/commands.ts` is the single registry (palette, title menus, shortcuts sheet,
  tooltips, `useGlobalShortcuts`). Commands for later tasks stay listed but disabled ("Coming soon",
  `task` field names the roadmap task). `lib/shortcuts.ts` canonical combos `Mod+Shift+K`.
- Mock backend: `src/dev/mockBackend.ts`, loaded only in `vite --mode mock` (`npm run build:mock`);
  e2e (`e2e/*.spec.ts`) runs against it. Production builds render without Tauri (window controls no-op).

## Icons (Task 0.6)

- Sources are vendored in `icons/` (`src/{static,animated,pixel}`, `SPEC.md`, `INTEGRATION.md`,
  `tools/pixel-gen.mjs`, `manifest.upstream.json`), copied from the shared icon team folder with the
  C2PA `<metadata>` blocks stripped. Edit a source, then run `npm run icons`
  (`scripts/build-icons.mjs`); CI runs `--check` and fails on stale output.
- Generated (do not edit): `src/design/icons/sprite.svg` (also inlined once in `index.html` between
  the `icons:sprite` markers), `names.ts` (`IconName`, `AnimatedIconName`, `PixelGlyphName`,
  `AnimatedIconStates`, `ANIMATED_META`), `generated/<name>.tsx` (one React component per animated
  icon / pixel glyph; per-file, so a direct import tree-shakes), `generated/registry.ts` (all, for
  `<AnimatedIcon name>`), `generated/hover.ts` (hover drop-ins only), `animated.css`.
  Hand-written: `Icon.tsx`, `AnimatedIcon.tsx`, `icons.css`, `size.ts`, `roadmap.ts`.
- The roadmap lists `Icon.tsx` / `AnimatedIcon.tsx` as generated; they are hand-written over
  generated data instead, which keeps them reviewable. No `dangerouslySetInnerHTML`: the generator
  turns SVG into JSX at build time.
- `<Icon name size animate?>`: sprite `<use href="#i-name">`. Size and `--icon-stroke` (optical
  compensation, 2.15 at 10px … 1.6 at 16px … 1.35 at 48px) are inline per instance; `--icon-scale`
  converts non-scaling strokes. `animate` swaps in the hover drop-in when one exists (its parts move
  while the host button / link / menu item / `.si-host` is hovered or focused). `IconButton`,
  `Button`, menu items and the rail pass `animate`.
- `<AnimatedIcon name state? play? paused? hover?>`: `state` is typed per icon (first state is the
  default); `play` is a counter, each new truthy value restarts `si-play` (present at mount = plays
  on mount); hover icons can also be played (`.si-NAME:is(.si-hover, .si-play)`). Mask / clipPath
  ids get a per-instance `useId` prefix.
- Reduced motion: the generator rewrites `html[data-reduce-motion="on"]` to
  `html[data-motion="reduce"]` and scopes the `prefers-reduced-motion` blocks with
  `html:not([data-motion="full"])`, so Slate's appearance store drives icons like everything else.
  Those rules are boosted with `.si.si.si` so they beat hover rules on `:is(host):hover`.
  Tone fallbacks (`var(--amber, #hex)`) become `var(--status-*)`.
- Roadmap §5.10 names map to set names in `src/design/icons/roadmap.ts` (`sun-moon` →
  `theme-toggle`, `spinner-dots` → `spinner`, `needs-input` → `status-approval`, `mic`⇄`mic-off` →
  `mic-toggle`, `chevron` → `chevron-toggle`, `audio-lines` loop → `voice-wave`). Slate added
  `panel-left-toggle` / `panel-right-toggle` (state open/closed) and static `panel-right`,
  `zoom-in`, `zoom-out`. Upstream fix: `theme-toggle`'s carving mask covered only the 24-unit box,
  so it clipped the sun once shifted.
- Swapped today: window controls (`window-minimize`, `window-toggle` state, `window-close`), title
  bar theme toggle (`theme-toggle`, new), inspector toggle (`panel-right-toggle`), empty states
  (pixel glyphs `empty-chat`, `history-empty`, `files-empty`, `all-reviewed`, `no-results`,
  `terminal-empty`, `thinking-glyph`), toasts (`check-draw` / `error`, played on show). Pending
  their components: `send-stop` and `copy-check` (1.4), `thinking` / `streaming` (1.4), status
  glyphs on thread rows (1.4/3.x), `context-ring` (1.5), `spinner` / `downloading` (1.6),
  `mic-toggle` / `voice-wave` (voice), `status-approval` (3.1), `drop-files` (2.4).
- Dev contact sheet: `npm run dev:mock`, open `/#icons` (every icon, toggle states, play once).

## Voice, model catalog, OS actions (v0.5.0)

- `services/voice/{stt,tts,ort_env}.rs` replace the old CLI adapters. One shared ONNX Runtime
  environment is created lazily by `chatterbox-rs` (`ort 2.0.0-rc.15`, DirectML only, statically
  linked onnxruntime + `DirectML.dll` beside `slate.exe`). `ParakeetStt` loads
  `encoder-model*.onnx` (accepting the installed FP16 encoder) + `decoder_joint-model*.onnx` +
  `vocab.txt`; `ChatterboxTts` loads the four FP32 graphs with Nano's 12 KV heads/head_dim 64,
  conditions on the embedded `assets/voice/default_voice.wav` (or model-folder override), and
  synthesizes sentence-by-sentence so cancellation is observed between sentences. The provider
  caches loaded engines per model folder; the session actor holds STT for the session and TTS
  loads lazily on first speak.
- `services/model_catalog.rs` + `commands/model_catalog.rs` implement the read-only catalog and
  descriptor types in `models.rs` (`LocalEngineKind`, `LocalModelDescriptor`, `ModelCatalog`).
  `modelRoot` resolves from settings, then `SLATE_MODEL_ROOT`; no machine path is compiled in.
- `services/agent/env_context.rs` builds the dynamic `<env>` block appended by
  `agent/run.rs` and `commands/mod.rs` (`stream_chat_turn_with`). `agent/tools/system.rs` adds
  the allowed-root/canonical path policy and OS actions; `tools/shell.rs` selects pwsh/Windows
  PowerShell (or `$SHELL`/sh) for `run_shell`. `agent/registry.rs` resolves absolute targets and
  argv for approval cards; `agent/approvals.rs` keeps persistent "always" memory for safe actions
  only (workspace folder creation, open app/path). `run.rs` gates workspace-only tools when no
  folder is open while keeping OS actions available.

## Voice ownership, inference gate and context compaction (v0.6.0)

- **Voice ownership.** `src/voice/voiceStore.ts` records the session's `ownerTabId` and
  `ownerConversationId` and exposes `voiceOwnsContext`; `src/voice/voiceRuntime.ts` routes
  transcripts, replies, speech requests and state updates to that owner, suppresses auto-speak when
  the owner is not the active tab/conversation, exposes explicit ownership transfer ("Move here"),
  handles owner tab/conversation closure, and ignores stale output using per-utterance generation
  and strict chunk sequence checks. `src/voice/voiceOwnerEvents.ts` bridges owner changes to chat
  actions. `src/voice/voiceActions.ts` binds new sessions/dictation to the active context, expands
  the owner when needed and flushes pending dictation on send; `ChatController` targets the explicit
  conversation and guards stale settle. `VoicePanel`/`VoicePill` show the owner, scope approval
  cards and errors to it, and keep voice controls accessible while minimized.
- **Interruption, hands-free barge-in and local inference gate.** `src-tauri/src/services/voice/mod.rs`
  owns the session actor and invalidates TTS generations on cancel/interrupt; it keeps `talking` until
  playback drains and uses the shared `llm_gate` permit so LLM turns and TTS utterances do not overlap
  (the permit is held for the whole spoken utterance so a chat turn cannot preempt between chunks; STT
  stays outside the gate for barge-in). `services/voice/barge_in.rs` is a pure, unit-tested detector
  fed every 16 kHz frame in hands-free mode: a rolling low-percentile noise floor plus a 3-frame
  (~90 ms) attack rejects clicks and steady room noise. During audible playback it runs a half-duplex
  **echo probe**: `PcmPlayer::pause()` briefly silences the output without dropping queued samples
  (`fast` atomic flag in the cpal callback), the detector checks whether sustained speech remains after
  the echo tail decays, and either commits barge-in (cancels TTS/playback, emits `VoiceEvent::BargeIn`,
  replays the captured onset through the normal VAD/STT pipeline so the new request is not lost) or
  resumes playback and raises an adaptive echo guard. During LLM generation (no audible playback) a
  confirmed onset emits `BargeIn` immediately so the frontend stops the owner conversation's run while
  the mic captures the new request; the detector stays disarmed until quiet and push-to-talk/muted
  modes never auto-barge-in. `services/voice/tts.rs` runs the Chatterbox language model and token
  embedder on the ORT CPU EP (faster per token on this hardware and outside the shared 6 GB VRAM) and
  the convolutional speech encoder/decoder on DirectML; speech is split into sentence-level chunks with
  a short first chunk (`split_text_for_tts`), soft-limited without per-chunk gain pumping, and the
  vendored `chatterbox-rs` patch adds an early cancellation callback checked before every autoregressive
  token plus an optional DirectML KV-cache allocator. `PcmPlayer` handles poison/cancel/silence safely.
  Manual Space/Interrupt and push-to-talk remain available; echo-probe limits (speaker bleed vs
  headphones, loud rooms) are documented in `docs/SHORTCUTS.md` and `docs/PERF.md`.
- **Follow-up hardening (post-audit).** `VoicePanel` "Review" now mutes via typing mode for the
  approval; push-to-talk release allows its one flushed transcript while muted; muting during
  `starting` is applied when the session goes live; stopping dictation during `starting` stops a
  session that resolves during the flush window; `agentClient.cancel` issues `agent_abort` synchronously
  when the run id is known; `openVoiceStage` no longer retargets a live owner; `resumeVoice`/Ctrl+M
  return to the owner before unmuting; `evictInactiveBodies` protects the live voice owner
  conversation; tab replacement (`replaceTab`) notifies the voice runtime so dictation/ownership
  survive folder repair; suppressed replies are consumed once so Regenerate can speak again.
  Auto-compaction retries after voice closes and targets only the evaluated conversation; cancelled
  compaction no longer clears a newer run; variant switches invalidate stale summaries. Persistence
  chains skip writes after `freezePersistence`; the visualizer re-applies its DPR transform after
  context restore and maps the top alpha bucket to 1.0. Capture/playback transient cpal errors
  (`Xrun`, `DeviceChanged`, `DeviceBusy`, `RealtimeDenied`) are logged instead of killing a live
  session; real-device disconnect errors remain fatal.
- **Context compaction data flow.** `Conversation.compaction` persists
  `{ summary, throughMessageId, createdAt, model?, source }`; messages themselves are never removed.
  `src/chat/compactionCore.ts` holds the synchronous cutoff/injection helpers used by the entry
  bundle; `src/chat/compaction.ts` (lazy-loaded) builds entries, triggers automatic compaction when
  the effective budget is near, calls the allowlisted `compact_conversation` /
  `compactionRuns` status, and lets the UI inspect, recompact or
  clear the summary. `src/chat/chatController.ts` sends the summary plus messages after the cutoff
  and invalidates/clears state on edit, rewind, clear, regenerate and conversation switch.
- **Rust request building.** `services/compaction.rs` runs the local model over bounded entries
  (streaming, cancellable, preserving existing summaries incrementally) and refuses cloud models.
  `services/request_builder.rs` estimates tokens more conservatively (ASCII prose/code vs non-ASCII),
  `truncate_text_tokens`, `prepare_history_for_request` and `render_compaction_message` insert the
  summary as an untrusted `<compacted_context>` user message after the frozen system prompt (bounded
  to a quarter of the history budget with a truncation marker; closing tags neutralised),
  `repair_tool_pairs` keeps tool-call/result sequences valid (adds missing-result placeholders,
  drops unmatched orphans inside a tool block while preserving standalone directed tool results),
  and `build_payload_with_trim` rejects an oversized kept request instead of silently truncating the
  system prompt/tool schemas. `services/agent/run.rs` sizes the agent turn from the effective
  context cap, subtracts summary tokens from history budget, taints runs when a summary is present
  and wires cancellation into blocking tools (including grep). New commands
  `compact_conversation`, `cancel_compaction` and `restart_app` are in the allowlist, generated
  bindings/permissions and capabilities.
- **Visualizer/composer.** `VoicePanel` is visualizer-first with an accessible transcript
  disclosure (`aria-expanded`, keyboard reachable) and compact controls; `VoiceVisualizer` draws a
  13-point lattice, batches colours, sizes the canvas with `devicePixelContentBoxSize` when
  available, listens for visibility/context-loss/DPR changes, caps idle updates at 30 fps and follows
  `html[data-motion="reduce"]` (System + OS reduce also pulses), superseding the v0.5.4 explicit-
  Reduced-only deviation. `CompactionBanner` is lazy-loaded above the transcript with inspect /
  recompact / cancel / remove states.
- **Persistence/restore safety.** `src/store/persistence.ts` preserves `unavailableTabs` and adds
  `freezePersistence`; backup restore picks the file before confirming, flushes pending writes
  before the safety backup, freezes persistence and calls `restart_app`. `ModelsView` separates
  Ollama's store from the read-only Model folder, shows local voice model readiness and disables
  delete/unload while runs are active.
