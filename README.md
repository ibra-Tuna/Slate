# Slate

Local-first desktop AI workspace: Tauri v2 (Rust) + React 19 + Vite 8, talking to a local
Ollama daemon. The implementation plan is the roadmap; decisions are in `docs/ARCHITECTURE.md`.

## Setup (Windows + local models)

See [docs/SETUP.md](docs/SETUP.md) for prerequisites and [docs/LOCAL_MODELS.md](docs/LOCAL_MODELS.md) for importing your GGUFs into Ollama:
`scripts\preflight.ps1`, then `scripts\import-local-models.ps1` (`-DryRun` first).

## Develop

```sh
npm ci
npm run dev:mock          # frontend against the mock backend (no Rust, no Ollama)
npm run tauri:dev         # full app
```

## Verify

```sh
cargo test --manifest-path src-tauri/Cargo.toml      # also regenerates src/shared/bindings.ts
cargo clippy --manifest-path src-tauri/Cargo.toml --all-targets -- -D warnings
npm test -- --run
npm run build && node scripts/check-size.mjs
node scripts/check-bindings.mjs                       # contract markers + drift
npm run test:e2e                                      # Playwright, mock mode
```

`src/shared/bindings.ts` is generated; never edit it by hand.
GPU / real-model suites run only on the owner's machine: `SLATE_LIVE=1 cargo test --features gpu-tests`.
