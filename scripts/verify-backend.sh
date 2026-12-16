#!/usr/bin/env bash
# Slate backend verification (Tauri-native replacement for an HTTP smoke script).
#
# The backend is the Tauri v2 Rust crate in src-tauri/ (IPC commands, no HTTP server, no port),
# so the smoke test is: the crate checks, builds, passes its tests, regenerates its IPC bindings
# and the generated TypeScript matches the Rust contract. Exits non-zero on the first failure.
#
# Usage: scripts/verify-backend.sh   (from anywhere; needs cargo + node on PATH)
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT/src-tauri"

echo "==> cargo check"
cargo check

echo "==> cargo build"
cargo build

echo "==> cargo test"
cargo test

echo "==> cargo test --test bindings"
cargo test --test bindings

echo "==> node scripts/check-bindings.mjs"
(cd "$ROOT" && node scripts/check-bindings.mjs)

echo "backend verified"
