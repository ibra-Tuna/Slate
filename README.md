<p align="center">
  <img src="assets/banner/slate-banner.png" alt="Slate — a local-first AI coding workspace" width="100%">
</p>

<h1 align="center">Slate: a local AI coding agent for Windows</h1>

<p align="center">
  Free, open-source (MIT) local-first AI coding workspace for Windows 10/11.
  Chat with your own models and let an agent work in your project. Slate asks before it edits
  a file or runs a command unless you approve that action. Cloud models are optional and chat-only
  for now.
  <br><br>
  <a href="https://github.com/ibra-Tuna/Slate/releases/tag/v0.6.0"><strong>Download Slate 0.6.0 Beta</strong></a>
  &nbsp;·&nbsp; <a href="https://ibra-tuna.github.io/Slate/">Website</a>
  &nbsp;·&nbsp; <a href="#get-slate-windows">Get started</a>
  &nbsp;·&nbsp; <a href="docs/SHORTCUTS.md">Keyboard shortcuts</a>
  &nbsp;·&nbsp; <a href="docs/SCREENSHOTS.md">Screenshots</a>
</p>

<br>

<p align="center">
  <img src="https://img.shields.io/badge/local--first-AI%20coding%20agent-111111?style=for-the-badge" alt="Local-first AI coding agent">
  <img src="https://img.shields.io/badge/Windows-10%20%7C%2011%20x64-0078D4?style=for-the-badge&logo=windows11&logoColor=white" alt="Windows 10 and 11 x64">
  <img src="https://img.shields.io/badge/Rust-stable-000000?style=for-the-badge&logo=rust&logoColor=white" alt="Rust">
  <img src="https://img.shields.io/badge/Ollama-0.9%2B-111111?style=for-the-badge&logo=ollama&logoColor=white" alt="Ollama 0.9+">
  <br>
  <a href="LICENSE"><img src="https://img.shields.io/github/license/ibra-Tuna/Slate?style=for-the-badge&label=license&logo=opensourceinitiative&logoColor=white" alt="License: MIT"></a>
  <a href="https://github.com/ibra-Tuna/Slate/actions/workflows/ci.yml"><img src="https://img.shields.io/github/actions/workflow/status/ibra-Tuna/Slate/ci.yml?branch=main&style=for-the-badge&label=CI&logo=githubactions&logoColor=white" alt="CI status"></a>
  <a href="https://github.com/ibra-Tuna/Slate/releases"><img src="https://img.shields.io/github/downloads/ibra-Tuna/Slate/total?style=for-the-badge&label=downloads&logo=github&logoColor=white" alt="Downloads"></a>
</p>

<br>

## Before you download (v0.6.0 Beta)

**Release status:** this repository is on **v0.6.0 Beta** (tag `v0.6.0`), the voice ownership, context compaction, hands-free barge-in, local voice performance and quality-of-life release recorded in [CHANGELOG.md](CHANGELOG.md) and [docs/RELEASE-NOTES-v0.6.0.md](docs/RELEASE-NOTES-v0.6.0.md), published as a beta pre-release while `releases/latest` remains on v0.5.4. Earlier releases remain available on the [releases page](https://github.com/ibra-Tuna/Slate/releases). Download v0.6.0 from its [release page](https://github.com/ibra-Tuna/Slate/releases/tag/v0.6.0) (`SlateSetup.exe` 66,199,552 bytes, unsigned; SHA-256 `088dc629d67eccd0271d3b62fb9fbe011ce1e0fadecdc91d3b1abd31863b610a`; `SlateSetup.exe.sha256`). Back up your data before upgrading and keep a copy of files you edit.

- **System:** Windows 10 or 11 x64 with the Microsoft Edge WebView2 runtime (included in current Windows; the setup checks for it).
- **Graphics card:** local Ollama models need a graphics card that Ollama supports (CUDA on an NVIDIA card is recommended). Without one, only cloud models work, and those are chat-only for now.
- **Ollama:** 0.9.0 or newer; older versions show an error with a download link. Local model folders are optional; assigning a model folder enables the local model catalog, manifest verification and local voice.
- **Local voice:** Parakeet Ultra ONNX speech-to-text and Chatterbox Nano v2 ONNX text-to-speech run in Rust through ONNX Runtime DirectML; the installer ships `DirectML.dll`. The voice models are a separate download (about 3.2 GB).
- **Installer:** `SlateSetup.exe` is a custom per-user bootstrapper, about **66 MB** in v0.6.0, and **unsigned** (Windows SmartScreen may warn). Each published release also ships `SlateSetup.exe.sha256` and a GitHub build provenance attestation; check the hash before running. Setup checks for WebView2 and Ollama, updates in place and keeps user data, asks before downgrading, installs `LICENSE` and `THIRD-PARTY-NOTICES.txt` beside `slate.exe`, and removes its files cleanly (uninstall `--purge-data` also removes Slate settings, history and saved API keys; workspaces, models and Ollama data are never touched).
- **Models are separate:** local Ollama models are imported from your own GGUF files as one multimodal `slate-unified` model (Qwen3.5-4B Q4_K_M + HauhauCS BF16 projector, about 3.4 GB in Ollama's store) plus the 230M `slate-router` gatekeeper; the two ONNX voice model folders are also separate (about 3.2 GB). Slate never downloads models for you and never falls back to official Ollama library models.
- **Cloud is opt-in and chat-only:** keys stay in the OS keychain (Windows Credential Manager) and are read only by the Rust core; saved keys are host-bound, and the window sees only the last four characters. The agent and image input need a local model.

### Voice ownership, compaction, hands-free barge-in and faster local voice in v0.6.0 Beta

**v0.6.0 Beta** hardens voice ownership and interruption, adds inspectable local context compaction, redesigns the voice composer/visualizer, and makes local Chatterbox speech substantially faster while preserving natural sentence pacing:

- **Voice ownership & hands-free barge-in.** Voice sessions stay bound to their tab and conversation across switches, minimize, Settings and restart, with scoped approvals and explicit **Move here** ownership transfer. Hands-free barge-in while Slate generates or speaks uses an adaptive noise-floor/sustained-attack detector plus a brief playback echo probe (pause, verify, resume on false alarm) so Slate's own voice and ordinary noise do not repeatedly interrupt; it stops the owner reply/playback and captures the new request. Manual Space/Interrupt and push-to-talk remain available, and push-to-talk release flushes its last phrase.
- **Context compaction.** Long local chats can be compacted into a persisted summary with a cutoff while full history stays visible. The Rust request builder injects the summary as untrusted reference data after the frozen system prompt, bounds it to the context budget, keeps tool-call/result pairs valid, and rejects oversized requests clearly. `/compact`, Session menu, runtime popover, automatic compaction, Cancel and inspect/Recompact/Remove are included; cloud-model compaction is refused. See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).
- **Faster, more natural local TTS.** Sentence-level chunks with a short first chunk preserve prosody and cut decoder invocations; the Chatterbox language model and token embedder run on the ORT CPU EP while speech encoder/decoder stay on DirectML, per-token cancellation stops synthesis promptly, and a soft limiter avoids per-chunk loudness pumping. Measured debug warm reply RTF improved from 1.40 to 0.62–0.67 (realistic 9 s reply total 4.9–6.4 s, first audio 2.7–3.8 s) and voice-stack VRAM dropped by ~659 MiB; see [docs/PERF.md](docs/PERF.md) section 14 for full measurements and limits.
- **Visualizer & composer.** The compact visualizer-first panel includes accessible transcript disclosure, owner/status, scoped approvals/errors, DPR-correct orb/wave/pillars canvases with visibility/context-restore handling, 30 fps idle cap and reduced-motion support.
- **Release and QoL fixes.** Approvals, Review mute, backup/restore safety, persistence freeze/delete ordering, model-manager clarity, tab replacement voice binding, compaction edge cases, visualizer DPR restore and transient WASAPI overrun handling are fixed; `zbus`/`zbus_macros` were updated to 5.19.3 for RUSTSEC-2026-0752.

### Unified local model and quieter UI in v0.5.4 Beta

**v0.5.4 Beta** consolidates chat, tool calling, vision and coding onto one local model and composes voice mode into the composer:

- **One multimodal `slate-unified` model.** Built on Ollama 0.40.22 from the owner's Qwen3.5-4B Uncensored Aggressive Q4_K_M GGUF + HauhauCS Qwen3.5-4B BF16 mmproj with `RENDERER`/`PARSER qwen3.5` and known-good sampling; `ollama show` reports projector + completion/tools/thinking/vision. `slate-router` stays on the 230M LFM gatekeeper. `slate-chat`, `slate-tool` and `slate-vision` remain zero-copy compatibility aliases sharing the unified model ID for one release, and all raw GGUFs stay on disk. The import script verifies capabilities before creating aliases and never pulls an official fallback model.
- **Embedded model manager.** Settings → Models now contains the full model manager (GPU line, Ollama health, Refresh, pull form + downloads, installed list with Unload/Delete, local models + Re-verify), plus Default model and Model folder moved from General. The standalone Models screen, "Open model manager" button and per-row Set default buttons are gone; Models commands deep-link to Settings → Models.
- **Voice mode in the composer.** The composer becomes the voice panel while voice is active (same width/position, no floating overlay or scrim) with one status label, visualizer, transcript only when there is text, single-action panels, Listen/Mute/Interrupt, End and minimize; `Type instead` swaps in the text composer, mutes the mic and offers `Use voice` to resume; minimize moves the session to the title-bar pill, and on Settings/Models only the pill shows and returns to Chat on click. Settings → Voice is the single home for gain, auto-speak, push-to-talk, visualizer style, devices, VAD and models.
- **Visualizer, Latest bar and headers.** System/Full animate while listening and speaking (orb, wave, pillars verified live); explicit Reduced uses a slow low-amplitude state-driven breathing pulse instead of a frozen frame. The floating Latest pill became a slim border-only composer-width "Jump to latest" bar with a subtle unread count. Settings/Models/section headers use a quiet 14 / 13 / 12 ladder, and the title-bar BrandMark is smaller (26px box, 21×17.5px monogram). Chat header, voice heading and drawer titles are unchanged.
- **Measured runtime.** On the owner's GTX 1060 6 GB with the local voice stack warm, `slate-unified` stayed 100% GPU at 4096 (3.2 GB) and 8192 (3.4 GB) context; Ollama blobs shrank by ~3.51 GB while raw GGUFs were kept. See `docs/LOCAL_MODELS.md` and `docs/PERF.md`.

The **v0.5.3 Beta** launch warm-up/no-skeleton pass, **v0.5.2 Beta** startup, memory and workspace features, and **v0.5.1 Beta** audit-remediation pass remain in full. [CHANGELOG.md](CHANGELOG.md) and [AUDIT_REMEDIATION.md](AUDIT_REMEDIATION.md) record every change.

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
| **Model manager** | Embedded in **Settings → Models**: capability badges (tools, thinking, vision), context size, unload, delete, default model, model folder, GPU memory and provider-normalized metadata. |
| **Optional cloud models** | OpenAI, Anthropic, OpenRouter, Groq, or any OpenAI-compatible endpoint. Your key stays in the Windows Credential Manager, is host-bound to its provider URL and is proxied by the Rust core; the window only sees the last four characters. Chat only for now: the agent and images need a local model. |
| **Local voice and dictation** | Dictate a message or talk to your model with local Parakeet Ultra ONNX speech-to-text and Chatterbox Nano v2 ONNX text-to-speech through Rust/ONNX Runtime DirectML. The two voice models are a separate download; setup steps are in [docs/SETUP.md](docs/SETUP.md#local-voice-engines-parakeet-ultra-onnx--chatterbox-nano-v2-onnx-optional). The composer mic button inserts speech into the message without sending; `Ctrl+M` turns the composer into the voice panel with push-to-talk, live microphone gain and output-device selection in Settings → Voice. |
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
2. Download [`SlateSetup.exe`](https://github.com/ibra-Tuna/Slate/releases/tag/v0.6.0) and its `SlateSetup.exe.sha256` from the [v0.6.0 Beta release](https://github.com/ibra-Tuna/Slate/releases/tag/v0.6.0). The installer is **unsigned**, so Windows SmartScreen may warn. In PowerShell, next to the download, check the hash before running it:

   ```powershell
   Get-FileHash .\SlateSetup.exe -Algorithm SHA256
   Get-Content .\SlateSetup.exe.sha256
   ```

   The two values must match. Optionally verify the build attestation with `gh attestation verify SlateSetup.exe --repo ibra-Tuna/Slate`. Run the setup; it checks for WebView2 and Ollama and installs for your user account only (default `%LOCALAPPDATA%\Programs\Slate`). You can remove Slate again from Windows Settings or the Start Menu uninstaller.
3. Start Slate, open **Settings → Models**, and import your local GGUF files with `scripts\import-local-models.ps1` (see [docs/LOCAL_MODELS.md](docs/LOCAL_MODELS.md)) to create `slate-unified` (about 3.4 GB in Ollama's store including its projector; it has tools, thinking and vision) plus `slate-router` and the compatibility aliases. Slate never pulls an official Ollama model as a fallback. Local models need a graphics card that Ollama supports; without one, only cloud models work (chat only).
4. Click the workspace strip below the composer (or **File → Open folder…**) and pick your project, then send a first request in the composer (for example, "Summarise this project"). When the agent proposes a file edit or a command, review the change on the approval card and choose **Approve** or **Deny** (non-shell actions may also be allowed for the session; safe OS actions can be remembered with **Always**).

Already have GGUF files? Import them into Ollama with `scripts\import-local-models.ps1 -DryRun` (then without `-DryRun`) to create `slate-unified`, `slate-router` and the zero-copy `slate-chat`, `slate-tool`, `slate-vision` compatibility aliases from `modelfiles/`. `slate-router` is optional. See [docs/LOCAL_MODELS.md](docs/LOCAL_MODELS.md).

**Local voice (optional):** in **Settings → Models → Model folder** (`modelRoot`), point Slate at a folder containing `stt/<parakeet folder>` and `tts/<chatterbox folder>`; the two voice models are a separate download, and the exact download pages, sizes, licences and folder layout are in [docs/SETUP.md](docs/SETUP.md#local-voice-engines-parakeet-ultra-onnx--chatterbox-nano-v2-onnx-optional). Voice stays off, with a message, until its models are in place.

<details>
<summary>Build from source</summary>

**Prerequisites:** Node 22.12 (>= 22.12), Rust stable with the **MSVC** toolchain, Visual Studio C++ build tools / Windows SDK, WebView2, and Ollama >= 0.9.0. `scripts\preflight.ps1` checks Node, Rust, Ollama and the models (`slate-unified` required; `slate-router` and compatibility aliases optional); full details in [docs/SETUP.md](docs/SETUP.md) ("Build from source").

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
- **Can Slate use OpenAI or Anthropic models?** Yes, for chat only in v0.5.4; the agent and images need a local model.
- **Does Slate send my code to the internet?** Not when you use local models. Cloud requests happen only for models you explicitly configure, and API keys stay in the OS keychain and are sent only by the Rust core to that provider's host. The update check contacts GitHub only when you press **Check for updates**; backups and problem reports stay on your computer.
- **How do I update?** Open **Settings → About** and press **Check for updates** to see whether a newer release exists (it asks GitHub only when pressed, offers the release page, and never downloads or installs automatically). Then download the newest published beta `SlateSetup.exe` and `.sha256` from the [releases page](https://github.com/ibra-Tuna/Slate/releases), verify the hash, and run the setup; it updates in place and keeps your settings and data. Back up first.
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
