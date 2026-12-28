<#
.SYNOPSIS
  Check that this machine can build and run Slate: node >= 22.12, rust, ollama (PATH, daemon, version >= 0.9.0)
  and the slate-* models (slate-unified required; slate-router and legacy compatibility aliases optional). Exit code 1 if any required check fails.
.PARAMETER OllamaUrl  Daemon URL. Default: $env:SLATE_OLLAMA_URL or http://127.0.0.1:11434
#>
[CmdletBinding()]
param([string]$OllamaUrl = $(if ($env:SLATE_OLLAMA_URL) { $env:SLATE_OLLAMA_URL } else { 'http://127.0.0.1:11434' }))

$ErrorActionPreference = 'Continue'
$Ollama = if ($env:OLLAMA_BIN) { $env:OLLAMA_BIN } else { 'ollama' }
$MinOllama = [version]'0.9.0'
$RecommendedOllama = [version]'0.17.4'
$script:Bad = 0
function Ok([string]$m)   { Write-Host "[ ok ] $m" -ForegroundColor Green }
function Warn([string]$m) { Write-Host "[warn] $m" -ForegroundColor Yellow }
function Bad([string]$m)  { Write-Host "[FAIL] $m" -ForegroundColor Red; $script:Bad++ }

# node
if (Get-Command node -ErrorAction SilentlyContinue) {
  $nv = (& node --version).TrimStart('v')
  $np = $nv.Split('.')
  $nodeOk = ([int]$np[0] -gt 22) -or ([int]$np[0] -eq 22 -and [int]$np[1] -ge 12)
  if ($nodeOk) { Ok "node $nv" } else { Bad "node $nv is too old, need >= 22.12 (https://nodejs.org)" }
} else { Bad 'node not found on PATH (need >= 22.12)' }

# rust
if ((Get-Command rustc -ErrorAction SilentlyContinue) -and (Get-Command cargo -ErrorAction SilentlyContinue)) {
  Ok "rust: $(& rustc --version)"
  $hostLine = (& rustc -vV | Select-String '^host:').Line
  if ($hostLine -and $hostLine -match 'windows' -and $hostLine -notmatch 'msvc') { Warn 'rust host is not MSVC; Slate expects x86_64-pc-windows-msvc' }
} else { Bad 'rustc/cargo not found (install via https://rustup.rs, choose the MSVC toolchain)' }

# ollama binary
$haveOllama = [bool](Get-Command $Ollama -ErrorAction SilentlyContinue)
if ($haveOllama) {
  $out = (& $Ollama --version 2>&1 | Out-String)
  if ($out -match '(\d+\.\d+\.\d+)') {
    $v = [version]$Matches[1]
    if ($v -lt $MinOllama) { Bad "ollama $v is too old, need >= $MinOllama (https://ollama.com/download)" }
    else {
      Ok "ollama $v on PATH"
      if ($v -lt $RecommendedOllama) { Warn "ollama $v < $RecommendedOllama : Qwen3.5 (slate-unified) may need a newer Ollama" }
    }
  } else { Warn 'could not read ollama version' }
} else { Bad 'ollama not found on PATH (https://ollama.com/download)' }

# daemon
try {
  $r = Invoke-RestMethod -Uri "$OllamaUrl/api/version" -TimeoutSec 3
  Ok "ollama daemon reachable at $OllamaUrl (version $($r.version))"
} catch { Bad "ollama daemon not reachable at $OllamaUrl (start the Ollama app or run: ollama serve)" }

# models
if ($haveOllama) {
  $names = @(& $Ollama list 2>$null | Select-Object -Skip 1 | ForEach-Object { ([string]$_ -split '\s+')[0] })
  foreach ($m in 'slate-unified', 'slate-router', 'slate-chat', 'slate-tool', 'slate-vision') {
    if (($names -contains $m) -or ($names -contains "${m}:latest")) { Ok "model $m" }
    elseif ($m -eq 'slate-unified') { Bad "model $m missing (run scripts\import-local-models.ps1)" }
    else { Warn "optional model $m not found (import local GGUF or skip; run scripts\import-local-models.ps1)" }
  }
}

if ($script:Bad -eq 0) { Write-Host 'preflight passed'; exit 0 }
Write-Host "preflight: $($script:Bad) problem(s)"; exit 1
