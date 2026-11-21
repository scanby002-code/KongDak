# test_spawn.ps1 - Monitors PulseDock child process spawn count, CPU, and Memory over 60 seconds

Write-Host "==========================================================" -ForegroundColor Cyan
Write-Host " PulseDock Performance & Child Process Spawn Test (60s)    " -ForegroundColor Cyan
Write-Host "==========================================================" -ForegroundColor Cyan

# 1. Detect PulseDock processes
$pulseProcs = Get-Process -Name 'PulseDock', 'electron' -ErrorAction SilentlyContinue
if (-not $pulseProcs) {
    Write-Host "PulseDock is not running! Starting PulseDock via 'electron .'..." -ForegroundColor Yellow
    $startProcess = Start-Process -FilePath "npx" -ArgumentList "electron ." -PassThru
    Start-Sleep -Seconds 4
    $pulseProcs = Get-Process -Name 'PulseDock', 'electron' -ErrorAction SilentlyContinue
}

if (-not $pulseProcs) {
    Write-Host "ERROR: Failed to find or start PulseDock." -ForegroundColor Red
    exit 1
}

$pulsePids = [System.Collections.Generic.HashSet[int]]::new()
foreach ($p in $pulseProcs) {
    [void]$pulsePids.Add($p.Id)
}

# Also include initial fullscreen_watcher if running
$watcherProcs = Get-Process -Name 'fullscreen_watcher' -ErrorAction SilentlyContinue
$initialPids = [System.Collections.Generic.HashSet[int]]::new()
foreach ($p in $pulseProcs) { [void]$initialPids.Add($p.Id) }
foreach ($w in $watcherProcs) { [void]$initialPids.Add($w.Id) }

Write-Host "Monitoring PulseDock root PIDs: $($pulsePids -join ', ')" -ForegroundColor Green
Write-Host "Test will monitor for 60 seconds..." -ForegroundColor White

$spawnedChildPids = [System.Collections.Generic.HashSet[int]]::new()
$spawnedDetails = [System.Collections.Generic.List[PSObject]]::new()
$cpuSamples = [System.Collections.Generic.List[double]]::new()
$memSamples = [System.Collections.Generic.List[double]]::new()
$mainMemSamples = [System.Collections.Generic.List[double]]::new()

$sw = [System.Diagnostics.Stopwatch]::StartNew()
$lastCpuTime = @{}
$lastSampleTime = [DateTime]::UtcNow

foreach ($p in (Get-Process -Id @($pulsePids) -ErrorAction SilentlyContinue)) {
    $lastCpuTime[$p.Id] = $p.TotalProcessorTime.TotalSeconds
}

$iteration = 0
$totalDuration = 60

while ($sw.Elapsed.TotalSeconds -lt $totalDuration) {
    Start-Sleep -Milliseconds 1000
    $iteration++
    $now = [DateTime]::UtcNow
    $timeDelta = ($now - $lastSampleTime).TotalSeconds
    $lastSampleTime = $now

    # 1. Check for child processes spawned by any PulseDock PID
    try {
        $allProcs = Get-CimInstance Win32_Process -ErrorAction SilentlyContinue
        foreach ($proc in $allProcs) {
            $pId = [int]$proc.ProcessId
            $parentPid = [int]$proc.ParentProcessId

            # If parent is PulseDock and not an initial root process
            if (($pulsePids.Contains($parentPid) -or $spawnedChildPids.Contains($parentPid)) -and -not $initialPids.Contains($pId)) {
                if ($spawnedChildPids.Add($pId)) {
                    $detail = [PSCustomObject]@{
                        Time        = "{0:F1}s" -f $sw.Elapsed.TotalSeconds
                        ProcessId   = $pId
                        ParentPid   = $parentPid
                        Name        = $proc.Name
                        CommandLine = $proc.CommandLine
                    }
                    $spawnedDetails.Add($detail)
                    Write-Host "  [SPAWN +1] ($($detail.Time)) PID $($pId) ($($proc.Name)) - Parent: $($parentPid)" -ForegroundColor Yellow
                }
            }
        }
    } catch {}

    # 2. Sample CPU and Memory for PulseDock
    $liveProcs = Get-Process -Id @($pulsePids) -ErrorAction SilentlyContinue
    if ($liveProcs) {
        $totalWorkingSetMB = ($liveProcs | Measure-Object -Property WorkingSet64 -Sum).Sum / 1MB
        $mainProc = $liveProcs | Sort-Object WorkingSet64 -Descending | Select-Object -First 1
        $mainWorkingSetMB = if ($mainProc) { $mainProc.WorkingSet64 / 1MB } else { 0 }
        $memSamples.Add($totalWorkingSetMB)
        $mainMemSamples.Add($mainWorkingSetMB)

        $currentTotalCpuSec = 0
        $prevTotalCpuSec = 0
        foreach ($lp in $liveProcs) {
            $currentTotalCpuSec += $lp.TotalProcessorTime.TotalSeconds
            if ($lastCpuTime.ContainsKey($lp.Id)) {
                $prevTotalCpuSec += $lastCpuTime[$lp.Id]
            } else {
                $prevTotalCpuSec += $lp.TotalProcessorTime.TotalSeconds
            }
            $lastCpuTime[$lp.Id] = $lp.TotalProcessorTime.TotalSeconds
        }

        if ($timeDelta -gt 0) {
            $cpuPercent = (($currentTotalCpuSec - $prevTotalCpuSec) / ($timeDelta * [Environment]::ProcessorCount)) * 100
            $cpuPercent = [Math]::Max(0, [Math]::Min(100, $cpuPercent))
            $cpuSamples.Add($cpuPercent)
        }
    }

    if ($iteration % 10 -eq 0) {
        $avgCpuNow = if ($cpuSamples.Count -gt 0) { ($cpuSamples | Measure-Object -Average).Average } else { 0 }
        $lastMainMem = if ($mainMemSamples.Count -gt 0) { $mainMemSamples[$mainMemSamples.Count - 1] } else { 0 }
        $lastMem = if ($memSamples.Count -gt 0) { $memSamples[$memSamples.Count - 1] } else { 0 }
        Write-Host "  Progress: $($iteration)s / 60s | Spawned: $($spawnedChildPids.Count) | CPU: $('{0:F1}' -f $avgCpuNow)% | Main RAM: $('{0:F1}' -f $lastMainMem) MB | Total: $('{0:F1}' -f $lastMem) MB" -ForegroundColor Gray
    }
}

$sw.Stop()

# Calculate Summary
$avgCpu = if ($cpuSamples.Count -gt 0) { ($cpuSamples | Measure-Object -Average).Average } else { 0 }
$peakCpu = if ($cpuSamples.Count -gt 0) { ($cpuSamples | Measure-Object -Maximum).Maximum } else { 0 }
$avgMainMem = if ($mainMemSamples.Count -gt 0) { ($mainMemSamples | Measure-Object -Average).Average } else { 0 }
$peakMainMem = if ($mainMemSamples.Count -gt 0) { ($mainMemSamples | Measure-Object -Maximum).Maximum } else { 0 }
$avgMem = if ($memSamples.Count -gt 0) { ($memSamples | Measure-Object -Average).Average } else { 0 }
$peakMem = if ($memSamples.Count -gt 0) { ($memSamples | Measure-Object -Maximum).Maximum } else { 0 }

Write-Host ""
Write-Host "==========================================================" -ForegroundColor Cyan
Write-Host " TEST RESULTS (60-Second Monitoring)                      " -ForegroundColor Cyan
Write-Host "==========================================================" -ForegroundColor Cyan
Write-Host "Total Spawned Child Processes: $($spawnedChildPids.Count) (Target: almost 0)" -ForegroundColor $(if ($spawnedChildPids.Count -le 5) { "Green" } else { "Red" })
Write-Host "Average PulseDock CPU: $('{0:F2}' -f $avgCpu) % (Target: <= 2.0%)" -ForegroundColor $(if ($avgCpu -le 2.0) { "Green" } else { "Yellow" })
Write-Host "Peak PulseDock CPU:    $('{0:F2}' -f $peakCpu) %" -ForegroundColor Gray
Write-Host "PulseDock Main Process RAM: $('{0:F1}' -f $avgMainMem) MB (Target: <= 150 MB)" -ForegroundColor $(if ($avgMainMem -le 150.0) { "Green" } else { "Yellow" })
Write-Host "PulseDock Peak Main RAM:    $('{0:F1}' -f $peakMainMem) MB" -ForegroundColor Gray
Write-Host "PulseDock Total RAM (All):  $('{0:F1}' -f $avgMem) MB" -ForegroundColor Gray

if ($spawnedDetails.Count -gt 0) {
    Write-Host ""
    Write-Host "Spawned Process Breakdown:" -ForegroundColor Cyan
    $grouped = $spawnedDetails | Group-Object Name
    foreach ($g in $grouped) {
        Write-Host "  - $($g.Name): $($g.Count)" -ForegroundColor White
    }
} else {
    Write-Host ""
    Write-Host "Zero child processes spawned during the entire 60s window!" -ForegroundColor Green
}
Write-Host "==========================================================" -ForegroundColor Cyan
