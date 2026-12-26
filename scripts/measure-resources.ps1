# Samples Slate, its WebView2 children, Ollama and GPU VRAM for the resource matrix in docs/PERF.md.
# Usage (PowerShell 5.1 or 7):
#   .\scripts\measure-resources.ps1 -Label cold-idle -Samples 30 -IntervalSeconds 2 -OutputCsv test-results/resources.csv
# Scenarios: cold-idle, workspace-open, model-loaded-idle, after-chat-turn, during-voice,
# after-voice, idle-5m, idle-30m. Nothing is written into the workspace or app data.
param(
  [string]$Label = 'sample',
  [int]$Samples = 1,
  [int]$IntervalSeconds = 1,
  [string]$OutputCsv = ''
)

$ErrorActionPreference = 'SilentlyContinue'

function Get-Descendants([int]$RootPid) {
  $all = Get-CimInstance Win32_Process | Select-Object ProcessId, ParentProcessId, Name, WorkingSetSize
  $seen = New-Object 'System.Collections.Generic.HashSet[int]'
  $queue = New-Object 'System.Collections.Generic.Queue[int]'
  $queue.Enqueue($RootPid)
  [void]$seen.Add($RootPid)
  $out = @()
  while ($queue.Count -gt 0) {
    $pidNow = $queue.Dequeue()
    foreach ($p in $all) {
      if ($p.ParentProcessId -eq $pidNow -and $seen.Add([int]$p.ProcessId)) {
        $out += $p
        $queue.Enqueue([int]$p.ProcessId)
      }
    }
  }
  return $out
}

function Get-SlateProcesses {
  $slate = Get-Process -Name 'slate' -ErrorAction SilentlyContinue
  $all = @()
  foreach ($s in $slate) {
    $all += [pscustomobject]@{ Name = 'slate'; Id = $s.Id; WorkingSet = $s.WorkingSet64; Private = $s.PrivateMemorySize64 }
    $children = Get-Descendants $s.Id
    foreach ($c in $children) {
      $proc = Get-Process -Id $c.ProcessId -ErrorAction SilentlyContinue
      if ($proc) {
        $kind = if ($proc.ProcessName -match 'msedgewebview2') { 'webview2' } else { $proc.ProcessName }
        $all += [pscustomobject]@{ Name = $kind; Id = $proc.Id; WorkingSet = $proc.WorkingSet64; Private = $proc.PrivateMemorySize64 }
      }
    }
  }
  return $all
}

function Get-OllamaMemory {
  $rows = Get-Process -Name 'ollama', 'ollama_runner', 'ollama app' -ErrorAction SilentlyContinue
  $ws = 0; $priv = 0
  foreach ($p in $rows) { $ws += $p.WorkingSet64; $priv += $p.PrivateMemorySize64 }
  return [pscustomobject]@{ Count = @($rows).Count; WorkingSet = $ws; Private = $priv }
}

function Get-VramUsedMb {
  $smi = Get-Command 'nvidia-smi' -ErrorAction SilentlyContinue
  if ($smi) {
    $line = & $smi.Source '--query-gpu=memory.used,memory.total' '--format=csv,noheader,nounits' 2>$null | Select-Object -First 1
    if ($line) {
      $parts = $line -split ','
      if ($parts.Count -ge 2) {
        return [pscustomobject]@{ UsedMb = [math]::Round([double]$parts[0].Trim(), 0); TotalMb = [math]::Round([double]$parts[1].Trim(), 0) }
      }
    }
  }
  $counter = Get-Counter '\GPU Adapter Memory(*)\Dedicated Usage' -ErrorAction SilentlyContinue
  if ($counter -and $counter.CounterSamples) {
    $bytes = ($counter.CounterSamples | Measure-Object CookedValue -Sum).Sum
    return [pscustomobject]@{ UsedMb = [math]::Round($bytes / 1MB, 0); TotalMb = $null }
  }
  return [pscustomobject]@{ UsedMb = $null; TotalMb = $null }
}

function To-Mb([long]$Bytes) { return [math]::Round($Bytes / 1MB, 1) }

$results = @()
for ($i = 0; $i -lt $Samples; $i++) {
  $slate = @(Get-SlateProcesses)
  $vram = Get-VramUsedMb
  $ollama = Get-OllamaMemory
  $webview = @($slate | Where-Object { $_.Name -eq 'webview2' })
  $slateMain = @($slate | Where-Object { $_.Name -eq 'slate' })
  $row = [pscustomobject]@{
    TimeUtc = (Get-Date).ToUniversalTime().ToString('o')
    Label = $Label
    SlateMb = [math]::Round((($slateMain | Measure-Object WorkingSet -Sum).Sum) / 1MB, 1)
    WebView2Mb = [math]::Round((($webview | Measure-Object WorkingSet -Sum).Sum) / 1MB, 1)
    WebView2Processes = $webview.Count
    OllamaMb = [math]::Round(($ollama.WorkingSet) / 1MB, 1)
    OllamaProcesses = $ollama.Count
    SlatePrivateMb = [math]::Round((($slateMain | Measure-Object Private -Sum).Sum) / 1MB, 1)
    WebView2PrivateMb = [math]::Round((($webview | Measure-Object Private -Sum).Sum) / 1MB, 1)
    VramUsedMb = $vram.UsedMb
    VramTotalMb = $vram.TotalMb
  }
  $results += $row
  $row | Format-Table -AutoSize | Out-String | Write-Output
  if ($i -lt $Samples - 1) { Start-Sleep -Seconds $IntervalSeconds }
}

if ($OutputCsv) {
  $dir = Split-Path -Parent $OutputCsv
  if ($dir -and -not (Test-Path $dir)) { New-Item -ItemType Directory -Force -Path $dir | Out-Null }
  $results | Export-Csv -LiteralPath $OutputCsv -NoTypeInformation -Encoding UTF8 -Append
  Write-Output "Saved $($results.Count) sample(s) to $OutputCsv"
}
