# Changelog

Notable changes to Slate, newest first. Format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/); versions use
[Semantic Versioning](https://semver.org/).

## [0.6.0] - 2027-01-02

Release audit and hardening pass focused on reliable voice ownership/interruption, local voice and
model performance, context compaction, a compact voice composer/visualizer, and practical quality
fixes. No model files, Ollama aliases, voice downloads or user data are changed by upgrading.

Published as a beta pre-release (tag `v0.6.0`) on 2027-01-02: https://github.com/ibra-Tuna/Slate/releases/tag/v0.6.0 (`SlateSetup.exe` 66,199,552 bytes, unsigned, SHA-256 `088dc629d67eccd0271d3b62fb9fbe011ce1e0fadecdc91d3b1abd31863b610a`; `SlateSetup.exe.sha256` matches; `releases/latest` remains v0.5.4).

### Added

- **Context compaction (local models).** Older messages can be summarized into a persisted
  `ConversationCompaction` summary with a cutoff message id; full history stays saved and visible in
  the thread. The Rust request builder sends the summary as untrusted `<compacted_context>`
  reference data after the frozen system prompt, bounds it to a quarter of the history budget with
  an explicit truncation notice, keeps tool-call/tool-result pairs valid (placeholders for missing
  results, orphan cleanup, standalone directed tool results preserved), and rejects an oversized
  latest message clearly instead of letting the daemon silently truncate the system prompt. `/compact`,
  the Session menu, the runtime popover Compact action, automatic compaction near the effective
  budget, Cancel, Recompact and Remove are available from the UI; the banner discloses the summary
  for inspection. Summaries are treated as untrusted data and taint approvals. Cloud-model
  compaction is refused with a clear message (local models only). Old conversations load unchanged
  with no compaction.
- **Voice ownership across tabs and conversations.** A voice session now owns
  `(ownerTabId, ownerConversationId)`. Switching tabs, chats or workspaces keeps speech with the
  owner; auto-speak is suppressed while the owner is not the active context; explicit **Move here**
  / return ownership is offered; closing the owner tab or conversation handles the session safely;
  approvals are scoped to the owner and the title-bar pill carries owner context and approval
  state.
- **Reliable barge-in and interruption.** Strict speech chunk sequencing, generation invalidation on
  cancel, stale-output rejection, pending-reply suppression, regenerate-safe spoken keys, a shared
  local-inference gate for LLM turns and TTS synthesis (STT stays outside so barge-in can
  transcribe), and TTS cancellation that stops generation as well as playback. Playback state stays
  `talking` until the queue drains; failed phrases are non-fatal and dismissible; microphone gain
  updates live. Hands-free barge-in works while Slate is generating or speaking: a rolling noise
  floor, a sustained speech attack and an echo probe (brief playback pause with resume on false
  alarm) reject Slate's own voice and ordinary noise, stop the owner conversation's response and
  playback, and feed the captured onset into the new request. Space / Interrupt / push-to-talk remain
  manual alternatives; push-to-talk release accepts its one flushed transcript while muted.
- **Compact visualizer-first voice composer.** The voice panel is a compact visualizer-led panel
  with an accessible transcript disclosure, owner/status label, scoped approvals, non-fatal notices,
  controls and concise key hints. The canvas visualizer uses DPR-correct sizing
  (`devicePixelContentBoxSize` when available), color batching, visibility/context-loss/DPR
  listeners and a 30 fps idle cap; reduced motion now follows `html[data-motion="reduce"]`
  (System with OS reduce also pulses), replacing the v0.5.4 explicit-Reduced-only deviation.
- **Local voice performance.** TTS uses sentence-level chunks with a short first chunk (prosody and
  continuity across chunks improved; first audio kept prompt), a soft limiter instead of per-chunk
  peak gain (no loudness pumping) and a continuous resampler. The Chatterbox language model and
  token embedder run on the ORT CPU EP (measured ~13 ms/token vs ~38 ms/token on DirectML's per-node
  dispatch path on the GTX 1060) while the convolutional encoder/decoder stay on DirectML; this also
  keeps ~659 MiB more VRAM free for Ollama. The vendored `chatterbox-rs` patch adds a per-token
  cancellation hook plus the optional DirectML KV-cache allocator (`KvCacheDevice::Dml`); the DML
  KV cache improved the GPU-LM path ~25% (RTF 1.36 vs 1.83 on the warm reply) but CPU LM + CPU KV is
  faster still, so the DML variant is retained only as an optional path. Debug live measurements
  (same hardware/text): warm 2.80 s reply RTF 1.40 → 0.62–0.67; realistic 9.0 s reply RTF 1.40 →
  0.54–0.71 with first audio 2.7–3.8 s; cancellation from synthesis dropped from ~780 ms after the
  cancel request (the old 1.4 s figure included the 600 ms test delay) to ~4 ms (0 ms after the first
  audio callback); cold first chunk remains load-bound (~12–18 s debug). Full numbers and limitations
  are in `docs/PERF.md`.
- **Quality and safety fixes.** Approvals leave the Settings view when focused; approval cards are
  removed only after the backend accepts the response, with a failure toast otherwise; closing a tab
  cleans per-tab maps; replacing a tab copies the full composer and remaps per-tab state; persistence
  preserves unavailable tabs and can be frozen after a backup restore; restore picks the file before
  confirming, flushes pending writes before backing up, and asks Rust to restart via the new
  allowlisted `restart_app` command; the Models panel explains Ollama's store versus the Model folder,
  shows local voice model readiness and disables delete/unload during active runs.
- **Follow-up audit fixes.** Capture/playback transient cpal errors (buffer overrun/underrun,
  route change, real-time denial) are logged instead of ending a live session (discovered by the
  real-device smoke); push-to-talk release no longer loses its flushed phrase; muting while starting
  is applied when live; stopping dictation while starting stops a session that resolves in the flush
  window; `agent_abort` is sent synchronously for barge-in; Settings "Open voice mode" does not
  retarget a live owner; Ctrl+M/"Use voice" from another tab returns to the owner before unmuting;
  approval Review mutes the mic; the live voice owner conversation is protected from LRU eviction;
  folder repair/relocate (`replaceTab`) keeps voice/dictation bound; suppressed replies can be
  spoken again after Regenerate; auto-compaction retries after voice closes and targets the evaluated
  conversation; cancelled compaction never clears a newer run; variant switches clear stale
  summaries; persistence skips queued writes after a backup-restore freeze and deletion waits for an
  in-flight save; visualizer context restore re-applies the DPR transform and top alpha bucket is
  1.0; approval notices use alert semantics.

### Changed

- Dependency advisory fix: `zbus`/`zbus_macros` updated from 5.19.2 to 5.19.3 for
  RUSTSEC-2026-0752 (Linux D-Bus dependency); no other dependency changes.
- Version aligned to `0.6.0` in `package.json`/lock, `src-tauri/Cargo.toml`/lock,
  `src-tauri/tauri.conf.json`, and `installer/Cargo.toml`/lock; mock backend/test version strings
  updated.
- `/compact` now summarizes older messages for the model while keeping the full history in the
  thread (previously described as collapsing older messages).
- Heavy compaction orchestration, setup notice, workspace strip, activity tray, chat header and
  compaction banner are lazy-loaded/preloaded so the entry bundle stays under the 240 KB gzip gate.
- `THIRD-PARTY-NOTICES.txt` regenerated from the current lockfile, and the notices generator now
  includes vendored third-party crates under `src-tauri/vendor` so the patched `chatterbox-rs`
  remains listed with its licence text.
- Docs updated: `docs/ARCHITECTURE.md`, `docs/PERF.md`, `docs/RELEASE-PLAN.md`, `docs/SHORTCUTS.md`,
  `docs/SETUP.md` and this changelog.

### Fixed

- Voice transcripts, replies, speech and visual state no longer bleed into the wrong tab/chat after
  switching, interrupting, closing/reopening, minimizing, opening Settings or restarting.
- Overlapping LLM/TTS inference and stale speech chunks after interruption/cancel are prevented.
- Visualizer blur/lag/stuck frames, wrong DPR sizing, background work while hidden, and reduced-motion
  mismatch.
- Dictation now flushes the pending utterance on send and keeps the draft/queue behavior consistent.
- Oversized requests fail with an actionable message rather than silent truncation.

### Known limitations (verified scope)

- Physical microphone/speaker smoke was run on the owner's `fifine SC3` devices (capture levels,
  real playback, own-voice echo rejection); a *human* speaking into the microphone to barge-in,
  packaged GUI interactive exercise and Chromium Playwright e2e were not automated here (see
  `docs/PERF.md` §14 and `docs/RELEASE-PLAN.md`).
- Cloud-model compaction is intentionally unsupported; local compaction needs a local model.
- Warm TTS now keeps up with playback in the measured debug runs (RTF 0.54–0.71 for the realistic
  reply), though cold first audio is still dominated by loading the four graphs (~12–18 s debug) and
  the v0.5.0 first-chunk target (≤ 700 ms) is not met without a pre-warmed engine.
- Hands-free barge-in uses an adaptive echo/noise gate and a playback echo probe rather than a
  dedicated AEC; loud open speakers or a noisy room can make a quiet interruption less reliable than
  headphones or a close microphone. Space, Interrupt and push-to-talk remain manual alternatives.
- The vendored `chatterbox-rs` patch must be re-applied when updating upstream.

## [0.5.4] - 2026-12-28

The "unified local model and quieter UI" beta (tag `v0.5.4`, published as a pre-release). One
local multimodal `slate-unified` model now covers chat, tool calling, vision and coding, with the
230M `slate-router` kept as the gatekeeper and all raw GGUFs kept on disk.

### Added

- **`slate-unified` local runtime.** Built on Ollama 0.40.22 from the owner's Qwen3.5-4B Uncensored
  Aggressive Q4_K_M GGUF plus the HauhauCS Qwen3.5-4B Uncensored Aggressive BF16 mmproj (SHA-256
  verified before use) using two `FROM` lines (weights, then projector), `RENDERER qwen3.5`,
  `PARSER qwen3.5` and known-good sampling. `ollama show` reports the projector and `completion`,
  `vision`, `tools`, `thinking`; text/thinking, vision and native tool-call smokes pass.
- **Compatibility aliases.** `slate-chat`, `slate-tool` and `slate-vision` are zero-copy
  `ollama cp` copies sharing `slate-unified`'s model ID for one release; Slate's role defaults
  resolve chat, tool and vision directly to `slate-unified` and routing to `slate-router`.
- **Repo alignment.** New `modelfiles/slate-unified.Modelfile`; import script rewritten for
  `slate-unified` (+ aliases) and optional `slate-router` with capability verification and no
  official Ollama fallback; preflight requires `slate-unified`; boot warm-up skips legacy aliases
  by digest; mock data, tests and docs updated.
- **Embedded model manager.** The full model manager (GPU line, Ollama health, Refresh, pull form,
  downloads, installed models with Unload/Delete, local manifest Re-verify) now lives inside
  **Settings → Models**. The standalone Models screen and "Open model manager" button are removed;
  rail/menu and command-palette Models entries deep-link to Settings → Models. **Default model**
  and **Model folder** moved from General to Models, with a single default selector and row badge
  instead of per-row Set default buttons.
- **Composer voice panel.** Voice mode is now an in-flow panel in the composer (same width/radius
  as the prompt input, no floating overlay or scrim) with one status label, visualizer, transcript
  only when there is text, approval/notice/error panels with one action each, Listen/Mute/Interrupt,
  End, minimize and tiny key hints. `Type instead` shows the text composer, mutes the mic and shows
  `Use voice` to resume; minimize goes to the title-bar VoicePill, and on Settings/Models only the
  pill shows and clicking it returns to Chat and reopens the panel. Removed the Audio settings
  popover, Style cycle, transport label, duplicate status/caption and duplicate settings links;
  Settings → Voice remains the single home for voice settings.
- **Visualizer motion fix.** System/Full animate while listening and speaking (all of orb, wave,
  pillars verified live); explicit **Reduced** now draws a slow, low-amplitude state-driven
  breathing pulse (1.4–1.6 s period) instead of a frozen frame.
- **Jump to latest bar.** Replaced the floating shadow pill with a slim border-only,
  composer-width bar above the composer (`arrow-down` + "Jump to latest") with a subtle unread
  count when assistant messages arrive while scrolled away.
- **Smaller title-bar mark.** `BrandMark` box 30 → 26px and monogram 24×20 → 21×17.5px.

### Changed

- **Quiet headers (Settings / Models / panel sections only).** Page titles 14px semibold,
  card/section titles 13px semibold, sub-labels 12px medium muted; Chat header, voice panel
  heading and drawer titles keep their existing hierarchy.
- **Settings defaults.** Saved Slate settings now use `defaultModel: "slate-unified"`,
  `thinkingSetting: "default"` and `modelRoot: "E:\Local Models\models"` (portable code defaults
  unchanged). `contextLength` stays 8192 with auto-fit on; measured 100% GPU at both 4096 and 8192
  with the voice stack warm (see `docs/PERF.md`).
- **Copy and docs.** Settings/empty-state copy points at `slate-unified` / `slate-router` and the
  local import script instead of pulling an official fallback model; `docs/LOCAL_MODELS.md`,
  `docs/SETUP.md`, `docs/PERF.md`, `docs/SHORTCUTS.md`, `docs/ROADMAP.md` (D-4 note) and README
  updated.

### Removed

- `modelfiles/slate-chat.Modelfile`, `slate-tool.Modelfile`, `slate-vision.Modelfile` and the
  standalone Models view (`ModelsView` screen path, `VoiceStage` floating overlay, Audio settings
  popover, visualizer Style cycle, static `drawStaticFrame` visualizer path).

## [0.5.3] - 2026-12-27

The "UI polish, launch model warm-up and calmer loading" release (tag `v0.5.3`). Same Ollama
models, aliases, ONNX voice models and model files.

### Added

- **Launch model warm-up.** The new `warm_models` command waits for the local Ollama daemon,
  sequentially loads and warms every installed local Ollama model (default/chat model last so it
  stays resident under `OLLAMA_MAX_LOADED_MODELS=1`) and warms the saved local Parakeet STT and
  Chatterbox TTS engines. Boot gates on this with a bounded timeout and watchdog extension, shows
  `Warming local models…`, and logs per-model failures without blocking startup. Model
  list/capabilities, cloud keys, telemetry and panel data now load before the overlay clears.
- **Project picker and workspace strip.** A compact strip below the composer shows version,
  branch and workspace path and opens a searchable project picker with open projects, recent
  folders and folder actions; recent projects are remembered.
- **Profile avatars and clickable attachment previews.** Profiles accept uploaded square icons;
  composer and sent attachments open a modal preview for text and images.
- **Boot chunk preloading.** Lazy overlays, including the attachment preview dialog, preload
  during the loading screen.

### Changed

- **UI polish.** Unified panel/section heading typography and title-case labels; centered icons
  with optical nudges across buttons, menus, chips, composer and toasts; expandable full-width
  cloud provider cards; History/checkpoints spacing cleanup and removal of the always-on fade;
  terminal open/close sizing fix.
- **Voice stage.** Non-modal voice panel; the Audio settings popover no longer duplicates the
  visualizer control; compact emoji-free replies, useful speech text only, sentence-aware chunked
  TTS and faster STT warm-up.
- **Settings cleanup.** Removed the duplicate read-only Default model row from Models (General
  owns the editable control), removed the duplicated visualizer control from the voice audio
  popover, and corrected duplicate Voice section/engine hints.
- **Empty chat cleanup.** Removed the two folder buttons below the prompt box; folder actions
  remain in the project picker and Files pane.
- **No skeleton loading states.** Removed every skeleton placeholder along with the
  `SkeletonRows` primitive, styles and tokens. Views render real content or empty/error states.
- **Dev watcher.** Added `src-tauri/.taurignore` so `tauri dev` does not rebuild on its own
  `target/` and `gen/` output.

### Fixed

- The boot overlay waits for real readiness (fonts, icons, bootstrap, chunks, shell, panel data
  and model warm-up) and shows an honest failure line; the watchdog timeout is extended only for
  the bounded model warm-up.
- Model warm-up skips Ollama cloud/remote endpoints, sends numeric `keep_alive` values (`-1`,
  `0`, seconds) as JSON numbers, unloads helper models after warming so only the saved default
  model stays resident even on an adopted daemon, and is single-flight with a 5-minute deadline.
  TTS graph warming is skipped when `autoSpeak` is off.

## [0.5.2] - 2026-12-26

The "startup, memory and workspace" release (tag `v0.5.2`). Same Ollama models, aliases,
ONNX voice models and model files; memory work is limited to context sizing, residency/lifetime and
frontend retention.

### Added

- **Startup recovery and safe mode.** `--safe-mode` / `--disable-gpu` disables WebView2 GPU
  compositing; a pre-module boot watchdog shows a Reload/safe-mode failure panel for broken modules
  or a hung startup; a startup marker notices an unfinished previous launch and points to
  `--safe-mode` and Settings → About → Reset WebView cache. Reset WebView cache removes only the
  `EBWebView` cache folder on the next launch and never touches settings, chats, attachments,
  backups or workspaces.
- **VRAM-aware context.** Auto context (`autoFitContext`, default on) derives a fit profile from
  Ollama `/api/show` metadata and caps the effective context below the configured ceiling (down to
  2,048 tokens, rounded to 1 KiB, with 20% headroom and 256 MiB overhead) when free VRAM is tight.
  Turning it off keeps the manual ceiling; model/provider caps still apply. Settings → Models adds
  **Free GPU memory** (`free_gpu_memory`) to unload all running Ollama models and idle voice engines.
- **Memory profile.** `low`, `balanced` (default) or `keep` controls idle voice-engine eviction
  (`low`/`balanced` release cached Parakeet/Chatterbox engines after the last voice session and
  before a chat turn; `keep` retains them) and the hydrated conversation-body LRU (2 / 4 / 8).
- **Home-folder workspace.** **Use my user folder** opens the canonical `%USERPROFILE%` (or `$HOME`)
  from the empty chat dock or Files pane. Slate still rejects its own config/data folders, skips
  private/heavy profile folders (`AppData`, `.ollama`, `.cache`, `.ssh`, `.aws`, `.cargo`, `.npm`,
  `.venv`, `Library`, and other `HOME_SKIP` entries) in listing, grep, watcher, checkpoints and
  sandbox access, and honors a root `.slateignore` (one name per line).
- **Built-in slash commands and per-tab controls.** The composer `/` menu offers `/plan`,
  `/compact`, `/new`, `/model <name>`, `/review` and `/init` without an external skill host.
  Plan/Build mode is per tab and enforced read-only in the Rust agent loop before approvals;
  `/compact` keeps the newest eight messages on request; the Rust request builder trims older turns
  to the effective context budget without deleting stored history; model selection switches only the
  current tab (cleared when the tab closes or is renamed) instead of silently changing the saved
  default.
- **Resource measurement helper.** `scripts/measure-resources.ps1` samples Slate, WebView2 children,
  Ollama processes and GPU VRAM for the scenario matrix in `docs/PERF.md`.

### Changed

- **Faster, theme-matched startup.** The main window is created hidden with the saved theme's page
  background colour and shown after the first painted frame/ready heartbeat (with a 2.5 s fallback),
  avoiding WebView2's default white surface. The boot gate waits only for workspace/settings
  hydration and the mounted shell; overlay chunks and panel data prefetch after boot on idle while
  panel chunks load on demand. Startup restores only the active tab's conversation body and loads
  other tabs lazily.
- **Lower idle memory.** Cached voice engines are evicted when no voice session is live, and
  conversation bodies are bounded by the memory-profile LRU while summaries remain available.
- **Home-folder safety.** User-profile workspaces are accepted without allowing Slate's own
  config/data folders; checkpoint and watcher/grep/tree scans skip default home exclusions.

### Fixed

- Rapid open/close of lazy overlays right after startup no longer leaves a dialog open after Esc.
- Home workspaces no longer attempt checkpoints over private/heavy profile folders (and report those
  paths as skipped).
- The composer `@` / `/` menu repositions immediately after filtering changes its height.
- The Windows Ollama stream-cancellation test waits for the first chunk instead of racing startup.

## [0.5.1] - 2026-12-25

The "audit remediation" pass, published as a **beta pre-release** (tag `v0.5.1`, release title `Slate v0.5.1 (Beta)`). It addresses all 216 findings from the 25 December 2026 third-party audit (`Slate_Audit.md`): 207 fixed and 9 partial (external owner steps or explicitly deferred follow-ups), including all 4 Critical and 12 High findings and the Medium/Low findings across code, security, UI, data safety, performance and documentation. The finding-by-finding record is in `AUDIT_REMEDIATION.md`.

### Security and data safety

- **Git and project folders (SEC-1/3/7/8/20, CODE-29/106).** Git commands run with protocols disabled, no lazy fetch, `safe.bareRepository=explicit`, neutralised filters and hooks, private hook directories and gitlink exclusion. PowerShell arguments are quoted for straight and curly quotes; argv commands bypass PowerShell; Windows `.exe`/`.cmd`/`.bat` lookup resolves `PATH` and spawns with separate arguments.
- **Checkpoints and restore (CODE-2/3/19/20/22/23/24/25/27/28, SURV-3, UI-34).** Restore leaves ignored files alone using current and target rules; whole-file revert checks hashes and saves a safety copy; hunk reverts record reverted hunks; corrupt change lists are quarantined; every revert saves a checkpoint. Checkpoint failure warns, skipped paths are recorded, subfolder-scoped restore is available, LFS and line endings are preserved, and old checkpoints can be pruned.
- **Cloud and model boundaries (SEC-2/4/6/9/13–18/21/22, CODE-31, DRILL-2, AI-1/6).** Untrusted tool history is re-wrapped and taints the next run; malformed Markdown stays text; hidden and bidi characters are revealed in approval targets; external links confirm mismatched hosts; saved cloud keys are host-bound; stream sizes are bounded; provider error details are sanitised and distinguished.
- **Installer and release (SEC-5/10/11/12/16, CODE-35/36/37/44/45, DATA-3/4/6/7, CODE-99/100/103/104).** The installer verifies downloaded installers, hardens DLL loading and folder DACLs, removes credential entries on full removal, refuses downgrades unless allowed, embeds and uninstalls `LICENSE` and notices, and reports rollback failures. Releases publish a SHA-256 checksum and build provenance with pinned actions.

### Reliability and product fixes

- **Conversations and files (CODE-1/7/8/12/13/18/21/25/26/30/47/50/52/54/55/57–69, SURV-1/2/4/5/6, DATA-1/2/5, FEAT-1/2/3).** Folder reopen restores its conversation; tabs keep their ids and history; CRLF files edit safely; attachments and `@` mentions reach the model; running answers are periodically saved; queued messages persist; save failures are visible with retry; deleted chats clean up attachments and snapshots; backup/restore and update checks are built in; long cloud chats note dropped turns.
- **Terminal and agent loop (CODE-14/15/16/17/71/73/74/75/79, AI-2/3/4/5).** Terminal collapse keeps the session; DSR/DA queries are answered; IME and bracketed paste work; CSI repetitions and scrollback trimming are bounded. The agent loop repairs malformed tool calls repeatedly, counts each tool call against max steps, detects short cycles, and gives the directed helper bounded memory with arguments and environment context.
- **Voice (CODE-10/11/32/33/34/38–43, UI-6/9/10).** Push-to-talk and dictation flush speech; playback echo is guarded; errors are fatal or non-fatal as appropriate; output-device notices appear; VAD uses voiced time; gain is live; stuck devices time out; STT runs in order and PCM samples are not dropped.
- **UI and accessibility (UI-1–3/7/8/12–17/19–41, SPEED-1–8).** Review no longer approves unseen requests; approval cards show edit previews, full commands and hidden characters; error boundaries and plain-text Markdown fallback exist; focus returns on terminal and menu close; F6 cycles panes; the model picker is a Radix radio menu; faint text has higher contrast; shortcuts use physical key codes; zoom commands exist; startup is non-blocking; thread lists, reviews, diffs and chats are capped or virtualised; file-tree errors are shown and expanded folders remembered.
- **Docs, handover and CI (HAND-1/2, PROM-1–11, DRILL-1/2).** README, SETUP, PLAN, ROADMAP, LOCAL_MODELS, SHORTCUTS and UI-CONTRACT reflect 0.5.1; the MIT licence and third-party notices are generated; SECURITY.md and private vulnerability reporting are live; CI runs the full browser suite, secret scan, dependency audit and bindings drift checks; the v0.5.1 plan is in the repository.

### Fixed

- Ollama older than 0.9.0 now surfaces its version error with a download link instead of failing silently.
- Removed 16 unbuilt allowlist/capability commands; the built command surface matches the generated bindings.
- Entry JS stays within the 240 KB gzip budget.

## [0.5.0] - 2026-12-24

The "reviewers, models, voice, OS actions" pass. v0.4.1's whisper.cpp/Piper voice placeholder is retired; the v0.4.1 tag and asset are unchanged.

### Added

- **Local voice on Rust/ort (DirectML).** Parakeet Ultra ONNX speech-to-text (`parakeet-rs`, FP16 encoder accepted, 15-24 s silence chunker with overlap) and Chatterbox Nano v2 ONNX text-to-speech (`chatterbox-rs`, four FP32 graphs, 12 KV heads, embedded MIT default voice) run in process on the DirectML GPU execution provider. `DirectML.dll` ships with the installer. Legacy whisper/piper settings migrate to parakeet/chatterbox; CLI engines and their env overrides are removed.
- **Composer dictation.** The composer microphone button starts the same local voice session in insert-only mode: finalized transcripts append to the message draft without sending, with a Stop dictation control; cancelling leaves the draft untouched.
- **Adapter-based local model catalog.** New `model_catalog` command scans `modelRoot` read-only for Parakeet-TDT ONNX, Chatterbox 4-graph ONNX, custom `slate-model.json` folders, loopback OpenAI-compatible servers declared in `local-servers.json` (`/v1/models`, 2 s timeout) and Ollama; optional SHA-256 verification against `SHA256SUMS`. Settings -> Voice pickers use catalog ids.
- **OS-aware agent actions.** Dynamic `<env>` context (OS/version, arch, shell, home, workspace, git, allowed roots, date) reaches agent, router and plain chat prompts; no-folder action requests route to the agent. New `create_folder`, `open_app`, `open_path` and approval-gated `run_shell` tools enforce home/workspace allowed roots (Windows/Program Files/system folders blocked), resolve Windows App Paths, and show absolute targets/argv on approval cards. Approvals support once/session/always for safe opens and workspace folder creation; shell and outside-workspace mutations are session-only. Action-intent and vision guards prevent router misclassification.
- **Reusable review subagents + secret protection.** Read-only `.opencode/agents/backend-reviewer.md` and `frontend-reviewer.md`; hard secret rule in `AGENTS.md`; `scripts/scan-secrets.mjs`, pre-commit hook, CI/release secret scans; GitHub secret scanning and push protection enabled.
- **OpenCode gap matrix.** `docs/OPENCODE-GAP-MATRIX.md` compares OpenCode's env, shell, external-path approvals, tool registry, model/provider abstraction and deferred rows against Slate.

### Changed

- Settings -> Voice shows catalog-driven speech model and Chatterbox model pickers with readiness/error detail; live docs corrected for the v0.4.1 voice errata; installer embeds and installs/removes `DirectML.dll` with payload validation.

## [0.4.1] - 2026-12-24

The "best-result" pass: truthful runtime telemetry, bounded context and thinking, session restore, model roles and local routing, provider/catalog normalization, local voice mode, and the custom branded Windows installer.

### Added

- **Truthful GPU/VRAM telemetry and placement.** `GpuStatus` now reports adapter name, vendor, dedicated/free VRAM, shared memory, probe source, sample time and product policy flags; failed probes report `unavailable` instead of `0/0`. Model residency distinguishes full GPU, GPU plus RAM offload and CPU-only, with explicit warnings and a GPU-only/RAM-offload/CPU-fallback policy. Session pane and runtime popover show the policy and execution provider.
- **Bounded context and thinking.** Context ceiling, safety margins and thinking mode (`Off`, model default, `On`) are configurable, clamped on load/update, and reflected in effective context, token meter and request payloads. Context cap warnings surface in the runtime popover and Session pane.
- **Autosave and restore-last.** Workspace snapshots persist tabs, active tab, conversations, drafts and settings; startup restores the last session or opens a fresh one, recovers unavailable workspace roots, and migrates older profiles safely.
- **Model roles and deterministic local routing.** Chat, router, tool and vision roles can be assigned; the local router selects models deterministically by task, and directed tool-call fallback repairs malformed tool calls. Route/executor/thinking details appear in the Session pane.
- **Normalized provider and model catalog.** Model metadata is normalized across providers (duplicate IDs, context windows, capabilities, provider context); cloud models remain opt-in with keys in the OS keychain and Rust-proxied requests.
- **Local voice mode.** Local whisper.cpp STT and Piper TTS backends with device and voice selection, voice settings, a compact voice pill and an orb/wave/pillars visualizer stage. Missing binaries or models fail with a clear, non-fabricated error.
- **Universal font.** Removed the separate JetBrains Mono dependency and `monoFont` setting; the single UI font stack now carries code, metrics and labels.
- **Branded `SlateSetup.exe` bootstrapper.** Custom Win32/GDI+ setup window (720x542 card, embedded Slate icon), WebView2 Evergreen and Ollama detection, per-user install, native folder picker, shortcuts, Add/Remove Programs registration, clean uninstall, silent switches and optional signing hooks.

### Changed

- **Installer UI.** The setup window is the installer card itself with DWM rounded corners. Toasts were removed in favor of persistent inline errors for invalid paths, running-app guards and install/uninstall failures; the Done state hides the secondary button and Done closes the window. Window dragging pauses repaints for smoother movement.
- **Appearance handling.** Unrelated settings updates no longer re-apply appearance or clobber a reduced-motion override mid-session; first-paint mirror keeps separate last dark/light themes and tolerates corrupt mirrors.
- **Files pane.** Unavailable workspace roots show a recovery action ("Locate folder...") and preserve drafts when repairing.
- **Inspector and panels.** Inspector panes use Radix tabs while keeping their accessible labels and mounted state across switches.
- **README.** Reworked as a product landing page with the banner and a single launch screenshot.

### Fixed

- **Agent replies after tool steps.** Each model round in an agent run ends with a `done` frame; the stream buffer now stays open across tool steps so the assistant's final text after `read_file` / `list_directory` / other tools is rendered and persisted instead of being dropped.
- **Session numeric stats.** The metric readout renders the real formatted value directly; removed the shadow-DOM number-flow odometer that exposed placeholder digit runs under the Tauri CSP and replaced it with tabular text.
- **WebKit e2e CI.** Playwright WebKit on Linux now overrides Desktop Safari's macOS user agent with a Linux WebKit UA (matching the WebKitGTK target), so platform detection and `Ctrl` shortcuts resolve correctly; composer press sampling no longer relies solely on rAF. The WebKit job is now a blocking CI gate.
- **Bindings, tests and lint.** Regenerated IPC bindings for the new commands, updated telemetry/pane e2e expectations, and fixed clippy warnings in the new Rust test code.

## [0.4.0] - 2026-12-22

UI stabilization and polish on top of the motion pass.

### Fixed

- **Composer menu placement.** The `@` / `/` trigger menu is portaled to `document.body` and anchored to the active trigger, so it stays in the viewport at narrow widths (covered by viewport e2e).
- **Composer interactions.** The paperclip icon is centered (SVG transform-origin corrected), Send no longer double-animates on press/transition handoff, and the trigger menu no longer overrides Floating UI positioning.
- **Shell panels and terminal.** Docked drawer/inspector/terminal reveal and close are symmetric, drawer panes stay mounted while hidden (persistent state), the terminal uses a real chevron toggle, and panel presence is handled by a shared retargetable lifecycle.

### Changed

- **Empty workspace.** The visible headline/subline were removed for a quieter launch (screen-reader `h1` kept). The launch screenshot was refreshed to match.
- **Brand motion.** Pixel Cascade is available as an optional `SlateMotionMark` preset with a dev-only gallery preview; the static monogram remains the default. Ambient Wave stays out of boot/loading and its rejection is documented.
- **Local model docs.** Clarified ownership between the real Ollama store, Slate's `modelRoot`, and the import script; added a real-Ollama manual verification matrix and noted the `import_local_models` allowlist gap.
- **CI / docs.** Added a non-blocking Playwright WebKit e2e CI lane and reconciled live docs to the stabilization closeout gates (49 unit files / 366 tests, 235.1 KB / 240 KB entry gzip, 116 passed + 13 gallery-skipped Playwright, 62/62 spacing harness).



## [0.3.0] - 2026-12-13

The UI revamp. Each phase carries its acceptance evidence in `docs/UI-REVAMP.md`; this is the
user-visible summary.

### Added

- **Static boot shell.** The first paint is real HTML and critical CSS, not a React splash:
  wordmark, progress bar and status line appear before the module graph. Boot is milestone-driven
  with `boot:start` / `boot:shell` / `boot:ready` marks, a 600 ms warm floor, a 1.5 s first-run
  intro, 350 ms with reduced motion and a 3 s hard cap. Escape skips the intro; a failed milestone
  degrades to a banner instead of covering a live shell.
- **Settings search.** One pill searches every registry row across sections; picking a hit clears
  the query, switches section and focuses the row. A miss is a sentence, never an empty panel.
- **Honest capability gates.** Unbacked controls show "Not available yet" with the reason and a
  natively disabled control instead of a silent no-op: the inspector Run pane, voice rows, startup
  restore, skills/MCP and the worktree menu.
- **Windowed file tree.** A wide folder mounts only the rows around the viewport and keeps
  `aria-posinset` / `aria-setsize` plus Home/End/arrow keys. A 2,000-file folder went from 2,000
  row nodes with 93 ms + 251 ms main-thread tasks to 46 rows, no long task and a 17 ms frame p95;
  `e2e/tree-perf.spec.ts` guards it.
- **Accessibility gate.** `e2e/a11y.spec.ts` scans the booted shell with axe under WCAG A/AA in
  dark and light; a dedicated CI job runs it and expects zero violations, no disabled rules and no
  excluded nodes.
- **Review captures.** Surface e2e specs write screenshots at 1920×1080, 1440×900, 1280×800,
  1024×700 and 760×800 in both tones to `test-results/shots` (`SLATE_SHOTS_DIR` overrides).

### Changed

- **Motion vocabulary.** Every duration and easing comes from a token; hidden windows pause every
  animation, and reduced motion ends loops in one 1 ms pass at the rest pose.
- **Splitters and panels.** Dragging is rAF-throttled and persists on release; double-click or
  Enter resets; arrows move 16 px. The drawer collapses first when both panels cannot fit, and the
  1024 layout no longer overflows horizontally.
- **Chat accessibility.** One polite status region owns announcements; the transcript is a
  `role=log` with `aria-live=off` and `aria-busy`; the activity tray is a labelled group. Only the
  last two turns opt out of `content-visibility`.
- **Inspector naming.** The placeholder "Terminal" pane is now "Run", gated behind the missing
  dev-server command; the bottom panel owns Terminal and shows real loading, error and retry states.
- **Settings copy.** The model-folder hint names the model manager and the import script's own
  root; Show hints now says it controls tooltip shortcut hints.
- **Text actions carry glyphs** (Use default path, Create, Switch), and icon-only buttons get a
  `title` when the glyph alone is ambiguous.

### Fixed

- **Tab strip semantics.** Each tab carried a Close button inside the tablist, which axe flagged as
  `aria-required-children`. The close glyph is now a pointer-only span; Delete on a focused tab and
  the app context menu remain the keyboard paths.
- **Stream perf probe** counts only chunk-advancing commits, not unrelated store notifications.
- **Overlay e2e races** wait for the boot overlay to detach instead of guessing with a sleep.
- **Cloud key storage copy** now matches the implementation: the OS keychain, never `localStorage`.

### Known gaps

- Voice, the dev-server/proxy, worktrees and skills/MCP stay gated; their backend commands do not
  exist yet.
- `read_directory` still returns one folder per call. The tree is windowed in the renderer; true
  `limit`/`cursor` paging is a contract ask, not shipped here.
- Installed-build numbers (cold start, first token, idle RSS), the 1600×900 gallery re-shoot and the
  200% zoom pass are still manual (`docs/PERF.md`, `docs/RELEASE-PLAN.md`).

## [0.2.0] - 2026-12-13

### Added

- **Cloud models.** Settings → Cloud adds OpenAI, Anthropic, OpenRouter, Groq or any
  OpenAI-compatible endpoint. Cloud models appear next to local ones in the composer picker.
  Keys go straight into the OS keychain (Windows Credential Manager, macOS Keychain, Secret
  Service) and are read by the Rust core, never by the window; a saved key shows only its last
  four characters. Requests are proxied through Rust so every provider reply streams as the
  same channel Ollama uses, and plain `http` is accepted only on this machine. Ids use the
  `cloud:<provider>:<model>` form so they cannot collide with Ollama tags.
- **Provider model discovery.** Settings → Cloud gets a **Fetch models** action that asks the
  provider for its model ids and proves the saved key works without sending a chat turn; a
  missing key disables it, and failures name the cause (rejected key, no model list, unreachable).
- **Provider guide.** Every API-key provider is documented in Settings → Cloud (key page,
  endpoint, auth shape, free options, verified date) and in `docs/PROVIDERS.md`. Groq ships
  free-plan models only; the Llama 3 ids are Enterprise and are not offered.
- **Custom right-click menu.** Messages, file rows, project tabs, links and selections get
  Slate's own menu (copy message/reply, copy path, copy link, close tab/others, select all,
  command palette, inspector, settings). Text fields and the terminal keep the native menu.
  `Shift+F10` and the Menu key open it from the keyboard.
- **Animated view changes.** Switching project tabs or moving between Chat, Models and
  Settings cross-fades the stage without remounting the transcript.
- **Inspector toggle in the title bar**, beside the window controls.
- **Cloud-aware labels.** The composer chip, chat header, message metadata and runtime
  popover show the provider or plain model name instead of the raw `cloud:` id.
- **New application icon** generated from `icons/app-icon.svg`, with the full Windows and
  macOS icon set rebuilt.

### Changed

- **Boot intro** always plays its 4.2 s canvas sequence (dot-matrix decode into the ambient
  wave). The "click to skip" hint is gone; reduced motion still gets a static mark.
- **Empty state to chat.** The first message morphs the composer capsule itself into the
  bottom dock with a Web Animations FLIP, so the dock padding difference no longer makes it
  jump.
- **Rail state.** A closed side panel no longer highlights its rail button; the ink pill is
  the only open-state cue.
- **Theme switch** lives only in Settings → Appearance, so the title bar stays focused on
  window and inspector controls.
- **Settings that previously did nothing now work:** the send key (plain Enter or
  Ctrl/⌘+Enter), message alignment, and the code font (JetBrains Mono or System mono).
  The startup toggle is disabled with a note that workspace restore is still pending rather
  than pretending to work.
- **Profiles, longer tab close and stage timings** were tuned so exits feel deliberate
  instead of abrupt.
- **README** documents opt-in cloud models and adds a Cloud screenshot; screenshot gallery
  refreshed for the empty state, Settings and the new Cloud section.

### Fixed

- **Animations died after maximizing.** A theme wipe that was interrupted while the window
  was occluded or maximized could leave `theme-switching` on forever and switch off every
  transition. The cleanup is now token-guarded and always runs on a timer, not only through
  `requestAnimationFrame` or `ViewTransition.finished`.
- **The preload gate could stick** for the same reason; a timer plus visibility, focus and
  resize wake-ups now clear it.
- **Cloud failures say something useful.** Browser network errors become "Could not reach
  the provider..." instead of a bare "Failed to fetch".
- **Removing a cloud provider** clears the default model when it pointed at that provider.
- **Message metadata** no longer shows the raw provider id after a cloud reply.

### Security

- Cloud API keys live in the OS keychain (Windows Credential Manager, macOS Keychain, Secret
  Service), never in the webview or a JSON file. Rust reads the key when a cloud turn starts, so
  it never crosses IPC; the UI receives only `{ stored, hint }`. CSP `connect-src` allows
  `https:` plus loopback HTTP for local-compatible endpoints.

### Known gaps

- Cloud replies stream as text; tools, approvals and image attachments still require a
  local model.
- Voice, the dev server/proxy and worktree tabs remain open in [docs/PLAN.md](docs/PLAN.md).
