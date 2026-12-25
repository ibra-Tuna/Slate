<p align="center">
  <img src="assets/banner/slate-banner.png" alt="Slate — a local-first AI coding workspace" width="100%">
</p>

<h1 align="center">Slate: a local AI coding agent for Windows and Ollama</h1>

<p align="center">
  <strong>Slate</strong> is a free, open-source (MIT) local-first AI coding workspace for Windows 10/11.
  Chat with your own Ollama models and let an agent work in your project. Slate asks before it edits
  a file or runs a command, unless you allow that for the session. Cloud models are optional and
  chat-only for now.
</p>

<p align="center">
  <a href="https://github.com/ibra-Tuna/Slate/releases/latest"><strong>Download Slate 0.5.0</strong></a>
  &nbsp;·&nbsp; <a href="#get-slate-windows">Install in three steps</a>
  &nbsp;·&nbsp; <a href="docs/SHORTCUTS.md">Keyboard shortcuts</a>
  &nbsp;·&nbsp; <a href="docs/SCREENSHOTS.md">Screenshots</a>
</p>

<p align="center">
  <a href="https://github.com/ibra-Tuna/Slate/actions/workflows/ci.yml"><img src="https://github.com/ibra-Tuna/Slate/actions/workflows/ci.yml/badge.svg" alt="CI"></a>
  <a href="https://github.com/ibra-Tuna/Slate/releases/latest"><img src="https://img.shields.io/github/v/release/ibra-Tuna/Slate?label=release" alt="Release"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-blue.svg" alt="License: MIT"></a>
</p>

<p align="center">
  <img src="docs/screenshots/03-agent-approval.png" alt="Slate showing an agent approval card before a change is applied" width="100%">
</p>

## Before you download (v0.5.0)

- **System:** Windows 10 or 11 x64 with the Microsoft Edge WebView2 runtime (included in current Windows; the setup checks for it).
- **Ollama:** 0.9.0 or newer. Local model folders are optional; assigning a model folder enables the model catalog and local voice.
- **GPU:** local Ollama models need a GPU that Ollama supports for the intended local-first experience (CUDA on an NVIDIA card is recommended). Slate's local voice engines require the DirectML GPU runtime; the installer ships `DirectML.dll`.
- **Installer:** `SlateSetup.exe` is about **63 MB**, per-user, **unsigned** (Windows SmartScreen may warn; verify the SHA-256 checksum in the v0.5.0 release notes).
- **Models are separate:** Ollama models and the two local voice model folders (Parakeet Ultra ONNX + Chatterbox Nano v2 ONNX, about 3.2 GB total, not bundled) are downloaded separately. Slate never downloads models for you.
- **Cloud is opt-in and chat-only:** keys stay in the OS keychain (Windows Credential Manager) and are used only in the Rust core; the agent needs a local model.

### Known critical issues in v0.5.0

A third-party audit dated 25 December 2026 found four critical issues. Until a follow-up release fixes them:

1. **Startup overwrite risk:** with **Startup → New session**, reopening an existing project folder can overwrite the folder's last saved conversation. Set **Settings → Interface → Startup → Restore last** and use that until the fix ships.
2. **Untrusted project folders:** do not open folders received as an archive/share from someone else, or subfolders of a stranger's project. A project's git settings can start a program when the folder opens.
3. **Checkpoint restore and ignored files:** restoring a checkpoint can overwrite or delete Git-ignored files such as `.env`. Copy those files elsewhere before restoring.
4. **Revert file:** reverting one hunk and then reverting the whole file can wipe later hand-written changes. Commit your work with Git before using **Revert file**.

These warnings are repeated in the v0.5.0 release notes. Full findings are being tracked separately from the product documentation.

## Contents

- [Built around your code](#built-around-your-code)
- [Everything in one window](#everything-in-one-window)
- [Get Slate (Windows)](#get-slate-windows)
- [Facts and common questions](#facts-and-common-questions)
- [Under the hood](#under-the-hood)
- [Documentation](#documentation)
- [Development](#development)
- [Contributing](#contributing)
- [License](#license)

## Built around your code

| Local by default | An agent that asks first | Review, then keep |
| :--- | :--- | :--- |
| Chat with Ollama models and do everything locally, or opt into a cloud model for chat. Use one model for everything, or give chat, tools and images a model each — Slate picks the right one for every request. | Read files, edit files, and run commands. You approve or deny each edit and command, or allow that for the session; step limits and loop detection stop a run that gets stuck. OS actions (open apps/folders, run PowerShell) use the same approval cards. | Inline diffs and a Review pane with per-hunk and per-file revert, Approve / Reject, and checkpoints you can restore with an automatic safety copy. |

## Everything in one window

| Feature | What you get |
| :--- | :--- |
| **Runtime telemetry** | See where your model runs: graphics card name, free memory, and whether the model fits on the GPU, spills into slower system memory, or runs on CPU. No invented VRAM figures. |
| **Model manager** | Capability badges (tools, thinking, vision), context size, load / unload, default model, and provider-normalized metadata. |
| **Optional cloud models** | OpenAI, Anthropic, OpenRouter, Groq, or any OpenAI-compatible endpoint. Your key stays in the Windows Credential Manager and is proxied by the Rust core. Chat only for now: the agent needs a local model. |
| **Local voice and dictation** | Dictate a message or talk to your model. Speech runs on your own computer with Parakeet Ultra ONNX speech-to-text and Chatterbox Nano v2 ONNX text-to-speech through Rust/ONNX Runtime DirectML. The two voice models are a separate download. The composer mic button inserts speech into the message without sending; `Ctrl+M` opens the orb / wave / pillars voice stage. |
| **OS-aware actions** | The agent receives live OS/shell/workspace context and can create folders, open apps or paths, and run approval-gated PowerShell — with allowed-folder rules and approved targets shown on the card. |
| **Local model catalog** | Read-only scan of the configured model folder for Ollama models, Parakeet/Chatterbox ONNX models, custom `slate-model.json` folders and local OpenAI-compatible servers. |
| **Workspace tools** | Windowed file tree, read-only code / Markdown / image preview, sandboxed grep, and one-click recovery for missing folders. |
| **Built-in terminal** | Docked or collapsed, with splitter resize. |
| **Twelve themes** | Dark, OLED, tinted darks, and light tones; density, font size, motion presets. |
| **Keyboard-first and persistent** | Command palette (`Ctrl+K`), global shortcuts, autosave, and restore-last for tabs, conversations and drafts. |

> **Not built yet:** the dev-server/preview proxy pane, worktree tabs, cloud-agent tools, skills/MCP, and runtime subagents. See [docs/OPENCODE-GAP-MATRIX.md](docs/OPENCODE-GAP-MATRIX.md) for the OpenCode comparison.

## Get Slate (Windows)

1. Install [Ollama](https://ollama.com) (0.9.0 or newer) and start it.
2. Download [`SlateSetup.exe`](https://github.com/ibra-Tuna/Slate/releases/latest) and run it. The setup checks for WebView2 and Ollama and installs for your user account only (default `%LOCALAPPDATA%\Programs\Slate`). You can remove Slate again from Windows Settings or the Start Menu uninstaller.
3. Pull a model in **Models** (for example `qwen3.5:4b` or one of the `slate-*` aliases below), open a project folder, and start a thread. Choose models and context in **Models** / **Settings → General**.

Already have GGUF files? Import them into Ollama with `scripts\import-local-models.ps1 -DryRun` (then without `-DryRun`) to create the `slate-chat`, `slate-router`, `slate-tool`, and `slate-vision` aliases from `modelfiles/`. See [docs/LOCAL_MODELS.md](docs/LOCAL_MODELS.md).

**Local voice (optional):** in **Settings → General → Model folder** (`modelRoot`), point Slate at a folder containing `stt/<parakeet folder>` and `tts/<chatterbox folder>`. The engines, file contracts and custom model descriptors are documented in [docs/LOCAL_MODELS.md](docs/LOCAL_MODELS.md) and [docs/SETUP.md](docs/SETUP.md). There is no Python runtime, no CLI engine and no cloud voice fallback; if DirectML or the models are missing, voice stays gated with a clear error.

> **v0.4.1 errata:** v0.4.1 shipped a placeholder whisper.cpp / Piper CLI path. Those engines were never the intended stack and are removed in v0.5.0; use the Parakeet Ultra ONNX + Chatterbox Nano v2 ONNX model folders above.

<details>
<summary>Build from source</summary>

**Prerequisites:** Node 22.12 (>= 22.12), Rust stable with the **MSVC** toolchain, Visual Studio C++ build tools / Windows SDK, WebView2, and Ollama >= 0.9.0. `scripts\preflight.ps1` checks Node/Rust/Ollama/models; full details in [docs/SETUP.md](docs/SETUP.md).

```powershell
npm ci
npm run installer:build  # custom branded dist/SlateSetup.exe (app payload + DirectML runtime + bootstrapper)
```

`npm run tauri:build` still produces the standard Tauri NSIS bundle when needed. The custom bootstrapper lives in `installer/` and embeds `src-tauri/target/release/slate.exe` plus `DirectML.dll`; see [docs/SETUP.md](docs/SETUP.md) for its switches and signing notes.

</details>

## Facts and common questions

- **Is Slate free?** Yes. Slate is free and open source under the MIT license.
- **What do I need to run it?** Windows 10/11 x64, the WebView2 runtime, Ollama 0.9.0 or newer, and a GPU that Ollama supports for local models. Local voice needs the DirectML GPU runtime (the installer ships `DirectML.dll`).
- **How big is it?** The v0.5.0 `SlateSetup.exe` is about 63 MB. Ollama models and the two local voice model folders (about 3.2 GB) are separate downloads.
- **Does it work without a graphics card?** Slate launches without one and you can use cloud chat if you configure a provider, but local models and the local agent are built for a supported GPU, and local voice requires DirectML.
- **Can Slate use OpenAI or Anthropic models?** Yes, for chat only in v0.5.0; the agent needs a local model.
- **Does Slate send my code to the internet?** Not when you use local models. Cloud requests happen only for models you explicitly configure, and API keys stay in the OS keychain.

## Under the hood

Tauri v2 (Rust, `src-tauri/`) owns the process boundary, Ollama client, agent tool runner and allowlist, persistence, model catalog, local ONNX voice engines and terminal. The React 19 + Vite frontend (`src/`) talks to it over generated, typed IPC bindings and streams chat over channels; a mock backend implements the same contract for browser development and tests. There is no HTTP backend.

## Documentation

| Guide | Reference |
| :--- | :--- |
| [docs/SETUP.md](docs/SETUP.md) — setup, build & first run | [docs/PROVIDERS.md](docs/PROVIDERS.md) — cloud providers & keys |
| [docs/LOCAL_MODELS.md](docs/LOCAL_MODELS.md) — GGUF import, local catalog & voice models | [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) · [IPC.md](IPC.md) — architecture & IPC contract |
| [docs/PERF.md](docs/PERF.md) — performance notes & measurements | [docs/UI-CONTRACT.md](docs/UI-CONTRACT.md) — UI & accessibility contract |
| [docs/SCREENSHOTS.md](docs/SCREENSHOTS.md) — screenshot gallery | [docs/OPENCODE-GAP-MATRIX.md](docs/OPENCODE-GAP-MATRIX.md) — OpenCode comparison |
| [docs/PLAN.md](docs/PLAN.md) · [docs/ROADMAP.md](docs/ROADMAP.md) — status & roadmap | [CHANGELOG.md](CHANGELOG.md) · [CONTRIBUTING.md](CONTRIBUTING.md) — releases & contributing |

## Development

```sh
npm ci
npm run dev:mock        # browser mock backend
npm run tauri:dev       # full desktop app
npm test -- --run
npm run test:e2e
npm run build
```

Quality gates: `npm run check:tokens`, `npm run check:icons`, `npm run check:size`, `npm run check:secrets`.

> **v0.4.1 voice errata:** the v0.4.1 notes mentioned whisper.cpp/Piper placeholders. v0.5.0 removes them and ships only Parakeet Ultra ONNX + Chatterbox Nano v2 ONNX (Rust `ort`/DirectML) with an adapter-based local model catalog, OS-aware actions and the OpenCode gap matrix in [docs/OPENCODE-GAP-MATRIX.md](docs/OPENCODE-GAP-MATRIX.md).

Windows is the primary target. Linux bundles are configured but not regularly tested; macOS is untested.

## Contributing

Issues and pull requests are welcome. See [CONTRIBUTING.md](CONTRIBUTING.md) for guidelines, and [docs/SETUP.md](docs/SETUP.md) for a local dev setup.

## License

[MIT](LICENSE) © 2026 Ibra
