# Local models

Slate talks to Ollama. On the owner's machine the local GGUFs are registered as one multimodal
`slate-unified` model plus the small `slate-router` gatekeeper; `slate-chat`, `slate-tool` and
`slate-vision` remain as zero-copy `ollama cp` compatibility aliases for one release. Slate's
role defaults resolve chat, tool calling and vision directly to `slate-unified` (and routing to
`slate-router`); the aliases exist only for older saved settings and scripts.

Ollama owns the model store; the import script is the only thing that imports weights. Slate's
**Model folder** setting (`modelRoot`, in **Settings → Models**) is read by the local model
catalog and the local voice engines, and verifies `MANIFEST.json`.

## Ownership: who stores and reads what

| Owner | What it owns | Where it lives | Read by |
|---|---|---|---|
| Ollama service | Model blobs and manifests (`ollama create`, `ollama pull`, `ollama list`) | `OLLAMA_MODELS` if set, otherwise Ollama's default store (`%USERPROFILE%\.ollama\models` on Windows; `~/.ollama/models` on Linux/macOS) | Ollama only; Slate talks to it over HTTP |
| Import script | Reads the raw GGUF folders | `-ModelRoot`, `SLATE_MODEL_ROOT`, or the first auto-discovered `Documents\*\models` folder containing a .gguf | `scripts\import-local-models.{ps1,sh}` only |
| Slate setting `modelRoot` (**Settings → Models → Model folder**) | Read-only target for local manifest verification, the local model catalog and the local voice engines (Parakeet/Chatterbox ONNX) | Slate's persisted settings | `verify_model_manifest` / the Models panel "Re-verify" button, `model_catalog`, Settings → Voice, composer dictation and the composer voice panel |

- `ollama create` (called by the import script) copies the referenced weights into Ollama's store
  as blobs and manifests. Your raw files stay where they are and are not modified or deleted, but
  budget disk space for a second copy inside Ollama's store.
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
| `slate-unified` | Qwen3.5-4B Uncensored Aggressive, Q4_K_M + HauhauCS BF16 mmproj (chat, tools, thinking, vision) | `*Qwen3.5-4B*Q4_K_M*.gguf` (not mmproj) + `*mmproj*Qwen3.5-4B*BF16*.gguf` | `modelfiles/slate-unified.Modelfile` (two `FROM` lines: weights then projector) |
| `slate-router` | LFM2.5-230M, Q8_0 | `*LFM2.5-230M*Q8_0*.gguf` | `modelfiles/slate-router.Modelfile` |
| `slate-chat`, `slate-tool`, `slate-vision` | Compatibility aliases: zero-copy `ollama cp` copies of `slate-unified` | (no separate file) | Created by the import script with `ollama cp slate-unified <alias>` |

The raw `tool\` and `vision\` GGUFs are kept on disk (raw files are never deleted) but are no
longer imported or referenced by the script. `slate-router` stays on the 230M LFM gatekeeper; the
4B unified model is not folded into routing. Use `-Only unified` or `-Only router` to import a
subset. No official Ollama library model is pulled as a fallback (owner decision D-4); `-NoFallback`
is accepted for compatibility and is a no-op.

## Set up a machine (Windows, PowerShell)

1. Install Ollama (0.9.0 minimum; 0.17.4+ recommended for Qwen3.5) and make sure it is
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
   ollama show slate-unified
   ```

   The script verifies `ollama show` reports `vision`, `tools` and `thinking` (plus the projector);
   if any capability is missing it removes the broken tag and fails before creating aliases.
   Re-running is safe: existing `slate-unified` / `slate-router` tags are skipped unless `-Force`;
   compatibility aliases are refreshed to point at `slate-unified`.
5. In Slate, **Settings → Models → Model folder** sets the folder used by the Re-verify panel and
   local voice. Point it at the same `<models folder>` if you want to verify `MANIFEST.json`; it is
   separate from `-ModelRoot` / `SLATE_MODEL_ROOT` and does not affect Ollama's store.

## What the import does

1. Locate the unified weights + mmproj by pattern and the router GGUF; report any that are missing.
2. If `MANIFEST.json` is in the model root (or its parent) check SHA-256 for the files it lists. A
   mismatch blocks that model. Manifest shape is guessed (list or map of path + sha256); files
   without an entry are warned about, not blocked. Without a manifest the script continues without
   checksum verification (`-SkipVerify` skips the check explicitly). Needs `node` for the `.sh` version.
3. Render `slate-unified.Modelfile` with the absolute paths (weights first, projector second) and
   run `ollama create slate-unified -f <Modelfile>`. Ollama copies the weights into its store
   (`OLLAMA_MODELS` or default), not into the model root. The Modelfile keeps
   `RENDERER qwen3.5` / `PARSER qwen3.5` and sampling (`num_ctx 4096`, `temperature 0.7`,
   `top_p 0.8`, `top_k 20`). If Ollama rejects the renderer/parser lines the script retries without
   them and warns that tool/thinking parsing may need attention.
4. Confirm `ollama show slate-unified` reports the projector and `completion`, `vision`, `tools`,
   `thinking`; then create the zero-copy aliases (`slate-chat`, `slate-tool`, `slate-vision`) with
   `ollama cp`. The same model ID is shared by all four tags.
5. Import `slate-router` from the LFM2.5-230M Q8_0 GGUF, then `ollama list` and a one-word
   `ollama run` smoke prompt per model.

## Facts verified on real Ollama (2026-12-28)

- **Two `FROM` lines work** for the projector: `slate-unified` built from the Q4_K_M weights and
  the HauhauCS BF16 mmproj reports a `Projector` layer (clip, 333.51M, 2560 dims) and capabilities
  `completion`, `vision`, `tools`, `thinking` (levels `false, true`; default `true`). `ADAPTER` is
  not a projector directive and was not used. `RENDERER qwen3.5` / `PARSER qwen3.5` were accepted.
- **Text/thinking:** `think:false` returns a short answer with no `thinking` field; `think:true`
  returns the reasoning in `message.thinking` and then the answer.
- **Vision:** a generated red-circle + blue-square PNG was described correctly in one sentence.
- **Tool calling:** a native `get_weather` call returned `message.tool_calls`
  (`get_weather`, `{"city":"Paris"}`); a follow-up with the tool result returned final text.
- **Router:** `slate-router` still answers a JSON-constrained route (`{"route": ..., "thinking": ...}`).
- **Aliases:** `slate-chat`, `slate-tool`, `slate-vision` and `slate-unified` all show ID
  `ae82217b43d9`. Calling `slate-chat` then `slate-tool` then `slate-unified` back-to-back reused
  the loaded runner (no reload; `ollama ps` kept one resident entry).
- **VRAM (GTX 1060 6 GB, Ollama 0.40.22, with STT + TTS voice engines warmed):**
  `num_ctx 4096` → `slate-unified` 3.2 GB, `100% GPU`, nvidia-smi 5952 / 6144 MiB (80 MiB free);
  `num_ctx 8192` → 3.4 GB, `100% GPU`, 5880 / 6144 MiB (152 MiB free). Both stayed on GPU, so
  Slate's saved `contextLength` stays 8192 with `autoFitContext` on; headroom is tight on a 6 GB
  card (close GPU-heavy apps, or lower the ceiling in Settings → General if needed).
- **Store:** Ollama blobs went from 7,135,240,180 to 3,629,683,237 bytes (−3,505,556,943 bytes
  ≈ 3.51 GB / 3.27 GiB) after replacing the old LFM-1.2B tool, Qwen2.5-VL weights and old Qwen2.5-VL
  projector blobs. All raw GGUFs under `llm\`, `router\`, `tool\` and `vision\` were kept on disk.

## Real Ollama verification matrix (manual)

Status on 2026-12-28: the v0.5.0 release notes (`docs/RELEASE-PLAN.md`) record real Ollama chat
and agent tool turns on the owner's machine (v0.4.1 smoke, 2026-12-24: `read_file` and
`list_directory` with final text after tool results; `100% GPU`, 3.9 GB model in VRAM), the
packaged v0.5.0 installer smoke, and a live Rust ONNX voice round-trip plus catalog scan on
installed hardware. The 2026-12-28 unified-model smoke above verified the import/server side on
Ollama 0.40.22. The import script was exercised in `-DryRun` mode (real file discovery and temp
Modelfile rendering); a fresh-machine non-dry-run import remains a manual check, and "mock-verified"
rows were checked only against the mock backend.

| Area | What exists | Real Ollama status | Manual check |
|---|---|---|---|
| Model import (script) | `scripts\import-local-models.{ps1,sh}` and `modelfiles\slate-unified.Modelfile` / `slate-router.Modelfile`; DryRun verified 2026-12-28 | **DryRun verified**; real `ollama create` run manually for `slate-unified` | After the setup above: `scripts\import-local-models.ps1 -DryRun`, then run without `-DryRun`. Confirm `ollama list` shows `slate-unified`, `slate-router` and the compatibility aliases with the same model ID, and `ollama show slate-unified` reports projector + `completion`/`vision`/`tools`/`thinking`. |
| Model list / load / unload | `list_models`, `show_model`, `list_running_models`, `unload_model` commands wired in Rust and the embedded Models manager in Settings → Models; mock-verified in unit/e2e | Owner smoke 2026-12-24: real Ollama chat/agent turns with the model resident (`100% GPU` recorded); Models UI load/unload clicks not automated | With Ollama running and models imported, launch `npm run tauri:dev`. Confirm **Settings → Models** lists installed models. Send one message (or `ollama run slate-unified`) and confirm `ollama ps` shows the model, ideally `100% GPU`. Use Unload (or wait for keep-alive) and confirm `ollama ps` no longer lists it. |
| Chat completion | `stream_chat` streams Ollama `/api/chat` NDJSON; thinking parser, token metrics and UI wired; mock-verified | Verified on the owner's machine 2026-12-24 (v0.4.1 smoke: real Ollama chat and agent tool turns; v0.5.0 packaged app launched with Ollama adopted); unified model text/think smoke 2026-12-28 | In the `npm run tauri:dev` app, pick `slate-unified`, send a real prompt, and confirm first-token latency, streaming reply/thinking, completion and token metrics. Hardware/GPU checks (GTX 1060 6 GB VRAM fit, tok/s, cold start to first paint, idle RSS) are manual and non-automatable. |
| Router alias (`slate-router`) | Runner in the app runtime: model roles resolve router to `slate-router`; the router turn returns a constrained JSON route that selects route/executor/tool/thinking before the agent or chat turn | Wired and unit-tested; smoke-tested on owner's machine with `slate-unified`/`slate-router` (2026-12-28) | Assign Router model = `slate-router` in Settings → Agent, send a prompt and check the Session pane Route (source `router`) and router model. |
| Tool caller | Agent loop and approval UI; native Ollama tools on the chat model (`slate-unified`) plus directed tool-call fallback through the assigned tool role; route and tool mode are shown in the Session pane | Verified native tool call + follow-up on `slate-unified` 2026-12-28; earlier agent run with approvals on `slate-chat` | Ask for a task that needs a tool in an open workspace folder; confirm the tool row, approval flow for edits/commands, and that the assistant answers after the tool result. |
| Vision | `slate-unified` projector layer; image input needs a local vision model | Verified on `slate-unified` 2026-12-28 (shapes + colours described) | Attach an image in the composer and ask about it; confirm the reply describes it without switching models. |
| TTS / STT (voice) | Parakeet Ultra ONNX STT + Chatterbox Nano v2 ONNX TTS in Rust `ort`/DirectML, catalog-driven Settings pickers, composer dictation, composer voice panel (listening/thinking/speaking/paused + title-bar pill), push-to-talk/VAD; no Python/CLI/cloud fallback | Live Rust round-trip re-verified 2026-12-28 (`SLATE_LIVE=1 cargo test --test voice_onnx_live`): Parakeet transcribed generated speech on DirectML (RTF 0.17 debug), TTS generated 24 kHz audio with the embedded default voice; mock UI states/screenshots verified | Open `Ctrl+M` or the composer voice button, confirm mic capture, transcript, dictation insert, audible reply, `Type instead` mute/resume, and the title-bar pill when minimized or on Settings; check `model_catalog` lists Parakeet + Chatterbox ready. |

Non-automatable / external items: Windows PowerShell script execution, real Ollama daemon state
(adopted vs spawned, restart/keep-alive, `OLLAMA_MODELS` environment), GPU/VRAM placement (`ollama ps`
`PROCESSOR` and `size_vram == size`), first-token latency and tok/s, packaged installer boot, and
microphone/audio devices. Record results here or in `docs/RELEASE-PLAN.md` when run.

## Voice assets (separate from Ollama)

Voice mode does not use Ollama models. Slate scans the configured Model folder (**Settings → Models → Model folder**, `modelRoot`) **read-only** via the `model_catalog` command and runs the two local ONNX engines in Rust through ONNX Runtime's DirectML execution provider:

- **Parakeet Ultra ONNX (STT):** download `beshkenadze/parakeet-ultra-onnx` from Hugging Face (https://huggingface.co/beshkenadze/parakeet-ultra-onnx, about 1.3 GB). Place the model in `<modelRoot>/stt/<folder>/` with `encoder-model*.onnx` (the installed `encoder-model.fp16.onnx` is accepted), `decoder_joint-model*.onnx`, `vocab.txt`, `config.json`. 16 kHz mono input; long recordings are split on silence into 15–24 s segments with ~2 s overlap. Licence CC-BY-4.0; the catalog descriptor records the attribution (NVIDIA Parakeet TDT, moondream, Olicorne, re-host), and the CC-BY attribution should be kept with any redistribution.
- **Chatterbox Nano v2 ONNX (TTS):** download `KitsuMate/chatterbox-nano-v2-onnx` from Hugging Face (https://huggingface.co/KitsuMate/chatterbox-nano-v2-onnx, about 1.9 GB). Place the model in `<modelRoot>/tts/<folder>/` with `onnx/speech_encoder.onnx`, `onnx/embed_tokens.onnx`, `onnx/language_model.onnx`, `onnx/conditional_decoder.onnx` + `conditional_decoder.onnx_data`, `tokenizer.json`, `tokenizer_config.json` (plus `manifest.json`/`SHA256SUMS` for optional verification). Four FP32 graphs run on DirectML (12 KV heads / head_dim 64 for Nano), output 24 kHz mono PCM. Licence MIT (Resemble AI Chatterbox; community ONNX export). Default voice is the embedded MIT reference clip from `onnx-community/chatterbox-ONNX` (see `src-tauri/assets/voice/NOTICE.md`); a `default_voice.wav` in the model folder overrides it. Voice cloning is metadata-only.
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
