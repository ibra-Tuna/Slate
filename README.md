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
  <a href="https://github.com/ibra-Tuna/Slate/releases/latest"><strong>Download Slate (Beta)</strong></a>
  &nbsp;·&nbsp; <a href="#get-slate-windows">Get started</a>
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

## Before you download (v0.5.0 Beta)

All releases are currently published as **beta builds** (labelled `(Beta)` on the [releases page](https://github.com/ibra-Tuna/Slate/releases)); `releases/latest` points to the newest beta. Back up your data before upgrading and keep a copy of files you edit.

- **System:** Windows 10 or 11 x64 with the Microsoft Edge WebView2 runtime (included in current Windows; the setup checks for it).
- **Graphics card:** local Ollama models need a graphics card that Ollama supports (CUDA on an NVIDIA card is recommended). Without one, only cloud models work, and those are chat-only for now.
- **Ollama:** 0.9.0 or newer. Local model folders are optional; assigning a model folder enables the model catalog and local voice.
- **Local voice:** Slate's local voice engines require the DirectML GPU runtime; the installer ships `DirectML.dll`. The voice models themselves are a separate download (about 3.2 GB).
- **Installer:** `SlateSetup.exe` is about **63 MB**, per-user, and **unsigned** (Windows SmartScreen may warn). Each release publishes `SlateSetup.exe.sha256` and a GitHub build attestation; after downloading, check the hash (see [Get Slate](#get-slate-windows)).
- **Models are separate:** Ollama models and the two local voice model folders (Parakeet Ultra ONNX + Chatterbox Nano v2 ONNX, about 3.2 GB total, not bundled) are downloaded separately. Slate never downloads models for you.
- **Cloud is opt-in and chat-only:** keys stay in the OS keychain (Windows Credential Manager) and are used only in the Rust core; the agent and image input need a local model.

### Audit updates in the upcoming v0.5.1 Beta

**v0.5.1 Beta** (tag `v0.5.1-beta`) will close the findings from the 25 December 2026 third-party audit, including the four critical issues previously listed here: startup no longer overwrites a project's saved conversation, opening untrusted project folders no longer runs their Git settings, checkpoint restore leaves ignored files such as `.env` alone, and revert keeps later hand-written edits. It also adds backup and restore for your settings, tabs, conversations and attachments (**Settings → About → Back up everything / Restore from backup**), an on-demand update check (**Settings → About → Check for updates**; it asks GitHub only when you press it and never installs by itself), remembered **Always** permissions management, readable error reporting, and the performance, keyboard, voice and accessibility fixes recorded finding by finding in [AUDIT_REMEDIATION.md](AUDIT_REMEDIATION.md).

Because this is a beta, back up your data before upgrading (**Settings → About → Back up everything**) and keep a copy of files you edit. Issues are welcome on the repository issue tracker; security problems go through [SECURITY.md](SECURITY.md).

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
| Chat with Ollama models and do everything locally, or opt into a cloud model for chat. Use one model for everything, or give chat, tools and images a model each — Slate picks the right one for every request. | Read files, edit files, and run commands. Slate asks before it changes a file or runs a command, unless you allow that action for the session. The approval card offers **Approve**, **Allow for this session**, and **Deny**, plus **Always** for safe OS actions such as opening an app or creating a folder in the workspace. Step limits and loop detection stop a run that gets stuck. OS actions (open apps/folders, run PowerShell) use the same approval cards. | Inline diffs and a Review pane with "Mark as reviewed", per-hunk, per-file and per-turn revert (each saves a checkpoint first), and checkpoints you can restore with an automatic safety copy. |

## Everything in one window

| Feature | What you get |
| :--- | :--- |
| **Runtime telemetry** | See where your model runs: graphics card name, free memory, and whether the model fits on the GPU, spills into slower system memory, or runs on CPU. No invented VRAM figures. |
| **Model manager** | Capability badges (tools, thinking, vision), context size, unload, default model, and provider-normalized metadata. |
| **Optional cloud models** | OpenAI, Anthropic, OpenRouter, Groq, or any OpenAI-compatible endpoint. Your key stays in the Windows Credential Manager and is proxied by the Rust core. chat only for now: the agent and images need a local model. |
| **Local voice and dictation** | Dictate a message or talk to your model with local Parakeet Ultra ONNX speech-to-text and Chatterbox Nano v2 ONNX text-to-speech through Rust/ONNX Runtime DirectML. The two voice models are a separate download; setup steps are in [docs/SETUP.md](docs/SETUP.md#local-voice-engines-parakeet-ultra-onnx--chatterbox-nano-v2-onnx-optional). The composer mic button inserts speech into the message without sending; `Ctrl+M` opens the voice stage. |
| **OS-aware actions** | The agent receives live OS/shell/workspace context and can create folders, open apps or paths, and run approval-gated PowerShell — with allowed-folder rules and approved targets shown on the card. |
| **Local model catalog** | Read-only scan of the configured model folder for Ollama models, Parakeet/Chatterbox ONNX models, custom `slate-model.json` folders and local OpenAI-compatible servers. |
| **Workspace tools** | Windowed file tree, read-only code / Markdown / image preview, sandboxed grep, and one-click recovery for missing folders. |
| **Built-in terminal** | Docked or collapsed, with splitter resize. |
| **Twelve themes** | Dark, OLED, tinted darks, and light tones; density, font size, motion presets. |
| **Keyboard-first and persistent** | Command palette (`Ctrl+K`), global shortcuts, autosave, and restore-last for tabs, conversations and drafts. |

> **Not built yet:** the dev-server/preview proxy pane, worktree tabs, cloud-agent tools, skills/MCP, and runtime subagents. Cloud models are chat only for now; the agent and images need a local model. See [docs/OPENCODE-GAP-MATRIX.md](docs/OPENCODE-GAP-MATRIX.md) for the OpenCode comparison.

## Get Slate (Windows)

1. Install [Ollama](https://ollama.com/download/windows) (0.9.0 or newer) and start it.
2. Download [`SlateSetup.exe`](https://github.com/ibra-Tuna/Slate/releases/latest) and its `SlateSetup.exe.sha256` from the latest beta release. The installer is **unsigned**, so Windows SmartScreen may warn. In PowerShell, next to the download, check the hash before running it:

   ```powershell
   Get-FileHash .\SlateSetup.exe -Algorithm SHA256
   Get-Content .\SlateSetup.exe.sha256
   ```

   The two values must match. Optionally verify the build attestation with `gh attestation verify SlateSetup.exe --repo ibra-Tuna/Slate`. Run the setup; it checks for WebView2 and Ollama and installs for your user account only (default `%LOCALAPPDATA%\Programs\Slate`). You can remove Slate again from Windows Settings or the Start Menu uninstaller.
3. Start Slate, open **Models**, and pull **`qwen3.5:4b`** (about 5.9 GB including its vision projector; it needs roughly 6 GB of graphics memory). The agent needs a model with the **tools** badge; `qwen3.5:4b` has tools, thinking and vision. Local models need a graphics card that Ollama supports; without one, only cloud models work (chat only).
4. Click **Open a project folder** and pick your project, then send a first request in the composer (for example, "Summarise this project"). When the agent proposes a file edit or a command, review the change on the approval card and choose **Approve** or **Deny** (or **Allow for this session** for that tool in this session).

Already have GGUF files? Import them into Ollama with `scripts\import-local-models.ps1 -DryRun` (then without `-DryRun`) to create the `slate-chat`, `slate-router`, `slate-tool`, and `slate-vision` aliases from `modelfiles/`. Router and tool models are optional. See [docs/LOCAL_MODELS.md](docs/LOCAL_MODELS.md).

**Local voice (optional):** in **Settings → General → Model folder** (`modelRoot`), point Slate at a folder containing `stt/<parakeet folder>` and `tts/<chatterbox folder>`; the two voice models are a separate download, and the exact download pages, sizes, licences and folder layout are in [docs/SETUP.md](docs/SETUP.md#local-voice-engines-parakeet-ultra-onnx--chatterbox-nano-v2-onnx-optional). Voice stays off, with a message, until its models are in place.

<details>
<summary>Build from source</summary>

**Prerequisites:** Node 22.12 (>= 22.12), Rust stable with the **MSVC** toolchain, Visual Studio C++ build tools / Windows SDK, WebView2, and Ollama >= 0.9.0. `scripts\preflight.ps1` checks Node, Rust, Ollama and the models (chat/vision required, router/tool optional); full details in [docs/SETUP.md](docs/SETUP.md) ("Build from source").

```powershell
npm ci
npm run installer:build  # custom branded dist/SlateSetup.exe (app payload + DirectML runtime + bootstrapper)
```

`npm run tauri:build` still produces the standard Tauri NSIS bundle when needed. The custom bootstrapper lives in `installer/` and embeds `src-tauri/target/release/slate.exe`, `DirectML.dll`, `LICENSE` and the generated `THIRD-PARTY-NOTICES.txt`; see [docs/SETUP.md](docs/SETUP.md) for its switches, voice model setup and signing notes. Regenerate the notices after changing dependencies with `node scripts/generate-notices.mjs`.

</details>

## Facts and common questions

- **Is Slate free?** Yes. Slate is free and open source under the MIT license.
- **What do I need to run it?** Windows 10/11 x64, the WebView2 runtime, Ollama 0.9.0 or newer, and a graphics card that Ollama supports for local models. Local voice needs the DirectML GPU runtime (the installer ships `DirectML.dll`).
- **How big is it?** The v0.5.1 `SlateSetup.exe` is about 63 MB. Ollama models and the two local voice model folders (about 3.2 GB) are separate downloads.
- **Does it work without a graphics card?** Slate launches without one and you can use cloud chat (chat only) if you configure a provider, but local models, the local agent and local voice need a supported GPU.
- **Can Slate use OpenAI or Anthropic models?** Yes, for chat only in v0.5.1; the agent and images need a local model.
- **Does Slate send my code to the internet?** Not when you use local models. Cloud requests happen only for models you explicitly configure, and API keys stay in the OS keychain.
- **How do I update?** Open **Settings > About** and press **Check for updates** (Slate asks GitHub for the latest release only when you press it and opens the release page; it never installs automatically). Download the latest beta `SlateSetup.exe` and `.sha256` from [releases/latest](https://github.com/ibra-Tuna/Slate/releases/latest) and run the setup; it updates in place and keeps your settings. All releases are currently published as beta builds.

## Under the hood

Tauri v2 (Rust, `src-tauri/`) owns the process boundary, Ollama client, agent tool runner and allowlist, persistence, model catalog, local ONNX voice engines and terminal. The React 19 + Vite frontend (`src/`) talks to it over generated, typed IPC bindings and streams chat over channels; a mock backend implements the same contract for browser development and tests. There is no HTTP backend.

## Documentation

| Guide | Reference |
| :--- | :--- |
| [docs/SETUP.md](docs/SETUP.md) — build from source, voice models & first run | [docs/PROVIDERS.md](docs/PROVIDERS.md) — cloud providers & keys |
| [docs/LOCAL_MODELS.md](docs/LOCAL_MODELS.md) — GGUF import, local catalog & voice models | [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) · [IPC.md](IPC.md) — architecture & IPC contract |
| [docs/PERF.md](docs/PERF.md) — performance notes & measurements | [docs/UI-CONTRACT.md](docs/UI-CONTRACT.md) — UI & accessibility contract |
| [docs/SCREENSHOTS.md](docs/SCREENSHOTS.md) — screenshot gallery | [docs/OPENCODE-GAP-MATRIX.md](docs/OPENCODE-GAP-MATRIX.md) — OpenCode comparison |
| [docs/PLAN.md](docs/PLAN.md) — current status · [docs/ROADMAP.md](docs/ROADMAP.md) — historical plan | [CHANGELOG.md](CHANGELOG.md) · [CONTRIBUTING.md](CONTRIBUTING.md) · [SECURITY.md](SECURITY.md) |

## Development

```sh
npm ci
npm run dev:mock        # browser mock backend
npm run tauri:dev       # full desktop app
npm test -- --run
npm run test:e2e
npm run build
```

Quality gates: `npm run check:tokens`, `npm run check:icons`, `npm run check:size`, `npm run check:secrets`, `node scripts/check-bindings.mjs`. CI runs the full Chromium browser suite, the WebKit subset, the accessibility check, Rust tests on Linux and Windows, installer format/clippy/tests, the secret scan and the weekly dependency audit. See [CONTRIBUTING.md](CONTRIBUTING.md) for the complete list.

Windows is the primary target. Linux bundles are configured but not regularly tested; macOS is untested.

## Contributing

Issues and pull requests are welcome. See [CONTRIBUTING.md](CONTRIBUTING.md) for guidelines and [SECURITY.md](SECURITY.md) for private vulnerability reporting, and [docs/SETUP.md](docs/SETUP.md) for a local dev setup.

## License

[MIT](LICENSE) © 2026 Ibra
