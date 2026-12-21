# Setting up Slate on Windows

Target machine: Windows 10/11, GTX 1060 (6 GB), Ollama installed. Everything below is run in PowerShell.
Status: the shell scripts are tested on Linux against a fake `ollama`; the PowerShell scripts and the
Windows steps below have **not been run on Windows yet**. Report anything that differs.

## 1. Prerequisites

| Tool | Version | Notes |
|---|---|---|
| Node.js | 22 or newer | https://nodejs.org (LTS 22+) |
| Rust | stable, **MSVC** toolchain | https://rustup.rs. Needs "Visual Studio Build Tools" with the "Desktop development with C++" workload (MSVC + Windows SDK) |
| WebView2 runtime | any current | Preinstalled on Windows 11 and updated Windows 10. Otherwise https://developer.microsoft.com/microsoft-edge/webview2 |
| Ollama | 0.9.0 minimum, 0.17.4+ recommended | https://ollama.com/download. The recommended version is for Qwen3.5 (`slate-chat`); unverified |
| Git | any | to clone the bundle |

Open a new terminal after installing so PATH is refreshed, then run `scripts\preflight.ps1`. If PowerShell blocks
scripts: `powershell -ExecutionPolicy Bypass -File scripts\preflight.ps1`.

## 2. Get the code

```powershell
git clone slate.bundle slate
cd slate
npm install
```

(`npm ci` also works and is stricter.) The first Rust build downloads and compiles many crates; expect several minutes.

## 3. Run the app

```powershell
npm run tauri dev
```

Without Rust or Ollama you can still look at the UI against the mock backend: `npm run dev:mock`.

## 4. Import your local models into Ollama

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

## 5. Troubleshooting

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
