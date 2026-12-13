<p align="center">
  <img src="assets/banner/slate-banner.png" alt="slate. - A local-first AI coding workspace" width="100%">
</p>

# Slate

**A local-first AI coding workspace for Windows.** Chat with your own models through Ollama, let an agent read, edit and run your project, and review every change before you keep it. Local models keep everything on your machine; cloud endpoints are opt-in.

[![CI](https://github.com/ibra-Tuna/Slate/actions/workflows/ci.yml/badge.svg)](https://github.com/ibra-Tuna/Slate/actions/workflows/ci.yml)
[![Release](https://img.shields.io/github/v/release/ibra-Tuna/Slate?label=release)](https://github.com/ibra-Tuna/Slate/releases/latest)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

> **Status:** v0.1.0 is out — a Windows installer (`Slate_0.1.0_x64-setup.exe`) is on the
> [releases page](https://github.com/ibra-Tuna/Slate/releases/latest). Voice, the dev
> server/proxy and worktree tabs are still open; see [docs/PLAN.md](docs/PLAN.md).

<p align="center">
  <img src="docs/screenshots/02-chat.png" alt="Slate chat with a streamed reply and code block" width="100%">
</p>

## Features

- **Local-first chat** with Ollama models: streaming replies, thinking blocks, code blocks with copy, thread history.
- **Optional cloud models**: add OpenAI, Anthropic, OpenRouter, Groq or any OpenAI-compatible endpoint in **Settings → Cloud**. Keys go into the OS keychain (Windows Credential Manager, macOS Keychain, Secret Service) and the Rust core proxies each request, so the window never sees a key. Tools and image attachments remain local-only. See [docs/PROVIDERS.md](docs/PROVIDERS.md) for each provider's key page, endpoint and free options.
- **Agent tools with approvals**: the agent can read files, edit files and run commands, and asks before anything that changes your project (Allow, Deny, Always).
- **Checkpoints**: save the project state, restore it later, with an automatic safety copy before every restore.
- **Diff review**: inline diffs in the conversation plus a Review pane with per-hunk and per-file revert, unified or split view, Approve / Reject.
- **File tree and preview**: browse the project, preview code, Markdown, images and large files safely (read-only).
- **Models management**: list installed models, pull by name, load and unload, set the default, see capabilities (tools, thinking, vision) and context size.
- **12 themes**: dark, OLED, Nocturne, Moss, Dusk, Espresso, Nord, Oceanic, light, Sand, Mist, Lavender. Keyboard-first, with a command palette (`Ctrl+K`).
- **Voice**: planned, not built yet.

## Screenshots

Captured from the app running against its mock backend at 1600×900.

| | |
|---|---|
| ![Empty workspace](docs/screenshots/01-empty-state.png) | ![Chat](docs/screenshots/02-chat.png) |
| An empty workspace: threads, the stage and the capsule composer | A streamed reply with thinking, markdown and a code block |
| ![Agent approvals](docs/screenshots/03-agent-approval.png) | ![Review diff](docs/screenshots/05-review-diff.png) |
| The agent asks before it edits or runs anything | The Review pane: per-file and per-hunk diffs |
| ![Models](docs/screenshots/06-models.png) | ![Settings](docs/screenshots/07-settings.png) |
| Local models with capabilities and context size | Settings, including the model root and appearance |
| ![Cloud providers](docs/screenshots/17-cloud.png) | ![Appearance](docs/screenshots/08-settings-appearance.png) |
| OpenAI, Anthropic or any compatible endpoint; keys live in the OS keychain | Theme, density, type and motion |
| ![Light theme](docs/screenshots/13-theme-light.png) | ![Nord theme](docs/screenshots/14-theme-nord.png) |
| Light | Nord — one of 12 themes |

More in [`docs/screenshots`](docs/screenshots): history, file preview, terminal, command palette, narrow layout.

## Quick start (Windows)

1. Install [Ollama](https://ollama.com) (version 0.9.0 or newer) and start it.
2. Download `Slate_x.y.z_x64-setup.exe` from the project's **Releases** page and run it. Slate needs the Microsoft Edge WebView2 runtime, which ships with current Windows 10/11.
3. Start Slate, pull a model in **Models**, and open a project folder.

### Build from source

Prerequisites: Node 22 (>= 22.12), Rust (stable, MSVC toolchain), the Visual Studio C++ build tools, WebView2, Ollama >= 0.9.0. Details in [docs/SETUP.md](docs/SETUP.md); `scripts\preflight.ps1` checks them.

```sh
npm ci
npm run tauri:build      # produces the NSIS setup.exe under src-tauri/target/release/bundle/nsis
```

## Using your own local models

Already have GGUF files on disk? Import them into Ollama with the helper script (run `-DryRun` first):

```powershell
scripts\import-local-models.ps1 -DryRun
scripts\import-local-models.ps1
```

This creates the `slate-chat`, `slate-router`, `slate-tool` and `slate-vision` aliases from the Modelfiles in `modelfiles/`. See [docs/LOCAL_MODELS.md](docs/LOCAL_MODELS.md) and [docs/SETUP.md](docs/SETUP.md).

## Development

```sh
npm ci
npm run dev:mock         # UI against the mock backend: no Rust, no Ollama needed
npm run tauri:dev        # full desktop app
npm test -- --run        # unit tests (Vitest)
npm run test:e2e         # Playwright against the mock backend
npm run build            # typecheck + production build
npm run typecheck
npm run check:tokens     # no raw colors/sizes outside the token files
npm run check:icons      # icon set is in sync with icons/
npm run check:size       # bundle size budget
npm run test:bindings    # Rust <-> TypeScript IPC bindings (needs cargo)
cargo test --manifest-path src-tauri/Cargo.toml
cargo clippy --manifest-path src-tauri/Cargo.toml --all-targets -- -D warnings
```

Brand assets and installer icons are generated by `scripts/build-brand.mjs` (needs `playwright-core` and Chrome; see the header of the script). `src/shared/bindings.ts` is generated; do not edit it by hand.

## Architecture

Tauri v2 (Rust) hosts the process boundary, the Ollama client, the agent tool runner with its allowlist, persistence and the terminal. The React 19 + Vite frontend talks to it over a typed IPC contract (generated bindings) and streams chat over channels. A mock backend implements the same contract for browser development and tests. See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

## Project layout

```
assets/            logo and banner (SVG + PNG)
docs/              ARCHITECTURE, SETUP, LOCAL_MODELS, PLAN, screenshots
e2e/               Playwright specs (mock mode)
icons/             icon set source and spec
modelfiles/        Ollama Modelfiles for the slate-* aliases
scripts/           preflight, model import, token/icon/size checks, brand build
src/               React frontend (components, design tokens, store, chat, agent, dev mock)
src-tauri/         Rust backend, Tauri config, installer icons
```

## Roadmap

Status and next steps: [docs/PLAN.md](docs/PLAN.md).

## Limitations

- The Windows build and installer are produced in CI; the installed app on real hardware and the real Ollama path are young. This repository's screenshots and e2e tests use the mock backend.
- Voice input/output is not built yet.
- Windows is the primary target; Linux bundles (deb, AppImage) are configured but not regularly tested.
- Agent features need a model that supports tool calling.

## Contributing

Issues and pull requests are welcome. Setup, the checks CI runs, and the house rules (tokens only, lazy-loaded panels, generated bindings) are in [CONTRIBUTING.md](CONTRIBUTING.md).

## License

[MIT](LICENSE) © 2026 Ibra.
