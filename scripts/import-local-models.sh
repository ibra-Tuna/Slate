#!/usr/bin/env bash
# Import the owner's local GGUF models into Ollama as slate-chat / slate-router / slate-tool / slate-vision.
# Idempotent: models already in `ollama list` are skipped unless --force. Never writes into the model root.
#
# Usage: scripts/import-local-models.sh [--model-root DIR] [--dry-run] [--force] [--skip-verify]
#                                       [--no-fallback] [--no-smoke] [--only chat,router,tool,vision]
# Env:   SLATE_MODEL_ROOT (default below), OLLAMA_BIN (default: ollama)
set -u

DEFAULT_ROOT=''
for d in "$HOME"/Documents/*/models "$HOME"/models; do
  if [ -z "$DEFAULT_ROOT" ] && [ -d "$d" ] && find "$d" -iname '*.gguf' -print -quit 2>/dev/null | grep -q .; then DEFAULT_ROOT="$d"; fi
done
ROOT="${SLATE_MODEL_ROOT:-$DEFAULT_ROOT}"
OLLAMA="${OLLAMA_BIN:-ollama}"
DRY=0; FORCE=0; VERIFY=1; FALLBACK=1; SMOKE=1; ONLY="chat,router,tool,vision"
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
MF_DIR="$HERE/../modelfiles"

while [ $# -gt 0 ]; do
  case "$1" in
    --model-root) ROOT="${2:?--model-root needs a value}"; shift 2 ;;
    --dry-run) DRY=1; shift ;;
    --force) FORCE=1; shift ;;
    --skip-verify) VERIFY=0; shift ;;
    --no-fallback) FALLBACK=0; shift ;;
    --no-smoke) SMOKE=0; shift ;;
    --only) ONLY="${2:?--only needs a value}"; shift 2 ;;
    -h|--help) sed -n '2,8p' "$0"; exit 0 ;;
    *) echo "error: unknown option: $1" >&2; exit 2 ;;
  esac
done

say() { printf '%s\n' "$*"; }
warn() { printf 'warn: %s\n' "$*" >&2; }
FAILS=0
fail() { printf 'FAIL: %s\n' "$*" >&2; FAILS=$((FAILS + 1)); }

# Validate --only entries the same way the PowerShell script does.
IFS=',' read -ra _only_parts <<< "$ONLY"
for _m in "${_only_parts[@]}"; do
  case "$_m" in
    chat|router|tool|vision) ;;
    *) echo "error: unknown --only model '$_m' (choose from chat,router,tool,vision)" >&2; exit 2 ;;
  esac
done
uniq_only="$(printf '%s\n' "${_only_parts[@]}" | awk '!seen[$0]++' | paste -sd, -)"
ONLY="$uniq_only"

# Git-bash / WSL convenience: turn a Windows path into one this shell can open.
if [ ! -d "$ROOT" ]; then
  if command -v cygpath >/dev/null 2>&1; then ROOT="$(cygpath -u "$ROOT" 2>/dev/null || printf '%s' "$ROOT")"
  elif command -v wslpath >/dev/null 2>&1; then ROOT="$(wslpath -u "$ROOT" 2>/dev/null || printf '%s' "$ROOT")"; fi
fi
if [ ! -d "$ROOT" ]; then
  echo "error: model root not found: $ROOT" >&2
  echo "       Set SLATE_MODEL_ROOT or pass --model-root DIR (folder that contains llm/ router/ tool/ vision/)." >&2
  exit 1
fi
say "model root: $ROOT"

if ! command -v "$OLLAMA" >/dev/null 2>&1; then
  echo "error: '$OLLAMA' not found on PATH. Install Ollama (https://ollama.com/download) and reopen the terminal." >&2
  exit 1
fi

# find_gguf <include-glob> [exclude-glob]: first match, recursive, case-insensitive, stable order.
find_gguf() {
  if [ -n "${2:-}" ]; then
    find "$ROOT" -type f -iname "$1" ! -iname "$2" 2>/dev/null | LC_ALL=C sort | head -n1
  else
    find "$ROOT" -type f -iname "$1" 2>/dev/null | LC_ALL=C sort | head -n1
  fi
}

# ---- optional MANIFEST.json verification -----------------------------------------------------
MANIFEST=""
for c in "$ROOT/MANIFEST.json" "$ROOT/../MANIFEST.json"; do [ -f "$c" ] && { MANIFEST="$c"; break; }; done

sha256_of() {
  if command -v sha256sum >/dev/null 2>&1; then sha256sum "$1" | cut -d' ' -f1
  elif command -v shasum >/dev/null 2>&1; then shasum -a 256 "$1" | cut -d' ' -f1
  else return 1; fi
}

# Prints the expected hash for a file, "" if the manifest has none. Accepts a few plausible shapes:
# {files:[{path,sha256}]}, [{path,sha256}], {"rel/path": "hash"} or {"rel/path": {sha256}}.
manifest_hash() {
  command -v node >/dev/null 2>&1 || return 2
  MANIFEST_FILE="$MANIFEST" FILE_PATH="$1" ROOT_DIR="$ROOT" node -e '
    const fs=require("fs"),path=require("path");
    const j=JSON.parse(fs.readFileSync(process.env.MANIFEST_FILE,"utf8"));
    const norm=s=>String(s).replace(/\\/g,"/").toLowerCase();
    const abs=norm(path.resolve(process.env.FILE_PATH)), base=norm(path.basename(process.env.FILE_PATH));
    const out=[];
    const hashOf=o=>{for(const k of Object.keys(o)){if(/^sha-?256$/i.test(k)&&typeof o[k]==="string")return o[k];}return "";};
    const nameOf=o=>{for(const k of ["path","file","name","relpath","relativePath"]){if(typeof o[k]==="string")return o[k];}return "";};
    (function walk(v,key){
      if(Array.isArray(v)){v.forEach(x=>walk(x));return;}
      if(v&&typeof v==="object"){
        const h=hashOf(v),n=nameOf(v)||key||"";
        if(h&&n)out.push([norm(n),h]);
        for(const k of Object.keys(v))walk(v[k],k);
      } else if(typeof v==="string"&&key&&/^[0-9a-f]{64}$/i.test(v)){out.push([norm(key),v]);}
    })(j);
    const hit=out.find(([n])=>abs.endsWith("/"+n.replace(/^\.?\//,""))||n===base);
    process.stdout.write(hit?hit[1].toLowerCase():"");
  '
}

verify_file() {
  [ "$VERIFY" = 1 ] || return 0
  [ -n "$MANIFEST" ] || return 0
  local want got
  want="$(manifest_hash "$1" 2>/dev/null)"; local rc=$?
  if [ $rc -eq 2 ]; then warn "node not found, skipping MANIFEST.json check"; VERIFY=0; return 0; fi
  if [ $rc -ne 0 ]; then
    echo "  MANIFEST.json cannot be read: $MANIFEST" >&2
    return 1
  fi
  [ -n "$want" ] || { warn "no manifest entry for $(basename "$1"), not verified"; return 0; }
  if [ "$DRY" = 1 ]; then say "  [dry-run] would verify SHA-256 of $(basename "$1")"; return 0; fi
  got="$(sha256_of "$1")" || { warn "no sha256sum/shasum, skipping verification"; VERIFY=0; return 0; }
  if [ "$got" != "$want" ]; then
    echo "  SHA-256 MISMATCH for $1" >&2; echo "    expected $want" >&2; echo "    actual   $got" >&2
    return 1
  fi
  say "  sha256 ok: $(basename "$1")"
}

# ---- ollama helpers -------------------------------------------------------------------------
run() { if [ "$DRY" = 1 ]; then say "  [dry-run] $*"; return 0; else "$@"; fi; }
have_model() { "$OLLAMA" list 2>/dev/null | awk 'NR>1{print $1}' | grep -qE "^$1(:latest)?$"; }

render() { # render <template> <out> <gguf> [<mmproj>] [plain]
  local tpl="$1" out="$2" gguf="$3" mm="${4:-}" plain="${5:-}"
  if [ "$plain" = plain ]; then grep -vE '^(RENDERER|PARSER) ' "$tpl" > "$out.tmp"; else cp "$tpl" "$out.tmp"; fi
  # Only the awk-free, sed-based substitution: paths are escaped for the replacement side.
  local g m
  g="$(printf '%s' "$gguf" | sed 's/[&|\\]/\\&/g')"; m="$(printf '%s' "$mm" | sed 's/[&|\\]/\\&/g')"
  sed -e "s|@@GGUF@@|$g|" -e "s|@@MMPROJ@@|$m|" "$out.tmp" > "$out"; rm -f "$out.tmp"
}

smoke() {
  [ "$SMOKE" = 1 ] || return 0
  if [ "$DRY" = 1 ]; then say "  [dry-run] $OLLAMA run $1 \"Reply with OK\""; return 0; fi
  local o
  if command -v timeout >/dev/null 2>&1; then o="$(timeout 180 "$OLLAMA" run "$1" 'Reply with the single word OK.' 2>&1)"
  else o="$("$OLLAMA" run "$1" 'Reply with the single word OK.' 2>&1)"; fi
  local rc=$?
  if [ $rc -ne 0 ] || [ -z "$o" ]; then warn "smoke prompt failed for $1 (exit $rc): ${o:-no output}"; return 1; fi
  say "  smoke ok: $(printf '%s' "$o" | tr '\n' ' ' | cut -c1-80)"
}

TMP="$(mktemp -d "${TMPDIR:-/tmp}/slate-mf.XXXXXX")"
trap 'rm -rf "$TMP"' EXIT

# import_one <alias> <template-name> <gguf> [<mmproj>] <fallback-tag|"">
import_one() {
  local alias="$1" tpl="$MF_DIR/$2.Modelfile" gguf="$3" mm="$4" fb="$5"
  say ""; say "== $alias =="
  if [ "$FORCE" = 0 ] && [ "$DRY" = 0 ] && have_model "$alias"; then
    say "  already present, skipping (use --force to recreate)"; return 0
  fi
  [ -f "$tpl" ] || { fail "$alias: Modelfile template missing: $tpl"; return; }
  if [ -n "$gguf" ]; then
    say "  gguf: $gguf"; [ -n "$mm" ] && say "  mmproj: $mm"
    if ! verify_file "$gguf" || { [ -n "$mm" ] && ! verify_file "$mm"; }; then fail "$alias: checksum mismatch, refusing to import"; return; fi
    local mf="$TMP/$alias.Modelfile" ok=0
    render "$tpl" "$mf" "$gguf" "$mm"
    [ "$DRY" = 1 ] && { say "  --- Modelfile ---"; sed 's/^/  | /' "$mf"; }
    if run "$OLLAMA" create "$alias" -f "$mf"; then ok=1
    elif grep -qE '^(RENDERER|PARSER) ' "$mf"; then
      warn "$alias: create failed, retrying without RENDERER/PARSER (ChatML TEMPLATE only)"
      render "$tpl" "$TMP/$alias.plain.Modelfile" "$gguf" "$mm" plain
      run "$OLLAMA" create "$alias" -f "$TMP/$alias.plain.Modelfile" && ok=1
    fi
    # A vision import is only good if Ollama reports the vision capability.
    if [ "$ok" = 1 ] && [ -n "$mm" ] && [ "$DRY" = 0 ]; then
      if ! "$OLLAMA" show "$alias" 2>&1 | grep -qi 'vision'; then
        warn "$alias: created but Ollama does not report 'vision' (separate mmproj not usable on this engine)"
        ok=0; "$OLLAMA" rm "$alias" >/dev/null 2>&1
      fi
    fi
    if [ "$ok" = 1 ]; then smoke "$alias" || FAILS=$((FAILS + 1)); return; fi
    warn "$alias: local GGUF import failed"
  else
    say "  local GGUF not found under $ROOT"
  fi
  if [ "$FALLBACK" = 1 ] && [ -n "$fb" ]; then
    say "  FALLBACK: using official '$fb' from the Ollama library instead of your local file"
    if run "$OLLAMA" pull "$fb" && run "$OLLAMA" cp "$fb" "$alias"; then smoke "$alias" || FAILS=$((FAILS + 1)); return; fi
  fi
  if [ -z "$fb" ] && [ -z "$gguf" ]; then
    say "  skipped, optional (no local GGUF found; router and tool models are optional)"
    return 0
  fi
  fail "$alias: not imported"
}

want() { case ",$ONLY," in *",$1,"*) return 0 ;; *) return 1 ;; esac; }

CHAT="$(find_gguf '*Qwen3.5-4B*Q4_K_M*.gguf' '*mmproj*')"
ROUTER="$(find_gguf '*LFM2.5-230M*Q8_0*.gguf')"
TOOL="$(find_gguf '*LFM2.5-1.2B*Nova*Q4_K_M*.gguf')"
VIS="$(find_gguf '*Qwen2.5-VL-3B*Q4_K_M*.gguf' '*mmproj*')"
MMP="$(find_gguf '*mmproj*Qwen2.5-VL-3B*Q8_0*.gguf')"
[ -n "$VIS" ] && [ -z "$MMP" ] && { warn "vision GGUF found but mmproj-*Qwen2.5-VL-3B*Q8_0*.gguf is missing"; VIS=""; }
[ -n "$MANIFEST" ] && [ "$VERIFY" = 1 ] && say "manifest: $MANIFEST" || say "manifest: none (checksums not verified)"

want chat   && import_one slate-chat   slate-chat   "$CHAT"   ""     "qwen3.5:4b"
want router && import_one slate-router slate-router "$ROUTER" ""     ""
want tool   && import_one slate-tool   slate-tool   "$TOOL"   ""     ""
want vision && import_one slate-vision slate-vision "$VIS"    "$MMP" "qwen2.5vl:3b"

say ""; say "== ollama list =="
if [ "$DRY" = 1 ]; then say "  [dry-run] $OLLAMA list"; else "$OLLAMA" list; fi
if [ "$FAILS" -gt 0 ]; then echo "$FAILS problem(s). See messages above." >&2; exit 1; fi
say "done."
