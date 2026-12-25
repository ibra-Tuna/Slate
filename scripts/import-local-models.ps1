<#
.SYNOPSIS
  Import the owner's local GGUF models into Ollama as slate-chat / slate-router / slate-tool / slate-vision.
.DESCRIPTION
  Finds the GGUFs by name pattern under the model root (recursive), optionally verifies SHA-256 against
  MANIFEST.json, renders modelfiles\*.Modelfile, runs `ollama create`, then lists and smoke-tests each model.
  Idempotent: models already in `ollama list` are skipped unless -Force. Never writes into the model root.
.PARAMETER ModelRoot  Folder holding llm\ router\ tool\ vision\. Default: $env:SLATE_MODEL_ROOT, else the first Documents\*\models folder that contains a .gguf.
.PARAMETER DryRun     Print what would happen; do not hash, create, pull or run anything.
.PARAMETER Force      Recreate models that already exist.
.PARAMETER SkipVerify Skip the MANIFEST.json SHA-256 check.
.PARAMETER NoFallback Do not fall back to `ollama pull qwen3.5:4b` / `qwen2.5vl:3b` when a local import fails.
.PARAMETER NoSmoke    Skip the tiny `ollama run` prompt.
.PARAMETER Only       Subset of: chat, router, tool, vision.
#>
[CmdletBinding()]
param(
  [string]$ModelRoot = $(if ($env:SLATE_MODEL_ROOT) { $env:SLATE_MODEL_ROOT } else { (Get-ChildItem -Path (Join-Path $HOME 'Documents\*\models') -Directory -ErrorAction SilentlyContinue | Where-Object { Get-ChildItem -LiteralPath $_.FullName -Recurse -Filter '*.gguf' -File -ErrorAction SilentlyContinue | Select-Object -First 1 } | Select-Object -First 1 -ExpandProperty FullName) }),
  [switch]$DryRun,
  [switch]$Force,
  [switch]$SkipVerify,
  [switch]$NoFallback,
  [switch]$NoSmoke,
  [ValidateSet('chat', 'router', 'tool', 'vision')]
  [string[]]$Only = @('chat', 'router', 'tool', 'vision')
)

$ErrorActionPreference = 'Continue'  # native stderr must not turn into terminating errors on PS 5.1
$script:Fails = 0
$MfDir = Join-Path (Split-Path -Parent $PSScriptRoot) 'modelfiles'
$Ollama = if ($env:OLLAMA_BIN) { $env:OLLAMA_BIN } else { 'ollama' }

function Write-Warn([string]$m) { Write-Host "warn: $m" -ForegroundColor Yellow }
function Add-Fail([string]$m) { Write-Host "FAIL: $m" -ForegroundColor Red; $script:Fails++ }

if (-not (Test-Path -LiteralPath $ModelRoot -PathType Container)) {
  Write-Host "error: model root not found: $ModelRoot" -ForegroundColor Red
  Write-Host '       Pass -ModelRoot DIR or set $env:SLATE_MODEL_ROOT (folder that contains llm\ router\ tool\ vision\).'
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
  # Emits one (name, sha256) pair per match straight to the pipeline (no accumulation, so a single
  # pair is never flattened).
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
  $text = Get-Content -LiteralPath $Template -Raw
  if ($Plain) { $text = (($text -split "`r?`n") | Where-Object { $_ -notmatch '^(RENDERER|PARSER) ' }) -join "`n" }
  # Forward slashes: Ollama accepts them on Windows and they avoid backslash escaping surprises.
  $text = $text.Replace('@@GGUF@@', $Gguf.Replace('\', '/')).Replace('@@MMPROJ@@', $Mmproj.Replace('\', '/'))
  [System.IO.File]::WriteAllText($Out, $text, (New-Object System.Text.UTF8Encoding($false)))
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

$Tmp = Join-Path ([System.IO.Path]::GetTempPath()) ("slate-mf-" + [guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $Tmp | Out-Null

function Import-One([string]$Alias, [string]$Tpl, [string]$Gguf, [string]$Mmproj, [string]$Fallback) {
  Write-Host ''; Write-Host "== $Alias =="
  if (-not $Force -and -not $DryRun -and (Test-HaveModel $Alias)) {
    Write-Host '  already present, skipping (use -Force to recreate)'; return
  }
  $tplPath = Join-Path $MfDir "$Tpl.Modelfile"
  if (-not (Test-Path -LiteralPath $tplPath)) { Add-Fail "${Alias}: Modelfile template missing: $tplPath"; return }
  if ($Gguf) {
    Write-Host "  gguf: $Gguf"; if ($Mmproj) { Write-Host "  mmproj: $Mmproj" }
    $okHash = Test-FileHash $Gguf
    if ($okHash -and $Mmproj) { $okHash = Test-FileHash $Mmproj }
    if (-not $okHash) { Add-Fail "${Alias}: checksum mismatch, refusing to import"; return }
    $mf = Join-Path $Tmp "$Alias.Modelfile"
    New-Modelfile $tplPath $mf $Gguf $Mmproj $false
    if ($DryRun) { Write-Host '  --- Modelfile ---'; Get-Content -LiteralPath $mf | ForEach-Object { Write-Host "  | $_" } }
    $ok = Invoke-Ollama @('create', $Alias, '-f', $mf)
    if (-not $ok -and ((Get-Content -LiteralPath $mf) -match '^(RENDERER|PARSER) ')) {
      Write-Warn "${Alias}: create failed, retrying without RENDERER/PARSER (ChatML TEMPLATE only)"
      $mf2 = Join-Path $Tmp "$Alias.plain.Modelfile"
      New-Modelfile $tplPath $mf2 $Gguf $Mmproj $true
      $ok = Invoke-Ollama @('create', $Alias, '-f', $mf2)
    }
    if ($ok -and $Mmproj -and -not $DryRun) {
      $shown = & $Ollama show $Alias 2>&1 | Out-String
      if ($shown -notmatch '(?i)vision') {
        Write-Warn "${Alias}: created but Ollama does not report 'vision' (separate mmproj not usable on this engine)"
        & $Ollama rm $Alias 2>&1 | Out-Null
        $ok = $false
      }
    }
    if ($ok) { if (-not (Invoke-Smoke $Alias)) { $script:Fails++ }; return }
    Write-Warn "${Alias}: local GGUF import failed"
  } else {
    Write-Host "  local GGUF not found under $ModelRoot"
  }
  if (-not $NoFallback -and $Fallback) {
    Write-Host "  FALLBACK: using official '$Fallback' from the Ollama library instead of your local file"
    if ((Invoke-Ollama @('pull', $Fallback)) -and (Invoke-Ollama @('cp', $Fallback, $Alias))) {
      if (-not (Invoke-Smoke $Alias)) { $script:Fails++ }
      return
    }
  }
  if (-not $Fallback -and -not $Gguf) {
    Write-Host '  skipped, optional (no local GGUF found; router and tool models are optional)'
    return
  }
  Add-Fail "${Alias}: not imported"
}

try {
  $chat   = Find-Gguf '*Qwen3.5-4B*Q4_K_M*' '*mmproj*'
  $router = Find-Gguf '*LFM2.5-230M*Q8_0*' ''
  $tool   = Find-Gguf '*LFM2.5-1.2B*Nova*Q4_K_M*' ''
  $vis    = Find-Gguf '*Qwen2.5-VL-3B*Q4_K_M*' '*mmproj*'
  $mmp    = Find-Gguf '*mmproj*Qwen2.5-VL-3B*Q8_0*' ''
  if ($vis -and -not $mmp) { Write-Warn 'vision GGUF found but mmproj-*Qwen2.5-VL-3B*Q8_0*.gguf is missing'; $vis = '' }

  if ($Only -contains 'chat')   { Import-One 'slate-chat'   'slate-chat'   $chat   ''   'qwen3.5:4b' }
  if ($Only -contains 'router') { Import-One 'slate-router' 'slate-router' $router ''   '' }
  if ($Only -contains 'tool')   { Import-One 'slate-tool'   'slate-tool'   $tool   ''   '' }
  if ($Only -contains 'vision') { Import-One 'slate-vision' 'slate-vision' $vis    $mmp 'qwen2.5vl:3b' }

  Write-Host ''; Write-Host '== ollama list =='
  if ($DryRun) { Write-Host "  [dry-run] $Ollama list" } else { & $Ollama list }
} finally {
  Remove-Item -LiteralPath $Tmp -Recurse -Force -ErrorAction SilentlyContinue
}
if ($script:Fails -gt 0) { Write-Host "$($script:Fails) problem(s). See messages above." -ForegroundColor Red; exit 1 }
Write-Host 'done.'
