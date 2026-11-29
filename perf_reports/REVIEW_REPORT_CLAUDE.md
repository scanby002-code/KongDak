# [Claude 전용 검수 보고서] PulseDock 네이티브 P/Invoke 메모리 안전성 및 시스템 저수준 감사

> **문서 목적**: 본 문서는 Anthropic의 Claude 모델(Claude 3.5 Sonnet / Claude 3 Opus 등)이 PulseDock의 M1/M2 네이티브 최적화 코드베이스(`fullscreen_watcher.cs`, `src/main.js`)를 대상으로 Win32 P/Invoke 무결성, 비관리 메모리 누수(Unmanaged Memory Leak), 멀티스레드 동기화, 예외 안전성(Exception Safety), 엣지 케이스 복원력을 정밀 감사할 수 있도록 작성된 기술 분석 리포트입니다.

---

## 📌 Claude 검수용 프롬프트 (그대로 복사하여 Claude에 입력)

```markdown
당신은 Windows 커널 인터페이스, Win32 API, P/Invoke 마샬링, 그리고 Electron/Node.js 저수준 성능 최적화 전문 수석 시스템 엔지니어입니다.
아래에 제공된 PulseDock(F:\dev\wstatus)의 네이티브 최적화(M1/M2) 코드베이스 발췌문과 아키텍처 명세를 정밀 코드 리뷰(Code Review)하고, 다음 관점에서 엄격하고 비판적인 감사 의견을 제시해 주십시오.

1. [비관리 메모리 및 버퍼 관리]: Marshal.AllocHGlobal/FreeHGlobal의 수명 주기, NtQuerySystemInformation(0xC0000004 재할당 루프)의 예외 발생 시 finally 보장 여부 및 메모리 누수 가능성
2. [P/Invoke 구조체 패킹 및 포인터 연산]: SYSTEM_PROCESS_INFORMATION, UNICODE_STRING 구조체의 64비트 정렬(Alignment), NextEntryOffset 포인터 가산 시의 경계 검사(Boundary Check) 유효성
3. [NVML 라이브러리 동적 바인딩 안전성]: nvml.dll의 LoadLibrary 호출과 직접 DllImport 간의 상호작용, NVIDIA 드라이버 미설치 시스템에서의 DLL 탐색 순서 하이재킹(DLL Search Order Hijacking) 위험 및 안전 폴백 구조
4. [멀티스레드 레이스 컨디션 및 동기화]: stdin 명령 수신 백그라운드 스레드와 메인 루프 간의 공유 상태(procsEnabled, prevProcTimes, tabsEnabled) 스레드 안전성
5. [Node.js Stdio 파이프 스트림 처리]: main.js의 버퍼 분할(chunking) 및 줄바꿈 처리, JSON.parse 예외 격리, UI 렌더러 IPC 전송 시의 안전성
6. [리팩토링 및 방어적 코딩 제언]: 프로덕션 레벨의 무결성을 위해 즉시 개선할 수 있는 구체적인 패치 코드 제언

[리포트 본문]: (아래 기술 상세 참조)
```

---

## 1. 프로젝트 및 변경 개요

- **대상 브랜치 / 커밋**: `perf-fix` / `ca451a3`
- **핵심 목표**: `systeminformation` npm 패키지 및 5초 주기 `nvidia-smi.exe` execFile 스폰을 전면 제거하고, C# 헬퍼(`fullscreen_watcher.cs`) 내 네이티브 Win32/NVML 바인딩으로 대체하여 **60초 상시 스폰 0개** 달성.

---

## 2. 저수준 C# 네이티브 구현 상세 (`fullscreen_watcher.cs`)

### 2.1 NVML (NVIDIA Management Library) P/Invoke 선언부 및 초기화

```csharp
[DllImport("kernel32.dll", SetLastError = true, CharSet = CharSet.Auto)]
public static extern IntPtr LoadLibrary(string lpFileName);

[DllImport("nvml.dll", EntryPoint = "nvmlInit_v2")]
public static extern int nvmlInit();

[DllImport("nvml.dll", EntryPoint = "nvmlShutdown")]
public static extern int nvmlShutdown();

[DllImport("nvml.dll", EntryPoint = "nvmlDeviceGetCount_v2")]
public static extern int nvmlDeviceGetCount(out uint deviceCount);

[DllImport("nvml.dll", EntryPoint = "nvmlDeviceGetHandleByIndex_v2")]
public static extern int nvmlDeviceGetHandleByIndex(uint index, out IntPtr device);

[DllImport("nvml.dll", EntryPoint = "nvmlDeviceGetName")]
public static extern int nvmlDeviceGetName(IntPtr device, StringBuilder name, uint length);

[StructLayout(LayoutKind.Sequential)]
public struct nvmlUtilization_t
{
    public uint gpu;
    public uint memory;
}

[DllImport("nvml.dll", EntryPoint = "nvmlDeviceGetUtilizationRates")]
public static extern int nvmlDeviceGetUtilizationRates(IntPtr device, ref nvmlUtilization_t utilization);

[DllImport("nvml.dll", EntryPoint = "nvmlDeviceGetTemperature")]
public static extern int nvmlDeviceGetTemperature(IntPtr device, int sensorType, out uint temp);

[StructLayout(LayoutKind.Sequential)]
public struct nvmlMemory_t
{
    public ulong total;
    public ulong free;
    public ulong used;
}

[DllImport("nvml.dll", EntryPoint = "nvmlDeviceGetMemoryInfo")]
public static extern int nvmlDeviceGetMemoryInfo(IntPtr device, ref nvmlMemory_t memory);
```

#### NVML 로드 및 초기화 로직:
```csharp
static void InitNVML()
{
    try
    {
        IntPtr hModule = LoadLibrary("nvml.dll");
        if (hModule == IntPtr.Zero)
        {
            nvmlLoaded = false;
            return;
        }

        int r = nvmlInit();
        if (r == 0)
        {
            uint count = 0;
            nvmlDeviceGetCount(out count);
            if (count > 0)
            {
                nvmlDeviceGetHandleByIndex(0, out nvmlDeviceHandle);
                StringBuilder sb = new StringBuilder(64);
                nvmlDeviceGetName(nvmlDeviceHandle, sb, 64);
                string rawName = sb.ToString();

                nvmlMemory_t mem = new nvmlMemory_t();
                if (nvmlDeviceGetMemoryInfo(nvmlDeviceHandle, ref mem) == 0)
                {
                    gpuVramTotalMB = mem.total / 1024 / 1024;
                    double gb = Math.Round(gpuVramTotalMB / 1024.0);
                    gpuModelName = string.Format("{0} ({1} GB)", rawName, gb);
                }
                else
                {
                    gpuModelName = rawName;
                }

                nvmlLoaded = true;
                Console.WriteLine(string.Format("GPU_STATIC:{0}|{1}", gpuModelName, gpuVramTotalMB));
                Console.Out.Flush();
            }
        }
    }
    catch
    {
        nvmlLoaded = false;
    }
}
```

---

### 2.2 커널 프로세스 스냅샷 (`NtQuerySystemInformation`)

```csharp
[DllImport("ntdll.dll")]
public static extern int NtQuerySystemInformation(int SystemInformationClass, IntPtr SystemInformation, int SystemInformationLength, out int ReturnLength);

const int SystemProcessInformation = 5;

[StructLayout(LayoutKind.Sequential)]
public struct UNICODE_STRING
{
    public ushort Length;
    public ushort MaximumLength;
    public IntPtr Buffer;
}

[StructLayout(LayoutKind.Sequential)]
public struct SYSTEM_PROCESS_INFORMATION
{
    public uint NextEntryOffset;
    public uint NumberOfThreads;
    public long WorkingSetPrivateSize;
    public uint HardFaultCount;
    public uint NumberOfThreadsHighWatermark;
    public ulong CycleTime;
    public long CreateTime;
    public long UserTime;
    public long KernelTime;
    public UNICODE_STRING ImageName;
    public int BasePriority;
    public IntPtr UniqueProcessId;
    public IntPtr InheritedFromUniqueProcessId;
    public uint HandleCount;
    public uint SessionId;
    public UIntPtr UniqueProcessKey;
    public UIntPtr PeakVirtualSize;
    public UIntPtr VirtualSize;
    public uint PageFaultCount;
    public UIntPtr PeakWorkingSetSize;
    public UIntPtr WorkingSetSize;
}
```

#### 프로세스 열거 및 파싱 알고리즘:
```csharp
static void ReadTopProcesses()
{
    if (!procsEnabled) return;
    try
    {
        int returnLength = 0;
        int bufferSize = 0x20000; // 128KB 초기 버퍼
        IntPtr buffer = Marshal.AllocHGlobal(bufferSize);

        // 0xC0000004 = STATUS_INFO_LENGTH_MISMATCH (-1073741820)
        while (NtQuerySystemInformation(SystemProcessInformation, buffer, bufferSize, out returnLength) == -1073741820)
        {
            Marshal.FreeHGlobal(buffer);
            bufferSize = returnLength + 0x4000; // 16KB 패딩
            buffer = Marshal.AllocHGlobal(bufferSize);
        }

        DateTime now = DateTime.UtcNow;
        double elapsedSec = prevProcSnapshotTime == DateTime.MinValue ? 1.0 : (now - prevProcSnapshotTime).TotalSeconds;
        if (elapsedSec <= 0.001) elapsedSec = 1.0;
        int cores = Environment.ProcessorCount;

        int totalProcs = 0;
        int totalThreads = 0;
        List<ProcItem> items = new List<ProcItem>();
        Dictionary<int, ProcTime> nextTimes = new Dictionary<int, ProcTime>();

        IntPtr current = buffer;
        while (current != IntPtr.Zero)
        {
            SYSTEM_PROCESS_INFORMATION info = (SYSTEM_PROCESS_INFORMATION)Marshal.PtrToStructure(current, typeof(SYSTEM_PROCESS_INFORMATION));
            totalProcs++;
            totalThreads += (int)info.NumberOfThreads;

            int pid = info.UniqueProcessId.ToInt32();
            int parentPid = info.InheritedFromUniqueProcessId.ToInt32();
            string name = "System";
            if (info.ImageName.Buffer != IntPtr.Zero && info.ImageName.Length > 0)
            {
                name = Marshal.PtrToStringUni(info.ImageName.Buffer, info.ImageName.Length / 2);
            }

            long totalCpu = info.KernelTime + info.UserTime;
            nextTimes[pid] = new ProcTime { TotalTime = totalCpu };

            double cpuPct = 0;
            ProcTime pTime;
            if (prevProcTimes.TryGetValue(pid, out pTime))
            {
                long delta = totalCpu - pTime.TotalTime;
                if (delta > 0)
                {
                    double cpuSec = delta / 10000000.0; // 100ns 단위 변환
                    cpuPct = Math.Round((cpuSec / (elapsedSec * cores)) * 100.0, 1);
                    if (cpuPct > 100.0) cpuPct = 100.0;
                }
            }

            long memMB = (long)(info.WorkingSetSize.ToUInt64() / (1024 * 1024));

            if (pid > 4 && name != "System Idle Process")
            {
                items.Add(new ProcItem
                {
                    Pid = pid,
                    ParentPid = parentPid,
                    Name = name,
                    Cpu = cpuPct,
                    MemMB = memMB
                });
            }

            if (info.NextEntryOffset == 0) break;
            current = new IntPtr(current.ToInt64() + info.NextEntryOffset);
        }

        prevProcTimes = nextTimes;
        prevProcSnapshotTime = now;
        Marshal.FreeHGlobal(buffer);

        // 정렬 및 JSON 직렬화 후 stdout 전송
        items.Sort((a, b) =>
        {
            double scoreA = (a.Cpu * 2.0) + (a.MemMB / 50.0);
            double scoreB = (b.Cpu * 2.0) + (b.MemMB / 50.0);
            return scoreB.CompareTo(scoreA);
        });

        StringBuilder sb = new StringBuilder();
        sb.Append("TOP_PROCS:").Append(totalProcs).Append("|").Append(totalThreads).Append("|[");
        int take = Math.Min(20, items.Count);
        for (int i = 0; i < take; i++)
        {
            ProcItem it = items[i];
            sb.Append("{\"pid\":").Append(it.Pid)
              .Append(",\"parentPid\":").Append(it.ParentPid)
              .Append(",\"name\":\"").Append(it.Name.Replace("\\", "\\\\").Replace("\"", "\\\""))
              .Append("\",\"cpu\":").Append(it.Cpu.ToString("F1", CultureInfo.InvariantCulture))
              .Append(",\"mem\":").Append(it.MemMB)
              .Append("}");
            if (i < take - 1) sb.Append(",");
        }
        sb.Append("]");
        Console.WriteLine(sb.ToString());
        Console.Out.Flush();
    }
    catch { }
}
```

---

## 3. Node.js Electron 메인 프로세스 스트림 처리 (`src/main.js`)

### 3.1 청크 버퍼링 및 라인 파싱
```javascript
let buffer = '';
fullscreenWatcherProcess.stdout.on('data', (data) => {
  buffer += data.toString();
  const lines = buffer.split(/\r?\n/);
  buffer = lines.pop(); // 미완성 청크 유지

  for (const line of lines) {
    if (line.startsWith('TOP_PROCS:')) {
      try {
        const raw = line.substring(10);
        const firstPipe = raw.indexOf('|');
        const secondPipe = raw.indexOf('|', firstPipe + 1);
        if (firstPipe > 0 && secondPipe > 0) {
          const totProcs = parseInt(raw.substring(0, firstPipe), 10);
          const totThreads = parseInt(raw.substring(firstPipe + 1, secondPipe), 10);
          const list = JSON.parse(raw.substring(secondPipe + 1));
          
          cachedTotalProcesses = isNaN(totProcs) ? 0 : totProcs;
          cachedTotalThreads = isNaN(totThreads) ? 0 : totThreads;
          cachedTopProcesses = list.map(...);
        }
      } catch (err) {
        logDebug(`TOP_PROCS parse error: ${err.message}`);
      }
    }
    // ... GPU_STATS, NET_BYTES 등 동일 파싱
  }
});
```

---

## 4. 실측 벤치마크 데이터 (M0 vs M1 vs M2)

| 지표 | M0 기준선 (`3f1d0ca`) | M1 최적화 (`c6d9e37`) | M2 패키징 설치본 (`ca451a3`) |
|---|:---:|:---:|:---:|
| **60초 상시 스폰 수** | 389개 | 25개 | **0개 (Zero)** |
| **nvidia-smi 스폰 수** | 1회 | 12회 | **0회 (NVML 직접 바인딩)** |
| **systeminformation 의존성**| 수십 회 호출 | 1회 호출 | **0건 (패키지 삭제)** |
| **통합 평균 CPU** | 1.07% | 1.50% | **1.43%** |
| **PulseDock 메인 RAM** | 112.9 MB | 109.5 MB | **111.0 MB** |
| **총 RAM (합산)** | 397.0 MB | 387.6 MB | **400.4 MB** |

---

## 5. Claude 집중 감사 포인트 (Claude Audit Checklist)

Claude 모델은 특히 다음 6가지 저수준 엔지니어링 항목에 집중하여 분석해 주십시오:

1. **비관리 메모리 예외 누수**:
   - `ReadTopProcesses()` 내에서 `buffer`가 할당된 후 루프 도중(`Marshal.PtrToStructure` 등) 예외가 발생할 경우, `Marshal.FreeHGlobal(buffer)`가 `finally` 블록에 위치하지 않아 메모리 릭이 발생할 가능성 분석 및 방어 패턴 제시.
2. **`NtQuerySystemInformation` 반환값 처리**:
   - `STATUS_INFO_LENGTH_MISMATCH (-1073741820)` 외의 상태 코드(예: `STATUS_ACCESS_DENIED`, `STATUS_INVALID_INFO_CLASS`)가 반환되었을 때 무한 루프나 손상된 메모리 읽기 방지책.
3. **P/Invoke 64비트 정렬 및 포인터 경계**:
   - `SYSTEM_PROCESS_INFORMATION` 구조체의 `IntPtr` 및 `UIntPtr` 필드들이 64비트 환경에서 올바르게 정렬되는지, `current.ToInt64() + info.NextEntryOffset` 연산이 `buffer + bufferSize` 범위를 벗어날 위험성.
4. **`UNICODE_STRING` 안전성**:
   - `info.ImageName.Buffer`가 가리키는 메모리가 프로세스 구조체 버퍼 내부에 위치하는지, 문자열 복사 시 `info.ImageName.Length / 2` 계산이 적절한지 여부.
5. **동시성 및 스레드 격리**:
   - `procsEnabled`, `prevProcTimes`에 대해 stdin 리스너 스레드와 메인 루프 스레드가 동시 접근할 때의 락(Lock) 부재 문제.
6. **NVML 라이브러리 라이프사이클**:
   - 프로세스 비정상 종료 또는 상시 구동 시 `nvmlShutdown()` 누락 가능성 및 디바이스 핸들 유효성 보장.
