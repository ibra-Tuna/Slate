<#
.SYNOPSIS
  Import the owner's local GGUF models into Ollama as slate-unified (+ compatibility aliases) and slate-router.
.DESCRIPTION
  Finds the unified Qwen3.5-4B weights + BF16 mmproj projector and the LFM2.5-230M router GGUF under the
  model root (recursive), optionally verifies SHA-256 against MANIFEST.json, renders modelfiles\*.Modelfile,
  runs `ollama create`, verifies `ollama show` capabilities, creates zero-copy compatibility aliases
  (slate-chat, slate-tool, slate-vision) with `ollama cp`, then lists and smoke-tests each model.
  Idempotent: models already in `ollama list` are skipped unless -Force. Never writes into the model root.
  Never pulls official Ollama library models (owner decision D-4).
.PARAMETER ModelRoot  Folder holding llm\ router\. Default: $env:SLATE_MODEL_ROOT, else the first Documents\*\models folder that contains a .gguf.
.PARAMETER DryRun     Print what would happen; do not hash, create or run anything.
.PARAMETER Force      Recreate models that already exist.
.PARAMETER SkipVerify Skip the MANIFEST.json SHA-256 check.
.PARAMETER NoFallback Kept for compatibility; the script never falls back to official Ollama models.
.PARAMETER NoSmoke    Skip the tiny `ollama run` prompt.
.PARAMETER Only       Subset of: unified, router.
#>
[CmdletBinding()]
param(
  [string]$ModelRoot = $(if ($env:SLATE_MODEL_ROOT) { $env:SLATE_MODEL_ROOT } else { (Get-ChildItem -Path (Join-Path $HOME 'Documents\*\models') -Directory -ErrorAction SilentlyContinue | Where-Object { Get-ChildItem -LiteralPath $_.FullName -Recurse -Filter '*.gguf' -File -ErrorAction SilentlyContinue | Select-Object -First 1 } | Select-Object -First 1 -ExpandProperty FullName) }),
  [switch]$DryRun,
  [switch]$Force,
  [switch]$SkipVerify,
  [switch]$NoFallback,
  [switch]$NoSmoke,
  [ValidateSet('unified', 'router')]
  [string[]]$Only = @('unified', 'router')
)

$ErrorActionPreference = 'Continue'  # native stderr must not turn into terminating errors on PS 5.1
$Only = @($Only | Select-Object -Unique)
$script:Fails = 0
$MfDir = Join-Path (Split-Path -Parent $PSScriptRoot) 'modelfiles'
$Ollama = if ($env:OLLAMA_BIN) { $env:OLLAMA_BIN } else { 'ollama' }
$CompatAliases = @('slate-chat', 'slate-tool', 'slate-vision')

function Write-Warn([string]$m) { Write-Host "warn: $m" -ForegroundColor Yellow }
function Add-Fail([string]$m) { Write-Host "FAIL: $m" -ForegroundColor Red; $script:Fails++ }

if (-not (Test-Path -LiteralPath $ModelRoot -PathType Container)) {
  Write-Host "error: model root not found: $ModelRoot" -ForegroundColor Red
  Write-Host '       Pass -ModelRoot DIR or set $env:SLATE_MODEL_ROOT (folder that contains llm\ router\).'
  exit 1
}
if (-not (Get-Command $Ollama -ErrorAction SilentlyContinue)) {
  Write-Host "error: '$Ollama' not found on PATH. Install Ollama (https://ollama.com/download) and reopen the terminal." -ForegroundColor Red
  exit 1
}
$ModelRoot = (Resolve-Path -LiteralPath $ModelRoot).Path
Write-Host "model root: $ModelRoot"

function Find-Gguf([string]$Include, [string]$Exclude) {
  $hits = Get-ChildItem -LiteralPath $ModelRoot -Recurse -File -Filter '*.gguf' -ErrorAction SilentlyContinue |
    Where-Object { $_.Name -like $Include -and ((-not $Exclude) -or ($_.Name -notlike $Exclude)) } |
    Sort-Object FullName
  if ($hits) { return @($hits)[0].FullName }
  return ''
}

# ---- optional MANIFEST.json ---------------------------------------------------------------
$Manifest = $null
if (-not $SkipVerify) {
  foreach ($c in @((Join-Path $ModelRoot 'MANIFEST.json'), (Join-Path (Split-Path -Parent $ModelRoot) 'MANIFEST.json'))) {
    if (Test-Path -LiteralPath $c -PathType Leaf) {
      try { $Manifest = Get-Content -LiteralPath $c -Raw | ConvertFrom-Json; Write-Host "manifest: $c"; break }
      catch {
        Add-Fail "MANIFEST.json cannot be read: $c : $($_.Exception.Message)"
        exit 1
      }
    }
  }
  if (-not $Manifest) { Write-Host 'manifest: none (checksums not verified)' }
}

# Collect (name, sha256) pairs from any plausible manifest shape.
function Get-ManifestEntries($node, [string]$key) {
  if ($null -eq $node) { return }
  if ($node -is [string]) {
    if ($key -and $node -match '^[0-9a-fA-F]{64}$') { , @($key, $node) }
    return
  }
  if ($node -is [pscustomobject]) {
    $props = @($node.PSObject.Properties)
    $hash = ''; $name = ''
    foreach ($p in $props) {
      if ($p.Name -match '^sha-?256$' -and $p.Value -is [string]) { $hash = $p.Value }
      if (-not $name -and $p.Name -in @('path', 'file', 'name', 'relpath', 'relativePath') -and $p.Value -is [string]) { $name = $p.Value }
    }
    if (-not $name) { $name = $key }
    if ($hash -and $name) { , @($name, $hash) }
    foreach ($p in $props) { Get-ManifestEntries $p.Value $p.Name }
    return
  }
  if ($node -is [System.Collections.IEnumerable]) {
    foreach ($x in $node) { Get-ManifestEntries $x '' }
  }
}

$script:ManifestEntries = $null
function Test-FileHash([string]$Path) {
  if ($SkipVerify -or -not $Manifest) { return $true }
  if ($null -eq $script:ManifestEntries) { $script:ManifestEntries = @(Get-ManifestEntries $Manifest '') }
  $leaf = Split-Path -Leaf $Path
  $norm = $Path.Replace('\', '/').ToLowerInvariant()
  $want = ''
  foreach ($e in $script:ManifestEntries) {
    $n = ([string]$e[0]).Replace('\', '/').ToLowerInvariant().TrimStart('.', '/')
    if ($norm.EndsWith("/$n") -or $n -eq $leaf.ToLowerInvariant()) { $want = ([string]$e[1]).ToLowerInvariant(); break }
  }
  if (-not $want) { Write-Warn "no manifest entry for $leaf, not verified"; return $true }
  if ($DryRun) { Write-Host "  [dry-run] would verify SHA-256 of $leaf"; return $true }
  $got = (Get-FileHash -LiteralPath $Path -Algorithm SHA256).Hash.ToLowerInvariant()
  if ($got -ne $want) {
    Write-Host "  SHA-256 MISMATCH for $Path" -ForegroundColor Red
    Write-Host "    expected $want"; Write-Host "    actual   $got"
    return $false
  }
  Write-Host "  sha256 ok: $leaf"
  return $true
}

# ---- ollama helpers -----------------------------------------------------------------------
function Invoke-Ollama([string[]]$OllamaArgs) {
  if ($DryRun) { Write-Host "  [dry-run] $Ollama $($OllamaArgs -join ' ')"; return $true }
  & $Ollama @OllamaArgs | Out-Host
  return ($LASTEXITCODE -eq 0)
}
function Test-HaveModel([string]$Name) {
  $lines = & $Ollama list 2>$null
  foreach ($l in @($lines | Select-Object -Skip 1)) {
    $first = ([string]$l -split '\s+')[0]
    if ($first -eq $Name -or $first -eq "${Name}:latest") { return $true }
  }
  return $false
}
function New-Modelfile([string]$Template, [string]$Out, [string]$Gguf, [string]$Mmproj, [bool]$Plain) {
  $text = Get-Content -LiteralPath $Template -Raw -Encoding UTF8
  if ($Plain) {
    $text = (($text -split "`r?`n") | Where-Object { $_ -notmatch '^(RENDERER|PARSER) ' }) -join "`n"
    $text += @"

TEMPLATE """{{- range `$i, `$_ := .Messages }}
{{- `$last := eq (len (slice `$.Messages `$i)) 1 -}}
<|im_start|>{{ .Role }}
{{ .Content }}<|im_end|>
{{ if `$last }}<|im_start|>assistant
{{ end }}
{{- end }}"""
PARAMETER stop <|im_end|>
PARAMETER stop <|im_start|>
"@
  }
  # Forward slashes: Ollama accepts them on Windows and they avoid backslash escaping surprises.
  $text = $text.Replace('@@GGUF@@', $Gguf.Replace('\', '/')).Replace('@@MMPROJ@@', $Mmproj.Replace('\', '/'))
  [System.IO.File]::WriteAllText($Out, $text, (New-Object System.Text.UTF8Encoding($false)))
}
function Test-UnifiedCapabilities([string]$Alias) {
  if ($DryRun) { return @() }
  $shown = (& $Ollama show $Alias 2>&1 | Out-String)
  $lines = $shown -split "`r?`n"
  $missing = @()
  if (-not ($lines | Where-Object { $_.Trim() -eq 'Projector' })) { $missing += 'projector' }
  $caps = @()
  $inCaps = $false
  foreach ($line in $lines) {
    if ($line.Trim() -eq 'Capabilities') { $inCaps = $true; continue }
    if ($inCaps) {
      if ($line.Trim() -eq '') { if ($caps.Count -gt 0) { break } else { continue } }
      $token = ($line.Trim() -split '\s+')[0]
      if ($token) { $caps += $token }
    }
  }
  foreach ($cap in @('completion', 'vision', 'tools', 'thinking')) {
    if ($caps -notcontains $cap) { $missing += $cap }
  }
  return $missing
}
function Invoke-Smoke([string]$Name) {
  if ($NoSmoke) { return $true }
  if ($DryRun) { Write-Host "  [dry-run] $Ollama run $Name `"Reply with OK`""; return $true }
  $o = & $Ollama run $Name 'Reply with the single word OK.' 2>&1 | Out-String
  if ($LASTEXITCODE -ne 0 -or -not $o.Trim()) { Write-Warn "smoke prompt failed for $Name : $o"; return $false }
  $short = $o.Trim() -replace '\s+', ' '
  if ($short.Length -gt 80) { $short = $short.Substring(0, 80) }
  Write-Host "  smoke ok: $short"
  return $true
}
function Ensure-CompatAliases {
  foreach ($alias in $CompatAliases) {
    Write-Host "  alias: $alias -> slate-unified"
    if (-not $DryRun -and (Test-HaveModel $alias)) {
      if (-not (Invoke-Ollama @('rm', $alias))) { Add-Fail "could not remove old alias $alias"; continue }
    }
    if (-not (Invoke-Ollama @('cp', 'slate-unified', $alias))) { Add-Fail "could not create compatibility alias $alias" }
  }
}

$Tmp = Join-Path ([System.IO.Path]::GetTempPath()) ("slate-mf-" + [guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $Tmp | Out-Null

function Import-Unified([string]$Gguf, [string]$Mmproj) {
  $Alias = 'slate-unified'
  Write-Host ''; Write-Host "== $Alias =="
  if (-not $Gguf) { Add-Fail "${Alias}: Qwen3.5-4B Q4_K_M weights GGUF not found under $ModelRoot"; return }
  if (-not $Mmproj) { Add-Fail "${Alias}: mmproj-*Qwen3.5-4B*BF16*.gguf projector not found under $ModelRoot"; return }
  $tplPath = Join-Path $MfDir "$Alias.Modelfile"
  if (-not (Test-Path -LiteralPath $tplPath)) { Add-Fail "${Alias}: Modelfile template missing: $tplPath"; return }
  $already = (-not $Force) -and (-not $DryRun) -and (Test-HaveModel $Alias)
  if ($already) {
    Write-Host '  already present, skipping create (use -Force to recreate)'
    $missing = @(Test-UnifiedCapabilities $Alias)
    if ($missing.Count -gt 0) {
      Add-Fail "${Alias}: ollama show is missing $($missing -join ', ') (must report projector + completion + tools + thinking + vision); recreate with -Force"
      return
    }
    if (-not (Invoke-Smoke $Alias)) { $script:Fails++ }
    Ensure-CompatAliases
    return
  }
  Write-Host "  gguf: $Gguf"; Write-Host "  mmproj: $Mmproj"
  $okHash = (Test-FileHash $Gguf) -and (Test-FileHash $Mmproj)
  if (-not $okHash) { Add-Fail "${Alias}: checksum mismatch, refusing to import"; return }
  $mf = Join-Path $Tmp "$Alias.Modelfile"
  New-Modelfile $tplPath $mf $Gguf $Mmproj $false
  if ($DryRun) { Write-Host '  --- Modelfile ---'; Get-Content -LiteralPath $mf | ForEach-Object { Write-Host "  | $_" } }
  $ok = Invoke-Ollama @('create', $Alias, '-f', $mf)
  if (-not $ok -and ((Get-Content -LiteralPath $mf) -match '^(RENDERER|PARSER) ')) {
    Write-Warn "${Alias}: create failed, retrying without RENDERER/PARSER (built-in/default template only; tool/thinking parsing may need attention)"
    $mf2 = Join-Path $Tmp "$Alias.plain.Modelfile"
    New-Modelfile $tplPath $mf2 $Gguf $Mmproj $true
    $ok = Invoke-Ollama @('create', $Alias, '-f', $mf2)
  }
  if (-not $ok) { Add-Fail "${Alias}: local GGUF import failed"; return }
  if (-not $DryRun) {
    $missing = @(Test-UnifiedCapabilities $Alias)
    if ($missing.Count -gt 0) {
      Add-Fail "${Alias}: ollama show is missing $($missing -join ', ') (must report projector + completion + tools + thinking + vision)"
      & $Ollama rm $Alias 2>&1 | Out-Null
      return
    }
  }
  if (-not (Invoke-Smoke $Alias)) { $script:Fails++ }
  Ensure-CompatAliases
}

function Import-Router([string]$Gguf) {
  $Alias = 'slate-router'
  Write-Host ''; Write-Host "== $Alias =="
  if (-not $Gguf) { Write-Host '  skipped, optional (LFM2.5-230M router GGUF not found)'; return }
  if (-not $Force -and -not $DryRun -and (Test-HaveModel $Alias)) {
    Write-Host '  already present, skipping (use -Force to recreate)'; return
  }
  $tplPath = Join-Path $MfDir "$Alias.Modelfile"
  if (-not (Test-Path -LiteralPath $tplPath)) { Add-Fail "${Alias}: Modelfile template missing: $tplPath"; return }
  Write-Host "  gguf: $Gguf"
  if (-not (Test-FileHash $Gguf)) { Add-Fail "${Alias}: checksum mismatch, refusing to import"; return }
  $mf = Join-Path $Tmp "$Alias.Modelfile"
  New-Modelfile $tplPath $mf $Gguf '' $false
  if ($DryRun) { Write-Host '  --- Modelfile ---'; Get-Content -LiteralPath $mf | ForEach-Object { Write-Host "  | $_" } }
  if (-not (Invoke-Ollama @('create', $Alias, '-f', $mf))) { Add-Fail "${Alias}: local GGUF import failed"; return }
  if (-not (Invoke-Smoke $Alias)) { $script:Fails++ }
}

try {
  $unified = Find-Gguf '*Qwen3.5-4B*Q4_K_M*' '*mmproj*'
  $mmproj  = Find-Gguf '*mmproj*Qwen3.5-4B*BF16*' ''
  $router  = Find-Gguf '*LFM2.5-230M*Q8_0*' ''
  if ($unified -and -not $mmproj) { Write-Warn 'unified weights found but mmproj-*Qwen3.5-4B*BF16*.gguf is missing' }

  if ($Only -contains 'unified') { Import-Unified $unified $mmproj }
  if ($Only -contains 'router')  { Import-Router  $router }

  Write-Host ''; Write-Host '== ollama list =='
  if ($DryRun) { Write-Host "  [dry-run] $Ollama list" } else { & $Ollama list }
} finally {
  Remove-Item -LiteralPath $Tmp -Recurse -Force -ErrorAction SilentlyContinue
}
if ($script:Fails -gt 0) { Write-Host "$($script:Fails) problem(s). See messages above." -ForegroundColor Red; exit 1 }
Write-Host 'done.'
