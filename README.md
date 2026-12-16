<p align="center">
  <img src="assets/banner/slate-banner.png" alt="slate. — a local-first AI coding workspace" width="100%">
</p>

# Slate

**A local-first AI coding workspace for Windows.** Chat with your own models through Ollama, let
an agent read, edit and run your project, and review every change before you keep it. Local
models keep everything on your machine; cloud endpoints are opt-in.

[![CI](https://github.com/ibra-Tuna/Slate/actions/workflows/ci.yml/badge.svg)](https://github.com/ibra-Tuna/Slate/actions/workflows/ci.yml)
[![Release](https://img.shields.io/github/v/release/ibra-Tuna/Slate?label=release)](https://github.com/ibra-Tuna/Slate/releases/latest)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

> **Status:** **v0.3.0** (UI revamp) is out — `Slate_0.3.0_x64-setup.exe` is on the
> [releases page](https://github.com/ibra-Tuna/Slate/releases/latest). v0.2.0 added bring-your-own
> cloud keys. Voice, the dev server/proxy and worktree tabs are still open; see
> [docs/PLAN.md](docs/PLAN.md).

<p align="center">
  <img src="docs/screenshots/04-agent-done.png" alt="Slate: an agent run with tool rows, an inline diff and the composer" width="100%">
</p>

## What it does

- **Local-first chat** with Ollama models: streaming replies, thinking blocks, code blocks with
  copy, thread history. Slate can start (or adopt) a local Ollama daemon.
- **Optional cloud models**: add OpenAI, Anthropic, OpenRouter, Groq or any OpenAI-compatible
  endpoint in **Settings › Cloud**. Keys go into the OS keychain (Windows Credential Manager,
  macOS Keychain, Secret Service) and the Rust core proxies each request, so the window never sees
  a key. **Fetch models** proves a key without a chat turn. Tools and image attachments stay
  local-only. See [docs/PROVIDERS.md](docs/PROVIDERS.md).
- **Agent tools with approvals**: the agent reads files, edits them and runs commands; anything
  that changes your project waits for Allow, Deny or Always. Step limits and loop detection stop
  runaway runs.
- **Diff review**: inline diffs in the conversation plus a Review pane with per-hunk and per-file
  revert and Approve / Reject.
- **Checkpoints**: save the working tree under `refs/slate/checkpoints/…` without touching your
  branch, restore later, with an automatic safety copy you can undo to.
- **File tree, preview, search and terminal**: a windowed tree for large folders, read-only code /
  Markdown / image preview, sandboxed grep, and a real PTY terminal.
- **Models management**: installed models with capabilities (tools, thinking, vision) and context
  size; pull by name, load / unload, set the default.
- **Twelve themes and keyboard-first UI**: dark, OLED, Nocturne, Moss, Dusk, Espresso, Nord,
  Oceanic, light, Sand, Mist, Lavender; command palette (`Ctrl+K`); see
  [docs/SHORTCUTS.md](docs/SHORTCUTS.md).
- **Not built yet**: voice input/output, the dev-server / preview proxy pane, worktree tabs.

## Install (Windows)

1. Install [Ollama](https://ollama.com) (0.9.0 or newer) and start it.
2. Download `Slate_0.3.0_x64-setup.exe` from the [releases page](https://github.com/ibra-Tuna/Slate/releases/latest)
   and run it. Slate needs the Microsoft Edge WebView2 runtime, which ships with current Windows
   10/11.
3. Start Slate, pull a model in **Models**, and open a project folder.

### Build from source

Prerequisites: Node 22 (>= 22.12), Rust stable with the **MSVC** toolchain, the Visual Studio C++
build tools / Windows SDK, WebView2, Ollama >= 0.9.0. Details in [docs/SETUP.md](docs/SETUP.md);
`scripts\preflight.ps1` checks them.

```powershell
npm ci
npm run tauri:build      # NSIS setup.exe under src-tauri/target/release/bundle/nsis
```

## Using your own local models

Already have GGUF files on disk? Import them into Ollama with the helper script (run `-DryRun`
first):

```powershell
scripts\import-local-models.ps1 -DryRun
scripts\import-local-models.ps1
```

This creates the `slate-chat`, `slate-router`, `slate-tool` and `slate-vision` aliases from the
Modelfiles in `modelfiles/`. See [docs/LOCAL_MODELS.md](docs/LOCAL_MODELS.md) and
[docs/SETUP.md](docs/SETUP.md).

## Documentation

| Doc | What is in it |
|---|---|
| [IPC.md](IPC.md) | The Tauri IPC contract: 52 commands, events, streaming channels, error shape, allowlist |
| [docs/SCREENSHOTS.md](docs/SCREENSHOTS.md) | The 1600×900 gallery and how to regenerate it |
| [docs/SHORTCUTS.md](docs/SHORTCUTS.md) | Keyboard shortcuts |
| [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) | Process boundary, IPC, services, persistence |
| [docs/SETUP.md](docs/SETUP.md) | Prerequisites and first run |
| [docs/LOCAL_MODELS.md](docs/LOCAL_MODELS.md) | GGUF import and the `slate-*` aliases |
| [docs/PROVIDERS.md](docs/PROVIDERS.md) | Cloud providers: key pages, endpoints, free options |
| [docs/PERF.md](docs/PERF.md) | Measured performance numbers and method |
| [docs/UI-CONTRACT.md](docs/UI-CONTRACT.md) | UI, accessibility and capture contract |
| [docs/PLAN.md](docs/PLAN.md) · [docs/ROADMAP.md](docs/ROADMAP.md) | Status and next steps |
| [docs/RELEASE-PLAN.md](docs/RELEASE-PLAN.md) · [CHANGELOG.md](CHANGELOG.md) | Releases and what changed |
| [CONTRIBUTING.md](CONTRIBUTING.md) | Checks CI runs and house rules |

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
npm run check:size       # bundle size budget (200 KB gzip entry JS)
npm run test:bindings    # regenerate/check Rust <-> TypeScript IPC bindings
```

Backend checks (Rust, from `src-tauri/`): `cargo check`, `cargo build`, `cargo test`,
`cargo test --test bindings`, `node scripts/check-bindings.mjs` — or run all five with
`bash scripts/verify-backend.sh`. The installed Rust toolchain must be
`stable-x86_64-pc-windows-msvc` with a linker available (Visual Studio Build Tools or `msvc-kit`).

Brand assets and installer icons are generated by `scripts/build-brand.mjs` (needs
`playwright-core` and Chrome; see the header of the script). `src/shared/bindings.ts` is generated;
do not edit it by hand.

## Architecture

Tauri v2 (Rust, `src-tauri/`) hosts the process boundary, the Ollama client, the agent tool runner
with its allowlist, persistence and the terminal. The React 19 + Vite frontend (`src/`) talks to
it over typed IPC (generated bindings) and streams chat over channels. A mock backend implements
the same contract for browser development and tests. There is no HTTP backend. See
[docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) and [IPC.md](IPC.md).

## Project layout

```
src/               React frontend (components, design tokens, store, chat, agent, dev mock)
src-tauri/         Rust backend (IPC commands, services, agent, terminal), Tauri config, icons
docs/              architecture, setup, providers, performance, screenshots, plans
e2e/               Playwright specs (mock mode) + gallery capture spec
icons/             icon set source and spec
modelfiles/        Ollama Modelfiles for the slate-* aliases
scripts/           preflight, model import, token/icon/size checks, brand build, verify-backend.sh
assets/            logo and banner (SVG + PNG)
```

## Limitations

- Windows is the primary target. Linux bundles are configured but not regularly tested; macOS is
  untested.
- The installed app and the real Ollama / cloud paths are younger than CI; CI proves the build and
  the mock-backed UI, not every real-hardware path.
- Voice input/output is not built yet.
- Agent features need a model that supports tool calling.
- Cloud replies are plain text: tools and image attachments are local-only.

## Contributing

Issues and pull requests are welcome. Setup, the checks CI runs, and the house rules (tokens only,
lazy-loaded panels, generated bindings) are in [CONTRIBUTING.md](CONTRIBUTING.md).

## License

[MIT](LICENSE) © 2026 Ibra.
