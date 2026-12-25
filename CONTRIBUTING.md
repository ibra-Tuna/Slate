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
npx playwright test --project=chromium --no-deps
cargo fmt --check                # in src-tauri
cargo clippy --all-targets -- -D warnings
cargo test
```

CI runs the same set on Ubuntu and Windows, plus the full Chromium browser suite on every
pull request (`chromium e2e (full suite)`), the accessibility check, the WebKit subset, the
installer format/clippy/tests, the secret scan and a weekly dependency audit (`npm audit` and
`cargo audit`). `--no-deps` leaves the two frame-rate perf specs out of the normal suite
because they need a quiet machine.

Rust tests marked `#![cfg(unix)]` only run on Linux; they use a real `git` binary.

## House rules

These are enforced by the token and size checks, and by review:

- **Tokens only.** No raw hex colors, no `px` radii or font sizes in components. Use
  the custom properties from `src/design/tokens.css` and `themes.css`; radii come from
  `--r-*`. `scripts/check-tokens.mjs` fails the build otherwise.
- **Icons come from the icon set.** Source SVGs live in `icons/src`, the generated React
  components in `src/design/icons` (`npm run icons`). Never hand-edit generated files.
- **Lazy-load panels.** The entry bundle budget is 240 KB gzip
  (`scripts/check-size.mjs`; `docs/PERF.md` and PLAN.md record the current measurement); every
  new panel or heavy dependency is dynamically imported.
- **Respect reduced motion.** Anything animated needs a `prefers-reduced-motion` path.
- **Rust owns side effects.** Filesystem, network, process, git and agent policy live in
  Rust behind typed commands. React never talks to Ollama or the disk directly.
- **Bindings are generated.** `src/shared/bindings.ts` comes from `cargo test`; do not
  edit it by hand. CI fails on drift.
- **Third-party notices are generated.** Run `node scripts/generate-notices.mjs` after
  changing dependencies and commit `THIRD-PARTY-NOTICES.txt`; the installer embeds and
  installs it beside `slate.exe` along with `LICENSE`.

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
(Settings > About > Create problem report) if you can get one. Do **not** paste secrets or model files.

## Security

Report vulnerabilities privately, not in a public issue. Use GitHub's private vulnerability
reporting form: https://github.com/ibra-Tuna/Slate/security/advisories/new. See
[SECURITY.md](SECURITY.md) for supported versions, response times and what to include. Never
paste API keys, tokens, passwords, certificates or private model data into an issue, PR, log or
advisory; if a real secret was exposed, rotate it immediately. The threat model is documented in
`docs/ARCHITECTURE.md`: untrusted model output, a sandboxed agent, and a local-only egress
allowlist are the parts worth attacking.

## Accounts and ownership

No passwords or secret values belong in this file or anywhere in the repository; secrets live
in the maintainers' password managers and the repository's GitHub Actions secrets.

| Item | Owner | Second |
| --- | --- | --- |
| Repository (`github.com/ibra-Tuna/Slate`), releases and Actions settings | Ibra (`@ibra-Tuna`) | **Not yet named** — the owner must name a backup maintainer |
| Code signing certificate (`WINDOWS_CERT_PFX_BASE64` / `WINDOWS_CERT_PASSWORD` secrets) | Not yet issued; when issued, held by the repository owner | **Not yet named** |
| Design file (Penpot project "Karen Project", file `7d5e2cb5-c062-80eb-8009-092e4832bfa5`) | Repository owner | **Not yet named** |
| Security reports | Repository owner via private advisory (see [SECURITY.md](SECURITY.md)) | **Not yet named** |

Releases are unsigned until a certificate is obtained. Anyone with repository admin rights can
publish releases and edit secrets, so keep the admin list minimal and add a second maintainer
before relying on bus factor.

## License

By contributing you agree that your contribution is licensed under the MIT License in
`LICENSE`.
