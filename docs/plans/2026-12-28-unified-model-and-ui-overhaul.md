# 2026-12-28 — Unified local model + Slate UI overhaul

Status: **complete (2026-12-28)** — Track A, Track B and Track C executed end to end on the
owner's machine (unified `slate-unified` runtime + UI overhaul + audit/commit/push/release gates;
see `docs/RELEASE-PLAN.md` v0.5.4 for release publication records).
Repo: `C:\Users\Ibra\Documents\Visual Studio\Slate` (v0.5.3, branch `main`).
Related docs: `docs/LOCAL_MODELS.md`, `docs/ROADMAP.md` (D-4), `DESIGN.md`, `AGENTS.md`.

This document has three tracks that ship together:

- **Track A — Local runtime consolidation:** one multimodal `Qwen3.5-4B` (`slate-unified`) for chat, tool calling, vision and coding, with `slate-router` kept on the 230M LFM gatekeeper.
- **Track B — UI overhaul:** compose voice mode into the composer, embed the model manager in Settings → Models, quieter headers, a new Latest bar, a smaller title-bar mark, and removal of duplicated voice settings.
- **Track C — audit, commit, push and release the next beta:** independent review/audit of the full diff, version + changelog + release notes, commit and push `main`, tag `v0.5.4`, let the Release workflow publish the beta pre-release, then verify the published release.

Do **not** delete raw GGUFs. Do **not** skip verification gates.

---

## 0. Verified facts (do not re-derive)

| Fact | Value |
|---|---|
| Ollama | v0.40.22, daemon running, `OLLAMA_MODELS=E:\Local Models\models\ollama` (user env var) |
| Raw models root | `E:\Local Models\models` |
| Unified weights | `E:\Local Models\models\llm\chat-Qwen3.5-4B-Uncensored-Aggressive-Q4_K_M.gguf` (2,707,513,696 B) |
| New mmproj | `mmproj-Qwen3.5-4B-Uncensored-HauhauCS-Aggressive-BF16.gguf`, expected 675,568,768 B (~676 MB), HF repo `HauhauCS/Qwen3.5-4B-Uncensored-HauhauCS-Aggressive` |
| Existing tags | `slate-chat` (2.7 GB, caps completion/tools/thinking, RENDERER/PARSER `qwen3.5`), `slate-router` (246 MB LFM2.5-230M), `slate-tool` (731 MB LFM2.5-1.2B), `slate-vision` (Qwen2.5-VL-3B + projector layer, built from two `FROM` lines) |
| Blobs vs raw | Separate copies (not hardlinks) |
| GPU | NVIDIA GTX 1060 6 GB, driver 32.0.15.8278; `slate-chat` at 4096 ctx = 3.0 GB, 100% GPU |
| Disk | E: ~675 GB free |
| Saved Slate settings | `%APPDATA%\dev.slate.workspace\settings.json`: `defaultModel: "slate-chat:latest"`, `contextLength: 8192`, `autoFitContext: true`, `thinkingSetting: "off"`, `modelRoot: ""`, `modelRoles.mode: "auto"` (all slots null), `appearance.reduceMotion: "system"`, `theme: "nord"`, `density: "compact"` |
| Windows animations | ClientAreaAnimation enabled, MinAnimate=1 (so the static visualizer cause is not yet proven) |
| Git | `main` clean at `d9219cc` |

### Key corrections to the original consolidation suggestion

- `ADAPTER` is **not** a projector directive. Use **two `FROM` lines** (weights, then mmproj) — that is how `slate-vision` got its `application/vnd.ollama.image.projector` layer.
- Keep `RENDERER qwen3.5` and `PARSER qwen3.5` (existing `slate-chat` has them; `ollama show` confirms renderer/parser + tools/thinking). Drop only if Ollama rejects them, and flag it.
- Keep known-good sampling (`temperature 0.7`, `top_p 0.8`, `top_k 20`), **not** the untested 0.6/0.95/1.5 card values. `presence_penalty` is not a documented Modelfile parameter.
- Slate sends `options.num_ctx` per request (8192, auto-fit) and the router clamps to 2048–4096, so Modelfile `num_ctx` only affects CLI runs.

---

## 1. Locked decisions

### Track A — model
1. **Router:** keep `slate-router` on `router-LFM2.5-230M-Q8_0.gguf` (235 MB). Do not fold routing into the 4B.
2. **Alias strategy (hybrid):** build `slate-unified`; Slate's role defaults resolve chat/tool/vision directly to `slate-unified`; keep `slate-chat`, `slate-tool`, `slate-vision` as zero-copy `ollama cp` compatibility aliases for one release.
3. **Thinking:** saved setting `thinkingSetting: "default"` — existing code sends `think:false` for chat/vision/internal router turns and lets Tool/CodeEdit routes think when the router flag says so. No forced-think code change.
4. **Scope:** runtime + repo alignment (Modelfiles, importer, preflight, docs, tests, settings).
5. **Raw files:** keep **all** raw GGUFs (router, tool, vision, old Qwen2.5-VL mmproj). Only superseded Ollama blobs may become unreferenced.

### Track B — UI
1. **Voice surface:** the **composer becomes the voice panel** (replaces `PromptCapsule` while voice is active), same width/position, no floating top-right overlay, no scrim. `Type instead` toggles back to the text composer without ending the session and **mutes the mic**; returning to voice **unmutes/resumes listening** if live. Minimize (`—`) collapses to the title-bar `VoicePill`.
2. **Off-chat:** while in Settings/Models the session keeps running but only `VoicePill` is shown; clicking it switches to Chat and reopens the composer voice panel.
3. **Voice controls = transport only:** one status line, visualizer, transcript only when text exists, approval/notice/error panel with one action, primary Listen/Mute/Interrupt, End, minimize, small `Esc · M · Space` hints. **Remove** Audio settings popover (mic gain, input meter, speak replies), Style cycle, transport label, duplicated status badge, caption sentence, and the three duplicate settings links.
4. **One setting one place:** Settings → Voice owns mic gain, auto-speak, push-to-talk, visualizer style, devices, VAD, STT/TTS engines/models. Remove anything from the panel that also lives there.
5. **Visualizer motion:** debug live first. Under System/Full it must animate during listening/speaking. Under explicit `Reduced` replace the frozen frame with a slow, low-amplitude, state-driven breathing pulse (never look glitched/static).
6. **Model manager:** embed the full manager inside **Settings → Models**; remove the standalone Models screen; rail + command palette Models entry deep-links to `Settings → Models`.
7. **Model ownership:** move **Default model** and **Model folder** from Settings → General into Settings → Models. Single "Default model" selector + a "Default" badge on the matching installed row; remove per-row "Set default" buttons. General keeps Ollama address, context, auto-fit, thinking, keep-alive, memory profile.
8. **Headers — quietest ladder 14 / 13 / 12:** page titles 14px semibold; card/section titles 13px semibold; sub-section labels/counts 12px medium muted; no uppercase. **Scope: Settings, embedded Models, panel section headers only** — Chat header title, voice panel heading and drawer titles keep their current hierarchy. 44px bar heights unchanged.
9. **Latest button:** slim, border-only, composer-width bar above the composer when scrolled away: arrow icon + "Jump to latest" + subtle dot/count when messages arrived while away; no shadow, no overlap.
10. **Top-left mark:** `BrandMark` box 30 → 26px, monogram 24×20 → 21×17.5, centered in the 44px rail; boot/About squircle unchanged.

---

## 2. Track A — runtime consolidation

### A1. Download + verify mmproj
- Query HF API for LFS metadata (`.../api/models/HauhauCS/Qwen3.5-4B-Uncensored-HauhauCS-Aggressive?blobs=true`) to obtain the expected SHA-256 (LFS oid) and size.
- Download `mmproj-Qwen3.5-4B-Uncensored-HauhauCS-Aggressive-BF16.gguf` to `E:\Local Models\models\llm\` via a `.part` file with resume (`curl.exe -L -C -`), then verify size and SHA-256 before renaming into place. Abort on mismatch.

### A2. Build `slate-unified`
Write `E:\Local Models\models\llm\Modelfile`:

```dockerfile
FROM E:/Local Models/models/llm/chat-Qwen3.5-4B-Uncensored-Aggressive-Q4_K_M.gguf
FROM E:/Local Models/models/llm/mmproj-Qwen3.5-4B-Uncensored-HauhauCS-Aggressive-BF16.gguf
RENDERER qwen3.5
PARSER qwen3.5
PARAMETER num_ctx 4096
PARAMETER temperature 0.7
PARAMETER top_p 0.8
PARAMETER top_k 20
```

Create (no env override needed; user-level `OLLAMA_MODELS` already points at the E: store):

```powershell
ollama create slate-unified -f "E:\Local Models\models\llm\Modelfile"
```

**Gate:** `ollama show slate-unified` must show the Projector and capabilities `completion`, `tools`, `thinking`, `vision`. If `RENDERER`/`PARSER` cause a failure, retry without them and flag that tool/thinking parsing may need attention. If `vision` is missing, stop — do not create aliases, do not touch settings.

### A3. Runtime smoke tests (before anything else changes)
Use `/api/chat` (or `curl.exe`) against `http://localhost:11434`:
- **Text/thinking off:** `think:false`, short prompt → response, no `thinking` field, fast.
- **Thinking on:** `think:true` → `thinking` present, then answer.
- **Vision:** tiny generated PNG → meaningful description (not an error).
- **Tool calling:** one simple tool schema → native `tool_calls` parsed, follow-up turn returns final text.
- **Router:** `slate-router` still returns a JSON-constrained route (existing path unchanged).
- **VRAM:** `ollama ps` after warm turns at `num_ctx` 4096 and 8192 (and with the voice stack warm if practical). Record size, `PROCESSOR`, context. If 8192 spills (or 4096 + projector + voice stack spills), pin Slate `contextLength` to 4096 (`autoFitContext` stays on) and record the measured result in `docs/LOCAL_MODELS.md` / `docs/PERF.md`. Do not pretend the requirement was met.

### A4. Compatibility aliases
- Replace `slate-chat`, `slate-tool`, `slate-vision` with copies of `slate-unified`: `ollama cp slate-unified slate-chat`, etc. (rm old tags first if `cp` refuses to overwrite).
- Confirm `ollama list` shows the same model ID for all four and that no extra blobs were added.
- Call two alias names back-to-back and watch `ollama ps` to record whether Ollama reuses the loaded runner (informational for the compatibility window; Slate itself will call `slate-unified`/`slate-router` only).
- Expected store: weights 2.71 GB + new projector 0.68 GB + router 0.25 GB ≈ **3.63 GB** (was 6.46 GB → ~2.83 GB reclaimed). Old LFM-1.2B tool blob, Qwen2.5-VL weights blob and old Qwen2.5-VL projector blob become unreferenced; verify they disappear from `ollama\blobs` or confirm no manifest references them before manual removal.

### A5. Slate saved settings
Back up `%APPDATA%\dev.slate.workspace\settings.json` first (Slate closed while editing):
- `defaultModel`: `slate-chat:latest` → `slate-unified`
- `thinkingSetting`: `off` → `default`
- `modelRoot`: `""` → `E:\Local Models\models`
- `modelRoles`: keep `mode: auto`; all slots stay null (code defaults now resolve to `slate-unified` / `slate-router`)

### A6. Repo alignment — Rust
- `src-tauri/src/services/ollama_meta.rs`: `DEFAULT_CHAT_MODEL = "slate-unified"`; adjust `is_default_chat` and any tests naming `slate-chat`.
- `src-tauri/src/services/model_roles.rs`: keep `DEFAULT_ROUTER_MODEL = "slate-router"`; set `DEFAULT_TOOL_MODEL` and `DEFAULT_VISION_MODEL` to `"slate-unified"`. Update resolver tests (`auto_prefers_aliases_and_capability_fallbacks`, `auto_alias_matches_tagged_models`, vision override tests) and add a test that one `slate-unified` model fills chat + tool + vision while router stays `slate-router`.
- `src-tauri/src/services/boot_warmup.rs`: with compatibility aliases installed, `warm_all` warms every installed local model and would reload `slate-chat`/`slate-tool`/`slate-vision`. Dedupe by digest (from `list_models`) or skip legacy aliases when `slate-unified` exists. Keep router warmed first with `keep_alive: "0"` and the default/chat model last. Add a test.
- Grep for other production `"slate-chat"`/`"slate-tool"`/`"slate-vision"` literals (e.g. `placement.rs`, `gpu.rs`, `telemetry.rs` are test fixtures; update only where they assert production defaults).

### A7. Repo alignment — Modelfiles, scripts, docs
- `modelfiles/`: add `slate-unified.Modelfile` (two `FROM`s with `@@GGUF@@` / `@@MMPROJ@@`, `RENDERER`/`PARSER qwen3.5`, params); keep `slate-router.Modelfile`; retire `slate-chat.Modelfile`, `slate-tool.Modelfile`, `slate-vision.Modelfile`.
- `scripts/import-local-models.ps1` and `.sh`: find `*Qwen3.5-4B*Q4_K_M*` (not mmproj) and `*mmproj*Qwen3.5-4B*BF16*`; create `slate-unified`; verify `ollama show` reports `vision` + `tools` + `thinking`; create compatibility aliases with `ollama cp`; import `slate-router`; remove Qwen2.5-VL / LFM-1.2B paths and old fallbacks (`qwen3.5:4b` fallback no longer needed; keep `-NoFallback` semantics). Update `-Only` values (`unified`, `router`) and the PowerShell/.sh parity.
- `scripts/preflight.ps1` and `.sh`: require `slate-unified`; keep `slate-router` optional; treat legacy aliases optional.
- Docs: `docs/LOCAL_MODELS.md` (ownership table, alias table, import steps, verified matrix, measured VRAM results, raw-files policy), `docs/SETUP.md`, `docs/PERF.md`, `docs/ROADMAP.md` (D-4 note: owner explicitly chose local unified model from own files + HF projector; no official Ollama model switch), release notes if appropriate.

### A8. Frontend references tied to model names
- `src/chat/modelRoles.ts`, `src/components/models/format.ts` (`slate-chat` → `llm` mapping), `src/dev/mockModels.ts` (add `slate-unified` with completion/vision/tools/thinking caps; keep `slate-router`), `src/components/settings/registry.ts` keywords, tests/e2e fixtures that assume `slate-chat`/`slate-tool`/`slate-vision` resolution.

---

## 3. Track B — UI overhaul

Read `DESIGN.md`, `src/design/tokens.css`, `themes.css`, `density.css`, `motion.css`, `scripts/check-tokens.mjs`, and the `slate-design` skill before any CSS/TSX change. Tokens only; no raw colours; `z-index` only `var(--z-*)`; `font-size` only `var(--fs-*)`; `!important` only in `motion.css`.

### B1. Settings → Models embeds the model manager
- Extract the body of `src/components/models/ModelsView.tsx` into an embeddable component (e.g. `ModelsPanel`, with an `embedded` variant that drops the standalone `<section className={s.view}>` page header: no back button, no big `Models` h1, no duplicated subtitle). Keep: GPU line, Ollama health, Refresh, error block, pull form + progress rows, Downloads, Installed list with Unload/Delete, local models + `ReverifyPanel`.
- Settings → Models (`Models()` in `SettingsView.tsx`) renders the panel inside the settings card body instead of the "Open model manager" button. Keep `Free GPU memory` in the same section (or fold into the panel's action row — one place only). Keep it lazy-loadable if bundle budget requires.
- Remove `viewStore` `'models'` main view + standalone screen branch in `ChatStage.tsx` and the `ModelsViewLazy` preload; rail `Models` button and command palette `openModels` switch to `setView('settings', 'models')` (Chat returns via the Settings back button). CommandPalette should deep-link, not open a duplicate screen.
- Move **Default model** (`#set-default-model`) and **Model folder** (`#set-model-root` + "Use default path") rows from `General()` into the Models section, ordered above the installed list/GPU info. Single selector; installed rows show a `Default` badge only; delete the per-row "Set default" button. Update `registry.ts` row metadata (ids stay searchable; labels/hints move to the modes section) and the settings search test expectations.
- Update copy: local-models hint references `slate-unified` / `slate-router` and `docs/LOCAL_MODELS.md`; folder hint lists `llm · router · stt · tts` (keep any folders still used).

### B2. Composer becomes the voice panel
- Create a `VoicePanel` (in `src/components/voice/`, or refactor `VoiceStage.tsx` into `VoicePanel` + keep tests) rendered by `PromptCapsule`/`SetupDock` in place of the text composer whenever voice mode is expanded and the user is on Chat. Remove the floating `.layer`/top-right `.surface` positioning and its `<m.div>` overlay behavior; it is an in-flow capsule like the composer (reuse composer width/radius/shadow tokens so the slot does not jump).
- Presence rule: voice panel shows only when `view === 'chat' && open && !minimized`. In Settings/Models or minimized → only `VoicePill` (existing title-bar pill). Clicking the pill when `view !== 'chat'` calls `setView('chat')` and clears `minimized`; `openSettings()` links from notices do not need to close the session — switch to Settings → Voice and leave the pill.
- Panel content (one status per element):
  - Top row: status dot + one label (`Ready` / `Listening` / `Thinking` / `Speaking` / `Paused` / `Connecting` / `Offline`), `Type instead` / `Use voice` toggle, minimize `—` (→ pill).
  - Visualizer (`VoiceVisualizer`) full width, shorter than the old stage (`clamp(96px, 16vh, 140px)` range; pick on-grid tokens).
  - Transcript paragraph only when `partial || lastTranscript || lastReply` (speaking shows `lastReply`); no empty `\u00a0` box.
  - Approval panel (minimize/pill? keep Review → focus card), notice/error panels with exactly one action each (Retry for error; error/notice do not both link to the same settings page).
  - Transport row: primary button (Listen/Mute/Interrupt or push-to-talk hold button), End. Small hints `Space interrupt · M mute · Esc end` (hidden when narrow).
- Remove: Audio settings popover + its meter/rAF, Style cycle button, `transport` label, `HEADINGS`/`caption` duplication (single status label + optional one-line hint only when it adds information, e.g. push-to-talk "Hold to talk"), `Output device settings` / `All voice settings` links. Microphone gain, auto-speak, push-to-talk, visualizer style, devices, VAD remain in Settings → Voice.
- `Type instead` behavior: while the text composer is shown, mute the mic (set `muted` true in the voice store and ensure runtime stops feeding VAD/transcripts); show a prominent `Use voice`/mic control to return, which unmutes and resumes listening if session live. Session stays open; pill reflects `Paused`.
- Keyboard: stage-scoped `M`/`Space` listeners must still work when focus is in the voice panel; when the text composer is active, typing must not trigger them (existing `isTypingTarget` guard covers inputs). Escape still ends voice via layer stack; keep `useLayer` semantics working inside the composer.
- Tests: `VoiceStage.test.tsx` / new `VoicePanel.test.tsx` for rendering in composer, Type instead mute/resume, pill off-chat behavior, no removed controls; `voiceRuntime`/`voiceStore` tests for mute-on-type.

### B3. Visualizer motion + reduced-motion pulse
- Debug the static visualizer live first: run the app and a real TTS reply. Instrument/observe `document.documentElement.dataset.motion`, `prefersReducedMotion()`, `useVoiceStore.playbackActive`, `hasSignal(voiceLevels.playback)`, rAF frame count and `state` passed to `VoiceVisualizer`. Reproduce expanded vs minimized, System / Full / Reduced, and speaking vs thinking.
- Expected fixes depending on finding:
  - If reduced-motion path is active under System: fix the preference resolution so System/Full always animate; only explicit `Reduced` freezes.
  - If playback levels/flags are stale: fix the runtime/store wiring so `talking` + signal reach the canvas each frame.
  - If the loop stalls on state/style changes or remounts: restart/continue rAF correctly and avoid cancelling on hidden→shown toggles.
- Under explicit `Reduced`: replace `drawStaticFrame` for the talking/listening/thinking states with a slow, low-amplitude, state-driven breathing pulse (time-based, e.g. 1.2–1.8 s period, small scale/opacity delta, no physics jitter), drawn on a low-frequency rAF or CSS-driven fallback; keep the frame static only if `matchMedia` reduced and the app setting explicitly Reduced. Add a unit test for the reduced-motion draw path.
- Keep `data-anim`/token easing rules from `slate-design/references/motion.md`.

### B4. Headers 14 / 13 / 12 (Settings / Models / panel sections only)
- Apply the quiet ladder in `SettingsView.module.css` (`.title`, `.cardTitle`, `.resultGroupTitle`, `.navLabel` where applicable), embedded `ModelsView.module.css` (`.title`, `.sub`, `.localTitle`, `.sectionHead`), and panel-section header classes in `ChatStage`/`Settings`-owned cards/inspector sections. Use existing tokens; add a token only if a missing tier is required (prefer `--fs-meta`/`--fs-sm`/`--fs-md` and weights, but verify exact computed sizes at default 14px: page title ≈14, card ≈13, sub-label ≈12).
- Do **not** change: `TitleBar`, `ChatHeader` title, voice panel heading (`VoiceStage` heading stays `--fs-title` or current), drawer titles (`LeftDrawer`/`RightDrawer` headers), About version, chat prose.
- Ensure readability across `fontSize` 13–16 settings and `density` modes; `check:tokens` passes.

### B5. Latest bar
- Replace the floating pill in `MessageList.tsx` / `Message.module.css` `.latest` with a slim composer-width bar anchored above the composer (inside the transcript's bottom area or dock with matching inline size so it doesn't cover messages): `arrow-down` icon + `Jump to latest`, optional unread dot/count when assistant messages arrive while `away`. Use `border` + `surface-elevated` only; no shadow; `m.button`/`AnimatePresence` entrance preserved (opacity/y/scale, 160ms). Update `MessageList`/`chat.test.tsx` queries (`Latest` label/role name may stay "Jump to latest").
- Ensure keyboard focus order and `aria-live` announcement still work; clicking scrolls to bottom and clears away state.

### B6. Smaller title-bar mark
- `src/components/brand/Brand.module.css` `.mark` width/height 30 → 26px; `.monogram` width/height 24×20 → 21×17.5px. Keep `brandSlot` 44px centered. Update `glyphs`/brand tests only if they assert sizes; visually verify in title bar at 100% and 125% DPI.

---

## 4. Verification

### 4.1 Screenshot audit (before + after)
Run the app in mock mode (`npm run dev:mock`) and/or the real Tauri dev app, and capture every surface at a consistent viewport (e.g. 1440×900) and theme (default + one light theme):
- Chat: empty hero, active transcript, long transcript scrolled away (Latest bar visible), scrolled to bottom (bar hidden), streaming, approval card.
- Settings sections: General, Models (embedded manager; installed + download states), Cloud, Appearance, Agent, Interface, Profiles, Voice, About; settings search results.
- Left drawer: Threads, History; right inspector tabs; bottom terminal; title menus; command palette; shortcuts sheet.
- Voice: panel idle, listening, thinking, speaking, paused/muted, `Type instead` text mode, error/notice, minimized pill in title bar; voice on Settings/Models (pill only); the old floating overlay is gone.
- Title bar close-up for the smaller mark; header close-ups for the 14/13/12 ladder.
Save under `docs/screenshots/ui-audit/2026-12-28/` (or `artifacts/` if docs is not for binaries — decide at implementation; don't bloat the repo if screenshots are large; record the location in the final report). Review each screen against the DESIGN.md "Verification checklist" (one focal point, spacing, tokens, all 12 themes spot check dark/light/nord, reduced motion).

### 4.2 Commands
From the repo root:
- `npm run typecheck`
- `npm run check:tokens`
- `npm run check:icons`
- `npm run check:size` (entry JS gzip ≤ 240 KB)
- `npm test -- --run` (or `npm run test`)
- `npm run test:e2e` (affected specs; full if time allows)
- `npm run build`
- Rust: `cargo test` in `src-tauri` for `model_roles`, `boot_warmup`, `ollama_meta`; `cargo clippy` if configured.
- `cargo fmt --check` / project formatter if defined.

### 4.3 End-to-end runtime check
- `ollama list` shows `slate-unified`, `slate-router`, plus shared-blob legacy aliases (if kept).
- `ollama show slate-unified` lists projector + completion/tools/thinking/vision.
- `ollama ps` after a Slate chat turn: `slate-unified` resident, record `PROCESSOR` and size; after switching to a tool or vision turn no unload/reload of a different 4B model occurs (only router helper as before).
- Slate app: chat, image vision turn, agent tool-call run, thinking on/off routes all work; switching between roles does not reload `slate-unified`.
- Voice: real STT/TTS round-trip in the new composer panel; visualizer animates while speaking; Type instead mutes; pill off-chat returns to Chat; Settings → Voice remains the single home for moved settings.
- Confirm `slate-chat`/`slate-tool`/`slate-vision` compatibility aliases share the unified model ID.

### 4.4 Rollback
- Raw GGUFs are never deleted; old Ollama tags can be rebuilt from old Modelfiles (git history) with `ollama create` if needed.
- `settings.json` backup restores old routing.
- UI changes are normal git revert.

---

## 5. Track C — audit, commit, push and release the next beta (v0.5.4)

Only start this after Track A and Track B are complete and every gate in §4 is green. If any gate is red, stop and report — do not tag.

### C1. Audit before commit
- Review the **complete** working-tree diff (`git status`, `git diff --stat`, `git diff`), including untracked files. Nothing unrelated (local caches, build output, screenshots folder if large, secrets) may be staged.
- Run the repo's review agents / subagents if available: `.opencode/agents/backend-reviewer.md` for Rust/scripts, `.opencode/agents/frontend-reviewer.md` for TS/CSS; plus the third-party style audit used for v0.5.1 if the repo provides a checklist (`AUDIT_REMEDIATION.md`, `docs/plans/2026-12-25-v0.5.1-audit-completion.md`). Address all Critical/High findings; record any deferred ones honestly.
- Security passes: `npm run check:secrets`; confirm no API keys, tokens, absolute personal paths beyond what docs already contain (the plan/e.g. `E:\Local Models\models` is owner-machine context, keep portable code defaults unchanged), no deleted raw GGUFs referenced as removed, and no unreviewed `ollama rm` of raw files.
- Confirm every removed/renamed symbol is gone repo-wide: grep for `Open model manager`, `ModelsViewLazy`, `setView('models')`, `Audio settings`, `Style:` cycle, `transport` label, old `slate-chat`/`slate-tool`/`slate-vision` production defaults, and `drawStaticFrame` usage.
- Confirm README / CHANGELOG / RELEASE-PLAN / docs screenshots location / docs plans are consistent with what actually shipped, and that the plan file itself is included intentionally.

### C2. Version and release metadata (next beta = **v0.5.4**)
All `0.x` tags are automatically published as **Beta pre-releases** by `.github/workflows/release.yml` (`if TAG == v0.*` → title `Slate $TAG (Beta)`, `--prerelease --latest=false`). The next tag in the v0.5.x line is `v0.5.4`. Do not tag if `v0.5.4` already exists (`git tag` check); report and ask instead of reusing it.
- Align version `0.5.4` in: `package.json`, `package-lock.json` (both root and `packages[""]`), `src-tauri/Cargo.toml`, `src-tauri/Cargo.lock` (slate entry), `src-tauri/tauri.conf.json`, `installer/Cargo.toml`, `installer/Cargo.lock` (slate-installer entry). Prefer `npm version 0.5.4 --no-git-tag-version` then hand-fix cargo/tauri files.
- `CHANGELOG.md`: add a `[0.5.4]` section at the top (Keep a Changelog style as used by the repo) covering unified `slate-unified` model + projector, router kept, aliases, settings change, embedded model manager, composer voice panel, visualizer motion fix + Reduced pulse, headers, Latest bar, smaller mark, version/removal notes.
- `README.md`: update the version/download wording, model/voice feature copy and any `slate-chat` references to `slate-unified` + compatibility aliases.
- `docs/RELEASE-PLAN.md`: add a `v0.5.4 Beta` section (date 2026-12-28, scope, plan path, gates + outputs, commit/tag prior to release; fill the release URL/asset/checksum after publish).
- `.github/workflows/release.yml` **publish job `--notes` text is hard-coded**: replace the v0.5.3 notes with accurate v0.5.4 notes (same sentence structure: scope summary, model/voice notes, installer/checksum/attestation/signing paragraph).
- `docs/LOCAL_MODELS.md`, `docs/SETUP.md`, `docs/PERF.md`, `docs/ROADMAP.md` (D-4) updated with measured numbers (VRAM at 4096/8192, disk reclaimed, voice stack result).
- `docs/plans/2026-12-28-unified-model-and-ui-overhaul.md` (this plan): mark status complete at the end with gate results; note the plan file commit.
- Re-run the gates affected by the version bump: `npm run typecheck`, `npm run build`, `npm run check:size`, `cargo test` / `cargo check` as needed, `npm run test:bindings` if bindings changed, plus `npm run check:secrets`.

### C3. Commit and push `main`
- Stage explicit paths only (avoid `git add -A` sweeping screenshots/binaries/build output; commit screenshot artifacts only if they are small and intentionally part of docs).
- Commit in logical, reviewable commits (e.g. runtime/model docs+scripts+Rust, UI overhaul, tests/fixes, release metadata). Follow the repo's Conventional Commit style (`feat(...)`, `fix(...)`, `docs(release): ...`). Do not amend or rewrite pushed history.
- `git push origin main`; confirm `git status` clean and the CI run for the pushed commit is green (`gh run list --branch main` / `gh run watch`) **before** tagging. If CI fails, fix, commit, push, wait green.

### C4. Tag and publish the beta
- `git tag v0.5.4` at the verified `main` commit and `git push origin v0.5.4`.
- The Release workflow triggers on the tag: it runs CI `checks`, builds `SlateSetup.exe` + `.sha256` on `windows-latest`, and the `publish` job creates the GitHub release as a pre-release titled `Slate v0.5.4 (Beta)`.
- Watch it: `gh run list --workflow Release --limit 3` then `gh run watch <id> --exit-status`. Do not manually `gh release create` unless the workflow's `publish` job fails; if it does fail, repair and either re-run the job or upload the successful `SlateSetup-release` artifact per the v0.5.1 recovery precedent, noting the deviation.
- Release stays a **pre-release** with `--latest=false`; do not promote to latest/stable and do not touch earlier tags/assets.

### C5. Post-release verification + report
- `gh release view v0.5.4 --json tagName,name,isPrerelease,isLatest,publishedAt,url,assets` — confirm title `Slate v0.5.4 (Beta)`, `isPrerelease: true`, assets `SlateSetup.exe` and `SlateSetup.exe.sha256`.
- Download/verify checksum matches the uploaded `SlateSetup.exe.sha256`; record asset size + SHA-256. Verify attestation if `gh attestation verify` is available.
- `gh run view <run-id>` green for all jobs; record run ID.
- Update `docs/RELEASE-PLAN.md` v0.5.4 section with release URL, timestamp, asset size, SHA-256, run IDs, and the "releases/latest remains previous" statement (if the pre-release policy keeps `latest` on the prior release, say which); commit that record and push `main` (docs-only commit, no tag move).
- Final report: what shipped, measured VRAM/disk numbers, screenshots path, gates with outputs, audit findings (fixed/deferred), commit hashes, tag, CI + release run IDs, release URL, asset size + checksum, and anything unverified on this machine.

---

## 6. Known open/verify-live items (do not pre-decide)
- Whether `num_ctx` 8192 keeps 100% GPU with the projected loaded and the voice stack warm. If not, default Slate context to 4096 and record the measurement.
- Root cause of the static voice visualizer (reduced-motion path vs playback store wiring vs loop lifecycle) — confirm by instrumentation before editing.
- Whether Ollama reuses the loaded runner between two tags sharing blobs; Slate calls only `slate-unified`/`slate-router` anyway.
- **Screenshot storage location/size in the repo (keep final report paths).** Captured before
  (12 surfaces from `d9219cc`) and after (46 surfaces at 1440×900, dark + light/nord spot checks)
  in git-ignored `artifacts/ui-audit/2026-12-28/` (~3.85 MB, 58 PNGs + capture script) so the repo
  is not bloated.

---

## Final results (2026-12-28)

- **Track A:** mmproj SHA-256 verified (`a1e32e86...a0f22`, 675,568,768 B); `slate-unified`
  capabilities reported projector + completion/vision/tools/thinking (renderer/parser kept);
  text/thinking/vision/tool-call + follow-up/router smokes passed; zero-copy aliases share ID
  `ae82217b43d9` and reuse one loaded runner; blobs 7,135,240,180 → 3,629,683,237 B (−3,505,556,943 B),
  raw GGUFs kept; saved settings backed up and updated (`defaultModel: slate-unified`,
  `thinkingSetting: default`, `modelRoot: E:\Local Models\models`). VRAM with voice stack warm:
  4096 = 3.2 GB/100% GPU (5952/6144 MiB), 8192 = 3.4 GB/100% GPU (5880/6144 MiB) — no spill, so
  `contextLength` remains 8192 with auto-fit on.
- **Track B:** embedded Models manager, composer VoicePanel (Type instead mute/Use voice resume,
  pill off-chat/minimized, transport-only, Settings → Voice single home), visualizer live probe
  (System/Full animate; explicit Reduced 1.4–1.6 s breathing pulse; System+OS reduce animates per
  locked decision, noted in `docs/PERF.md`), 14/13/12 Settings/Models/panel headers, composer-width
  border-only Jump to latest bar with unread count, BrandMark 26px/21×17.5.
- **Audit:** backend-reviewer + frontend-reviewer findings addressed (capability-gated resolver
  and frontend role checks, legacy default-chat ordering, distinct-digest warm-up retention,
  script capability parsing/projector+completion+existing-tag checks/plain template fallback/Only
  dedupe, moved Settings error strings, Ctrl+M typing resume, Settings Open voice mode switches to
  Chat, textarea re-size on Type instead, compact Latest bar hit target, BOM removed, Models
  section/heading semantics, reduced visualizer cleanup + draw test). Deferred/intentional: the
  visualizer System+OS-reduce animation is the owner's locked decision (DESIGN.md deviation noted);
  real microphone/WebView packaged app E2E remains manual.
- **Gates:** typecheck; 76 files / 570 unit tests; build + `check:size` (entry JS gzip 239.0 KB);
  tokens (63 CSS files, 12 themes); icons (137+117); secrets; bindings (85/85); full Chromium e2e
  (115 passed, 13 gallery skipped); cargo fmt/clippy `-D warnings`/all tests (234 lib passed + 1
  ignored, all integration suites); installer tests 37; live ONNX voice round-trip (debug, STT
  RTF 0.17); live visualizer browser probe; screenshot audit. Release metadata/tag/run IDs are in
  `docs/RELEASE-PLAN.md`.
