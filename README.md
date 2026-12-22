<p align="center">
  <img src="assets/banner/slate-banner.png" alt="Slate — a local-first AI coding workspace" width="100%">
</p>

<h1 align="center">Code with your own models.<br>Keep everything on your machine.</h1>

<p align="center">
  <strong>Slate</strong> is a local-first AI coding workspace for Windows. Chat with Ollama models, let an
  agent read, edit, and run your project, and approve every change before it lands. Cloud models are opt-in.
</p>

<p align="center">
  <a href="https://github.com/ibra-Tuna/Slate/releases/latest"><strong>Download Slate 0.4.0</strong></a>
  &nbsp;·&nbsp; <a href="docs/SETUP.md">Get started</a>
  &nbsp;·&nbsp; <a href="docs/SHORTCUTS.md">Keyboard shortcuts</a>
</p>

<p align="center">
  <a href="https://github.com/ibra-Tuna/Slate/actions/workflows/ci.yml"><img src="https://github.com/ibra-Tuna/Slate/actions/workflows/ci.yml/badge.svg" alt="CI"></a>
  <a href="https://github.com/ibra-Tuna/Slate/releases/latest"><img src="https://img.shields.io/github/v/release/ibra-Tuna/Slate?label=release" alt="Release"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-blue.svg" alt="License: MIT"></a>
</p>

<p align="center">
  <img src="docs/screenshots/01-empty-state.png" alt="Slate on launch — empty workspace, ready for a prompt" width="100%">
</p>

## Contents

- [Built around your code](#built-around-your-code)
- [Everything in one window](#everything-in-one-window)
- [Get Slate (Windows)](#get-slate-windows)
- [Under the hood](#under-the-hood)
- [Documentation](#documentation)
- [Development](#development)
- [Contributing](#contributing)
- [License](#license)

## Built around your code

| Local by default | An agent that asks first | Review, then keep |
| :--- | :--- | :--- |
| Streaming Ollama chat with thinking blocks and thread history. Slate can start or adopt a local daemon, pull models, and manage installed aliases. | Read files, edit files, and run commands — with **Allow / Deny / Always** on anything that touches your project, plus step limits and loop detection. | Inline diffs and a Review pane with per-hunk and per-file revert, Approve / Reject, and checkpoints you can restore with an automatic safety copy. |

## Everything in one window

| Feature | What you get |
| :--- | :--- |
| **Model manager** | Capability badges (tools, thinking, vision), context size, load / unload, default model |
| **Optional cloud models** | OpenAI, Anthropic, OpenRouter, Groq, or any OpenAI-compatible endpoint; keys stay in the OS keychain and are proxied by the Rust core |
| **Workspace tools** | Windowed file tree, read-only code / Markdown / image preview, sandboxed grep |
| **Real PTY terminal** | Docked or collapsed, with splitter resize |
| **Twelve themes** | Dark, OLED, tinted darks, and light tones; density, font size, motion presets |
| **Keyboard-first** | Command palette (`Ctrl+K`), global shortcuts, and a token-driven UI |

> **Not built yet:** voice input/output, the dev-server/preview proxy pane, and worktree tabs.

## Get Slate (Windows)

1. Install [Ollama](https://ollama.com) (0.9.0 or newer) and start it.
2. Download [`Slate_0.4.0_x64-setup.exe`](https://github.com/ibra-Tuna/Slate/releases/latest) and run it. Requires the Microsoft Edge WebView2 runtime (included with current Windows 10/11).
3. Pull a model in **Models**, open a project folder, and start a thread.

Already have GGUF files? Import them into Ollama with `scripts\import-local-models.ps1 -DryRun` (then without `-DryRun`) to create the `slate-chat`, `slate-router`, `slate-tool`, and `slate-vision` aliases from `modelfiles/`. See [docs/LOCAL_MODELS.md](docs/LOCAL_MODELS.md).

<details>
<summary>Build from source</summary>

**Prerequisites:** Node 22 (>= 22.12), Rust stable with the **MSVC** toolchain, Visual Studio C++ build tools / Windows SDK, WebView2, and Ollama >= 0.9.0. `scripts\preflight.ps1` checks them; full details in [docs/SETUP.md](docs/SETUP.md).

```powershell
npm ci
npm run tauri:build      # NSIS setup.exe under src-tauri/target/release/bundle/nsis
```

</details>

## Under the hood

Tauri v2 (Rust, `src-tauri/`) owns the process boundary, Ollama client, agent tool runner and allowlist, persistence, and terminal. The React 19 + Vite frontend (`src/`) talks to it over generated, typed IPC bindings and streams chat over channels; a mock backend implements the same contract for browser development and tests. There is no HTTP backend.

## Documentation

| Guide | Reference |
| :--- | :--- |
| [docs/SETUP.md](docs/SETUP.md) — setup & first run | [docs/PROVIDERS.md](docs/PROVIDERS.md) — cloud providers & keys |
| [docs/LOCAL_MODELS.md](docs/LOCAL_MODELS.md) — GGUF import | [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) · [docs/IPC.md](docs/IPC.md) — architecture & IPC contract |
| [docs/PERF.md](docs/PERF.md) — performance | [docs/UI-CONTRACT.md](docs/UI-CONTRACT.md) — UI & accessibility contract |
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

Quality gates: `npm run check:tokens`, `npm run check:icons`, `npm run check:size`.

Windows is the primary target. Linux bundles are configured but not regularly tested; macOS is untested.

## Contributing

Issues and pull requests are welcome. See [CONTRIBUTING.md](CONTRIBUTING.md) for guidelines, and [docs/SETUP.md](docs/SETUP.md) for a local dev setup.

## License

[MIT](LICENSE) © 2026 Ibra
