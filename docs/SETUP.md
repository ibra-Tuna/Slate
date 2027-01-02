# Building and setting up Slate on Windows

> **Only want to use Slate?** Download the latest `SlateSetup.exe` (and its `.sha256`) from
> [the releases page](https://github.com/ibra-Tuna/Slate/releases/latest) and follow the first-run
> steps in the [README](../README.md#get-slate-windows). You do not need Node, Rust or the build
> tools below. This guide covers building from source, the installer, and the optional local voice models.

Target: Windows 10/11 with a graphics card that Ollama supports. Shared graphics memory alone does not mean Ollama uses the card; without a supported GPU only cloud models work (chat only). Everything below is run in PowerShell, except where a command says Bash.
The custom installer and PowerShell import/preflight scripts can be run on Windows; report anything that differs.

## 1. Prerequisites (source builds)

| Tool | Version | Notes |
|---|---|---|
| Node.js | 22.12 or newer | https://nodejs.org (LTS 22+) |
| Rust | stable, **MSVC** toolchain | https://rustup.rs. Needs "Visual Studio Build Tools" with the "Desktop development with C++" workload (MSVC + Windows SDK) |
| WebView2 runtime | any current | Preinstalled on Windows 11 and updated Windows 10. Otherwise https://developer.microsoft.com/microsoft-edge/webview2 |
| Ollama | 0.9.0 minimum, 0.17.4+ recommended | https://ollama.com/download. The recommended version is for Qwen3.5 (`slate-unified`); unverified |
| Git | any | to clone the repository |

Open a new terminal after installing so PATH is refreshed, then run `scripts\preflight.ps1`. If PowerShell blocks
scripts: `powershell -ExecutionPolicy Bypass -File scripts\preflight.ps1`. The script covers Node (>= 22.12), Rust, Ollama and the
local models (`slate-unified` required; `slate-router` and legacy aliases optional warnings); it does not check WebView2 or the Visual Studio C++ workload.

## 2. Get the code

```powershell
git clone https://github.com/ibra-Tuna/Slate slate
cd slate
npm install
```

(`npm ci` also works and is stricter.) The first Rust build downloads and compiles many crates; expect several minutes.

## 3. Run the app

```powershell
npm run tauri dev
```

Without Rust or Ollama you can still look at the UI against the mock backend: `npm run dev:mock`.

## 4. Build the Windows installer (SlateSetup.exe)

The release artifact is the custom branded bootstrapper in `installer/`, not an NSIS skin:

```powershell
npm run installer:build   # builds slate.exe, embeds it, outputs dist/SlateSetup.exe
npm run installer:test    # bootstrapper unit tests (stub payload in debug)
```

The custom setup window detects WebView2 Evergreen and Ollama (binary, startup/service, daemon), installs per-user to `%LOCALAPPDATA%\Programs\Slate` by default, creates Start Menu/Desktop shortcuts (an update keeps the Desktop shortcut if you deleted it), writes Add/Remove Programs registration, installs `LICENSE` and `THIRD-PARTY-NOTICES.txt` beside `slate.exe`, and ships a clean uninstaller (`uninstall.exe --uninstall`; `--purge-data` also removes Slate settings, chat history and Slate's saved cloud API keys from Windows Credential Manager; workspaces, models, and Ollama data are never deleted). Uninstall removes `slate.exe` first and stops before touching shortcuts or the Windows entry if Slate is still running. If a newer Slate is installed, the interactive setup asks before installing an older version and silent installs refuse unless `--allow-downgrade` is given. Double-clicking `uninstall.exe` defaults to uninstall. Prerequisite downloads (WebView2, and Ollama only with `--install-ollama`) require HTTPS, are saved to a fresh per-run folder, are kept locked while checked, and must pass both an executable-header check and a Windows Authenticode signature check for Microsoft Corporation (WebView2) or Ollama (Ollama); `SLATE_WEBVIEW2_URL` and `SLATE_OLLAMA_INSTALLER_URL` are read only by development builds. Silent switches: `--silent`, `--dir <path>`, `--no-shortcuts`, `--no-desktop-shortcut`, `--desktop-shortcut`, `--no-start-menu-shortcut`, `--launch`, `--no-webview2`, `--install-ollama`, `--allow-downgrade`, `--uninstall [--purge-data]`, `--help`, `--version`. Installer log: `%LOCALAPPDATA%\Slate\Logs\SlateSetup.log`.

When you browse to a folder in the setup window, Slate is installed into a `Slate` subfolder of it (unless the folder is already named `Slate`). A typed folder that already contains another program's `uninstall.exe` or `DirectML.dll` but no `slate.exe` is refused. A custom install folder outside your user profile has its permissions restricted to the current user, SYSTEM and Administrators.

The interactive window is a single 720x542 card with the Slate pixel wordmark and version badge. It shows live WebView2 and Ollama status (with **Re-check**), an editable install path with a native folder picker, shortcut/launch options, and a progress panel. Install/uninstall failures and blocked actions (for example closing during an install or installing while Slate is running) appear as persistent inline error text beside the buttons and are also logged; there are no transient toasts. Pressing **Cancel** is only possible before files start to be copied; once copying starts Cancel is disabled, and cancelling an update never uninstalls an existing Slate. When installation finishes, the only remaining button is **Done**, which closes the window (any warnings, such as an API key that could not be removed on uninstall, are shown there). Upgrades reuse the existing install folder and keep Slate user data.

### Local voice engines (Parakeet Ultra ONNX + Chatterbox Nano v2 ONNX, optional)

Voice mode runs entirely locally in Rust through ONNX Runtime's **DirectML** execution provider; there is no Python runtime, no CLI engine and no cloud fallback. The Windows installer ships `DirectML.dll` beside `slate.exe`. Slate does not download models; both voice models are a separate download you place in your model folder:

| Engine | Download page | Version / files | Download size | Licence |
|---|---|---|---|---|
| Speech-to-text: Parakeet Ultra ONNX (0.6B FastConformer TDT, English) | [huggingface.co/beshkenadze/parakeet-ultra-onnx](https://huggingface.co/beshkenadze/parakeet-ultra-onnx) | moondream post-train of NVIDIA `parakeet-tdt-0.6b-v3`; ONNX export from `Olicorne/parakeet-tdt-0.6b-v3-ultra-onnx`; `encoder-model.fp16.onnx` (1.22 GB), `decoder_joint-model.onnx` (72.5 MB), `vocab.txt`, `config.json` | about 1.3 GB | CC-BY-4.0 (attribution: NVIDIA Parakeet TDT, moondream, Olicorne, re-host) |
| Text-to-speech: Chatterbox Nano v2 ONNX (110M, English) | [huggingface.co/KitsuMate/chatterbox-nano-v2-onnx](https://huggingface.co/KitsuMate/chatterbox-nano-v2-onnx) | community ONNX export of Resemble AI's Chatterbox Nano (checkpoint `71ccd1d`); FP32 / GPU layout in `onnx/`: `speech_encoder.onnx` (552 MB), `embed_tokens.onnx` (175 MB), `language_model.onnx` (386 MB), `conditional_decoder.onnx` + `conditional_decoder.onnx_data` (1.9 MB + 769 MB); `tokenizer.json`, `tokenizer_config.json` | about 1.9 GB | MIT (Resemble AI Chatterbox; default embedded voice `onnx-community/chatterbox-ONNX`) |

Together the two folders are about 3.2 GB. Download the files from those pages (keep each model's `LICENSE` file) and arrange the Model folder like this:

```
<modelRoot>/
  stt/
    parakeet-ultra/
      encoder-model.fp16.onnx
      decoder_joint-model.onnx
      vocab.txt
      config.json
      LICENSE
  tts/
    chatterbox-nano-v2/
      onnx/
        speech_encoder.onnx
        embed_tokens.onnx
        language_model.onnx
        conditional_decoder.onnx
        conditional_decoder.onnx_data
      tokenizer.json
      tokenizer_config.json
      manifest.json
      SHA256SUMS
      LICENSE
  default_voice.wav          (optional; overrides the embedded default reference voice)
```

Then configure Slate:

- **Model folder:** set **Settings → Models → Model folder** (`modelRoot`) to the folder above (the one containing `stt/` and `tts/`). On the owner's machine this is persisted as `E:\Local Models\models` (the code default stays portable/empty; there is no hardcoded drive letter in source). Slate reads this folder read-only for the local voice engines, the model catalog and `MANIFEST.json` verification.
- **Speech-to-text:** a Parakeet-TDT ONNX folder under `<modelRoot>/stt`, e.g. `stt/parakeet-ultra/` containing `encoder-model*.onnx` (the installed FP16 encoder is accepted), `decoder_joint-model*.onnx`, `vocab.txt` and `config.json`.
- **Text-to-speech:** a Chatterbox 4-graph ONNX folder under `<modelRoot>/tts`, e.g. `tts/chatterbox-nano-v2/` containing `onnx/speech_encoder.onnx`, `onnx/embed_tokens.onnx`, `onnx/language_model.onnx`, `onnx/conditional_decoder.onnx` + `.onnx_data`, `tokenizer.json` and `tokenizer_config.json`. The built-in default reference voice is embedded in Slate (MIT, `onnx-community/chatterbox-ONNX`); a `default_voice.wav` in the model folder overrides it. Voice cloning is metadata-only in this release.
- **Catalog:** **Settings → Voice** lists models from the read-only `model_catalog` scan; once both folders are right, Parakeet and Chatterbox show as ready. Custom folders can add `slate-model.json`; local OpenAI-compatible servers use `<modelRoot>/local-servers.json`. See [LOCAL_MODELS.md](LOCAL_MODELS.md) for schemas.
- **Dictation and voice mode:** the microphone button in the composer inserts finalized transcripts into the message draft without sending and sending flushes any pending utterance; click it again to stop/cancel. `Ctrl+M` (or the composer voice button) replaces the composer with the in-flow voice panel (orb / wave / pillars, push-to-talk, VAD, auto-speak). `Type instead` shows the text composer, mutes the mic and shows a `Use voice` control to resume; minimize moves the session to the title-bar pill. A voice session owns the tab+conversation where it started: switching tabs/chats keeps speech with the owner (auto-speak pauses off-owner) and **Move here** returns ownership to the active chat. Hands-free barge-in works while Slate generates or speaks: speaking stops the owner conversation's response and playback, then captures the new request; an echo probe (brief playback pause + adaptive noise/echo gate) rejects Slate's own voice and ordinary noise, so loud open speakers or a noisy room can make a quiet interruption less reliable than headphones or a close microphone. `Space`, **Interrupt** and push-to-talk remain manual alternatives. **Settings → Voice** is the single home for devices, gain, VAD, visualizer style, models and auto-speak.
- **GPU policy:** voice uses DirectML only; if DirectML or the model folder is missing, starting a session fails with a clear typed error instead of falling back to an old CLI engine. Old `whisper`/`piper` engine strings from v0.4.x settings are migrated to `parakeet`/`chatterbox` on load; `SLATE_WHISPER_*` / `SLATE_PIPER_*` overrides are no longer read.

Release workflow `.github/workflows/release.yml` builds this artifact on Windows after the same CI checks as every change, verifies the tag matches `package.json`, writes `dist/SlateSetup.exe.sha256`, attests build provenance with GitHub's `actions/attest-build-provenance`, and publishes both files. Releases are **currently unsigned**: the signing steps only run when repository secrets `WINDOWS_CERT_PFX_BASE64` (base64 `.pfx`) and `WINDOWS_CERT_PASSWORD` are configured, and they are passed only to the decode/sign steps that need them (signing `slate.exe` before embedding and `SlateSetup.exe` after wrapping). Without a certificate Windows SmartScreen may warn; verify the SHA-256 and the attestation instead (`Get-FileHash .\SlateSetup.exe -Algorithm SHA256`, `gh attestation verify SlateSetup.exe --repo ibra-Tuna/Slate`).

## 5. Import your local models into Ollama

Ollama owns its blob/manifest store (`OLLAMA_MODELS`, default `%USERPROFILE%\.ollama\models`); `ollama create` copies the referenced weights into that store, so budget disk space for a second copy. Your raw GGUF files stay where they are and are never modified.

The script reads `SLATE_MODEL_ROOT` or `-ModelRoot`; otherwise it auto-discovers a `Documents\*\models` folder that holds .gguf files, for example:

`%USERPROFILE%\Documents\Slate-Models\models`

Set `SLATE_MODEL_ROOT` in the terminal where you run the script (`$env:SLATE_MODEL_ROOT = 'D:\models'`) or pass `-ModelRoot "<models folder>"`. Make sure Ollama is installed and running (`ollama list` succeeds). If you want Ollama's store on another drive, set `OLLAMA_MODELS` in your user or Ollama service environment and restart Ollama before importing; Slate does not set it, including when it spawns `ollama serve`.

```powershell
scripts\import-local-models.ps1 -DryRun      # preview: shows found files and generated Modelfiles
scripts\import-local-models.ps1              # import duplicated model + aliases; verify capabilities; smoke test
ollama list                                  # confirm slate-unified, slate-router and compatibility aliases exist
ollama show slate-unified                    # check projector + completion/vision/tools/thinking
scripts\preflight.ps1                        # everything green?
```

`MANIFEST.json` is optional for the import script (it warns and skips checksum verification when absent, and refuses a `MANIFEST.json` that exists but cannot be read), but it is required for Slate's Re-verify local manifest panel. **Settings → Models → Model folder** is used by Slate's Re-verify panel, the local model catalog and the local voice engines; it does not import models or configure Ollama (`import_local_models` is allowlist/ACL-only with no Rust handler yet, so importing is script-only).

Options: `-Force` (recreate), `-Only unified,router`, `-SkipVerify` (ignore MANIFEST.json), `-NoFallback` (accepted for compatibility; no official fallback is ever pulled), `-NoSmoke`.
Re-running is safe: existing `slate-unified` and `slate-router` models are skipped, and the compatibility aliases are refreshed to point at `slate-unified`. `slate-router` is optional: when no local GGUF is found it is reported as skipped and does not fail the import; `preflight` reports it and the legacy aliases as warnings. Raw `tool\` and `vision\` GGUFs stay on disk untouched.
Details, model table, ownership and the manual verification matrix: [LOCAL_MODELS.md](LOCAL_MODELS.md).

Git Bash / WSL users can use `scripts/import-local-models.sh` and `scripts/preflight.sh` (same options in `--kebab-case`).

## 6. Troubleshooting

- **`ollama` not found**: reopen the terminal; check `where.exe ollama`.
- **Daemon not reachable at 127.0.0.1:11434**: start the Ollama app (tray icon) or run `ollama serve` in another window.
- **Port already in use / different port**: set `$env:OLLAMA_HOST` for Ollama and `$env:SLATE_OLLAMA_URL` for the preflight.
- **"model root not found"**: the folder differs on your machine; set `SLATE_MODEL_ROOT`.
- **"No GGUF found" for a model**: the script matches by name (`*Qwen3.5-4B*Q4_K_M*.gguf` + `*mmproj*Qwen3.5-4B*BF16*.gguf`, `*LFM2.5-230M*Q8_0*.gguf`), searching sub-folders.
  Check file names. `slate-unified` is required; a missing router GGUF is skipped as optional. The script never falls back to official Ollama library models (owner decision D-4).
- **SHA-256 mismatch**: the file differs from `MANIFEST.json`. Re-copy it from the backup; do not import corrupted weights.
  `-SkipVerify` bypasses the check.
- **"MANIFEST.json cannot be read"**: the file exists but is not valid JSON. Fix or replace it; the import stops instead of installing unchecked files. `-SkipVerify` bypasses the check.
- **Re-verify fails with "no MANIFEST.json"**: expected when the model folder has no `MANIFEST.json`; the import script still works without it, Slate's Re-verify panel requires it.
- **Ollama store on another drive**: set `OLLAMA_MODELS` in the user/Ollama service environment and restart Ollama before running the import; Slate does not set it, even when it spawns `ollama serve`.
- **`ollama create` fails for slate-unified**: the script retries without `RENDERER`/`PARSER` lines. If it still fails, update Ollama or check the mmproj file and SHA-256.
- **`slate-unified` was not created / vision missing**: the script verifies `ollama show slate-unified` reports projector + `vision`/`tools`/`thinking` and removes the tag on failure; fix the GGUF/projector pair rather than pulling an official model.
- **Out of VRAM / slow**: run `ollama ps`; `PROCESSOR` should say `100% GPU`. Models are created with `num_ctx 4096` for 6 GB;
  close other GPU apps (browsers, games). Ollama unloads idle models after 5 minutes. Settings →
  Models → **Free GPU memory** unloads running Ollama models; General → **Auto context** caps the
  effective context below the ceiling when free VRAM is tight (turn it off to keep the manual
  ceiling); **Memory profile** controls idle voice-engine eviction and how many conversation bodies
  stay in RAM.
- **Rust build errors about `link.exe` or Windows SDK**: install the Visual Studio Build Tools C++ workload and use the MSVC Rust toolchain
  (`rustup default stable-x86_64-pc-windows-msvc`).
- **Blank, white or stuck startup window**: install/repair the WebView2 runtime. If the window still
  stays blank or stuck, relaunch Slate with `--safe-mode` (or `--disable-gpu`) to start WebView2
  without GPU compositing. If it keeps happening, open Settings → About → **Reset WebView cache**
  and restart; this removes only the `EBWebView` cache, not settings or conversations. A launch that
  failed to finish shows a notice on the next start with the same recovery hint.
