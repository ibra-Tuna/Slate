<p align="center">
  <img src="assets/banner/slate-banner.png" alt="Slate — a local-first AI coding workspace" width="100%">
</p>

<h1 align="center">Slate: a local AI coding agent for Windows and Ollama</h1>

<p align="center">
  <strong>Slate</strong> is a free, open-source (MIT) local-first AI coding workspace for Windows 10/11.
  Chat with your own Ollama models and let an agent work in your project. Slate asks before it edits
  a file or runs a command unless you approve that action. Cloud models are optional and chat-only
  for now.
</p>

<p align="center">
  <a href="https://github.com/ibra-Tuna/Slate/releases/tag/v0.5.3"><strong>Download Slate 0.5.3 Beta</strong></a>
  &nbsp;·&nbsp; <a href="#get-slate-windows">Get started</a>
  &nbsp;·&nbsp; <a href="docs/SHORTCUTS.md">Keyboard shortcuts</a>
  &nbsp;·&nbsp; <a href="docs/SCREENSHOTS.md">Screenshots</a>
</p>

<p align="center">
  <a href="https://github.com/ibra-Tuna/Slate/actions/workflows/ci.yml"><img src="https://img.shields.io/github/actions/workflow/status/ibra-Tuna/Slate/ci.yml?branch=main&style=for-the-badge&label=CI&logo=githubactions&logoColor=white" alt="CI status"></a>
  <a href="https://github.com/ibra-Tuna/Slate/releases/latest"><img src="https://img.shields.io/github/v/release/ibra-Tuna/Slate?style=for-the-badge&label=release&logo=github&logoColor=white" alt="Latest release"></a>
  <a href="LICENSE"><img src="https://img.shields.io/github/license/ibra-Tuna/Slate?style=for-the-badge&label=license&logo=opensourceinitiative&logoColor=white" alt="License: MIT"></a>
  <a href="https://github.com/ibra-Tuna/Slate/releases"><img src="https://img.shields.io/github/downloads/ibra-Tuna/Slate/total?style=for-the-badge&label=downloads&logo=github&logoColor=white" alt="Downloads"></a>
  <a href="https://github.com/ibra-Tuna/Slate/commits/main"><img src="https://img.shields.io/github/last-commit/ibra-Tuna/Slate?style=for-the-badge&label=last%20commit&logo=git&logoColor=white" alt="Last commit"></a>
</p>

<p align="center">
  <img src="https://img.shields.io/badge/local--first-AI%20coding%20agent-111111?style=for-the-badge" alt="Local-first AI coding agent">
  <img src="https://img.shields.io/badge/Windows-10%20%7C%2011%20x64-0078D4?style=for-the-badge&logo=windows11&logoColor=white" alt="Windows 10 and 11 x64">
  <img src="https://img.shields.io/badge/Tauri-2-24C8DB?style=for-the-badge&logo=tauri&logoColor=white" alt="Tauri 2">
  <img src="https://img.shields.io/badge/Rust-stable-000000?style=for-the-badge&logo=rust&logoColor=white" alt="Rust">
  <img src="https://img.shields.io/badge/React-19-61DAFB?style=for-the-badge&logo=react&logoColor=black" alt="React 19">
  <img src="https://img.shields.io/badge/Ollama-0.9%2B-111111?style=for-the-badge&logo=ollama&logoColor=white" alt="Ollama 0.9+">
</p>

<p align="center">
  <img src="docs/screenshots/01-empty-state.png" alt="Slate empty workspace with the monogram, composer and suggested prompts" width="100%">
</p>

## Before you download (v0.5.3 Beta)

**Release status:** this repository is on **v0.5.3 Beta** (tag `v0.5.3`), the UI polish, launch model warm-up and calmer loading pass recorded in [CHANGELOG.md](CHANGELOG.md). It is published as the current release and `releases/latest` points at v0.5.3; v0.5.2 remains available on the [releases page](https://github.com/ibra-Tuna/Slate/releases). Download v0.5.3 from its [release page](https://github.com/ibra-Tuna/Slate/releases/tag/v0.5.3). Back up your data before upgrading and keep a copy of files you edit.

- **System:** Windows 10 or 11 x64 with the Microsoft Edge WebView2 runtime (included in current Windows; the setup checks for it).
- **Graphics card:** local Ollama models need a graphics card that Ollama supports (CUDA on an NVIDIA card is recommended). Without one, only cloud models work, and those are chat-only for now.
- **Ollama:** 0.9.0 or newer; older versions show an error with a download link. Local model folders are optional; assigning a model folder enables the local model catalog, manifest verification and local voice.
- **Local voice:** Parakeet Ultra ONNX speech-to-text and Chatterbox Nano v2 ONNX text-to-speech run in Rust through ONNX Runtime DirectML; the installer ships `DirectML.dll`. The voice models are a separate download (about 3.2 GB).
- **Installer:** `SlateSetup.exe` is a custom per-user bootstrapper, about **66 MB** in v0.5.3, and **unsigned** (Windows SmartScreen may warn). Each published release also ships `SlateSetup.exe.sha256` and a GitHub build provenance attestation; check the hash before running. Setup checks for WebView2 and Ollama, updates in place and keeps user data, asks before downgrading, installs `LICENSE` and `THIRD-PARTY-NOTICES.txt` beside `slate.exe`, and removes its files cleanly (uninstall `--purge-data` also removes Slate settings, history and saved API keys; workspaces, models and Ollama data are never touched).
- **Models are separate:** Ollama models, including `qwen3.5:4b` (about 5.9 GB with its vision projector, roughly 6 GB of graphics memory), and the two ONNX voice model folders are not bundled. Slate never downloads models for you.
- **Cloud is opt-in and chat-only:** keys stay in the OS keychain (Windows Credential Manager) and are read only by the Rust core; saved keys are host-bound, and the window sees only the last four characters. The agent and image input need a local model.

### UI polish, launch warm-up and loading in v0.5.3 Beta

**v0.5.3 Beta** keeps the same Ollama models, aliases, ONNX voice models and model files, and focuses on a calmer, faster-feeling workspace:

- **Launch loads and warms the models.** The loading screen now waits for the local Ollama daemon, warms every installed local Ollama model (helper models unload right after warming and the default/chat model loads last with your keep-alive setting, so only that model stays resident even on an adopted daemon) and loads the saved Parakeet STT and Chatterbox TTS engines (TTS only when **Speak replies** is on). Model list, capabilities, telemetry and panel data load before the overlay clears; warm-up is single-flight, has a 5-minute deadline and logs per-model failures. The overlay shows `Warming local models…` and extends the startup watchdog for the bounded warm-up.
- **No skeleton placeholders.** The skeleton primitive and every loading shimmer were removed; launch preloads the data first and views render real content or honest empty/error states.
- **UI polish.** Unified panel and section headings with title-case labels, centered icon glyphs across buttons/menus/chips/composer/toasts, expandable full-width cloud provider cards, profile avatars with custom icon upload, clickable attachment previews (lazy dialog), and the History/checkpoints fade cleanup.
- **Project picker and calmer empty chat.** The empty chat dock has no duplicate folder buttons; the workspace strip below the composer shows version, branch and folder and opens a searchable project picker with open projects, recent folders and folder actions.
- **Voice and settings cleanup.** Non-modal voice stage with a compact audio popover (no duplicate visualizer control); compact emoji-free replies, useful speech text only and sentence-aware chunked TTS; faster STT warm-up. The duplicate read-only Default model row was removed from Settings → Models and duplicated Voice hints were corrected.
- **Terminal and dev polish.** Terminal open/close resizing no longer jumps, and `src-tauri/.taurignore` stops `tauri dev` rebuilding on its own output.

The **v0.5.2 Beta** startup, memory and workspace features (theme-coloured hidden window, `--safe-mode`, VRAM-fit auto context, memory profiles, home-folder workspace, built-in slash commands and per-tab Plan/model controls) remain in full, along with the **v0.5.1 Beta** audit-remediation pass (216 findings: 207 fixed, 9 partial). [CHANGELOG.md](CHANGELOG.md) and [AUDIT_REMEDIATION.md](AUDIT_REMEDIATION.md) record every change.

Because this is a beta, back up your data before upgrading (**Settings → About → Back up everything**) and keep a copy of files you edit. Issues are welcome on the repository issue tracker; report security problems privately as described in [SECURITY.md](SECURITY.md).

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
| Chat with Ollama models and do everything locally, or opt into a cloud model for chat. Use one model for everything, or give chat, tool-calling, router, vision and embeddings roles a model each — Slate picks the right one for every request. | Read files, edit files, and run commands. Slate asks before it changes a file or runs a command, and the approval card shows the proposed edit or full command. Choose **Approve** or **Deny**; non-shell actions also offer **Allow for this session**, and safe OS actions (opening apps/paths, creating folders in the workspace) can be remembered with **Always**. Shell commands are never remembered. Step limits and cycle detection stop a run that gets stuck. | Inline diffs and a Review pane with "Mark as reviewed", per-hunk, per-file and per-turn revert (each saves a checkpoint first), and checkpoints you can restore with an automatic safety copy. Whole-file revert verifies the recorded hash first, checkpoint restore leaves ignored files alone, and skipped paths are listed. |

## Everything in one window

| Feature | What you get |
| :--- | :--- |
| **Runtime telemetry** | See where your model runs: graphics card name, free memory, and whether the model fits on the GPU, spills into slower system memory, or runs on CPU. No invented VRAM figures. |
| **Model manager** | Capability badges (tools, thinking, vision), context size, unload, default model, model roles, and provider-normalized metadata. |
| **Optional cloud models** | OpenAI, Anthropic, OpenRouter, Groq, or any OpenAI-compatible endpoint. Your key stays in the Windows Credential Manager, is host-bound to its provider URL and is proxied by the Rust core; the window only sees the last four characters. Chat only for now: the agent and images need a local model. |
| **Local voice and dictation** | Dictate a message or talk to your model with local Parakeet Ultra ONNX speech-to-text and Chatterbox Nano v2 ONNX text-to-speech through Rust/ONNX Runtime DirectML. The two voice models are a separate download; setup steps are in [docs/SETUP.md](docs/SETUP.md#local-voice-engines-parakeet-ultra-onnx--chatterbox-nano-v2-onnx-optional). The composer mic button inserts speech into the message without sending; `Ctrl+M` opens the voice stage with push-to-talk, live microphone gain and output-device selection. |
| **OS-aware actions** | The agent receives live OS/shell/workspace context and can create folders, open apps or paths, and run approval-gated PowerShell — with allowed-root policy, Windows App Paths resolution and approved targets shown on the card. Safe actions can be remembered with **Always**; shell commands are approved per run. |
| **Local model catalog** | Read-only scan of the configured model folder for Ollama models, Parakeet/Chatterbox ONNX models, custom `slate-model.json` folders and local OpenAI-compatible servers, with optional manifest verification. |
| **Attachments and @ mentions** | Attach UTF-8 text files or images, and `@`-mention workspace files; attached text and mentioned file contents are included with the request, with a visible notice when long content is truncated. Image input needs a local vision model. PDFs produce an error chip instead of being silently ignored. |
| **Workspace tools** | Windowed file tree that remembers expanded folders and shows errors with Retry, read-only code / Markdown / image preview, sandboxed grep, safe CRLF edits, and one-click recovery for missing folders. |
| **Backup, restore and data folder** | **Settings → About → Back up everything** saves settings, tabs, prompts/drafts, conversations and attachments to a zip without API keys. **Restore from backup** validates, stages, keeps the previous data aside, rolls back on failure and asks for a restart; **Open data folder** shows where everything lives. |
| **On-demand updates and problem reports** | **Settings → About → Check for updates** contacts GitHub only when pressed and opens the release page; it never installs automatically. **Create problem report** writes a local diagnostics zip with no conversation contents and sends nothing. |
| **Built-in terminal** | Docked or collapsed, with splitter resize; the session survives collapse, answers terminal queries, handles IME and bracketed paste, and caps scrollback. |
| **Twelve themes** | Dark, OLED, tinted darks, and light tones; density, font size and motion presets. |
| **Keyboard-first and persistent** | Command palette (`Ctrl+K`), global shortcuts including `F6` pane cycling and window zoom, autosave, restore-last for tabs, conversations and drafts, undoable tab close, and a lasting save-failure banner with Retry. |

> **Not built yet:** the dev-server runner, preview server and reverse proxy, element picker, worktree tabs, skills/MCP host, shortcuts recorder, and runtime subagents. Cloud models are chat-only for now; the agent and images need a local model. See [docs/OPENCODE-GAP-MATRIX.md](docs/OPENCODE-GAP-MATRIX.md) for the OpenCode comparison.

## Get Slate (Windows)

1. Install [Ollama](https://ollama.com/download/windows) (0.9.0 or newer) and start it.
2. Download [`SlateSetup.exe`](https://github.com/ibra-Tuna/Slate/releases/tag/v0.5.3) and its `SlateSetup.exe.sha256` from the [v0.5.3 Beta release](https://github.com/ibra-Tuna/Slate/releases/tag/v0.5.3). The installer is **unsigned**, so Windows SmartScreen may warn. In PowerShell, next to the download, check the hash before running it:

   ```powershell
   Get-FileHash .\SlateSetup.exe -Algorithm SHA256
   Get-Content .\SlateSetup.exe.sha256
   ```

   The two values must match. Optionally verify the build attestation with `gh attestation verify SlateSetup.exe --repo ibra-Tuna/Slate`. Run the setup; it checks for WebView2 and Ollama and installs for your user account only (default `%LOCALAPPDATA%\Programs\Slate`). You can remove Slate again from Windows Settings or the Start Menu uninstaller.
3. Start Slate, open **Models**, and pull **`qwen3.5:4b`** (about 5.9 GB including its vision projector; it needs roughly 6 GB of graphics memory). The agent needs a model with the **tools** badge; `qwen3.5:4b` has tools, thinking and vision. Local models need a graphics card that Ollama supports; without one, only cloud models work (chat only).
4. Click the workspace strip below the composer (or **File → Open folder…**) and pick your project, then send a first request in the composer (for example, "Summarise this project"). When the agent proposes a file edit or a command, review the change on the approval card and choose **Approve** or **Deny** (non-shell actions may also be allowed for the session; safe OS actions can be remembered with **Always**).

Already have GGUF files? Import them into Ollama with `scripts\import-local-models.ps1 -DryRun` (then without `-DryRun`) to create the `slate-chat`, `slate-router`, `slate-tool`, and `slate-vision` aliases from `modelfiles/`. Router and tool models are optional. See [docs/LOCAL_MODELS.md](docs/LOCAL_MODELS.md).

**Local voice (optional):** in **Settings → General → Model folder** (`modelRoot`), point Slate at a folder containing `stt/<parakeet folder>` and `tts/<chatterbox folder>`; the two voice models are a separate download, and the exact download pages, sizes, licences and folder layout are in [docs/SETUP.md](docs/SETUP.md#local-voice-engines-parakeet-ultra-onnx--chatterbox-nano-v2-onnx-optional). Voice stays off, with a message, until its models are in place.

<details>
<summary>Build from source</summary>

**Prerequisites:** Node 22.12 (>= 22.12), Rust stable with the **MSVC** toolchain, Visual Studio C++ build tools / Windows SDK, WebView2, and Ollama >= 0.9.0. `scripts\preflight.ps1` checks Node, Rust, Ollama and the models (chat/vision required, router/tool optional); full details in [docs/SETUP.md](docs/SETUP.md) ("Build from source").

```powershell
npm ci
npm run installer:build  # custom branded dist/SlateSetup.exe (app payload + DirectML runtime + bootstrapper)
npm run installer:test   # bootstrapper unit tests
```

`npm run tauri:build` still produces the standard Tauri NSIS bundle when needed. The custom bootstrapper lives in `installer/` and embeds `src-tauri/target/release/slate.exe`, `DirectML.dll`, `LICENSE` and the generated `THIRD-PARTY-NOTICES.txt`; see [docs/SETUP.md](docs/SETUP.md) for its switches, voice model setup and signing notes. Regenerate the notices after changing dependencies with `node scripts/generate-notices.mjs`.

</details>

## Facts and common questions

- **Is Slate free?** Yes. Slate is free and open source under the MIT license.
- **What do I need to run it?** Windows 10/11 x64, the WebView2 runtime, Ollama 0.9.0 or newer, and a graphics card that Ollama supports for local models. Local voice needs the DirectML GPU runtime (the installer ships `DirectML.dll`).
- **How big is it?** `SlateSetup.exe` is about 66 MB (the exact size is shown on the release page). Ollama models and the two local voice model folders (about 3.2 GB) are separate downloads.
- **Does it work without a graphics card?** Slate launches without one and you can use cloud chat (chat only) if you configure a provider, but local models, the local agent and local voice need a supported GPU.
- **Can Slate use OpenAI or Anthropic models?** Yes, for chat only in v0.5.3; the agent and images need a local model.
- **Does Slate send my code to the internet?** Not when you use local models. Cloud requests happen only for models you explicitly configure, and API keys stay in the OS keychain and are sent only by the Rust core to that provider's host. The update check contacts GitHub only when you press **Check for updates**; backups and problem reports stay on your computer.
- **How do I update?** Open **Settings → About** and press **Check for updates** to see whether a newer release exists (it asks GitHub only when pressed, offers the release page, and never downloads or installs automatically). Then download the newest published beta `SlateSetup.exe` and `.sha256` from [releases/latest](https://github.com/ibra-Tuna/Slate/releases/latest), verify the hash, and run the setup; it updates in place and keeps your settings and data. Back up first.
- **How do I back up or move my data?** **Settings → About → Back up everything** writes a zip of settings, tabs, prompts/drafts, conversations and attachments; API keys are not included and stay in the OS keychain. **Restore from backup** validates and stages the archive, moves the current data aside, rolls back on failure and asks for a restart.
- **Is the installer signed?** Not yet. Builds are unsigned until a code-signing certificate is configured, so Windows SmartScreen may warn. Every published release includes `SlateSetup.exe.sha256` and a build provenance attestation to verify the download.

## Under the hood

Tauri v2 (Rust, `src-tauri/`) owns the process boundary, Ollama client, agent tool runner and approval policy, persistence and backup/restore, on-demand update check, model catalog, local ONNX voice engines and terminal. The React 19 + Vite frontend (`src/`) talks to it over generated, typed IPC bindings and streams chat over channels; webview access is limited to the allowlisted commands in `src-tauri/src/allowlist.rs`. A mock backend implements the same contract for browser development and tests. There is no HTTP backend.

## Documentation

| Guide | Reference |
| :--- | :--- |
| [docs/SETUP.md](docs/SETUP.md) — build from source, voice models & first run | [docs/PROVIDERS.md](docs/PROVIDERS.md) — cloud providers & keys |
| [docs/LOCAL_MODELS.md](docs/LOCAL_MODELS.md) — GGUF import, local catalog & voice models | [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) · [IPC.md](IPC.md) — architecture & IPC contract |
| [docs/PERF.md](docs/PERF.md) — performance notes & measurements | [docs/UI-CONTRACT.md](docs/UI-CONTRACT.md) — UI & accessibility contract |
| [docs/SCREENSHOTS.md](docs/SCREENSHOTS.md) — screenshot gallery | [docs/OPENCODE-GAP-MATRIX.md](docs/OPENCODE-GAP-MATRIX.md) — OpenCode comparison |
| [docs/PLAN.md](docs/PLAN.md) — current status · [docs/ROADMAP.md](docs/ROADMAP.md) — historical plan | [CHANGELOG.md](CHANGELOG.md) · [AUDIT_REMEDIATION.md](AUDIT_REMEDIATION.md) · [CONTRIBUTING.md](CONTRIBUTING.md) · [SECURITY.md](SECURITY.md) |

## Development

```sh
npm ci
npm run dev:mock        # browser mock backend
npm run tauri:dev       # full desktop app
npm test -- --run
npm run test:e2e
npm run build
```

Quality gates: `npm run typecheck`, `npm test -- --run`, `npm run build`, `npm run check:tokens`, `npm run check:icons`, `npm run check:size`, `npm run check:secrets`, `npm run test:bindings`, plus `cargo fmt --check`, `cargo clippy --all-targets -- -D warnings` and `cargo test` in `src-tauri/`, and the installer format/clippy/tests. CI runs the full Chromium browser suite, the WebKit subset, the accessibility check (axe), Rust tests on Linux and Windows, installer checks, bindings drift, the secret scan, and dependency audits (`cargo audit` and `npm audit --audit-level=high`) on every change and weekly. See [CONTRIBUTING.md](CONTRIBUTING.md) for the complete list.

Windows is the primary target. Linux bundles are configured but not regularly tested; macOS is untested.

## Contributing

Issues and pull requests are welcome. See [CONTRIBUTING.md](CONTRIBUTING.md) for guidelines and [SECURITY.md](SECURITY.md) for private vulnerability reporting, and [docs/SETUP.md](docs/SETUP.md) for a local dev setup.

## License

[MIT](LICENSE) © 2026 Ibra
