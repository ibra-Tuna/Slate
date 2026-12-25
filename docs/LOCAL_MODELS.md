# Local models

Slate talks to Ollama. The owner's local GGUFs are registered under four stable aliases.
Ollama owns the model store; the import script is the only thing that imports weights. Slate's
Model folder setting (`modelRoot`) is read by the local model catalog and the local voice engines,
and verifies `MANIFEST.json`.

## Ownership: who stores and reads what

| Owner | What it owns | Where it lives | Read by |
|---|---|---|---|
| Ollama service | Model blobs and manifests (`ollama create`, `ollama pull`, `ollama list`) | `OLLAMA_MODELS` if set, otherwise Ollama's default store (`%USERPROFILE%\.ollama\models` on Windows; `~/.ollama/models` on Linux/macOS) | Ollama only; Slate talks to it over HTTP |
| Import script | Reads the raw GGUF folders | `-ModelRoot`, `SLATE_MODEL_ROOT`, or the first auto-discovered `Documents\*\models` folder containing a .gguf | `scripts\import-local-models.{ps1,sh}` only |
| Slate setting `modelRoot` (Settings → General → Model folder, also shown in the Models panel) | Read-only target for local manifest verification, the local model catalog and the local voice engines (Parakeet/Chatterbox ONNX) | Slate's persisted settings | `verify_model_manifest` / the Models panel "Re-verify" button, `model_catalog`, Settings → Voice, composer dictation and voice mode |

- `ollama create` (called by the import script) copies the referenced weights into Ollama's store
  as blobs and manifests. Your raw files stay where they are and are not modified, but budget disk
  space for a second copy inside Ollama's store.
- Slate never sets `OLLAMA_MODELS`. That includes spawning `ollama serve` itself:
  `OllamaDaemon::RECOMMENDED_ENV` only sets `OLLAMA_NUM_PARALLEL`, `OLLAMA_MAX_LOADED_MODELS` and
  `OLLAMA_KEEP_ALIVE`. An adopted daemon keeps whatever environment it was started with. If you
  want Ollama's store on a specific drive, set `OLLAMA_MODELS` yourself in the user/service
  environment and restart Ollama before importing.
- Slate's Model folder setting does not import models and does not configure Ollama. It is read
  read-only by the local voice engines and the local model catalog, and the Models panel's
  "Re-verify" button calls `verify_model_manifest`, which looks for `MANIFEST.json` in the model
  root or its parent. With no manifest it fails cleanly with a configuration error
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

Status on 2026-12-25: the v0.5.0 release notes (`docs/RELEASE-PLAN.md`) record real Ollama chat
and agent tool turns on the owner's machine (v0.4.1 smoke, 2026-12-24: `read_file` and
`list_directory` with final text after tool results; `100% GPU`, 3.9 GB model in VRAM), the
packaged v0.5.0 installer smoke (silent install/upgrade/uninstall, installed app launched with
Ollama adopted), and a live Rust ONNX voice round-trip plus catalog scan on installed hardware.
The import script itself was still not run end-to-end on a clean machine, and most rows below
remain manual checks; "mock-verified" rows were checked only against the mock backend.

| Area | What exists | Real Ollama status | Manual check |
|---|---|---|---|
| Model import (script) | `scripts\import-local-models.{ps1,sh}` and `modelfiles/*`; PowerShell script and real import unrun | **Real-unverified** | After the setup above: `scripts\import-local-models.ps1 -DryRun`, then run without `-DryRun`. Confirm `ollama list` shows `slate-chat` / `slate-vision` (plus `slate-router` / `slate-tool` if imported) and `ollama show slate-chat` reports the expected capabilities. PowerShell execution and SHA-256 paths on Windows are non-automatable here. |
| Model list / load / unload | `list_models`, `show_model`, `list_running_models`, `unload_model` commands wired in Rust and the Models UI; mock-verified in unit/e2e | Owner smoke 2026-12-24: real Ollama chat/agent turns with the model resident (`100% GPU` recorded); Models UI load/unload clicks not automated | With Ollama running and models imported, launch `npm run tauri:dev`. Confirm the Models panel lists installed models. Send one message (or `ollama run slate-chat`) and confirm `ollama ps` shows the model, ideally `100% GPU`. Use Models → Unload (or wait for keep-alive) and confirm `ollama ps` no longer lists it. |
| Chat completion | `stream_chat` streams Ollama `/api/chat` NDJSON; thinking parser, token metrics and UI wired; mock-verified | Verified on the owner's machine 2026-12-24 (v0.4.1 smoke: real Ollama chat and agent tool turns; v0.5.0 packaged app launched with Ollama adopted) | In the `npm run tauri:dev` app, pick `slate-chat`, send a real prompt, and confirm first-token latency, streaming reply/thinking, completion and token metrics. Hardware/GPU checks (GTX 1060 6 GB VRAM fit, tok/s, cold start to first paint, idle RSS) are manual and non-automatable. |
| Router alias (`slate-router`) | Runner in the app runtime: model roles can assign `slate-router`; the router turn returns a constrained JSON route that selects route/executor/tool/thinking before the agent or chat turn | Wired and unit-tested; smoke-tested on owner's machine with `slate-chat`/`slate-router` | Assign Router model = `slate-router` in settings, send a prompt and check the Session pane Route (source `router`) and router model. |
| Tool caller | Agent loop and approval UI; native Ollama tools on the chat model plus directed tool-call fallback through the assigned tool role; route and tool mode are shown in the Session pane | Verified with `slate-chat` native tool calls on the owner's machine (read/list tools) | Ask for a task that needs a tool in an open workspace folder; confirm the tool row, approval flow for edits/commands, and that the assistant answers after the tool result. |
| TTS / STT (voice) | Parakeet Ultra ONNX STT + Chatterbox Nano v2 ONNX TTS in Rust `ort`/DirectML, catalog-driven Settings pickers, composer dictation, voice stage (orb/wave/pillars), push-to-talk/VAD; no Python/CLI/cloud fallback | Live Rust round-trip verified on the owner machine (`SLATE_LIVE=1 cargo test --test voice_onnx_live`): Parakeet transcribed generated speech on DirectML (RTF ≈ 0.07 in debug), TTS generated 24 kHz audio with the embedded default voice | Open `Ctrl+M` or the composer mic button, confirm mic capture, transcript, dictation insert, audible reply and cancel; check `model_catalog` lists Parakeet + Chatterbox ready. |

Non-automatable / external items: Windows PowerShell script execution, real Ollama daemon state
(adopted vs spawned, restart/keep-alive, `OLLAMA_MODELS` environment), GPU/VRAM placement (`ollama ps`
`PROCESSOR` and `size_vram == size`), first-token latency and tok/s, packaged installer boot, and
microphone/audio devices. Record results here or in `docs/RELEASE-PLAN.md` when run.

## Voice assets (separate from Ollama)

Voice mode does not use Ollama models. Slate scans the configured Model folder (**Settings → General → Model folder**, `modelRoot`) **read-only** via the `model_catalog` command and runs the two local ONNX engines in Rust through ONNX Runtime's DirectML execution provider:

- **Parakeet Ultra ONNX (STT):** download `beshkenadze/parakeet-ultra-onnx` from Hugging Face (https://huggingface.co/beshkenadze/parakeet-ultra-onnx, about 1.3 GB). Place the model in `<modelRoot>/stt/<folder>/` with `encoder-model*.onnx` (the installed `encoder-model.fp16.onnx` is accepted), `decoder_joint-model*.onnx`, `vocab.txt`, `config.json`. 16 kHz mono input; long recordings are split on silence into 15–24 s segments with ~2 s overlap. Licence CC-BY-4.0; the catalog descriptor records the attribution (NVIDIA Parakeet TDT, moondream, Olicorne, re-host), and the CC-BY attribution should be kept with any redistribution.
- **Chatterbox Nano v2 ONNX (TTS):** download `KitsuMate/chatterbox-nano-v2-onnx` from Hugging Face (https://huggingface.co/KitsuMate/chatterbox-nano-v2-onnx, about 1.9 GB). Place the model in `<modelRoot>/tts/<folder>/` with `onnx/speech_encoder.onnx`, `onnx/embed_tokens.onnx`, `onnx/language_model.onnx`, `onnx/conditional_decoder.onnx` + `conditional_decoder.onnx_data`, `tokenizer.json`, `tokenizer_config.json` (plus `manifest.json`/`SHA256SUMS` for optional verification). Four FP32 graphs run on DirectML (12 KV heads / head_dim 64 for Nano), output 24 kHz mono PCM. Licence MIT (Resemble AI Chatterbox; community ONNX export). Default voice is the embedded MIT reference clip from `onnx-community/chatterbox-ONNX` (see `src-tauri/assets/voice/NOTICE.md`); a `default_voice.wav` in the model folder overrides it. Voice cloning is metadata-only in v0.5.0.
- **Step-by-step setup (download pages, sizes and folder tree):** see [SETUP.md](SETUP.md#local-voice-engines-parakeet-ultra-onnx--chatterbox-nano-v2-onnx-optional).
- **No old engines:** whisper.cpp/Piper CLIs, `SLATE_WHISPER_*` / `SLATE_PIPER_*` env overrides and their engine ids were removed in v0.5.0. Settings from v0.4.x containing `whisper`/`piper` migrate to `parakeet`/`chatterbox` on load; there is no explicit CPU engine or cloud engine (ORT DirectML registration failure is a typed error; a few control/pre-post nodes may run on the default CPU EP).

### Catalog adapters and custom descriptors

`model_catalog` scans `modelRoot` without writing to it and returns `LocalModelDescriptor` rows with engine, roles, files, capabilities, licence, sample rate and status/health:

| Adapter | Discovery |
|---|---|
| Ollama GGUF | Existing `/api/tags` list; role hints from model names (`router`, `vision`, chat/tool). |
| Parakeet-TDT ONNX | Any folder under `stt/` matching the file shape above (id `stt-<folder>`). |
| Chatterbox ONNX | Any folder under `tts/` matching the 4-graph + tokenizer shape (id `tts-<folder>`). Pass `verify=true` to hash files against `SHA256SUMS` (slow for multi-GB graphs). |
| Local OpenAI-compatible | `<modelRoot>/local-servers.json`: `[{"id":"lmstudio","name":"LM Studio","baseUrl":"http://127.0.0.1:1234/v1","roles":["chat","tool"],"capabilities":["completion"],"models":["optional-fallback-id"]}]`. Only loopback URLs are probed; `GET <baseUrl>/models` discovers ids with a 2 s timeout, configured `models` are shown as `unavailable` when the server is down. |
| Custom schema folder | Any role folder containing `slate-model.json`: `{"id":"...","name":"...","engine":"parakeetOnnx|chatterboxOnnx|openAiLocal|ollama","roles":["stt"],"capabilities":["..."],"contextLength":32768,"sampleRate":16000,"license":"...","attribution":"...","status":"ready"}`. Custom models are selectable when they match a supported engine schema. |

On the owner's machine `modelRoot` is persisted as `E:\Local Models\models` in Slate settings; the code default remains portable and no machine path is compiled into the source.

> **v0.4.1 errata:** v0.4.1 documentation described whisper.cpp/Piper CLI engines. That placeholder path is retired; the shipping local engines are Parakeet Ultra ONNX and Chatterbox Nano v2 ONNX as documented above.
