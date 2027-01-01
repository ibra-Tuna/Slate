# Performance notes

Measured on 2026-12-21 on the owner's Windows machine, post-stabilization closeout (motion pass +
stabilization Phases 1–7). Rows that were not re-measured keep their earlier date; every row names
how and when it was measured, and unmeasured rows are listed at the end rather than guessed.
Re-measure after any build that touches the entry chunk, the boot path, chat, or the file tree.

## 1. Bundle (frontend, production build)

`npm run build`, then read `dist/`; gzip from `npm run check:size` (powers of 1024, labelled KB).

| Metric | Value | Method |
|---|---|---|
| Entry JS, gzip | **235.1 KB** (4.9 KB under the 240 KB gate; 2026-12-20 closeout was 234.0 KB; Phase 1 baseline was 230.7 KB) | `check-size` (index + vendor-react + shared preloaded chunks) |
| All JS, raw | 1,535.0 KB across 77 files | summed `dist/assets/**/*.js` |
| Largest lazy chunk | `vendor-highlight` 277.0 KB raw / 105.5 KB gzip | sorted `dist/assets` |
| Largest app view chunk | `SettingsView` 49.6 KB raw / 16.8 KB gzip (`ModelsView` 22.0 / 8.3) | same listing |
| Largest motion chunks (lazy) | `motionFeatures` (lazy `domMax`) 75.3 KB raw / 24.3 KB gzip; `visual-element` 49.5 KB raw / 19.5 KB gzip | same listing |
| All CSS, raw | 273.2 KB across 22 files | summed `dist/assets/**/*.css` |
| `dist/` total | 2.09 MB (2,144.8 KB) across 113 files | summed `dist/**` |

Phase 1 moved CommandPalette (cmdk), ConfirmDialog, ShortcutsSheet, ImageViewer and Toaster out
of the entry chunk via `lazyPreload` + `Suspense`; since v0.5.2 overlay chunks warm after boot on
idle (panel chunks load on demand), so opening them stays responsive without blocking startup. The
motion phases added lazy Motion chunks and kept the entry inside
budget. Entry chunks (gzip): `index` 67.8 KB, `vendor-react` 65.9 KB, `dist-lP` (Radix
popover/focus) 13.9 KB, `AnimatedIcon` 12.0 KB, `uid` (animated icon bodies) 10.4 KB,
`ContextMenu` 6.4 KB, `Combination` 5.4 KB, `ErrorBlock` 4.9 KB, `dist-D62` 4.4 KB, `IconButton`
4.4 KB, plus shared shell chunks. `@number-flow/react` loads lazily through `Odometer` when a
screen renders counters. The entry budget has **4.9 KB** of slack.

The file tree's windowing added 1.2 KB raw (to the lazy `FilesPane` chunk) and nothing to the
entry. Keep new runtime code out of the entry and inside budget.

## 2. Boot (`e2e/boot.spec.ts`, mock dev build)

Numbers come from the in-page `performance.mark` entries (`boot:start`, `boot:shell`,
`boot:ready`), not from a test-side timer. Local run 2026-12-20 (not re-measured in the 2026-12-21
closeout): Chromium headless at 1440×900 against `npm run dev:mock`, three warm runs plus one
reduced-motion run via a throwaway script.

| Path | Measured | Contract |
|---|---|---|
| Warm start | ready − start 189–199 ms (3 runs); marks: start 221–233 ms after navigation, shell +99–103 ms | readiness-driven; `e2e/boot.spec.ts` holds the gate while a readiness route is delayed and asserts Escape does not skip it |
| Reduced motion | ready − start 194 ms; overlay removed with no 150 ms fade | same readiness gate; fade skipped |

The fixed floors/intro were removed with the single-gate boot (`8a47810`); there is no separate
first-run intro. These are Vite dev-server + mock-backend numbers; packaged WebView2 numbers
belong to the release smoke step below.

## 3. Chat

| Metric | Value | Method |
|---|---|---|
| Stream commits | 427 deltas → 104 stream commits over 113 frames (max 2/frame) | `e2e/chat-perf.spec.ts` (`__slateStore` probe, one worker, 2026-12-21) |
| 500-turn scroll | 121 frames in 2005 ms, 0 frames over 50 ms | same spec, `content-visibility` on older turns (2026-12-21 run; 2026-12-20: 122 frames in 2009 ms) |
| Store selectors | 100 `useAppStore(` references, 25 `useShallow` references in `src/` (94 / 23 in `src/**/*.tsx`) | `git grep`, 2026-12-21; P7-A1 audit found 0 fresh-object selectors without shallow |

A React Profiler capture of a packaged build is still the missing proof for "no transcript
re-render"; the frame counters above bound the visible cost.

## 4. File tree with 2,000 files (`e2e/tree-perf.spec.ts`)

`localStorage['slate.mock.tree'] = 2000` makes the mock return a 2,000-entry root. An empty folder
is not a stress case; this one is.

| Metric | Before windowing | 2026-12-21 run |
|---|---|---|
| Row elements mounted | 2,000 | 47 (window + overscan; gate < 80) |
| Main-thread tasks on open | 93 ms and 251 ms | none over 50 ms (long tasks `[]`) |
| Frame p95 during 20 scroll steps | — | 22 ms (gate < 50 ms; 2026-12-20 run: 19 ms) |
| Longest task / open action (CDP trace) | not measured | not re-run at closeout; P7 baseline: 6.76 ms longest scroll task, 14.6 ms open task against `build:mock` |

Method: the spec seeds the folder, mounts the pane, observes `longtask` entries and scrolls 20
steps of 400 px, then asserts the mounted window size, `aria-setsize`, `aria-posinset` and a
keyboard `End` jump to the real last row. The CDP trace rows come from the earlier P7 local
`Tracing.start` run (`devtools.timeline`, longest `RunTask`) on `npm run build:mock` + `vite
preview`; they are reproducible but not a CI gate.

`read_directory` still returns one whole folder per call (depth 1), so this is renderer-side
windowing, not backend paging. A `limit/offset` command would remove the last big payload; it is
listed in `docs/UI-CONTRACT.md` §5 and would change `src-tauri`.

## 5. Not measured yet

These need the installed 0.3.0 build and a real model, so they belong to the release smoke step:

- Cold start to first paint (installed app, WebView2).
- First-token latency, local model (`slate-chat`) and Groq free model.
- Idle RSS after one conversation.
- React Profiler capture of a streaming reply in a packaged build.

Record them here once measured; do not copy numbers from a different build.

## 6. Gate snapshot (post-stabilization closeout, 2026-12-21)

| Gate | Result | Method |
|---|---|---|
| Typecheck | pass | `npm run typecheck` |
| Unit tests | 49 files / 366 passed | `npm test -- --run` |
| E2E chromium | 116 passed, 13 skipped (gallery gated on `SLATE_GALLERY=1`); 129 total incl. 4 perf (4 perf + 112 chromium passed) | `npx playwright test --project=chromium` |
| Spacing harness | 62/62 checks | `node scripts/measure-spacing.mjs` |
| Token lint | ok (57 CSS files, 12 themes) | `npm run check:tokens` |
| Icon gate | ok (137 static + 117 animated/pixel = 254) | `npm run check:icons` |
| Build + size | pass; entry JS gzip 235.1 KB / 240 KB (4.9 KB headroom) | `npm run build && npm run check:size` |
| 12-theme sweep | 12/12 normal + 12/12 reduced-motion themes pass (boot/switch via View › Theme, canvas monogram dominant pixel == theme `--ink-rgb`, shell surface/text tokens resolve, reduced-motion static wordmark + sr-only heading, 0 console/page errors) | throwaway Chromium script `test-results/temp/theme-sweep.mjs`, artifacts in `test-results/theme-pass/theme-sweep.json` + screenshots (git-ignored) |
| WebKit | not run locally (binary absent; not claimed); CI job present but non-blocking | `playwright install --list` (only Chromium/ffmpeg/winldd installed here); `.github/workflows/ci.yml` has a non-blocking `webkit` job (`continue-on-error: true`) running shell/panels/overlays/motion/reduced-motion/composer/no-overflow/chat specs with `--project=webkit --no-deps`; make it blocking once verified green in CI |

## 7. v0.4.1 closeout (2026-12-24)

Measured on the owner's machine during the installed-build smoke: Windows 11 Pro 10.0.26200, NVIDIA GeForce GTX 1060 6 GB (driver 32.0.15.8278), WebView2 159.0.4402.78, Ollama 0.40.22, local models `slate-chat`, `slate-router`, `slate-tool`, `slate-vision`, display scale 100%.

### Bundle / gates (v0.4.1)

| Gate | Result | Method |
|---|---|---|
| Entry JS gzip | **239.8 KB** (0.2 KB under the 240 KB gate) | `npm run build && npm run check:size` |
| Typecheck | pass | `npm run typecheck` |
| Unit tests | 63 files / 482 passed | `npm test -- --run` |
| E2E chromium | 116 passed + 13 gallery-skipped (129 total incl. 4 perf); a11y WCAG A/AA 3/3 | `npm run test:e2e -- --project=chromium`; `npx playwright test e2e/a11y.spec.ts --project=chromium --no-deps` |
| Tokens / icons | ok (59 CSS files, 12 themes; 137 static + 117 animated/pixel) | `npm run check:tokens`, `npm run check:icons` |
| Rust app | fmt, clippy `-D warnings`, all cargo test suites, bindings check (64 commands / 80 allowlisted) | `cargo fmt --check`, `cargo clippy --all-targets --locked -- -D warnings`, `cargo test --locked`, `npm run test:bindings` |
| Installer | fmt, clippy `-D warnings`, 25 tests | `cargo fmt/clippy/test --manifest-path installer/Cargo.toml` |

### Installed build measurements (historical v0.4.1)

_Note: the v0.4.1 smoke used the retired whisper.cpp/Piper voice placeholder; v0.5.0 replaces it with Parakeet/Chatterbox ONNX (see section 8 and docs/RELEASE-PLAN.md)._

| Metric | Value | Method |
|---|---|---|
| Installed app binary | `slate.exe` 16,992,256 bytes; installer `SlateSetup.exe` 16.6 MB | `installer:build` output and `%LOCALAPPDATA%\Programs\Slate` |
| Cold model load + first chat completion | first real `slate-chat` reply completed in ~35 s including Ollama model load; model loaded `3.9 GB, 100% GPU, ctx 32768` | installed app, real Ollama, `ollama ps` |
| Warm agent turn (router + tool + answer) | `list_directory` turn: 1,293 prompt tokens, 24 generated tokens, 5.7 s total, 37.6 tok/s in Session pane | installed app Session pane after tool result (second reply) |
| GPU/VRAM telemetry | `Fully on GPU · 3.9 GB model in VRAM`; device `768 MB / 5.9 GB`; adapter `NVIDIA GeForce GTX 1060 6GB · nvidia`; probe `dxgi`; shared 16.0 GB | installed app Session pane with `slate-chat` loaded |
| Main process working set | ~42 MB right after launch; idle UI | `Get-Process slate` (does not include WebView2 child processes) |
| Installer UI | 720x542 card, WebView2/Ollama detected, native Select Folder dialog, inline failure text while Slate was running, Done closes; fresh install + update over existing + uninstall UI + silent install/uninstall all passed | manual smoke on owner's machine, 2026-12-24 |

Still not measured / not verified in this pass: total idle memory across WebView2 children, cold start to first paint with a formal timer, packaged React Profiler capture, AMD/Intel GPU probes, live voice audio (historical v0.4.1 note: whisper.cpp/Piper binaries and models were absent; superseded by the v0.5.0 ONNX voice checks in section 8), live cloud-provider turn and 200% zoom/screen-reader passes. Treat those as open, not as passing.
### v0.5.0 ONNX voice spike and runtime notes (2026-12-24)

Measured on the owner's machine: Windows 11 Pro 10.0.26200, NVIDIA GTX 1060 6 GB (driver 32.0.15.8278), ONNX Runtime 1.31 static link + DirectML EP (ort 2.0.0-rc.15), parakeet-rs 0.5.0, chatterbox-rs 0.2.0. Debug test build (unoptimized app crate, deps opt-level 1); these are spike numbers, not release gates. Release timings are recorded in the v0.5.0 release section below.

| Metric | Value | Method |
|---|---|---|
| Parakeet Ultra STT load | 8,456 ms cold debug | `SLATE_LIVE=1 cargo test --test voice_onnx_live -- --nocapture` |
| Parakeet Ultra STT (4.72 s clip) | 350 ms, RTF = 0.07; transcript matched the generated sentence | same live test (`encoder-model.fp16.onnx` + `decoder_joint-model.onnx` on DirectML) |
| Chatterbox Nano v2 TTS load | 26,912 ms cold debug (4 FP32 graphs, DirectML) | spike run |
| Chatterbox Nano v2 default-voice conditioning | 1,992 ms once per load | spike run |
| Chatterbox Nano v2 generation (4.6 s audio) | 8,471 ms, RTF = 1.84 (debug), peak 1.076 normalized before PCM; 12 KV heads / head_dim 64, 24 kHz mono | spike run; release timing recorded below |
| Round-trip through Slate wrappers | TTS generated 4.72 s audio; Parakeet transcribed it correctly on DirectML | `tests/voice_onnx_live.rs` |

Blockers resolved during the spike: `chatterbox-rs` needs the explicit Nano shape (`num_kv_heads: 12`, `head_dim: 64`, all-FP32 variants, KV cache on CPU); Nano ships no reference voice, so Slate embeds the MIT `default_voice.wav` (`src-tauri/assets/voice/`, SHA-256 `3ebc531c...e02f4e`); DirectML replaces the default CUDA 13 prebuilt (CUDA 13 has no Pascal kernels). DirectML.dll (18.5 MB) is copied beside `slate.exe` and embedded/installed by `SlateSetup.exe`.

Not yet measured/verified in the debug spike: packaged release STT/TTS timings, VRAM residency/lease with Ollama loaded simultaneously (sequential LLM-to-TTS lease is not yet implemented as a broker; TTS loads lazily on first reply and STT is held for the session), and real microphone capture/dictation smoke (recorded in docs/RELEASE-PLAN.md after the manual run).

## 9. v0.5.0 release measurements (2026-12-24)

Owner machine: Windows 11 Pro 10.0.26200, NVIDIA GTX 1060 6 GB (driver 32.0.15.8278), Ollama 0.40.22, modelRoot = `E:\Local Models\models`. Release test binary (`cargo test --release --test voice_onnx_live`, DirectML EP, ORT 1.31 static link):

| Metric | Value | Notes |
|---|---|---|
| Catalog scan (real modelRoot) | ids `stt-parakeet-ultra`, `tts-chatterbox-nano-v2`, both `ready`, no errors | read-only scan, verify=false |
| Parakeet Ultra STT (4.72 s clip, warm graphs) | 314-723 ms across runs, RTF 0.07-0.15; transcript matched generated sentence | DirectML, FP16 encoder + fused decoder_joint |
| Chatterbox Nano v2 TTS cold first chunk (includes 4-graph load + default-voice conditioning) | 10.5-18.3 s; total 16.0-24.0 s for 4.72 s audio, RTF 3.4-5.1 | graph load dominates on E: disk |
| Chatterbox Nano v2 TTS warm first chunk / total | 3.58 s first chunk / 3.58 s total for 2.80 s audio, RTF 1.28 | two-sentence reply measured via `speak` callback; **misses the plan targets (first chunk <= 700 ms, RTF <= 1.0)** |
| Packaged app | `slate.exe` 44,518,912 bytes + `DirectML.dll` 18,527,776 bytes; launch working set ~44 MB; log shows Ollama daemon adopted | installed via local `SlateSetup.exe --silent` (source 245993c; final tag 14afe95 differs only by a test/cfg line) |
| Installer | official release asset `SlateSetup.exe` 63,343,616 bytes, SHA-256 `604d0321143e2ccef599dc4cad8aad16a178fb726d65849a38359652bfd160b0`; local build 63,484,416 bytes silently installed, upgraded, uninstalled (removed slate.exe + DirectML.dll + folder, kept user data), reinstalled and launched exit 0 | `SlateSetup.log`, GitHub release metadata |
| Frontend gates | typecheck; 63 files / 487 unit tests; entry JS gzip 239.7 KB / 240 KB; tokens/icons ok; chromium e2e 116 passed + 13 gallery-skipped | CI also passed a11y + webkit e2e |
| Rust/installer gates | fmt, clippy -D warnings, cargo test --locked (185 lib + integration suites), installer 26 tests | debug target cleaned afterward for disk space |

Voice functional round-trip is green, but the warm TTS first-chunk/RTF targets are not met on the GTX 1060 with FP32 DirectML and non-streaming graph decoding; sentence-level chunking already shortens each request. Real microphone capture/dictation and interactive approval clicks in the packaged window were not automated (backend live round-trip, unit tests and installer/launch smoke passed).

## 10. v0.5.2 startup, memory and workspace (2026-12-26)

### What changed

- **Startup:** the main window is created hidden with the saved theme page colour and shown on the
  renderer `painted`/`ready` heartbeat (2.5 s Rust fallback); the boot gate now waits only for
  workspace/settings hydration (0.6) + mounted shell (0.4), with overlay chunks and panel data
  prefetched after boot on idle and panel chunks loaded on demand. `--safe-mode` disables WebView2 GPU compositing; Settings → About
  queues a one-shot `EBWebView` cache reset; unfinished launches queue a recovery notice.
- **VRAM/fit context:** `autoFitContext` (default on) caps effective context below the ceiling from
  the `/api/show` fit profile refreshed against free VRAM (20% headroom + 256 MiB overhead, minimum
  2,048 tokens, 1 KiB rounding); manual ceiling remains when off. **Free GPU memory** unloads
  running Ollama models and idle voice engines.
- **Residency/RAM:** cached voice engines are evicted when the last voice session ends and before a
  chat turn (except `memoryProfile = keep`); conversation bodies are LRU-bound to 2 / 4 / 8
  (`low` / `balanced` / `keep`) with active/streaming bodies protected, and only the active tab's
  conversation body loads at startup.
- **Home workspace:** `%USERPROFILE%` can be opened as a workspace; `HOME_SKIP` + `.slateignore`
  exclusions and sandbox denies protect AppData/private/cache folders while Slate's own config/data
  directories remain rejected as roots.

### Resource measurement method (run on the installed build)

Use `scripts/measure-resources.ps1` from PowerShell 5.1 or 7 against the installed `slate.exe`:

```powershell
# One row per scenario; append each run to the same CSV.
.\scripts\measure-resources.ps1 -Label cold-idle       -Samples 30 -IntervalSeconds 2 -OutputCsv test-results/resources.csv
.\scripts\measure-resources.ps1 -Label workspace-open  -Samples 30 -IntervalSeconds 2 -OutputCsv test-results/resources.csv
.\scripts\measure-resources.ps1 -Label model-loaded-idle -Samples 30 -IntervalSeconds 2 -OutputCsv test-results/resources.csv
.\scripts\measure-resources.ps1 -Label after-chat-turn -Samples 30 -IntervalSeconds 2 -OutputCsv test-results/resources.csv
.\scripts\measure-resources.ps1 -Label during-voice   -Samples 30 -IntervalSeconds 2 -OutputCsv test-results/resources.csv
.\scripts\measure-resources.ps1 -Label after-voice    -Samples 30 -IntervalSeconds 2 -OutputCsv test-results/resources.csv
.\scripts\measure-resources.ps1 -Label idle-5m        -Samples 30 -IntervalSeconds 2 -OutputCsv test-results/resources.csv
.\scripts\measure-resources.ps1 -Label idle-30m       -Samples 30 -IntervalSeconds 2 -OutputCsv test-results/resources.csv
```

The script reports Slate main-process working set/private bytes, summed WebView2 children (count +
working set/private), summed Ollama processes, and GPU dedicated VRAM used/total (via `nvidia-smi`
when present, else the `GPU Adapter Memory` performance counter). It is read-only and writes only
the optional CSV under the repo's ignored `test-results/`.

Record the median of each scenario in the table below after running on the installed build. **No
v0.5.2 packaged resource numbers have been measured yet; do not fill this table from estimates or
from the mock dev server.**

| Scenario | Slate RSS | WebView2 RSS (children) | Ollama RSS | VRAM used / total | Notes |
|---|---:|---:|---:|---:|---|
| cold-idle (app just launched) | pending | pending | pending | pending | include 30 samples after first paint |
| workspace-open (small project) | pending | pending | pending | pending | before any model load |
| model-loaded-idle | pending | pending | pending | pending | `slate-chat` loaded, no active turn |
| after-chat-turn (idle 1 min) | pending | pending | pending | pending | confirms idle keep-alive behavior |
| during-voice | pending | pending | pending | pending | STT/TTS session active |
| after-voice | pending | pending | pending | pending | engines should be evicted in `balanced`/`low` |
| idle-5m / idle-30m | pending | pending | pending | pending | check no growth over time |

### v0.5.2 local gate snapshot

Run on 2026-12-26 on the implementation machine (Windows, mock dev server for browser tests):

| Gate | Result | Method |
|---|---|---|
| Typecheck | pass | `npm run typecheck` |
| Unit tests | 72 files / 545 passed | `npm test -- --run` |
| Build + size | pass; entry JS gzip **236.7 KB** / 240 KB (3.3 KB headroom) | `npm run build && npm run check:size` |
| Token lint | ok (61 CSS files, 12 themes) | `npm run check:tokens` |
| Icon gate | ok (137 static + 117 animated/pixel) | `npm run check:icons` |
| Secret scan | ok (tracked + untracked text files) | `npm run check:secrets` |
| Bindings | regenerated; 84 commands exported / 84 allowlisted, check clean | `node scripts/check-bindings.mjs` |
| Rust | fmt check pass, clippy `-D warnings` pass, all tests pass (223 lib: 222 passed + 1 ignored, plus integration suites) | `cargo fmt --check`, `cargo clippy --all-targets --locked -- -D warnings`, `cargo test --locked` |
| Browser e2e (changed specs) | 22 passed (boot, panels, chat, overlays; Chromium via local Helium, `--no-deps`) | `npx playwright test e2e/boot.spec.ts e2e/panels.spec.ts e2e/chat.spec.ts e2e/overlays.spec.ts --project=chromium --no-deps` |
| Browser e2e (full chromium) | 114 passed, 13 gallery skipped (127 total) | `npx playwright test --project=chromium --no-deps` (local Helium executable; gallery gated on `SLATE_GALLERY=1`) |

Packaged WebView2 cold-start/first-paint, the installed-build resource matrix above and the large
home-folder workspace smoke remain manual acceptance steps and are not claimed as measured.

## 11. v0.5.3 UI polish, launch model warm-up and loading (2026-12-27)

### What changed

- **Boot gate:** seven weighted steps (`fonts` 0.08, `icons` 0.04, `bootstrap` 0.13, `chunks` 0.25,
  `shell` 0.15, `prefetch` 0.15, `models` 0.20). The loading screen now awaits fonts, icons,
  bootstrap/settings hydration, all preloaded chunks, the mounted shell, panel data (changes, git
  status, checkpoints, root directory), and local model warm-up before clearing. The pre-module
  15 s watchdog is extended to 6 min only while the bounded 5 min model warm-up is pending and
  returns to 60 s after it settles.
- **Model warm-up:** `warm_models` is single-flight (cached in `AppState`), awaits
  `OllamaDaemon::ensure_running` only for loopback endpoints, lists local models
  (`remote_host`/cloud names skipped), loads each through `/api/generate {prompt:"",stream:false}`
  with typed `keep_alive` (numeric JSON values for `-1`/seconds, strings for durations; helpers
  unload with `0`, default model last with the configured keep-alive), then warms local Parakeet
  STT (and Chatterbox TTS only when `autoSpeak` is on) when a model folder exists. The whole run
  has a 5-minute deadline; per-model failures are logged and never fail boot; model
  list/capabilities, cloud keys and telemetry load before the overlay clears.
- **No skeletons:** skeleton primitive/tokens removed; views render real content or empty/error
  states after launch preloading.
- **Bundle:** entry JS gzip **238.4 KB** / 240 KB (1.6 KB headroom), unchanged by the loading
  changes apart from the small boot/warm-up code.

### v0.5.3 local gate snapshot

Run on 2026-12-27 on the implementation machine (Windows, mock dev server for browser tests):

| Gate | Result | Method |
|---|---|---|
| Typecheck | pass | `npm run typecheck` |
| Unit tests | 75 files / 559 passed | `npm test -- --run` |
| Build + size | pass; entry JS gzip **238.4 KB** / 240 KB (1.6 KB headroom) | `npm run build && npm run check:size` |
| Token lint | ok (63 CSS files, 12 themes) | `npm run check:tokens` |
| Icon gate | ok (137 static + 117 animated/pixel) | `npm run check:icons` |
| Secret scan | ok (tracked + untracked text files) | `npm run check:secrets` |
| Bindings | regenerated; 85 commands exported / 85 allowlisted | `cargo test --test bindings` |
| Rust | fmt check pass; clippy `-D warnings` pass (src-tauri + installer); full `cargo test --locked` pass (228 lib passed + 1 ignored, all integration suites incl. 2 new `boot_warmup` + 13 `ollama_meta`); installer tests 37 passed | `cargo fmt --check`, `cargo clippy --all-targets --locked -- -D warnings`, `cargo test --locked`, `cargo test --manifest-path installer/Cargo.toml` |
| Browser e2e (full chromium) | 115 passed, 13 skipped (128 total) | `npx playwright test --project=chromium --no-deps` (local Helium executable) |

Packaged WebView2 boot timing with real model warm-up and the installed-build resource matrix
remain manual acceptance steps and are not claimed as measured.

## 12. v0.5.4 unified local model, composer voice panel and UI overhaul (2026-12-28)

### Runtime / VRAM (owner machine, GTX 1060 6 GB, NVIDIA driver 32.0.15.8278, Ollama 0.40.22)

`slate-unified` was built on 2026-12-28 from Qwen3.5-4B Uncensored Aggressive Q4_K_M (2,707,513,697 B)
+ HauhauCS BF16 mmproj (675,568,768 B, SHA-256 verified `a1e32e86...a0f22`) with two `FROM`
lines and `RENDERER`/`PARSER qwen3.5`. `ollama show` reported `Projector` (clip, 333.51M) and
`completion`, `vision`, `tools`, `thinking` (levels `false, true`; default `true`). Runtime smoke
on `http://localhost:11434/api/chat`:

| Check | Result |
|---|---|
| Text, `think:false` | 2.8 s, `message.content = "OK"`, no `thinking` field |
| Thinking, `think:true` | 3.6 s, `message.thinking` present (779 chars), final `message.content = "yes"` |
| Vision | Generated red-circle + blue-square PNG described correctly in 1.2 s |
| Tool call | Native `tool_calls` `get_weather({"city":"Paris"})`; follow-up with tool result returned final text |
| Router (`slate-router`) | JSON-constrained route returned (`{"route": ..., "thinking": false}`) |
| Aliases | `slate-chat`, `slate-tool`, `slate-vision`, `slate-unified` share ID `ae82217b43d9`; back-to-back calls reused one loaded runner (`ollama ps` unchanged, no reload) |
| Disk | Ollama blobs 7,135,240,180 → 3,629,683,237 B (reclaimed 3,505,556,943 B ≈ 3.51 GB / 3.27 GiB); raw GGUFs kept |

VRAM with the real local voice stack warmed through `VoiceService::warm` (STT + TTS, `autoSpeak: true`):

| Context | `ollama ps` | nvidia-smi (used / total / free) |
|---|---|---|
| 4096 | `slate-unified` 3.2 GB, `100% GPU`, context 4096 | 5952 / 6144 / 80 MiB |
| 8192 | `slate-unified` 3.4 GB, `100% GPU`, context 8192 | 5880 / 6144 / 152 MiB |

Neither context spilled, so the saved `contextLength` stays 8192 with `autoFitContext` on; headroom
on 6 GB is tight. Live voice round-trip (debug `voice_onnx_live`, 2026-12-28): catalog found both
models ready; Chatterbox TTS 39.5 s cold / 4.29 s warm for 2.80 s audio (debug); Parakeet STT
793 ms (RTF 0.17) transcribed the generated sentence exactly.

### Visualizer motion probe (live browser against `dev:mock`, 2026-12-28)

| Setting | `data-motion` / `data-motion-pref` | `prefersReducedMotion()` | Visualizer path | 500 ms rAF callbacks | Canvas hashes |
|---|---|---|---|---|---|
| System, listening | `full` / `system` | false | full animation | 64 | changed |
| System, speaking | `full` / `system` | false | full animation | 60 | changed |
| Full, speaking | `full` / `full` | false | full animation | 31 | changed |
| Reduced, speaking | `reduce` / `reduce` | true | slow pulse (1.4–1.6 s period; ~15 fps draws) | loop continues, throttled | changed |
| System + OS `prefers-reduced-motion`, speaking | `reduce` / `system` | true | full animation (only explicit Reduced pulses) | 30 | changed |

Wave, pillars and orb styles all changed canvas hashes over 4×250 ms samples under System and
explicit Reduced; the old frozen `drawStaticFrame` path is removed. Per the locked 2026-12-28
decision, the visualizer animates under System/Full even when the OS `prefers-reduced-motion`
query is on; only explicit **Reduced** uses the pulse (the rest of the UI still resolves System +
OS reduce to `data-motion="reduce"`). This is a deliberate deviation from DESIGN.md's general
visualizer motion rule, limited to this canvas.

### v0.5.4 local gate snapshot

Recorded after the version bump in `docs/RELEASE-PLAN.md`: typecheck, 76 files / 570 unit tests
(plus new VoicePanel/voice visualizer tests), entry JS gzip **239.0 KB** / 240 KB, tokens (63 CSS
files, 12 themes), icons (137 static + 117 animated), secrets, build, full Chromium e2e (115
passed, 13 gallery skipped), cargo fmt/clippy/tests + installer tests. Screenshot audit captures
(before 12 + after 46, 1440×900 dark + light/nord spot checks) are kept under the git-ignored
`artifacts/ui-audit/2026-12-28/` (~3.85 MB).

## 13. v0.6.0 audit: voice ownership, local voice performance and compaction (2027-01-01)

Measured on the owner's machine: Windows 11 Pro 10.0.26200, NVIDIA GeForce GTX 1060 6 GB
(driver 32.0.15.8278), Ollama 0.40.22, modelRoot `E:\Local Models\models` (models
`stt-parakeet-ultra`, `tts-chatterbox-nano-v2`). Voice numbers are from the **debug** live test
(`SLATE_LIVE=1 cargo test --manifest-path src-tauri/Cargo.toml --locked --test voice_onnx_live --
--nocapture`, DirectML, ORT 1.31, `chatterbox-rs` 0.2.0 with the DirectML KV-cache patch), not a
packaged release build and not a hardware-audio smoke. They vary run to run because graph loading
and Ollama/voice residency share the same 6 GB GPU.

### Local voice before/after (debug, DirectML)

| Metric | Baseline (before v0.6.0 changes) | Current (runs after changes) |
|---|---|---|
| TTS cold: first chunk | 37,453 ms | 12,230–17,401 ms |
| TTS cold: total | 43,667 ms (RTF 9.25) | 19,016–23,833 ms (RTF 3.93–4.92) |
| TTS warm total (2.80 s utterance) | 4,021 ms (RTF 1.44) | 3,977–4,553 ms (RTF 1.38–1.63) |
| Realistic reply (~9.64 s audio) | not separately captured | first chunk 4,150–5,001 ms, total 13,386–14,707 ms (RTF 1.39–1.53) |
| TTS cancellation response | not separately captured | 1,377–1,443 ms (`StreamAborted`) |
| Parakeet Ultra STT (4.72–4.84 s clip) | 703 ms (RTF 0.15) | 329–724 ms (RTF 0.07–0.15), transcript matched the generated sentence |
| TTS chunks | sentence-level | clause-sized: long reply `[6, 42, 7, 46, 21, 6, 44, 48, 17]`; realistic reply `[51, 33, 31, 41]` chars |

What changed: clause-sized TTS splitting (target ~48 chars) shortens the first synthesis job and
makes cancel land sooner; the vendored `chatterbox-rs` patch exposes `KvCacheDevice::Dml` so the
language-model KV cache stays on DirectML instead of bouncing across PCIe. Warm throughput still
misses the v0.5.0 targets (first chunk <= 700 ms, RTF <= 1.0) and cold start is dominated by loading
the four FP32 graphs from E:. There is no before/after claim for release-build (optimized) voice
timings in this pass.

### Ollama / VRAM smoke (debug live test, `SLATE_MEASURE_LLM=1`)

Short single-prompt `slate-unified` turns (`num_ctx: 8192`, `think: false`) were measured to record
co-residency, not as a token-throughput benchmark. Two runs showed 14.1–37.4 tok/s and
0.9–24.5 s per short prompt depending on whether the model was still loading; nvidia-smi reported
5,818–5,986 MiB used of 6,144 MiB with the voice stack also resident and 3,664–3,671 MiB after
`VoiceEngineProvider::evict` (model alone). No pre-change Ollama baseline was captured, so no
LLM speedup is claimed. The shared `llm_gate` permit serializes LLM turns and TTS synthesis so they
do not fight for VRAM/GPU at once; STT stays outside the gate for barge-in.

### Frontend bundle and gates (v0.6.0)

| Check | Result |
|---|---|
| Entry JS gzip | **239.6 KB** / 240 KB (`npm run build && npm run check:size`; compaction orchestration, setup notice, workspace strip, activity tray, chat header and compaction banner lazy-loaded/preloaded) |
| Unit tests | 79 files / 592 tests (`npm test -- --run`) |
| Tokens / icons / secrets | tokens ok (63 CSS files, 12 themes); icons ok (137 static + 117 animated/pixel); secret scan ok |
| Rust | `cargo fmt --check`, `cargo clippy --all-targets --locked -- -D warnings`, `cargo test --locked` (lib 249 passed + 1 ignored, all integration suites incl. new mock-Ollama compaction tests) |
| Installer | `cargo test --manifest-path installer/Cargo.toml --locked` 37 passed |
| Live voice | debug DirectML round-trip passed (see table above) |

### Not measured / not verified in v0.6.0

- Real microphone capture, audible speaker playback, device switching and hands-free barge-in with a
  physical audio device (the live test covers ONNX graph round-trip, cancellation and timing only).
- Packaged `slate.exe`/installer interactive smoke, packaged WebView2 timing/memory, updater/restore
  restart smoke.
- Chromium Playwright e2e in this environment (Chromium is not installed in the local Playwright
  browser cache; the headless browser suites from v0.5.4 were not rerun).
- Cloud-model compaction (intentionally refused) and compaction quality/faithfulness across long
  real conversations (only mock-Ollama request/response and persistence/unit tests are automated).
- Release-build (optimized) voice timings and any AMD/Intel GPU behavior.
