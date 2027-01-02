# Slate release plan

Status as of 2026-12-13 (after v0.2.0 and the UI revamp):

1. Done: app source merged to `main` of ibra-Tuna/Slate (PR #1, merged). Demo repo Slate-UI-Demo was removed by Hadi.
2. Done: release workflow `.github/workflows/release.yml` builds an NSIS `setup.exe` on Windows and publishes a GitHub release on tags `v*`.
3. Done: "revamped UI". Verified 2026-12-12 by rendering the build at 1600 x 900 and 760 x 800 and comparing against `docs/screenshots`: the floating panels, pill title bar, icon rail, Threads cards, capsule composer and Review inspector in the screenshots are the current build, not a target it lags.
4. Done: every trace of the old name removed. The default model folder is `C:\Users\<you>\Documents\Slate-Models`. Point Slate at your own folder with `SLATE_MODEL_ROOT` (see docs/LOCAL_MODELS.md).
5. Done: README, logo, banner and screenshots (`docs/screenshots/`). The README is a product landing page with the banner and one launch screenshot; the full gallery lives in `docs/SCREENSHOTS.md` (`16-narrow-760.png` was originally flagged as predating the title-bar fix; the whole gallery was re-shot 2026-12-20 from the motion-pass build (`e2e/gallery.spec.ts`)).
6. Done: `v0.1.0` is released with `Slate_0.1.0_x64-setup.exe` (https://github.com/ibra-Tuna/Slate/releases/tag/v0.1.0). The first attempt had failed on a `tauri-plugin-opener` crate/npm version mismatch (2.5.5 vs 2.7.3); PR #3 aligned them and a `workflow_dispatch` dry run went green on `windows-latest` (about 10 minutes cold).
7. Open: run the Windows installer once on a real machine and use the app against real Ollama. CI proves the build, not the installed app. **2026-12-13:** the owner installed `Slate_0.1.0_x64-setup.exe`; it has not been launched or used against real Ollama yet. That manual run is a blocker for tagging `v0.2.0`.

Repo notes:
- The repository moved from `ibra-Tuna/Slate.` to `ibra-Tuna/Slate` (a trailing dot in the old name broke `gh` remote detection). Clone the canonical URL.
- Merged work branches are deleted; `main` is the only branch.

Known risks:
- Windows `drop_kills_job_tree_windows` test was fixed (ping instead of timeout.exe). It is green on hosted runners.
- Entry JS budget: 240 KB gzip (`scripts/check-size.mjs`). Currently 238.4 KB for v0.5.3 (1.6 KB
  headroom; see `docs/PERF.md`). Keep new panels lazy-loaded.
- Local models: PowerShell import scripts and real-Ollama runs are untested (see docs/SETUP.md).
- Workflow edits are unblocked: `gh auth refresh -s workflow` was run on 2026-12-13, and the
  accessibility CI job landed with the revamp. The `checkout@v5` / `setup-node@v5` bump is still
  open (the Node 20 deprecation warnings stay until it lands).

## v0.6.0 - voice ownership, context compaction, local voice performance and QoL (2027-01-02)

Branch: `release/v0.6.0-audit-voice-context` (merged into `main` via PR #5 at merge commit
`63cbc74` on 2027-01-02; published as a **beta pre-release**, tag `v0.6.0`, release title
`Slate v0.6.0 (Beta)`, `--latest=false`, `isPrerelease: true`, at 2027-01-02T10:10:51Z:
https://github.com/ibra-Tuna/Slate/releases/tag/v0.6.0). Base: `6040668` (`v0.5.4`).

Release assets: `SlateSetup.exe` (66,199,552 bytes, unsigned; SHA-256
`088dc629d67eccd0271d3b62fb9fbe011ce1e0fadecdc91d3b1abd31863b610a`) plus
`SlateSetup.exe.sha256` (80 bytes; content matches the recorded asset SHA-256). Releases API asset
digest matches the checksum file; build provenance attestation exists for the same subject digest
(workflow `release.yml` at `refs/tags/v0.6.0`, commit `63cbc74`). `releases/latest` remains v0.5.4.
CI: PR #5 run `53278912969` and main push run `53279585551` succeeded; Release run `53279689725`
succeeded for all checks, `windows-installer` and `publish`. `zbus`/`zbus_macros` were updated to
5.19.3 for RUSTSEC-2026-0752 before merge. The published `SlateSetup.exe` was downloaded in full locally (66,199,552 bytes); its SHA-256 matches both the `SlateSetup.exe.sha256` asset and the GitHub asset digest, and provenance was verified through the GitHub attestation API + payload digest. Plan/result summary:

- [x] Voice ownership/interruption: session bound to `(ownerTabId, ownerConversationId)`; switching
  tabs/chats keeps speech with the owner; auto-speak suppressed off-owner; explicit Move here;
  owner close/restart/minimize/Settings handling; scoped approvals and owner context in panel/pill;
  strict chunk sequencing + generation guards; pending-reply/regenerate handling; shared `llm_gate`
  for LLM turns + TTS (STT outside for barge-in); TTS cancellation stops generation and playback;
  playback state drains correctly; non-fatal phrase errors; live mic gain.
- [x] Context compaction: persisted summary + cutoff, full history preserved; Rust injects untrusted
  `<compacted_context>` after frozen system prompt, bounds summary, estimates tokens, repairs
  tool-call/result pairs (missing placeholders/orphan drops/standalone directed results kept), clear
  oversized-request error; `/compact`, Session menu, runtime popover, automatic trigger, Cancel,
  inspect/Recompact/Remove banner; local models only (cloud refused); taints approvals; old
  conversations load unchanged.
- [x] Voice composer/visualizer: visualizer-first compact panel, accessible transcript disclosure,
  scoped approvals/errors, DPR-correct/batched/visibility-aware canvas, 30 fps idle cap, reduced
  motion follows `html[data-motion="reduce"]` (supersedes v0.5.4 explicit-Reduced-only deviation).
- [x] Performance (initial audit): clause-split TTS (~48 chars), vendored `chatterbox-rs` DirectML
  KV-cache patch, lazy/preloaded chunks keep entry gzip 239.6 KB / 240 KB. See `docs/PERF.md` §13.
- [x] Follow-up (2027-01-01): hands-free barge-in while generating/speaking via adaptive noise-floor
  and echo-probe detector (pauses/resumes playback without dropping audio; `VoiceEvent::BargeIn`;
  frontend stops only the owner conversation and accepts the new request; PTT/mute excluded);
  per-token Chatterbox cancellation hook (cancel latency ~4 ms during synthesis, 0 ms after first
  audio); Chatterbox language model + token embedder moved to ORT CPU EP (~13 ms/token vs ~38 ms
  DirectML dispatch; ~659 MiB less VRAM; DML KV evaluated and retained as optional path); sentence
  chunks with short first chunk, soft limiter and continuous resampler; warm reply RTF 1.40 →
  0.62–0.71 (debug); real fifine SC3 mic/speaker hardware smoke added (transient cpal Xrun now
  non-fatal); follow-up regression fixes for PTT flush, starting mute/stop, agent abort race, owner
  retarget/eviction, review mute, replaceTab binding, suppressed regenerate, compaction timer/cancel,
  variant compaction, persistence freeze and visualizer transforms. See `docs/PERF.md` §14.
- [x] Versions aligned to 0.6.0 (`package.json`/lock, `src-tauri/Cargo.toml`/lock,
  `src-tauri/tauri.conf.json`, `installer/Cargo.toml`/lock, mock/test version strings); bindings,
  allowlist, capabilities, permissions and `THIRD-PARTY-NOTICES.txt` regenerated.
- [x] Local gates (final run recorded in the commit/PR summary): frontend typecheck/tests/tokens/
  icons/secrets/build/check:size; `cargo fmt --check`, `cargo clippy --all-targets --locked -- -D
  warnings`, `cargo test --locked`; installer tests; live debug ONNX voice round-trip with metrics;
  real fifine SC3 hardware smoke (capture, playback, no self-triggered barge-in).
- [x] Follow-up local gates (2027-01-01/02): typecheck; 79 files / 606 unit tests (full run);
  build + check:size **239.7 KB** / 240; tokens/icons/secrets; Chromium e2e via local Helium
  **115 passed + 13 gallery-skipped**; cargo fmt/clippy `-D warnings`/test (lib 257 passed + 1
  ignored, all integration suites, env-gated live/hardware skipped by default); installer tests;
  live debug ONNX voice round-trip with before/after metrics and concurrent LLM/TTS smoke; real
  fifine SC3 mic/speaker hardware smoke; packaged release build + silent install + launch
  screenshot + voice pill/panel (Orb) check. Details in `docs/PERF.md` §14.
- [x] Release completed (2027-01-02): PR #5 merged (`63cbc74`), tag `v0.6.0` pushed, Release
  workflow `53279689725` green, beta pre-release published with `SlateSetup.exe` +
  `SlateSetup.exe.sha256` and build provenance attestation; `releases/latest` remains v0.5.4.
- [ ] Remaining manual checks (not release blockers): human-speaking-into-microphone barge-in,
  packaged GUI interactive chat/approval/voice-turn smoke, Wave/Pillars in the packaged window,
  optional release-build voice timing re-measure; review the vendored `chatterbox-rs` patch on
  upstream updates.

Known limitations are listed in `CHANGELOG.md` and `docs/PERF.md` §14 (human physical barge-in and
packaged GUI interactions not automated; cold TTS load still dominates first audio; echo-probe
limits with loud open speakers/noisy rooms; cloud compaction unsupported; vendored patch needs
re-applying on upstream updates).

## v0.5.4 Beta - unified local model and quieter UI (2026-12-28)

Plan: `docs/plans/2026-12-28-unified-model-and-ui-overhaul.md`. Published as a **beta
pre-release** (tag `v0.5.4`, release title `Slate v0.5.4 (Beta)`, `--latest=false`,
`isPrerelease: true`) on 2026-12-28T14:52:56Z:
https://github.com/ibra-Tuna/Slate/releases/tag/v0.5.4 — tag at `e6cfbdd`; assets
`SlateSetup.exe` (65,942,016 bytes, unsigned; SHA-256
`79c41fcbadb2f0b350cb23d3643f2d29a98b8a2443bbef9949aac7fdffc0eeaf`) plus
`SlateSetup.exe.sha256` (80 bytes; content matches the asset SHA-256). `releases/latest` remains v0.5.3.

- [x] Track A runtime: verified HauhauCS mmproj SHA-256/size (675,568,768 B,
  `a1e32e86...a0f22`), built `slate-unified` with two `FROM` lines + `RENDERER`/`PARSER qwen3.5`
  (projector + completion/vision/tools/thinking gate passed), smoke-tested text/thinking/vision/
  tool call + follow-up/router, replaced `slate-chat`/`slate-tool`/`slate-vision` with zero-copy
  `ollama cp` aliases sharing ID `ae82217b43d9` (runner reuse verified), kept `slate-router` and
  all raw GGUFs. Ollama blobs 7,135,240,180 → 3,629,683,237 B (reclaimed 3,505,556,943 B ≈ 3.51 GB).
  VRAM with voice stack warm: 4096 = 3.2 GB/100% GPU/5952 MiB used; 8192 = 3.4 GB/100% GPU/5880
  MiB used (no spill; saved `contextLength` stays 8192 with auto-fit on).
- [x] Saved Slate settings backup made beside settings.json and updated: `defaultModel:
  "slate-unified"`, `thinkingSetting: "default"`, `modelRoot: "E:\Local Models\models"`, roles
  auto/null.
- [x] Repo alignment: `modelfiles/slate-unified.Modelfile` (+ retired chat/tool/vision
  Modelfiles), import/preflight scripts, Rust `DEFAULT_CHAT/TOOL/VISION_MODEL = "slate-unified"`
  with router kept, boot warm-up alias/digest dedupe, mocks/tests/docs updated; no official
  fallback anywhere.
- [x] Track B UI: embedded Models manager in Settings → Models (standalone screen removed;
  Default model + Model folder moved; single selector + row badge), in-flow composer VoicePanel
  (Type instead mute + Use voice resume; pill on minimize and Settings/Models; transport-only;
  Audio settings popover/Style cycle/transport label/duplicate links removed; Settings → Voice
  owns all voice controls), visualizer live probe + explicit-Reduced breathing pulse, quiet
  14/13/12 Settings/Models/panel headers, composer-width border-only Jump to latest bar with
  unread count, smaller BrandMark (26px/21×17.5). Screenshot audit (before + after, 1440×900,
  dark + light) at git-ignored `artifacts/ui-audit/2026-12-28/`.
- [x] Local gates: typecheck; 76 files / 570 unit tests; build + check:size (entry JS gzip
  239.0 KB / 240); tokens (63 CSS files, 12 themes); icons; secrets; bindings; full Chromium e2e
  (115 passed, 13 gallery-skipped); cargo fmt/clippy `-D warnings`/tests; installer tests (37);
  live ONNX voice round-trip (debug, RTF 0.17 STT); visualizer live browser probe. Screenshots at
  git-ignored `artifacts/ui-audit/2026-12-28/` (before 12 + after 46 PNGs, ~3.85 MB).
- [x] Versions aligned to 0.5.4 in `package.json`, `package-lock.json` (root + `packages[""]`),
  `src-tauri/Cargo.toml`/`Cargo.lock` (slate), `src-tauri/tauri.conf.json`, `installer/Cargo.toml`/
  `Cargo.lock` (slate-installer); CHANGELOG/README/RELEASE-PLAN/release notes updated.
- [x] Commit/push `main` (`8bf5292`, `40c7e55`, `5410ee8`, `e6cfbdd`); main CI run
  `52315503997` green on `e6cfbdd` (first run `52313031921` on `5410ee8` failed dependency audit
  on new `RUSTSEC-2026-0724` in `zbus` 5.13.2; fixed in `e6cfbdd` by updating `zbus`/`zbus_macros`
  5.19.1, `zbus_names` 4.3.5 and `zvariant`/`zvariant_derive` 5.15.1; local `cargo audit`,
  `cargo test --locked` and clippy green). Tag `v0.5.4` pushed at `e6cfbdd`; Release workflow run
  `52316955636` green for all 9 CI checks, `windows-installer` (11m13s) and `publish`. Verified
  release URL/title/`isPrerelease: true`/published timestamp, asset size, checksum file and API
  attestation (subject digest `79c41f...0eeaf`, workflow `release.yml` at `refs/tags/v0.5.4`,
  commit `e6cfbdd`); `releases/latest` remains v0.5.3 and earlier tags/assets are unchanged. Local
  re-download of `SlateSetup.exe` stalled at 0 bytes in this environment, so the asset hash was
  confirmed against the uploaded `.sha256` content + GitHub's recorded asset SHA-256 digest +
  attestation rather than a completed local download.

## v0.5.3 - UI polish, launch model warm-up and calmer loading (2026-12-27)

Plan: `docs/plans/2026-12-27-v0.5.3-ui-polish-and-launch-warmup.md`. Base: `main` at `7043f3d`
(after `v0.5.2`). Published as a **release** (not a pre-release) (tag `v0.5.3`, release title
`Slate v0.5.3 (Beta)`) on 2026-12-27T09:14:05Z:
https://github.com/ibra-Tuna/Slate/releases/tag/v0.5.3 — asset `SlateSetup.exe` (65,929,216 bytes,
unsigned; SHA-256 `df865a17a8632d91bdea8ef8f2c04bf036d0d903150559ea24f4b0d982bd4ecb`) plus
`SlateSetup.exe.sha256`. `releases/latest` points at v0.5.3. No Ollama model, alias, ONNX voice
model or model file is changed. An initial pre-release build (run `52081128081`, 2026-12-27
08:38Z, 0 downloads) was retracted before promotion after review found a `keep_alive` numeric
serialization bug; the tag was recreated at `6943951` and the final release was built by run
`52084853852`.

- [x] UI polish from `7043f3d`: unified heading typography/title-case labels, centered icon glyphs,
  workspace strip + searchable project picker, expandable cloud provider cards, profile avatars/
  custom icon upload, clickable attachment previews (lazy dialog), terminal open/close sizing fix,
  History/checkpoints cleanup and fade removal.
- [x] Voice: non-modal stage, compact emoji-free replies, useful speech text only, sentence-aware
  chunked TTS and faster STT warm-up; Audio settings popover no longer duplicates the visualizer.
- [x] Empty chat: removed the two folder buttons below the prompt; folder actions stay in the
  project picker and Files pane.
- [x] Duplicate settings removed: the read-only Default model row left Models (General owns the
  editable control), duplicate Voice section/engine hints corrected.
- [x] Skeletons removed: deleted `SkeletonRows`, its styles/tests, `.skeleton-reveal`, unused
  `--dur-skeleton`; views render real content or empty/error states.
- [x] Launch model warm-up: new `warm_models` command awaits the Ollama daemon, warms every
  installed local Ollama model (helpers unload with `keep_alive: 0`, default/chat model last with
  the configured keep-alive), and warms saved local Parakeet STT + Chatterbox TTS engines (TTS
  only when `autoSpeak` is on). Numeric keep-alive values serialize as JSON numbers, remote/cloud
  endpoints are skipped, the command is single-flight and the whole run has a 5-minute deadline.
  Boot gates on it, shows `Warming local models…`, extends the watchdog, and loads model
  list/capabilities, cloud keys, telemetry and panel data before clearing.
- [x] Versions aligned to 0.5.3 in `package.json`, `package-lock.json`, `src-tauri/Cargo.toml`/
  `Cargo.lock`, `src-tauri/tauri.conf.json`, `installer/Cargo.toml`/`Cargo.lock`; only the `slate`
  and `slate-installer` lock entries changed.
- [x] Local gates: typecheck, 75 files / 559 unit tests, build + check:size (entry JS gzip 238.4 KB),
  tokens (63 CSS files, 12 themes), icons, secrets, bindings regenerated (85 commands), cargo fmt
  check, cargo clippy `-D warnings` (src-tauri + installer), cargo test `--locked` (all suites),
  installer tests (37 passed), full Chromium e2e (115 passed, 13 skipped). See `docs/PERF.md`
  v0.5.3 section.
- [x] Commit/push `main` (`09ab2ec`, `99bfa4b`, `6943951`); tag and push `v0.5.3`. Main CI run
  `52084847608` green; Release workflow run `52084853852` green for all 9 CI checks,
  `windows-installer` and `publish`. Promoted to release/`latest` with refreshed notes; verified
  `SlateSetup.exe` 65,929,216 bytes, SHA-256 `df865a17a8632d91bdea8ef8f2c04bf036d0d903150559ea24f4b0d982bd4ecb`
  (matches `SlateSetup.exe.sha256`), tag `v0.5.3`, non-prerelease, published 2026-12-27T09:14:05Z,
  `releases/latest` = v0.5.3. Earlier test/tag runs `52081076020`/`52081128081` (pre-fix) and
  `52083993922`/`52084037106` (bindings doc drift) were superseded before promotion; no release
  remained published from them.

## v0.5.2 - startup, memory and workspace (2026-12-26)

Plan: `docs/plans/2026-12-26-v0.5.2-startup-memory-workspace.md`. Base: `main` at `1bd53fc` (after
`v0.5.1`). Published as a **release** (not a pre-release) (tag `v0.5.2`, release title
`Slate v0.5.2 (Beta)`) on 2026-12-26T15:45:51Z:
https://github.com/ibra-Tuna/Slate/releases/tag/v0.5.2 — asset `SlateSetup.exe` (65,842,176 bytes,
unsigned; SHA-256 `bac9be513d952e1466b2326538bd3d04be53f4ae7534aad2853bad14540cda77`) plus
`SlateSetup.exe.sha256`. `releases/latest` points at v0.5.2. No Ollama model, alias,
ONNX voice model or model file is changed.

- [x] Startup/white-screen: window created hidden with saved theme page colour and shown on
  frontend paint/ready (2.5 s Rust fallback); `--safe-mode`/`--disable-gpu`; pre-module watchdog
  failure UI; startup marker recovery notice; queued WebView cache reset (`EBWebView` only);
  boot gate reduced to hydration + shell with overlay chunks/panel data prefetched after boot.
- [x] VRAM: `/api/show` fit profile + fresh free-VRAM refresh, `autoFitContext` default on
  (auto-cap below 32k when tight; manual ceiling preserved when off), `memoryProfile` low/balanced/keep,
  Free GPU memory command/action, idle voice-engine eviction on last session stop and before chat.
- [x] RAM: active-tab-only conversation restore, lazy tab conversation loading with stale-request
  protection, conversation-body LRU (2/4/8 by memory profile) protecting active/streaming bodies.
- [x] Home-folder workspace: profile root accepted (Slate config/data dirs still rejected),
  `home_folder` command + “Use my user folder” UI, `HOME_SKIP` + `.slateignore` exclusions across
  listing/grep/watcher/checkpoints/sandbox, tests.
- [x] QoL: built-in slash commands (`/plan`, `/compact`, `/new`, `/model`, `/review`, `/init`),
  per-tab Plan mode enforced in the Rust agent loop, manual `/compact` plus backend context
  trimming, per-tab model override in composer/ModelPicker, `scripts/measure-resources.ps1`.
- [x] Local gates: see `docs/PERF.md` v0.5.2 section for the recorded run (typecheck, 72 files /
  545 unit tests, build/size 236.7 KB, tokens/icons/secrets, bindings, cargo fmt/clippy/tests,
  full Chromium e2e).
- [x] Release audit fixes: composer trigger-menu repositions immediately after filtering (WebKit
  anchoring) and the Windows stream-cancellation test waits for the first chunk before cancelling.
- [x] Versions aligned to 0.5.2 in `package.json`, `package-lock.json`, `src-tauri/Cargo.toml`/
  `Cargo.lock`, `src-tauri/tauri.conf.json`, `installer/Cargo.toml`/`Cargo.lock`; release workflow
  notes and README updated for this release.
- [ ] Manual acceptance before promotion: installed-build resource matrix via
  `scripts/measure-resources.ps1`, packaged white-screen/safe-mode/Reset WebView cache smoke,
  and a real large home-folder workspace smoke; record results in `docs/PERF.md`.
- [x] Commit/push `main`; tag and push `v0.5.2`; Release workflow `51968827095` green for all 9 CI
  checks (including Linux/Windows Rust, full Chromium, WebKit, bindings, secrets, dependency audit),
  `windows-installer` and `publish`; main CI `51968817971` green. An earlier tag run `51967557737`
  failed Linux clippy on a Windows-only helper and attempted publish without an artifact; fixed in
  `75e7048` (gate publish on `windows-installer` success) and the tag was recreated before any
  release was published.
- [x] Post-release verified release URL/assets, release metadata (not pre-release, latest),
  checksum and size; `releases/latest` is v0.5.2. `SlateSetup.exe` 65,842,176 bytes, SHA-256
  `bac9be513d952e1466b2326538bd3d04be53f4ae7534aad2853bad14540cda77` (matches
  `SlateSetup.exe.sha256`). Release notes updated to remove the beta pre-release wording.

## v0.5.1 Beta - audit completion and hardening (2026-12-25)

Plan: `docs/plans/2026-12-25-v0.5.1-audit-completion.md`; finding-by-finding record: `AUDIT_REMEDIATION.md`.

Baseline: `v0.5.0` (`14afe95`) plus the 25 December 2026 third-party audit (216 findings: 4 Critical, 12 High, 104 Medium, 96 Low). **Outcome: 207 Fixed, 9 Partial (external owner steps or explicitly deferred follow-ups), 0 Not changed.** Published as a **beta pre-release** (tag `v0.5.1`, release title `Slate v0.5.1 (Beta)`); `v0.5.0` remains the latest stable release.

- [x] Critical/High findings closed: conversation restore, git command hardening, ignored-file-safe checkpoint restore, hash-checked revert with safety copies, approval-card previews, terminal reliability, error boundaries and plain-text Markdown, save-failure recovery, tab history retention, attachments/@ mentions, long-run context retention.
- [x] Remaining Partial findings patched: startup persistence recovery, checkpoint warnings/skipped paths/subfolder restore/LFS/line endings/pruning, delete-during-reply, host-bound keys, attachment cleanup, backup/restore, checked update check, Always permission management, structured variant tails, workspaceRoot on conversations, restartable/typed send keys, rewind/clear commands, queued drafts, APP_NOTICE, physical shortcuts, React Compiler in Vitest + terminal tests, terminal test portability, voice/agent/performance/UI/accessibility fixes, dialog-layer portals, mock parity, error reporting, model attribution.
- [x] README updated for **0.5.1 Beta** (download link, audit summary, backup advice, Check for updates answer); CHANGELOG and RELEASE-PLAN aligned; stale v0.5.0 critical-issue warnings removed; MIT licence and generated `THIRD-PARTY-NOTICES.txt` shipped by the installer.
- [x] SECURITY.md links live private vulnerability reporting; v0.5.1 plan and handover accounts recorded; Penpot export and named second maintainer remain owner actions.
- [x] Versions aligned to 0.5.1 in `package.json`, `package-lock.json`, `src-tauri/Cargo.toml`/`Cargo.lock`, `src-tauri/tauri.conf.json`, `installer/Cargo.toml`/`Cargo.lock`.
- [x] Local gates green: typecheck, 70 files / 527 unit tests, build + check:size (entry 234.1 KB / 240 KB), tokens/icons/secrets, cargo fmt/clippy/check/tests, installer tests, bindings regenerated; dependency audit green after `zip` 9.7.3, `time` 0.3.55, `quick-xml` 0.42.0, `plist` 1.11.0 and `chrono` 0.4.46 upgrades.
- [x] Commit and push `main`; tag and push `v0.5.1`; Release workflow `51840671217` green for all CI checks and `windows-installer` (`SlateSetup.exe`, `.sha256`, build attestation). Its isolated `publish` job failed because it had no checkout for `gh release --verify-tag`; fixed on `main` in `0dff7f2` (CI `51844238216` green) and the release was completed from the successful `windows-installer` artifact.
- [x] Post-release: verified release URL/assets, prerelease metadata, checksum and build attestation; `releases/latest` remains v0.5.0 Beta. GitHub release published 2026-12-25T21:01:27Z: https://github.com/ibra-Tuna/Slate/releases/tag/v0.5.1 — title `Slate v0.5.1 (Beta)`, marked pre-release, asset `SlateSetup.exe` (65,666,560 bytes, SHA-256 `72e0d87da2f1545944e88259536b00f4286e9bf4c32970d3c3691ad4a717aab1`) plus `SlateSetup.exe.sha256`. CI at `0d30073` (`51839434529`) and `0dff7f2` (`51844238216`) green.

## v0.5.0 - reviewers, local catalog, ONNX voice, OS actions (2026-12-24)

Plan: `docs/plans/2026-12-24-v0.5.0-voice-os-actions-review.md`.

- [x] Reusable read-only review subagents `.opencode/agents/backend-reviewer.md` and `frontend-reviewer.md`; `AGENTS.md` secrets hard rule; `scripts/scan-secrets.mjs` pre-commit hook (`npm run hooks:install`), CI `secrets` job and release secret scan; GitHub secret scanning + push protection enabled.
- [x] Living-doc correction of the v0.4.1 whisper.cpp/Piper placeholder errata (README/SETUP/LOCAL_MODELS/SHORTCUTS).
- [x] Adapter-based `model_catalog` command: read-only `modelRoot` scan for Parakeet-TDT ONNX, Chatterbox 4-graph ONNX, custom `slate-model.json`, loopback OpenAI-compatible `local-servers.json` (`/v1/models`), plus Ollama; optional hash verification; `modelRoot` persisted as `E:\Local Models\models` on the owner's machine (portable code default).
- [x] Parakeet Ultra ONNX STT + Chatterbox Nano v2 ONNX TTS in Rust `ort`/DirectML with embedded default voice; whisper/Piper code, engine ids and env vars removed; legacy settings migrated to parakeet/chatterbox; composer dictation inserts into the draft without sending; sentence-by-sentence TTS with cancellation checks; 15-24 s silence chunker for STT.
- [x] OS-aware `<env>` context in agent/plain chat/router; no-folder action requests route to tools; `create_folder`, `open_app`, `open_path` and approval-gated `run_shell` with allowed-root path policy, Windows App Paths resolution, once/session/always approvals (always only safe opens/workspace create_folder; shell/outside-workspace session-only), absolute targets/argv on approval cards; action-intent guard and vision-only-with-images guard.
- [x] OpenCode gap matrix: `docs/OPENCODE-GAP-MATRIX.md`.
- [x] Final automated gates: typecheck, 63 files/487 Vitest tests, entry JS gzip 239.6 KB, tokens/icons ok, chromium e2e 116 passed + 13 gallery-skipped, fmt, clippy `-D warnings`, cargo test `--locked` (185 lib + integration suites), installer 26 tests, secret scan, release live ONNX round-trip + catalog scan. Review subagents: initial findings addressed; re-check requested before tag.
- [x] Packaged installer smoke: silent install/upgrade/uninstall removed `slate.exe` + `DirectML.dll` + folder while preserving settings; reinstall exit 0; installed app launched (~44 MB working set, Ollama adopted, no startup errors). Live ONNX round-trip on installed hardware: Parakeet transcribed generated speech on DirectML (RTF 0.07-0.15); Chatterbox generated 24 kHz default-voice audio; model catalog listed both models ready. Residual/perf items: warm TTS first chunk 3.58 s / RTF 1.28 missed the 700 ms / 1.0 targets (recorded in PERF.md); real mic capture/dictation and interactive approval clicks in the packaged WebView were not automated (covered by backend live/unit tests); VRAM lease/Ollama unload and voice tenants in GPU telemetry remain follow-up; parakeet-rs preset still includes a CPU fallback EP.
- [x] Tag `v0.5.0` pushed at `14afe95` after CI run `51657533771` green (`accessibility`, `bindings drift`, `rust (windows-latest)`, `rust (ubuntu-24.04)`, `secret scan`, `web`, `webkit e2e`). Release workflow run `51659211989` green (`windows-installer`, 14m15s, unsigned). GitHub release published 2026-12-24T20:24:58Z: https://github.com/ibra-Tuna/Slate/releases/tag/v0.5.0 — asset `SlateSetup.exe`, 63,343,616 bytes, SHA-256 `604d0321143e2ccef599dc4cad8aad16a178fb726d65849a38359652bfd160b0`. `v0.4.1` tag and asset (17,433,600 bytes) are untouched.
- **Known limitations recorded for follow-up:** the full VRAM lease broker (Ollama `keep_alive: 0` unload/reload around TTS and voice tenants in GPU telemetry) is not implemented in this pass; STT/TTS jobs are serialized by one inference permit. DirectML registration failure is now a typed error and Chatterbox registers no explicit CPU EP, but `parakeet-rs`'s DirectML preset still includes ORT's CPU fallback EP, and ORT may place a few control/pre-post nodes on its default CPU EP; strict node-placement enforcement remains follow-up work. The OpenAI-compatible catalog adapter only probes `local-servers.json` loopback entries; cloud provider APIs are unchanged.

## v0.4.x - "best-result" pass

Scope: truthful GPU/VRAM telemetry and placement policy, bounded context and thinking defaults, autosave/restore-last, single universal font, normalized provider/model catalog, model roles plus deterministic local router and directed tool-call fallback, local STT+TTS voice mode with the orb/wave/pillars stage, interaction polish, and the custom branded `SlateSetup.exe`.

- [x] S0-S9 implementation slices (committed `4cd0e15`): contracts/migrations, GPU/VRAM, context/thinking, restore/autosave, appearance/font, provider catalog, router/tool-caller/agent, voice backend, VoiceStage UI, UI polish.
- [x] Custom branded Windows bootstrapper (`installer/`, `npm run installer:build` -> `dist/SlateSetup.exe`) with WebView2/Ollama detection, per-user install, shortcuts, ARP entry, clean uninstall, silent switches, and signing workflow placeholders; custom Win32 card UI with native folder picker, inline errors, embedded Slate icon and smooth drag.
- [x] Packaged smoke on the owner's machine (historical v0.4.1, 2026-12-24): install/upgrade/uninstall/silent switches, inline installer error feedback, folder picker opens the native Select Folder dialog, real Ollama chat and agent tool turns (`read_file` and `list_directory` with final text after tool results), truthful GPU/VRAM telemetry (`100% GPU`, 3.9 GB model in VRAM, 768 MB / 5.9 GB device use, DXGI probe), Session metrics, workspace folder open/restore-last, voice placeholder error (retired in v0.5.0) and Retry/Voice settings, uninstall keeps user data when purge is unchecked. Smoke defects fixed before release: post-tool agent text dropped across stream rounds; Session numeric placeholder digits.
- [ ] Still open / not verified (historical v0.4.1 list; the voice placeholder note is superseded by the v0.5.0 Parakeet/Chatterbox ONNX pipeline): AMD/Intel GPU probes, live voice placeholder audio, live cloud-provider turn, 200% zoom/screen-reader pass, signed installer, cold-start/first-token/React Profiler measurements from a packaged build.

### v0.4.1 - 2026-12-24

- [x] Version 0.4.1 aligned in `package.json`, `package-lock.json`, `src-tauri/Cargo.toml`/`Cargo.lock`, `src-tauri/tauri.conf.json`, `installer/Cargo.toml`/`Cargo.lock`.
- [x] Gates: typecheck, check:tokens (59 CSS files, 12 themes), check:icons (137 static + 117 animated/pixel), unit tests 63 files / 482 passed, build + check:size (entry JS gzip **239.8 KB / 240 KB**), Playwright chromium 116 passed + 13 gallery-skipped (129 total incl. 4 perf), axe a11y 3/3, `cargo fmt`, `cargo test` (all suites), `cargo clippy --all-targets --locked -D warnings`, `npm run test:bindings` (64 commands / 80 allowlisted), installer fmt/clippy/25 tests.
- [x] `CHANGELOG.md` promoted to `[0.4.1]`; `README.md` download/feature copy updated for 0.4.1; `docs/SETUP.md`, `docs/LOCAL_MODELS.md`, `docs/SHORTCUTS.md`, `docs/PERF.md` updated for installer UI, voice engines, routing and measured smoke results.
- [x] Tag `v0.4.1` pushed at `e856fb0`; CI run `51580374490` green on `main`, release run `51582381790` green (`windows-installer`, 10m41s, unsigned). GitHub release published 2026-12-24T12:21:55Z: https://github.com/ibra-Tuna/Slate/releases/tag/v0.4.1 — asset `SlateSetup.exe`, 17,433,600 bytes, SHA-256 `8bb5c4a0456ab99e1ccc41ae017c8daf6b9ad1788d9c704d0424a84455dcd45f`.
- **Erratum (v0.5.0):** v0.4.1 shipped a whisper.cpp/Piper CLI placeholder path; it is retired in v0.5.0 in favour of Parakeet Ultra ONNX + Chatterbox Nano v2 ONNX. The v0.4.1 tag and release asset are unchanged.

## v0.4.0 - "stabilization and polish"

Scope: post-motion stabilization fixes, empty-state/brand polish, local-Ollama docs, WebKit CI lane, and release/docs reconciliation. No new backend surface.

- [x] Composer menu portaled to `document.body` and anchored in-viewport; `@` / `/` viewport e2e coverage.
- [x] Symmetric docked drawer/inspector/terminal reveal-close, persistent drawer panes, terminal chevron toggle, shared panel-presence lifecycle.
- [x] Composer fixes: centered paperclip (SVG transform-origin), Send press/transition flicker removed, trigger-menu anchor no longer overridden by Motion.
- [x] Empty workspace cleaned up (visible headline/subline removed; sr-only `h1` kept); launch screenshot refreshed.
- [x] Pixel Cascade available as an optional `SlateMotionMark` preset (dev preview only); monogram remains default. Ambient Wave kept out of boot/loading; rejection documented.
- [x] Local Ollama ownership/docs clarified (real store vs Slate `modelRoot` vs import script) with manual verification matrix; `import_local_models` allowlist gap documented (no Rust change).
- [x] Playwright WebKit CI lane added (WebKit stands in for WebKitGTK with a Linux UA override) and made blocking after green CI verification.
- [x] Gates (2026-12-21 closeout): typecheck, check:tokens, check:icons, 49 unit files / 366 tests, build, 235.1 KB / 240 KB entry gzip, 62/62 spacing harness, 116 passed + 13 gallery-skipped Playwright (129 total, chromium+perf), 12-theme sanity sweep. WebKit CI lane non-blocking until green.
- [x] README overhauled (banner + single launch screenshot only) and release metadata prepared.
- [x] Tag `v0.4.0`; release workflow published `Slate_0.4.0_x64-setup.exe` with release notes.
- [ ] Install that installer, launch it, and do one real Ollama turn (and one cloud turn if configured).
- [ ] Fill the "not measured yet" rows in `docs/PERF.md` from that build (cold start / first token / idle RSS / packaged checks).
- [ ] 200% zoom pass and screen-reader pass on the packaged build.
- [x] Confirm WebKit CI job green, then remove `continue-on-error`.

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

## v0.3.0 - "UI revamp"

Scope: the eight revamp phases, merged to `main` in `66f0682`. No backend behaviour change.

- [x] Boot rewrite, shell/chat/panels/settings polish, motion and icon vocabulary, windowed tree.
- [x] Gates: typecheck, 286 unit tests, build, size 199.9 KB gzip, tokens, icons, 96 chromium
      e2e, axe WCAG A/AA in dark and light; CI green on `66f0682`.
      (Historical v0.3.0 figures kept as released; the 2026-12-20 motion-pass closeout raised the
      gate to 240 KB and the 2026-12-21 stabilization closeout measures 235.1 KB entry gzip,
      49 unit test files / 366 tests, and 116 chromium+perf e2e passed + 13 gallery-skipped
      (129 total) â€” see `docs/PERF.md`.)
- [x] Tag `v0.3.0`; the release workflow publishes `Slate_0.3.0_x64-setup.exe`.
- [ ] Install that installer, launch it, take the 1600Ã—900 gallery and the 200% zoom shots.
- [ ] One real Ollama turn and one Groq free-plan turn; fill the manual rows in `docs/PERF.md`.

Motion-pass closeout (2026-12-20): the committed 1600Ã—900 gallery was re-shot from the mock build;
the packaged installer smoke and 200% zoom shots remain open.

Stabilization closeout (2026-12-21): live docs reconciled to the final gate numbers (`docs/PERF.md`);
`01-empty-state.png` refreshed after the empty-state cleanup. Real Ollama/cloud turns, packaged
installer/WebView2 checks, and the non-blocking WebKit CI job remain open.
