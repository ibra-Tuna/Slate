# Contributing to Slate

Slate is a local-first desktop AI workspace: a Tauri v2 (Rust) core with a React 19
frontend. Windows is the primary target. Thanks for helping.

## Before you start

- **Read the plans.** `docs/PLAN.md` says where the build stands, `docs/ARCHITECTURE.md`
  records why things are the way they are, and `docs/ROADMAP.md` is the task spec
  (tasks 0.1 to 5.4, each with its own tests).
- **Check the open work.** `docs/PLAN.md` lists "Not done, in suggested order".
  Starting there beats starting from scratch.
- For anything larger than a fix, open an issue first so the approach can be agreed
  before you write code.

## Setup

Prerequisites: Node 22.12 or newer, Rust stable with the MSVC toolchain, the Visual
Studio C++ build tools, WebView2 and Ollama 0.9.0 or newer. `scripts\preflight.ps1`
checks all of it, and `docs\SETUP.md` has the long form.

```sh
npm ci
npm run dev:mock     # UI against the mock backend - no Rust, no Ollama
npm run tauri:dev    # the real desktop app
```

`npm run dev:mock` is the fastest loop: the mock backend implements the same typed
IPC contract as Rust, so the whole UI is reachable in a plain browser.

## Checks

Everything below must pass before a pull request is ready. CI runs the same set on
Ubuntu and Windows.

```sh
npx tsc -b
npm test -- --run
node scripts/check-tokens.mjs
node scripts/check-bindings.mjs
npm run build && node scripts/check-size.mjs
npx playwright test --project=chromium
cargo fmt --check                # in src-tauri
cargo clippy --all-targets -- -D warnings
cargo test
```

Rust tests marked `#![cfg(unix)]` only run on Linux; they use a real `git` binary.

## House rules

These are enforced by the token and size checks, and by review:

- **Tokens only.** No raw hex colors, no `px` radii or font sizes in components. Use
  the custom properties from `src/design/tokens.css` and `themes.css`; radii come from
  `--r-*`. `scripts/check-tokens.mjs` fails the build otherwise.
- **Icons come from the icon set.** Source SVGs live in `icons/src`, the generated React
  components in `src/design/icons` (`npm run icons`). Never hand-edit generated files.
- **Lazy-load panels.** The entry bundle budget is 240 KB gzip
  (`scripts/check-size.mjs`, currently 235.1 KB with 4.9 KB headroom); every new panel
  or heavy dependency is dynamically imported.
- **Respect reduced motion.** Anything animated needs a `prefers-reduced-motion` path.
- **Rust owns side effects.** Filesystem, network, process, git and agent policy live in
  Rust behind typed commands. React never talks to Ollama or the disk directly.
- **Bindings are generated.** `src/shared/bindings.ts` comes from `cargo test`; do not
  edit it by hand. CI fails on drift.

### Adding a Rust command

A command touches four places:

1. the `#[tauri::command]` in `src-tauri/src/commands/`,
2. `collect_commands!` in `src-tauri/src/lib.rs`,
3. `src-tauri/src/allowlist.rs`,
4. `src-tauri/capabilities/main.json`.

Then regenerate bindings with `cargo test --manifest-path src-tauri/Cargo.toml --test bindings`.

## Commits and pull requests

- Small, focused commits in the conventional style used in the history:
  `feat(chat): ...`, `fix(ui): ...`, `build: ...`, `docs: ...`, `test: ...`, `chore: ...`.
- One logical change per pull request. Say what changed and what you checked.
- Screenshots for UI changes, taken from `npm run dev:mock` (mock backend) or the real
  app, light and dark.
- New behavior needs tests at the layer that owns it: Vitest for React logic, `cargo
  test` for Rust, Playwright for whole flows against the mock backend.

## Reporting bugs

Include the Slate version (Settings shows it), Windows version, whether WebView2 is
current, the Ollama version, the model in use, and the diagnostics bundle
(Settings > Diagnostics) if you can get one. Do **not** paste secrets or model files.

## Security

Report vulnerabilities privately, not in a public issue. Open a private security
advisory on the repository if the option is available, or contact the maintainer
directly. The threat model is documented in `docs/ARCHITECTURE.md`: untrusted model
output, a sandboxed agent, and a local-only egress allowlist are the parts worth
attacking.

## License

By contributing you agree that your contribution is licensed under the MIT License in
`LICENSE`.
