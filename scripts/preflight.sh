#!/usr/bin/env bash
# Check that this machine can build and run Slate: node >= 22.12, rust, ollama (PATH + daemon + version >= 0.9.0)
# and the slate-* models (slate-unified required; slate-router and legacy compatibility aliases optional). Exit code 1 if any required check fails.
# Env: SLATE_OLLAMA_URL (default http://127.0.0.1:11434), OLLAMA_BIN (default ollama)
set -u
URL="${SLATE_OLLAMA_URL:-http://127.0.0.1:11434}"
OLLAMA="${OLLAMA_BIN:-ollama}"
MIN_OLLAMA="0.9.0"; RECOMMENDED_OLLAMA="0.17.4"
BAD=0
ok()   { printf '[ ok ] %s\n' "$*"; }
warn() { printf '[warn] %s\n' "$*"; }
bad()  { printf '[FAIL] %s\n' "$*"; BAD=$((BAD + 1)); }

# ver_ge A B: true when version A >= B (numeric dotted compare).
ver_ge() { [ "$(printf '%s\n%s\n' "$1" "$2" | sort -V | head -n1)" = "$2" ]; }

# node
if command -v node >/dev/null 2>&1; then
  nv="$(node --version | sed 's/^v//')"
  if ver_ge "$nv" "22.12"; then ok "node $nv"; else bad "node $nv is too old, need >= 22.12 (https://nodejs.org)"; fi
else bad "node not found on PATH (need >= 22.12)"; fi

# rust
if command -v rustc >/dev/null 2>&1 && command -v cargo >/dev/null 2>&1; then
  ok "rust: $(rustc --version)"
  case "$(rustc -vV 2>/dev/null | sed -n 's/^host: //p')" in
    *windows*msvc*|"") : ;;
    *windows*) warn "rust host is not MSVC; Slate expects the x86_64-pc-windows-msvc toolchain" ;;
  esac
else bad "rustc/cargo not found (install via https://rustup.rs, MSVC toolchain on Windows)"; fi

# ollama binary
if command -v "$OLLAMA" >/dev/null 2>&1; then
  raw="$("$OLLAMA" --version 2>&1 | grep -oE '[0-9]+\.[0-9]+\.[0-9]+' | head -n1)"
  if [ -z "$raw" ]; then warn "could not read ollama version"
  elif ver_ge "$raw" "$MIN_OLLAMA"; then
    ok "ollama $raw on PATH"
    ver_ge "$raw" "$RECOMMENDED_OLLAMA" || warn "ollama $raw < $RECOMMENDED_OLLAMA: Qwen3.5 (slate-unified) may need a newer Ollama"
  else bad "ollama $raw is too old, need >= $MIN_OLLAMA (https://ollama.com/download)"; fi
else bad "ollama not found on PATH (https://ollama.com/download)"; fi

# daemon
if command -v curl >/dev/null 2>&1; then
  if v="$(curl -fsS --max-time 3 "$URL/api/version" 2>/dev/null)"; then ok "ollama daemon reachable at $URL ($v)"
  else bad "ollama daemon not reachable at $URL (start the Ollama app or run: ollama serve)"; fi
else warn "curl not found, daemon check skipped"; fi

# models
if command -v "$OLLAMA" >/dev/null 2>&1; then
  have="$("$OLLAMA" list 2>/dev/null | awk 'NR>1{print $1}')"
  for m in slate-unified slate-router slate-chat slate-tool slate-vision; do
    if printf '%s\n' "$have" | grep -qE "^$m(:latest)?$"; then ok "model $m"
    elif [ "$m" = "slate-unified" ]; then bad "model $m missing (run scripts/import-local-models.sh)"
    else warn "optional model $m not found (import local GGUF or skip; run scripts/import-local-models.sh)"
    fi
  done
fi

[ "$BAD" -eq 0 ] && { echo "preflight passed"; exit 0; }
echo "preflight: $BAD problem(s)"; exit 1
