<p align="center">
  <img src="assets/banner/slate-banner.png" alt="Slate — a local-first AI coding workspace" width="100%">
</p>

# Slate

**A local-first AI coding workspace for Windows.** Chat with your own Ollama models, let an agent read, edit, and run your project, and review every change before you keep it. Local models stay on your machine; cloud endpoints are opt-in.

[![CI](https://github.com/ibra-Tuna/Slate/actions/workflows/ci.yml/badge.svg)](https://github.com/ibra-Tuna/Slate/actions/workflows/ci.yml)
[![Release](https://img.shields.io/github/v/release/ibra-Tuna/Slate?label=release)](https://github.com/ibra-Tuna/Slate/releases/latest)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

<p align="center">
  <img src="docs/screenshots/01-empty-state.png" alt="Slate on launch — empty workspace, ready for a prompt" width="100%">
</p>

## What you get

- **Local-first chat.** Streaming replies through Ollama, thinking blocks, syntax-highlighted code with copy, and thread history. Slate can start or adopt a local Ollama daemon.
- **Optional cloud models.** Add OpenAI, Anthropic, OpenRouter, Groq, or any OpenAI-compatible endpoint in **Settings → Cloud**. Keys are stored in the OS keychain (Windows Credential Manager / macOS Keychain / Secret Service) and requests are proxied by the Rust core — the window never sees a key. **Fetch models** verifies a key without a chat turn. Tools and image attachments remain local-only.
- **Agent tools with approvals.** The agent can read files, edit files, and run commands. Anything that changes your project waits for **Allow**, **Deny**, or **Always**. Step limits and loop detection stop runaway runs.
- **Diff review.** Inline diffs in the conversation plus a Review pane with per-hunk and per-file revert and Approve / Reject.
- **Checkpoints.** Save the working tree under `refs/slate/checkpoints/*` without touching your branch, restore later, with an automatic safety copy you can undo to.
- **Workspace tools.** A windowed file tree for large folders, read-only code/Markdown/image preview, sandboxed grep, and a real PTY terminal.
- **Model management.** Installed models with capability badges (tools, thinking, vision) and context size; pull by name, load/unload, and set the default.
- **Keyboard-first UI.** Twelve themes (dark, OLED, Nocturne, Moss, Dusk, Espresso, Nord, Oceanic, light, Sand, Mist, Lavender), command palette (`Ctrl+K`), and a token-driven interface.

**Not built yet:** voice input/output, the dev-server/preview proxy pane, and worktree tabs.

## Install (Windows)

1. Install [Ollama](https://ollama.com) (0.9.0 or newer) and start it.
2. Download `Slate_0.4.0_x64-setup.exe` from the [latest release](https://github.com/ibra-Tuna/Slate/releases/latest) and run it. Slate requires the Microsoft Edge WebView2 runtime (included with current Windows 10/11).
3. Start Slate, pull a model in **Models**, and open a project folder.

### Build from source

Prerequisites: Node 22 (>= 22.12), Rust stable with the **MSVC** toolchain, Visual Studio C++ build tools / Windows SDK, WebView2, and Ollama >= 0.9.0. See [docs/SETUP.md](docs/SETUP.md) for details (`scripts\preflight.ps1` checks them).

```powershell
npm ci
npm run tauri:build      # NSIS setup.exe under src-tauri/target/release/bundle/nsis
```

## Bring your own local models

Already have GGUF files on disk? Import them into Ollama with the helper script (run `-DryRun` first):

```powershell
scripts\import-local-models.ps1 -DryRun
scripts\import-local-models.ps1
```

This creates `slate-chat`, `slate-router`, `slate-tool`, and `slate-vision` aliases from the Modelfiles in `modelfiles/`. See [docs/LOCAL_MODELS.md](docs/LOCAL_MODELS.md).

## Documentation

- [docs/SETUP.md](docs/SETUP.md) — prerequisites and first run
- [docs/PROVIDERS.md](docs/PROVIDERS.md) — cloud providers, key pages, endpoints, and free options
- [docs/LOCAL_MODELS.md](docs/LOCAL_MODELS.md) — GGUF import and `slate-*` aliases
- [docs/SHORTCUTS.md](docs/SHORTCUTS.md) — keyboard shortcuts
- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) — process boundary, IPC, services, persistence
- [IPC.md](IPC.md) — Tauri IPC contract (commands, events, channels, errors, allowlist)
- [docs/PERF.md](docs/PERF.md) — measured performance numbers and method
- [docs/UI-CONTRACT.md](docs/UI-CONTRACT.md) — UI, accessibility, and capture contract
- [docs/PLAN.md](docs/PLAN.md) / [docs/ROADMAP.md](docs/ROADMAP.md) — status and roadmap
- [CHANGELOG.md](CHANGELOG.md) — releases and notable changes
- [CONTRIBUTING.md](CONTRIBUTING.md) — checks, house rules, and contribution workflow

## Development

```sh
npm ci
npm run dev:mock         # UI against the mock backend (no Rust, no Ollama needed)
npm run tauri:dev        # full desktop app
npm test -- --run        # unit tests (Vitest)
npm run test:e2e         # Playwright against the mock backend
npm run build            # typecheck + production build
npm run typecheck
npm run check:tokens     # no raw colors/sizes outside token files
npm run check:icons      # icon set in sync with icons/
npm run check:size       # bundle size budget (240 KB gzip entry JS)
npm run test:bindings    # regenerate/check Rust <-> TypeScript IPC bindings
```

Backend checks (from `src-tauri/`): `cargo check`, `cargo build`, `cargo test`, `cargo test --test bindings`, `node scripts/check-bindings.mjs` — or run all five with `bash scripts/verify-backend.sh`.

## Architecture

Tauri v2 (Rust, `src-tauri/`) owns the process boundary, Ollama client, agent tool runner and allowlist, persistence, and the terminal. The React 19 + Vite frontend (`src/`) talks to it over typed IPC (generated bindings) and streams chat over channels. A mock backend implements the same contract for browser development and tests. There is no HTTP backend. See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) and [IPC.md](IPC.md).

## Limitations

- Windows is the primary target. Linux bundles are configured but not regularly tested; macOS is untested.
- CI proves the build and the mock-backed UI, not every installed-app or real-hardware path.
- Voice input/output is not built yet.
- Agent features require a model that supports tool calling.
- Cloud replies are plain text: tools and image attachments are local-only.

## Contributing

Issues and pull requests are welcome. Setup, the checks CI runs, and house rules (tokens only, lazy-loaded panels, generated bindings) are in [CONTRIBUTING.md](CONTRIBUTING.md).

## License

[MIT](LICENSE) © 2026 Ibra.
