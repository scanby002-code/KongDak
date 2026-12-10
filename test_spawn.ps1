# test_spawn.ps1 - Monitors PulseDock & fullscreen_watcher child process spawning, CPU, and Memory over 60 seconds
# Supports Win32_ProcessStartTrace event subscription with ultra-fast background Toolhelp32 fallback (20ms polling in C#).

param(
    [string]$TargetDir = "",
    [switch]$NoAutoStart,
    [int]$Duration = 60,
    [switch]$RequireNoFullscreen
)

if ($RequireNoFullscreen) {
    $fsExeCandidates = @(
        (Join-Path $PSScriptRoot "dist2\win-unpacked\resources\fullscreen_watcher.exe"),
        (Join-Path $PSScriptRoot "fullscreen_watcher.exe"),
        (Join-Path $PSScriptRoot "src\fullscreen_watcher.exe")
    )
    $fsExe = $fsExeCandidates | Where-Object { Test-Path $_ } | Select-Object -First 1
    if ($fsExe) {
        $psiFs = New-Object System.Diagnostics.ProcessStartInfo
        $psiFs.FileName = $fsExe
        $psiFs.Arguments = "$PID"
        $psiFs.UseShellExecute = $false
        $psiFs.RedirectStandardInput = $true
        $psiFs.RedirectStandardOutput = $true
        $psiFs.RedirectStandardError = $true
        $psiFs.CreateNoWindow = $true
        $pFs = [System.Diagnostics.Process]::Start($psiFs)
        Start-Sleep -Milliseconds 900
        $pFs.StandardInput.WriteLine("QUIT")
        $pFs.StandardInput.Flush()
        $pFs.WaitForExit(2000) | Out-Null
        if (-not $pFs.HasExited) { $pFs.Kill() }
        $fsOut = $pFs.StandardOutput.ReadToEnd()
        if ($fsOut -match 'FULLSCREEN:1') {
            $whyLine = ($fsOut -split "`r?`n" | Where-Object { $_ -like 'FULLSCREEN_WHY:*' } | Select-Object -First 1)
            Write-Host "ABORT: Fullscreen window active on desktop -> $whyLine" -ForegroundColor Red
            exit 2
        }
    }
}

Write-Host "==========================================================" -ForegroundColor Cyan
Write-Host " PulseDock Performance & Spawn Verification Test ($($Duration)s)" -ForegroundColor Cyan
Write-Host "==========================================================" -ForegroundColor Cyan

# 1. Detect PulseDock and fullscreen_watcher processes
$targetProcNames = @('KongDak', 'PulseDock', 'electron', 'fullscreen_watcher')
$pulseProcs = Get-Process -Name $targetProcNames -ErrorAction SilentlyContinue

if (-not $pulseProcs) {
    if ($NoAutoStart) {
        Write-Host "ERROR: PulseDock is not running and -NoAutoStart was specified." -ForegroundColor Red
        exit 1
    }
    $startDir = if ($TargetDir) { $TargetDir } else { "." }
    Write-Host "PulseDock is not running! Starting PulseDock via 'electron $startDir'..." -ForegroundColor Yellow
    $startProcess = Start-Process -FilePath "cmd.exe" -ArgumentList "/c npx electron $startDir" -PassThru
    Start-Sleep -Seconds 6
    $pulseProcs = Get-Process -Name $targetProcNames -ErrorAction SilentlyContinue
}

if (-not $pulseProcs) {
    Write-Host "ERROR: Failed to find or start PulseDock." -ForegroundColor Red
    exit 1
}

$pulsePids = [System.Collections.Generic.HashSet[int]]::new()
foreach ($p in $pulseProcs) {
    [void]$pulsePids.Add($p.Id)
}

Write-Host "Monitoring root PIDs (PulseDock & fullscreen_watcher): $($pulsePids -join ', ')" -ForegroundColor Green

# 2. Check Administrator privileges for Win32_ProcessStartTrace
$isAdmin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
$eventWatcher = $null
$useTraceEvent = $false

$spawnedChildPids = [System.Collections.Generic.HashSet[int]]::new()
$spawnedDetails = [System.Collections.Generic.List[PSObject]]::new()
$lockObj = [object]::new()

if ($isAdmin) {
    try {
        $eventWatcher = New-Object System.Management.ManagementEventWatcher("SELECT * FROM Win32_ProcessStartTrace")
        Register-ObjectEvent -InputObject $eventWatcher -EventName "EventArrived" -Action {
            $e = $Event.SourceEventArgs.NewEvent
            $pId = [int]$e.Properties["ProcessID"].Value
            $parentPid = [int]$e.Properties["ParentProcessID"].Value
            $pName = [string]$e.Properties["ProcessName"].Value

            [System.Threading.Monitor]::Enter($lockObj)
            try {
                if (($pulsePids.Contains($parentPid) -or $spawnedChildPids.Contains($parentPid)) -and -not $pulsePids.Contains($pId)) {
                    if ($spawnedChildPids.Add($pId)) {
                        $detail = [PSCustomObject]@{
                            Time        = "{0:F1}s" -f $sw.Elapsed.TotalSeconds
                            ProcessId   = $pId
                            ParentPid   = $parentPid
                            Name        = $pName
                        }
                        $spawnedDetails.Add($detail)
                        Write-Host "  [TRACE +1] ($($detail.Time)) PID $($pId) ($($pName)) - Parent: $($parentPid)" -ForegroundColor Yellow
                    }
                }
            } finally {
                [System.Threading.Monitor]::Exit($lockObj)
            }
        } | Out-Null
        $eventWatcher.Start()
        $useTraceEvent = $true
        Write-Host "Event Mode: Win32_ProcessStartTrace kernel subscription ACTIVE." -ForegroundColor Green
    } catch {
        Write-Host "[INFO] Win32_ProcessStartTrace subscription failed: $($_.Exception.Message)" -ForegroundColor Yellow
        $useTraceEvent = $false
    }
} else {
    Write-Host "[INFO] Win32_ProcessStartTrace requires Administrator privileges." -ForegroundColor Yellow
    Write-Host "       Active Mode: High-frequency background C# Toolhelp32 process snapshot polling (20ms interval)." -ForegroundColor Cyan
}

# Define C# Toolhelp32 helper with dedicated background monitoring thread
$toolhelpTypeDef = @"
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Threading;

public class FastProcCheckerV2 {
    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern IntPtr CreateToolhelp32Snapshot(uint dwFlags, uint th32ProcessID);

    [DllImport("kernel32.dll", SetLastError = true, CharSet = CharSet.Auto)]
    private static extern bool Process32First(IntPtr hSnapshot, ref PROCESSENTRY32 lppe);

    [DllImport("kernel32.dll", SetLastError = true, CharSet = CharSet.Auto)]
    private static extern bool Process32Next(IntPtr hSnapshot, ref PROCESSENTRY32 lppe);

    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern bool CloseHandle(IntPtr hObject);

    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Auto)]
    private struct PROCESSENTRY32 {
        public uint dwSize;
        public uint cntUsage;
        public uint th32ProcessID;
        public IntPtr th32DefaultHeapID;
        public uint th32ModuleID;
        public uint cntThreads;
        public uint th32ParentProcessID;
        public int pcPriClassBase;
        public uint dwFlags;
        [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 260)]
        public string szExeFile;
    }

    public class SpawnEvent {
        public int Pid;
        public int ParentPid;
        public string ExeFile;
        public double Seconds;
    }

    private static Thread _monitorThread;
    private static volatile bool _running = false;
    private static HashSet<int> _pulsePids = new HashSet<int>();
    private static HashSet<int> _spawnedPids = new HashSet<int>();
    private static List<SpawnEvent> _events = new List<SpawnEvent>();
    private static object _lock = new object();
    private static System.Diagnostics.Stopwatch _sw = new System.Diagnostics.Stopwatch();

    public static void StartMonitoring(int[] rootPids) {
        lock (_lock) {
            _pulsePids.Clear();
            _spawnedPids.Clear();
            _events.Clear();
            foreach (int pid in rootPids) _pulsePids.Add(pid);
            _running = true;
            _sw.Restart();
            _monitorThread = new Thread(MonitorLoop) { IsBackground = true };
            _monitorThread.Start();
        }
    }

    public static void StopMonitoring() {
        _running = false;
        if (_monitorThread != null) {
            _monitorThread.Join(500);
            _monitorThread = null;
        }
    }

    private static void MonitorLoop() {
        while (_running) {
            IntPtr hSnap = CreateToolhelp32Snapshot(2, 0);
            if (hSnap != IntPtr.Zero && hSnap != (IntPtr)(-1)) {
                PROCESSENTRY32 pe = new PROCESSENTRY32();
                pe.dwSize = (uint)Marshal.SizeOf(typeof(PROCESSENTRY32));
                if (Process32First(hSnap, ref pe)) {
                    do {
                        int pid = (int)pe.th32ProcessID;
                        int ppid = (int)pe.th32ParentProcessID;
                        lock (_lock) {
                            if ((_pulsePids.Contains(ppid) || _spawnedPids.Contains(ppid)) && !_pulsePids.Contains(pid)) {
                                if (_spawnedPids.Add(pid)) {
                                    _events.Add(new SpawnEvent {
                                        Pid = pid,
                                        ParentPid = ppid,
                                        ExeFile = pe.szExeFile,
                                        Seconds = _sw.Elapsed.TotalSeconds
                                    });
                                }
                            }
                        }
                    } while (Process32Next(hSnap, ref pe));
                }
                CloseHandle(hSnap);
            }
            Thread.Sleep(20);
        }
    }

    public static List<SpawnEvent> GetEvents() {
        lock (_lock) {
            return new List<SpawnEvent>(_events);
        }
    }
}
"@

if (-not ([System.Management.Automation.PSTypeName]'FastProcCheckerV2').Type) {
    Add-Type -TypeDefinition $toolhelpTypeDef
}

if (-not $useTraceEvent) {
    [FastProcCheckerV2]::StartMonitoring(@($pulsePids))
}

Write-Host "Test will monitor for $($Duration) seconds..." -ForegroundColor White

$cpuSamples = [System.Collections.Generic.List[double]]::new()
$memSamples = [System.Collections.Generic.List[double]]::new()
$mainMemSamples = [System.Collections.Generic.List[double]]::new()
$perRoleCpuSec = @{ main = 0.0; renderer = 0.0; gpu = 0.0; watcher = 0.0; other = 0.0 }
$perRoleMemSamples = @{ main = [System.Collections.Generic.List[double]]::new(); renderer = [System.Collections.Generic.List[double]]::new(); gpu = [System.Collections.Generic.List[double]]::new(); watcher = [System.Collections.Generic.List[double]]::new(); other = [System.Collections.Generic.List[double]]::new() }
$procRoleCache = @{}

function Get-PulseRole($lp) {
    if ($procRoleCache.ContainsKey($lp.Id)) { return $procRoleCache[$lp.Id] }
    $role = 'other'
    if ($lp.ProcessName -eq 'fullscreen_watcher') {
        $role = 'watcher'
    } else {
        try {
            $cim = Get-CimInstance Win32_Process -Filter "ProcessId=$($lp.Id)" -ErrorAction SilentlyContinue
            $cmd = if ($cim -and $cim.CommandLine) { $cim.CommandLine } else { '' }
            if ($cmd -match '--type=renderer') { $role = 'renderer' }
            elseif ($cmd -match '--type=gpu-process') { $role = 'gpu' }
            elseif ($cmd -notmatch '--type=') { $role = 'main' }
        } catch { $role = 'main' }
    }
    $procRoleCache[$lp.Id] = $role
    return $role
}

$sw = [System.Diagnostics.Stopwatch]::StartNew()
$lastCpuTime = @{}
$lastSampleTime = [DateTime]::UtcNow
$lastProgressSecond = 0
$printedEventIndex = 0

foreach ($p in (Get-Process -Id @($pulsePids) -ErrorAction SilentlyContinue)) {
    $lastCpuTime[$p.Id] = $p.TotalProcessorTime.TotalSeconds
    [void](Get-PulseRole $p)
}

$totalDuration = $Duration

while ($sw.Elapsed.TotalSeconds -lt $totalDuration) {
    Start-Sleep -Milliseconds 100

    # Process events from background thread
    if (-not $useTraceEvent) {
        $events = [FastProcCheckerV2]::GetEvents()
        while ($printedEventIndex -lt $events.Count) {
            $ev = $events[$printedEventIndex]
            $printedEventIndex++
            if ($spawnedChildPids.Add($ev.Pid)) {
                $detail = [PSCustomObject]@{
                    Time        = "{0:F1}s" -f $ev.Seconds
                    ProcessId   = $ev.Pid
                    ParentPid   = $ev.ParentPid
                    Name        = $ev.ExeFile
                }
                $spawnedDetails.Add($detail)
                Write-Host "  [SPAWN +1] ($($detail.Time)) PID $($ev.Pid) ($($ev.ExeFile)) - Parent: $($ev.ParentPid)" -ForegroundColor Yellow
            }
        }
    }

    # Sample CPU and Memory every ~1 second
    $now = [DateTime]::UtcNow
    $timeDelta = ($now - $lastSampleTime).TotalSeconds

    if ($timeDelta -ge 1.0) {
        $lastSampleTime = $now
        $liveProcs = Get-Process -Id @($pulsePids) -ErrorAction SilentlyContinue
        if ($liveProcs) {
            $totalWorkingSetMB = ($liveProcs | Measure-Object -Property WorkingSet64 -Sum).Sum / 1MB
            
            # PulseDock main process (highest RAM among non-watcher)
            $mainProc = $liveProcs | Where-Object { $_.ProcessName -ne 'fullscreen_watcher' } | Sort-Object WorkingSet64 -Descending | Select-Object -First 1
            $mainWorkingSetMB = if ($mainProc) { $mainProc.WorkingSet64 / 1MB } else { 0 }
            
            $memSamples.Add($totalWorkingSetMB)
            $mainMemSamples.Add($mainWorkingSetMB)

            $currentTotalCpuSec = 0
            $prevTotalCpuSec = 0
            $roleMemSum = @{ main = 0.0; renderer = 0.0; gpu = 0.0; watcher = 0.0; other = 0.0 }
            foreach ($lp in $liveProcs) {
                $curSec = $lp.TotalProcessorTime.TotalSeconds
                $prevSec = if ($lastCpuTime.ContainsKey($lp.Id)) { $lastCpuTime[$lp.Id] } else { $curSec }
                $deltaSec = [Math]::Max(0.0, ($curSec - $prevSec))
                $currentTotalCpuSec += $curSec
                $prevTotalCpuSec += $prevSec
                $lastCpuTime[$lp.Id] = $curSec

                $role = Get-PulseRole $lp
                $perRoleCpuSec[$role] += $deltaSec
                if ($roleMemSum.ContainsKey($role)) {
                    $roleMemSum[$role] += ($lp.WorkingSet64 / 1MB)
                }
            }
            foreach ($rk in @('main', 'renderer', 'gpu', 'watcher', 'other')) {
                $perRoleMemSamples[$rk].Add($roleMemSum[$rk])
            }

            $cpuPercent = (($currentTotalCpuSec - $prevTotalCpuSec) / ($timeDelta * [Environment]::ProcessorCount)) * 100
            $cpuPercent = [Math]::Max(0, [Math]::Min(100, $cpuPercent))
            $cpuSamples.Add($cpuPercent)
        }

        $currentSecond = [Math]::Floor($sw.Elapsed.TotalSeconds)
        if ($currentSecond % 10 -eq 0 -and $currentSecond -gt $lastProgressSecond) {
            $lastProgressSecond = $currentSecond
            $avgCpuNow = if ($cpuSamples.Count -gt 0) { ($cpuSamples | Measure-Object -Average).Average } else { 0 }
            $lastMainMem = if ($mainMemSamples.Count -gt 0) { $mainMemSamples[$mainMemSamples.Count - 1] } else { 0 }
            $lastMem = if ($memSamples.Count -gt 0) { $memSamples[$memSamples.Count - 1] } else { 0 }
            $spawnCount = if ($useTraceEvent) { $spawnedChildPids.Count } else { [FastProcCheckerV2]::GetEvents().Count }
            Write-Host "  Progress: $($currentSecond)s / $($Duration)s | Spawned: $($spawnCount) | Combined CPU: $('{0:F1}' -f $avgCpuNow)% | Main RAM: $('{0:F1}' -f $lastMainMem) MB | Total RAM: $('{0:F1}' -f $lastMem) MB" -ForegroundColor Gray
        }
    }
}

$sw.Stop()

# Stop event watcher or C# monitor
if ($useTraceEvent -and $eventWatcher -ne $null) {
    try {
        $eventWatcher.Stop()
        Get-EventSubscriber | Where-Object { $_.SourceObject -eq $eventWatcher } | Unregister-Event -Force
    } catch {}
} elseif (-not $useTraceEvent) {
    [FastProcCheckerV2]::StopMonitoring()
    # Final sync
    $events = [FastProcCheckerV2]::GetEvents()
    while ($printedEventIndex -lt $events.Count) {
        $ev = $events[$printedEventIndex]
        $printedEventIndex++
        if ($spawnedChildPids.Add($ev.Pid)) {
            $detail = [PSCustomObject]@{
                Time        = "{0:F1}s" -f $ev.Seconds
                ProcessId   = $ev.Pid
                ParentPid   = $ev.ParentPid
                Name        = $ev.ExeFile
            }
            $spawnedDetails.Add($detail)
        }
    }
}

# Calculate Summary
$avgCpu = if ($cpuSamples.Count -gt 0) { ($cpuSamples | Measure-Object -Average).Average } else { 0 }
$peakCpu = if ($cpuSamples.Count -gt 0) { ($cpuSamples | Measure-Object -Maximum).Maximum } else { 0 }
$avgMainMem = if ($mainMemSamples.Count -gt 0) { ($mainMemSamples | Measure-Object -Average).Average } else { 0 }
$peakMainMem = if ($mainMemSamples.Count -gt 0) { ($mainMemSamples | Measure-Object -Maximum).Maximum } else { 0 }
$avgMem = if ($memSamples.Count -gt 0) { ($memSamples | Measure-Object -Average).Average } else { 0 }
$peakMem = if ($memSamples.Count -gt 0) { ($memSamples | Measure-Object -Maximum).Maximum } else { 0 }

Write-Host ""
Write-Host "==========================================================" -ForegroundColor Cyan
Write-Host " TEST RESULTS ($($Duration)-Second Monitoring)            " -ForegroundColor Cyan
Write-Host "==========================================================" -ForegroundColor Cyan
Write-Host "Total Spawned Child Processes: $($spawnedChildPids.Count)" -ForegroundColor $(if ($spawnedChildPids.Count -eq 0) { "Green" } else { "Yellow" })
Write-Host "Average Combined CPU (PulseDock + Watcher): $('{0:F2}' -f $avgCpu) % (Target: <= 1.0%)" -ForegroundColor $(if ($avgCpu -le 1.0) { "Green" } else { "Yellow" })
Write-Host "Peak Combined CPU:    $('{0:F2}' -f $peakCpu) %" -ForegroundColor Gray
Write-Host "PulseDock Main Process RAM: $('{0:F1}' -f $avgMainMem) MB (Target: <= 100 MB)" -ForegroundColor $(if ($avgMainMem -le 100.0) { "Green" } else { "Yellow" })
Write-Host "PulseDock Peak Main RAM:    $('{0:F1}' -f $peakMainMem) MB" -ForegroundColor Gray
Write-Host "PulseDock + Watcher Total RAM: $('{0:F1}' -f $avgMem) MB" -ForegroundColor Gray

$elapsedTotalSec = [Math]::Max(1.0, $sw.Elapsed.TotalSeconds)
$cpuDenom = $elapsedTotalSec * [Environment]::ProcessorCount
Write-Host ""
Write-Host "Per-Process Breakdown (Avg CPU / Avg RAM):" -ForegroundColor Cyan
foreach ($rk in @('main', 'renderer', 'gpu', 'watcher', 'other')) {
    $roleCpuPct = ($perRoleCpuSec[$rk] / $cpuDenom) * 100.0
    $roleMemAvg = if ($perRoleMemSamples[$rk].Count -gt 0) { ($perRoleMemSamples[$rk] | Measure-Object -Average).Average } else { 0.0 }
    Write-Host ("  - {0,-10}: {1:F2}% CPU | {2:F1} MB RAM" -f $rk, $roleCpuPct, $roleMemAvg) -ForegroundColor White
}

if ($spawnedDetails.Count -gt 0) {
    Write-Host ""
    Write-Host "Spawned Process Breakdown:" -ForegroundColor Cyan
    $grouped = $spawnedDetails | Group-Object Name
    foreach ($g in $grouped) {
        Write-Host "  - $($g.Name): $($g.Count)" -ForegroundColor White
    }
} else {
    Write-Host ""
    Write-Host "Zero child processes spawned during the entire $($Duration)s window!" -ForegroundColor Green
}
Write-Host "==========================================================" -ForegroundColor Cyan
