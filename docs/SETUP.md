# Setting up Slate on Windows

Target: Windows 10/11 with a GPU that supports the GPU-only policy (DXGI adapter with dedicated or shared GPU memory). Everything below is run in PowerShell.
The custom installer and PowerShell import/preflight scripts can be run on Windows; report anything that differs.

## 1. Prerequisites

| Tool | Version | Notes |
|---|---|---|
| Node.js | 22.12 or newer | https://nodejs.org (LTS 22+) |
| Rust | stable, **MSVC** toolchain | https://rustup.rs. Needs "Visual Studio Build Tools" with the "Desktop development with C++" workload (MSVC + Windows SDK) |
| WebView2 runtime | any current | Preinstalled on Windows 11 and updated Windows 10. Otherwise https://developer.microsoft.com/microsoft-edge/webview2 |
| Ollama | 0.9.0 minimum, 0.17.4+ recommended | https://ollama.com/download. The recommended version is for Qwen3.5 (`slate-chat`); unverified |
| Git | any | to clone the repository |

Open a new terminal after installing so PATH is refreshed, then run `scripts\preflight.ps1`. If PowerShell blocks
scripts: `powershell -ExecutionPolicy Bypass -File scripts\preflight.ps1`. The script covers Node, Rust, Ollama and the
local models; it does not check WebView2 or the Visual Studio C++ workload.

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

The custom setup window detects WebView2 Evergreen and Ollama (binary, startup/service, daemon), installs per-user to `%LOCALAPPDATA%\Programs\Slate` by default, creates Start Menu/Desktop shortcuts, writes Add/Remove Programs registration, and ships a clean uninstaller (`uninstall.exe --uninstall`, `--purge-data` to also remove Slate settings/history; workspaces, models, and Ollama data are never deleted). Double-clicking `uninstall.exe` defaults to uninstall. Prerequisite downloads require HTTPS and are only executed after a basic Windows-executable check; code signing is handled by the release workflow. Silent switches: `--silent`, `--dir <path>`, `--no-shortcuts`, `--no-desktop-shortcut`, `--no-start-menu-shortcut`, `--launch`, `--no-webview2`, `--install-ollama`, `--uninstall [--purge-data]`, `--help`, `--version`. Installer log: `%LOCALAPPDATA%\Slate\Logs\SlateSetup.log`.

The interactive window is a single 720x542 card with the Slate pixel wordmark and version badge. It shows live WebView2 and Ollama status (with **Re-check**), an editable install path with a native folder picker, shortcut/launch options, and a progress panel. Install/uninstall failures and blocked actions (for example closing during an install or installing while Slate is running) appear as persistent inline error text beside the buttons and are also logged; there are no transient toasts. When installation finishes, the only remaining button is **Done**, which closes the window. Upgrades reuse the existing install folder and keep Slate user data.

### Local voice engines (optional)

Voice mode runs entirely locally and needs two external tools plus model files. Slate does not download or silently substitute a cloud engine:

- **Speech-to-text:** whisper.cpp (`whisper-cli.exe`) and a ggml/gguf Whisper model. Configure the executable on `PATH` (or `SLATE_WHISPER_BIN`) and the speech model in **Settings → Voice**. See the `voice` rows in Settings for the resolved state.
- **Text-to-speech:** Piper (`piper.exe`) and at least one Piper ONNX voice under the configured model folder's `tts` directory (or `SLATE_PIPER_BIN` for the executable). Pick the voice in **Settings → Voice**.

If an executable or model is missing, starting voice mode fails with a clear local-engine error instead of sending audio anywhere. Microphone/speaker devices are selected in **Settings → Voice**. `Ctrl+M` opens the voice stage from the composer; the visualizer style (orb, wave, pillars) and push-to-talk/auto-speak/VAD options live in the same section.

Release workflow `.github/workflows/release.yml` builds this artifact on Windows and verifies the tag matches `package.json`; optional code signing uses repository secrets `WINDOWS_CERT_PFX_BASE64` (base64 `.pfx`) and `WINDOWS_CERT_PASSWORD` with `signtool`, signing both `slate.exe` before embedding and `SlateSetup.exe` after wrapping.

## 5. Import your local models into Ollama

Ollama owns its blob/manifest store (`OLLAMA_MODELS`, default `%USERPROFILE%\.ollama\models`); `ollama create` copies the referenced weights into that store, so budget disk space for a second copy. Your raw GGUF files stay where they are and are never modified.

The script reads `SLATE_MODEL_ROOT` or `-ModelRoot`; otherwise it auto-discovers a `Documents\*\models` folder that holds .gguf files, for example:

`%USERPROFILE%\Documents\Slate-Models\models`

Set `SLATE_MODEL_ROOT` in the terminal where you run the script (`$env:SLATE_MODEL_ROOT = 'D:\models'`) or pass `-ModelRoot "<models folder>"`. Make sure Ollama is installed and running (`ollama list` succeeds). If you want Ollama's store on another drive, set `OLLAMA_MODELS` in your user or Ollama service environment and restart Ollama before importing; Slate does not set it, including when it spawns `ollama serve`.

```powershell
scripts\import-local-models.ps1 -DryRun      # preview: shows found files and generated Modelfiles
scripts\import-local-models.ps1              # import + verify + smoke test
ollama list                                  # confirm the slate-* aliases exist
ollama show slate-chat                       # check details/capabilities
scripts\preflight.ps1                        # everything green?
```

`MANIFEST.json` is optional for the import script (it warns and skips checksum verification when absent) but required for Slate's Re-verify local manifest panel. Settings → General → Model folder is only for that panel and does not import models or configure Ollama; `import_local_models` is allowlist/ACL-only with no Rust handler yet, so importing is script-only.

Options: `-Force` (recreate), `-Only chat,vision`, `-SkipVerify` (ignore MANIFEST.json), `-NoFallback`, `-NoSmoke`.
Re-running is safe: existing `slate-*` models are skipped.
Details, model table, ownership and the manual verification matrix: [LOCAL_MODELS.md](LOCAL_MODELS.md).

Git Bash / WSL users can use `scripts/import-local-models.sh` and `scripts/preflight.sh` (same options in `--kebab-case`).

## 6. Troubleshooting

- **`ollama` not found**: reopen the terminal; check `where.exe ollama`.
- **Daemon not reachable at 127.0.0.1:11434**: start the Ollama app (tray icon) or run `ollama serve` in another window.
- **Port already in use / different port**: set `$env:OLLAMA_HOST` for Ollama and `$env:SLATE_OLLAMA_URL` for the preflight.
- **"model root not found"**: the folder differs on your machine; set `SLATE_MODEL_ROOT`.
- **"No GGUF found" for a model**: the script matches by name (`*Qwen3.5-4B*Q4_K_M*.gguf`, `*LFM2.5-230M*Q8_0*.gguf`,
  `*LFM2.5-1.2B*Nova*Q4_K_M*.gguf`, `*Qwen2.5-VL-3B*Q4_K_M*.gguf` + `*mmproj*Qwen2.5-VL-3B*Q8_0*.gguf`), searching sub-folders.
  Check file names. Missing chat/vision models fall back to the official Ollama library models (needs internet).
- **SHA-256 mismatch**: the file differs from `MANIFEST.json`. Re-copy it from the backup; do not import corrupted weights.
  `-SkipVerify` bypasses the check.
- **Re-verify fails with "no MANIFEST.json"**: expected when the model folder has no `MANIFEST.json`; the import script still works without it, Slate's Re-verify panel requires it.
- **Ollama store on another drive**: set `OLLAMA_MODELS` in the user/Ollama service environment and restart Ollama before running the import; Slate does not set it, even when it spawns `ollama serve`.
- **`ollama create` fails for slate-chat**: the script retries without `RENDERER`/`PARSER` lines. If it still fails, update Ollama.
- **slate-vision falls back to the official model**: expected if Ollama cannot use a separate mmproj file (see LOCAL_MODELS.md).
- **Out of VRAM / slow**: run `ollama ps`; `PROCESSOR` should say `100% GPU`. Models are created with `num_ctx 4096` for 6 GB;
  close other GPU apps (browsers, games). Ollama unloads idle models after 5 minutes.
- **Rust build errors about `link.exe` or Windows SDK**: install the Visual Studio Build Tools C++ workload and use the MSVC Rust toolchain
  (`rustup default stable-x86_64-pc-windows-msvc`).
- **Blank window**: install/repair the WebView2 runtime.
