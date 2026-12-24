# Local models

Slate talks to Ollama. The owner's local GGUFs are registered under four stable aliases.
Ollama owns the model store; the import script is the only thing that imports weights; Slate's
Model folder setting only verifies `MANIFEST.json`.

## Ownership: who stores and reads what

| Owner | What it owns | Where it lives | Read by |
|---|---|---|---|
| Ollama service | Model blobs and manifests (`ollama create`, `ollama pull`, `ollama list`) | `OLLAMA_MODELS` if set, otherwise Ollama's default store (`%USERPROFILE%\.ollama\models` on Windows; `~/.ollama/models` on Linux/macOS) | Ollama only; Slate talks to it over HTTP |
| Import script | Reads the raw GGUF folders | `-ModelRoot`, `SLATE_MODEL_ROOT`, or the first auto-discovered `Documents\*\models` folder containing a .gguf | `scripts\import-local-models.{ps1,sh}` only |
| Slate setting `modelRoot` (Settings → General → Model folder, also shown in the Models panel) | Read-only target for local manifest verification | Slate's persisted settings | Only `verify_model_manifest` / the Models panel "Re-verify" button |

- `ollama create` (called by the import script) copies the referenced weights into Ollama's store
  as blobs and manifests. Your raw files stay where they are and are not modified, but budget disk
  space for a second copy inside Ollama's store.
- Slate never sets `OLLAMA_MODELS`. That includes spawning `ollama serve` itself:
  `OllamaDaemon::RECOMMENDED_ENV` only sets `OLLAMA_NUM_PARALLEL`, `OLLAMA_MAX_LOADED_MODELS` and
  `OLLAMA_KEEP_ALIVE`. An adopted daemon keeps whatever environment it was started with. If you
  want Ollama's store on a specific drive, set `OLLAMA_MODELS` yourself in the user/service
  environment and restart Ollama before importing.
- Slate's Model folder setting does not import models and does not configure Ollama. The Models
  panel's "Re-verify" button calls `verify_model_manifest`, which looks for `MANIFEST.json` in the
  model root or its parent. With no manifest it fails cleanly with a configuration error
  (`no MANIFEST.json in ...`). `MANIFEST.json` is optional for the import script (it notes
  `manifest: none (checksums not verified)` and continues) but required for Slate's Re-verify panel.
- `import_local_models` is reserved in `src-tauri/src/allowlist.rs` and the ACL schemas only. There
  is no Rust command handler or bindings method yet, so importing is script-only until a Rust
  command is explicitly implemented; the app has no in-app import action.

| Alias | Model | File pattern (searched recursively, case-insensitive) | Modelfile |
|---|---|---|---|
| `slate-chat` | Qwen3.5-4B Uncensored Aggressive, Q4_K_M | `*Qwen3.5-4B*Q4_K_M*.gguf` (not mmproj) | `modelfiles/slate-chat.Modelfile` |
| `slate-router` | LFM2.5-230M, Q8_0 | `*LFM2.5-230M*Q8_0*.gguf` | `modelfiles/slate-router.Modelfile` |
| `slate-tool` | LFM2.5-1.2B Nova function calling, Q4_K_M | `*LFM2.5-1.2B*Nova*Q4_K_M*.gguf` | `modelfiles/slate-tool.Modelfile` |
| `slate-vision` | Qwen2.5-VL-3B Instruct Q4_K_M + mmproj Q8_0 | `*Qwen2.5-VL-3B*Q4_K_M*.gguf` + `*mmproj*Qwen2.5-VL-3B*Q8_0*.gguf` | `modelfiles/slate-vision.Modelfile` |

The roadmap (D-4) only requires chat and vision in v1; router and tool are imported too because the files exist. Use `-Only chat,vision` to skip them.

## Set up a machine (Windows, PowerShell)

1. Install Ollama (0.9.0 minimum; 0.17.4+ recommended for Qwen3.5 — unverified) and make sure it is
   running: `ollama list` should succeed. If it does not, start the Ollama app (tray icon) or run
   `ollama serve` in another window. `ollama` must be on PATH, or set `OLLAMA_BIN` for the script.
2. In the terminal where you will run the import script, point it at your raw model folders. Set
   `SLATE_MODEL_ROOT` for that session or pass `-ModelRoot`:

   ```powershell
   $env:SLATE_MODEL_ROOT = 'D:\models'   # or omit and pass -ModelRoot "<models folder>" below
   ```

   `SLATE_MODEL_ROOT` is read only by the import script, not by Slate. The script also
   auto-discovers the first `Documents\*\models` folder that contains a .gguf file.
3. Optional, before importing: choose Ollama's store location. Set `OLLAMA_MODELS` in your user or
   Ollama service environment (for example
   `[Environment]::SetEnvironmentVariable('OLLAMA_MODELS', 'D:\ollama-models', 'User')`), then
   restart Ollama so the daemon picks it up. Slate does not set `OLLAMA_MODELS`, including when it
   spawns `ollama serve`.
4. Preview, then import:

   ```powershell
   scripts\import-local-models.ps1 -DryRun -ModelRoot "<models folder>"
   scripts\import-local-models.ps1 -ModelRoot "<models folder>"
   ollama list
   ollama show slate-chat
   ```

   Re-running is safe: existing `slate-*` aliases are skipped unless `-Force`.
5. In Slate, Settings → General → Model folder (also shown in the Models panel) sets the folder
   used by the Re-verify panel. Point it at the same `<models folder>` if you want to verify
   `MANIFEST.json`; it is separate from `-ModelRoot` / `SLATE_MODEL_ROOT` and does not affect
   Ollama's store.

## What the import does

1. Locate each GGUF by pattern; report any that are missing.
2. If `MANIFEST.json` is in the model root (or its parent) check SHA-256 for the files it lists. A mismatch blocks that model. Manifest shape is guessed (list or map of path + sha256); files without an entry are warned about, not blocked. Without a manifest the script continues without checksum verification (`-SkipVerify` skips the check explicitly). Needs `node` for the `.sh` version.
3. Render the Modelfile with the absolute path, run `ollama create <alias> -f <Modelfile>`. Ollama copies the weights into its store (`OLLAMA_MODELS` or default), not into the model root.
4. Vision only: confirm `ollama show` reports `vision`.
5. `ollama list`, then a one-word `ollama run` smoke prompt per model.

All Modelfiles set `num_ctx 4096` (6 GB card; a larger context grows the KV cache and can push layers to CPU).

## Facts checked in Ollama docs, and what is not verified

- GGUF import with `FROM <path>.gguf`, optional `TEMPLATE`, `PARAMETER stop`, `PARAMETER num_ctx`: documented.
- Ollama docs do **not** describe importing a vision model from a separate mmproj GGUF, and its new engine ships Qwen2.5-VL as a self-contained model.
  `slate-vision.Modelfile` therefore tries two `FROM` lines (weights, then projector). If Ollama refuses or does not report `vision`,
  the script falls back to `ollama pull qwen2.5vl:3b` then `ollama cp` to `slate-vision` and says so loudly. Whether the two-FROM form works is **unknown until run on real Ollama**.
  Roadmap D-4 says to ask the owner before accepting a switch to official models permanently; use `-NoFallback` to disable the automatic fallback.
- Qwen3.5 in Ollama uses a built-in renderer/parser (the official `qwen3.5:4b` page shows only `{{ .Prompt }}` as template, plus vision, tools and thinking). The Modelfile sets
  `RENDERER qwen3.5` / `PARSER qwen3.5`, which the public Modelfile page does not document; the script retries without them using a plain ChatML `TEMPLATE`
  (works for chat; tool calls and thinking blocks may not be parsed). Reports of Qwen3.5 tool-call problems in Ollama exist (ollama/ollama#14493). Unverified here.
- The `slate-router` / `slate-tool` ChatML templates follow LFM2's `<|im_start|>` format from memory; unverified.
- The official fallback for chat is `qwen3.5:4b` (3.3 GB + 2.6 GB projector, so it is bigger than the local text-only file); `qwen2.5vl:3b` is 3.2 GB.

## Real Ollama verification matrix (manual)

Status on 2026-12-21: **not verified against a real Ollama daemon.** The local audit found Ollama not
running, no blobs/manifests in `%USERPROFILE%\.ollama\models` (or an empty `ollama\` folder under
the model root), no `MANIFEST.json`, and `http://127.0.0.1:11434/api/version` timing out. Rows marked
"mock-verified" were checked only against the mock backend; real rows stay unverified until the
manual checks are run and recorded.

| Area | What exists | Real Ollama status | Manual check |
|---|---|---|---|
| Model import (script) | `scripts\import-local-models.{ps1,sh}` and `modelfiles/*`; PowerShell script and real import unrun | **Real-unverified** | After the setup above: `scripts\import-local-models.ps1 -DryRun`, then run without `-DryRun`. Confirm `ollama list` shows `slate-chat` / `slate-vision` (plus `slate-router` / `slate-tool` if imported) and `ollama show slate-chat` reports the expected capabilities. PowerShell execution and SHA-256 paths on Windows are non-automatable here. |
| Model list / load / unload | `list_models`, `show_model`, `list_running_models`, `unload_model` commands wired in Rust and the Models UI; mock-verified in unit/e2e | **Real-unverified** | With Ollama running and models imported, launch `npm run tauri:dev`. Confirm the Models panel lists installed models. Send one message (or `ollama run slate-chat`) and confirm `ollama ps` shows the model, ideally `100% GPU`. Use Models → Unload (or wait for keep-alive) and confirm `ollama ps` no longer lists it. |
| Chat completion | `stream_chat` streams Ollama `/api/chat` NDJSON; thinking parser, token metrics and UI wired; mock-verified | **Real-unverified** | In the `npm run tauri:dev` app, pick `slate-chat`, send a real prompt, and confirm first-token latency, streaming reply/thinking, completion and token metrics. Hardware/GPU checks (GTX 1060 6 GB VRAM fit, tok/s, cold start to first paint, idle RSS) are manual and non-automatable. |
| Router alias (`slate-router`) | Runner in the app runtime: model roles can assign `slate-router`; the router turn returns a constrained JSON route that selects route/executor/tool/thinking before the agent or chat turn | Wired and unit-tested; smoke-tested on owner's machine with `slate-chat`/`slate-router` | Assign Router model = `slate-router` in settings, send a prompt and check the Session pane Route (source `router`) and router model. |
| Tool caller | Agent loop and approval UI; native Ollama tools on the chat model plus directed tool-call fallback through the assigned tool role; route and tool mode are shown in the Session pane | Verified with `slate-chat` native tool calls on the owner's machine (read/list tools) | Ask for a task that needs a tool in an open workspace folder; confirm the tool row, approval flow for edits/commands, and that the assistant answers after the tool result. |
| TTS / STT (voice) | Local whisper.cpp STT (`whisper-cli`) and Piper TTS (`piper`) with model/voice settings, voice stage (orb/wave/pillars), push-to-talk/VAD and local-only engine checks | Implemented; graceful "Voice unavailable" error verified on the owner's machine without voice binaries/models | Install the executables and models (docs/SETUP.md), open `Ctrl+M` voice mode, verify microphone capture, local transcription and playback. |

Non-automatable / external items: Windows PowerShell script execution, real Ollama daemon state
(adopted vs spawned, restart/keep-alive, `OLLAMA_MODELS` environment), GPU/VRAM placement (`ollama ps`
`PROCESSOR` and `size_vram == size`), first-token latency and tok/s, packaged installer boot, and
microphone/audio devices. Record results here or in `docs/RELEASE-PLAN.md` when run.

## Voice assets (separate from Ollama)

Voice mode does not use Ollama models. It runs local whisper.cpp (`whisper-cli`) for speech-to-text
and Piper (`piper`) for text-to-speech, configured under **Settings → Voice** (or via
`SLATE_WHISPER_BIN` / `SLATE_WHISPER_MODEL` / `SLATE_PIPER_BIN` / `SLATE_PIPER_MODEL`). Put local
executables in `<modelRoot>/bin` or on `PATH` and voices under `<modelRoot>/tts`. Older Parakeet /
Chatterbox ONNX notes are historical; the shipping local engines are whisper.cpp and Piper.
