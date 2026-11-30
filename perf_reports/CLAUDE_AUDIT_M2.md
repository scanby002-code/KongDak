# PulseDock M2 코드 감사 결과 (Claude)

- 대상: `F:\dev\wstatus` 현재 작업본 — `fullscreen_watcher.cs`(852줄), `src/main.js`(1474줄), `src/renderer/*`
- 근거: 실제 소스 대조. 이 문서의 줄 번호는 감사 시점 파일 기준이다.
- 함께 검토한 문서: `perf_reports/REVIEW_REPORT_CLAUDE.md`, `perf_reports/REVIEW_REPORT_GEMINI.md`, Gemini가 작성한 M3 디스크 기능 요구사항

## 0. 결론

하드웨어에 치명적인 과부하를 주는 코드는 없다. 무한 루프, 매 틱 디스크 쓰기, 매 틱 프로세스 실행은 모두 사라졌다. 60초 스폰 0개라는 주장도 코드와 맞는다(상시 경로에 `exec/spawn/execFile` 없음. `reg` 호출은 사용자가 자동 시작을 바꿀 때만 실행된다).

다만 시스템 성능과 안정성을 떨어뜨리는 요소가 6가지 남아 있다. 영향이 큰 순서는 다음과 같다.

| 순위 | 위치 | 문제 | 영향 |
|---|---|---|---|
| 1 | main.js 347–380 | 모든 드라이브(C~Z)에 `fs.statfsSync`를 **메인 스레드에서 동기 호출** (시작 시 + 30초마다) | NAS(Z:)·외장·불량 HDD가 응답하지 않으면 PulseDock 전체가 수 초~수십 초 멈춤 |
| 2 | cs 535–619 | 플라이아웃이 열려 있는 동안 4초마다 **모든 `Chrome_WidgetWin_1` 창**에 UI Automation `FindAll(Descendants)` | Chrome뿐 아니라 Antigravity·VS Code·Claude 앱 등 Electron 앱 전부의 접근성 트리를 켬. 그 앱들의 CPU·RAM이 세션 내내 늘어남 |
| 3 | main.js 721–726 | 헬퍼가 죽으면 2초마다 무조건 재실행 | 백신 차단 등으로 즉시 종료되면 분당 30회 스폰 루프 |
| 4 | cs 334–440 | 비관리 버퍼 해제가 `finally`에 없음, NTSTATUS 오류 미검사, 포인터 경계 검사 없음 | 드물지만 메모리 누수 또는 헬퍼 강제 종료(AccessViolation은 `catch{}`로 잡히지 않음) |
| 5 | cs 731–766 | stdin 스레드가 `ReadTopProcesses()`·`prevProcTimes.Clear()`·`SetupDiskCounters()`를 직접 실행 | 메인 루프와 같은 Dictionary·카운터를 동시에 건드림 |
| 6 | cs 768–850 | 전체화면(게임) 중에도 250ms 루프가 디스크·네트워크·GPU를 그대로 측정. 디스크 속도는 플라이아웃이 닫혀 있어도 매초 측정 | 게임 중 불필요한 부하. 작지만 상시 비용 |

## 1. 보고서 수치에 대한 판정

- **CPU 목표가 바뀌었다.** `STATS_STYLE_PLAN.md`의 합격 기준은 "평균 CPU 1% 이하"인데 검수 보고서는 "목표 충족(<= 2.0%)"으로 적었다. M2의 1.43%는 **원래 기준 미달**이다.
- M0(1.07%)보다 M2(1.43%)가 높다. M0 측정은 자식 프로세스(PowerShell 등)의 CPU를 빼고 잰 값이라 같은 기준이 아니다. 따라서 "M0보다 나빠졌다"도, "개선됐다"도 이 표로는 말할 수 없다. 프로세스별(메인 / 렌더러 / GPU 프로세스 / 헬퍼)로 나눠서 다시 재야 원인을 찾을 수 있다.
- 통합 RAM이 개발 실행 297.8MB, 설치본 400.4MB로 100MB 차이가 난다. 보고서에 설명이 없다. 같은 조건(플라이아웃 닫힘, 60초)으로 재측정하고 차이를 설명해야 한다.
- 메모리 목표(Electron 유지 시 100MB 이하)는 메인 프로세스만 보면 근접하지만, 통합 400MB는 Electron 구조상 줄이기 어렵다. iStat/Stats 수준(수십 MB)은 M4(Tauri 이전) 없이는 도달할 수 없다.

## 2. 항목별 상세와 수정 코드

### 2-1. 디스크 용량 조회 (최우선)

현재 코드는 시작할 때 C~Z 24개 문자에 `statfsSync`를 돌리고, 이후 30초마다 찾은 드라이브 **전부**를 동기 조회한다. 화면에는 선택한 드라이브 하나만 쓰고, 나머지는 드라이브 선택 목록에만 쓴다.

- 로컬 NTFS의 여유 공간은 보통 메모리에서 답하므로 대개 HDD를 깨우지는 않는다. 그러나 NAS·USB 외장·재설정 중인 불량 디스크는 호출이 막힐 수 있고, 메인 스레드에서 막히면 창 위치·IPC·트레이가 전부 멈춘다.
- `fs.promises.statfs`로 바꿔도, JS 타임아웃은 libuv 스레드 작업을 취소하지 못한다. 응답 없는 드라이브에 계속 새 호출을 보내면 libuv 스레드 풀(기본 4개)이 고갈되어 파일·DNS 작업이 모두 멈춘다. **드라이브마다 "진행 중" 플래그를 두어 이전 호출이 끝나기 전에는 새로 보내지 않아야 한다.**

수정 방향:
1. 드라이브 목록은 헬퍼에서 `GetLogicalDrives()` + `GetDriveType()`으로 얻는다(디스크 I/O 없음). 시작 시 1회, 이후 10초마다 비트마스크만 비교해 바뀌면 `DRIVES:C:3|D:3|Z:4` 형식으로 보낸다(3=고정, 2=이동식, 4=네트워크).
2. 용량 조회는 **선택 드라이브만** 비동기로 한다. 다른 드라이브는 드라이브 선택 목록을 열 때만 조회한다.
3. 네트워크 드라이브(4)는 목록에는 보이되 자동 갱신하지 않는다.

```js
// main.js — updateDiskSpace / 시작 시 statfsSync 루프를 아래로 교체
const diskInFlight = new Set();
const diskCache = new Map(); // mount -> {sizeGB, usedGB, availableGB, usePercent, ok}
let lastDiskRefresh = 0;

function refreshDiskAsync(mount) {
  if (!mount || diskInFlight.has(mount)) return; // 이전 호출이 안 끝났으면 보내지 않음
  diskInFlight.add(mount);
  fs.promises.statfs(mount + '\\')
    .then((s) => {
      const total = s.bsize * s.blocks, free = s.bsize * s.bavail, used = total - free;
      const GB = 1024 ** 3;
      diskCache.set(mount, {
        mount, type: 'NTFS', ok: true,
        sizeGB: Math.round(total / GB), usedGB: Math.round(used / GB),
        availableGB: Math.round(free / GB),
        usePercent: total > 0 ? Math.round((used / total) * 100) : 0
      });
    })
    .catch(() => diskCache.set(mount, { mount, ok: false })) // 분리된 드라이브 → '--' 표시
    .finally(() => { diskInFlight.delete(mount); lastDiskRefresh = Date.now(); });
}
```

### 2-2. 브라우저 탭 조회 (UI Automation)

- `Chrome_WidgetWin_1`은 Chrome 전용이 아니라 모든 Chromium/Electron 앱의 창 클래스다. 지금은 Antigravity, VS Code, Claude 앱 같은 Electron 앱 창까지 접근성 트리를 전부 훑는다.
- 결과는 프로세스 툴팁의 "감지된 브라우저 탭" 목록에만 쓰인다. 비용에 비해 쓰임이 작다.
- 추가로 `main.js 686`은 `roleInfo.roleShort`를 검사하지만 `resolveProcessRole`은 `short`를 돌려준다. 또 네이티브 스냅샷에는 `command`(명령줄)가 없어서 브라우저 하위 프로세스가 모두 "메인"으로 분류된다. 즉 탭 제목 매칭(`tabTitle`)은 현재 한 번도 동작하지 않는다.
- `openTabs: cachedBrowserTabs`(706줄)가 20개 항목마다 통째로 복사되어 매초 IPC로 간다.

수정 방향:
1. 창 소유 프로세스 이름이 `chrome.exe / msedge.exe / whale.exe`일 때만 조회한다.
2. 4초 주기 폴링을 없애고, 사용자가 브라우저 프로세스 툴팁에 마우스를 올렸을 때 1회 조회 후 30초 캐시한다(`TABS_SCAN` 명령 1회).
3. `openTabs`는 프로세스 항목이 아니라 payload에 한 번만 넣는다.

```csharp
// 창 → 실행 파일 이름 (디스크 I/O 없음)
[DllImport("kernel32.dll", SetLastError = true)]
static extern IntPtr OpenProcess(uint access, bool inherit, uint pid);
[DllImport("kernel32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
static extern bool QueryFullProcessImageNameW(IntPtr h, int flags, StringBuilder buf, ref int size);
[DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr h);
const uint PROCESS_QUERY_LIMITED_INFORMATION = 0x1000;

static bool IsRealBrowserWindow(IntPtr hWnd)
{
    uint pid; GetWindowThreadProcessId(hWnd, out pid);
    IntPtr h = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid);
    if (h == IntPtr.Zero) return false;
    try {
        var sb = new StringBuilder(520); int len = sb.Capacity;
        if (!QueryFullProcessImageNameW(h, 0, sb, ref len)) return false;
        string exe = Path.GetFileName(sb.ToString()).ToLowerInvariant();
        return exe == "chrome.exe" || exe == "msedge.exe" || exe == "whale.exe";
    } finally { CloseHandle(h); }
}
// CheckBrowserTabs의 EnumWindows 콜백에서 className == "Chrome_WidgetWin_1" && IsRealBrowserWindow(hWnd) 일 때만 추가
```

### 2-3. 헬퍼 재실행 백오프

```js
// main.js — exit 핸들러 교체
let watcherRestartDelay = 2000;
let watcherStartedAt = 0;
// startFullscreenWatcher() 안 spawn 직후: watcherStartedAt = Date.now();
fullscreenWatcherProcess.on('exit', () => {
  fullscreenWatcherProcess = null;
  if (app.isQuitting) return;
  if (Date.now() - watcherStartedAt > 60000) watcherRestartDelay = 2000; // 1분 이상 살았으면 초기화
  setTimeout(startFullscreenWatcher, watcherRestartDelay);
  watcherRestartDelay = Math.min(watcherRestartDelay * 2, 60000);
});
fullscreenWatcherProcess.stdin.on('error', () => {}); // 죽은 파이프에 쓸 때 EPIPE가 uncaughtException으로 가지 않게
```

### 2-4. `ReadTopProcesses` 메모리 안전성 (검수 보고서 1~4번 질문)

판정:
- **구조체 정렬(질문 3)**: x64 기준 오프셋이 실제 `SYSTEM_PROCESS_INFORMATION`과 일치한다(`BasePriority` 72 → 패딩 → `UniqueProcessId` 80, `PageFaultCount` 128 → 패딩 → `PeakWorkingSetSize` 136). 헬퍼는 AnyCPU(32비트 선호 아님)로 빌드되어 64비트로 실행된다. 정렬 문제는 없다.
- **`UNICODE_STRING`(질문 4)**: 이 정보 클래스에서 이름 문자열은 같은 버퍼 안에 있고, `Length`는 바이트 수라서 `/2`가 맞다. 다만 버퍼 범위 검사는 넣는 것이 안전하다.
- **누수(질문 1)**: 맞다. 411줄 이전에 예외가 나면 버퍼가 해제되지 않는다.
- **오류 코드(질문 2)**: 맞다. `0xC0000004` 외의 실패 코드가 오면 초기화되지 않은 버퍼를 파싱한다. 쓰레기 `NextEntryOffset`을 따라가면 AccessViolation으로 헬퍼가 죽는다(.NET 4 이상에서는 `catch {}`로 잡히지 않는다). 재할당 루프에 상한도 없다.

수정(버퍼를 재사용하므로 2초마다 할당·해제도 사라진다):

```csharp
const int STATUS_INFO_LENGTH_MISMATCH = unchecked((int)0xC0000004);
const int STATUS_BUFFER_TOO_SMALL     = unchecked((int)0xC0000023);
static IntPtr procBuf = IntPtr.Zero;
static int procBufSize = 0;

static bool QueryProcessSnapshot(out int validLength)
{
    validLength = 0;
    if (procBuf == IntPtr.Zero) { procBufSize = 0x80000; procBuf = Marshal.AllocHGlobal(procBufSize); }
    for (int attempt = 0; attempt < 5; attempt++)
    {
        int ret;
        int status = NtQuerySystemInformation(SystemProcessInformation, procBuf, procBufSize, out ret);
        if (status >= 0) { validLength = (ret > 0 && ret <= procBufSize) ? ret : procBufSize; return true; }
        if (status != STATUS_INFO_LENGTH_MISMATCH && status != STATUS_BUFFER_TOO_SMALL) return false;
        int newSize = Math.Max(procBufSize * 2, ret + 0x10000);
        if (newSize > 0x4000000) return false;          // 64MB 상한
        IntPtr nb = Marshal.AllocHGlobal(newSize);       // 실패해도 기존 버퍼는 유효
        Marshal.FreeHGlobal(procBuf);
        procBuf = nb; procBufSize = newSize;
    }
    return false;
}

// ReadTopProcesses 본문의 할당/루프 부분 교체
int validLength;
if (!QueryProcessSnapshot(out validLength)) return;
long baseAddr = procBuf.ToInt64();
long endAddr = baseAddr + validLength;
int structSize = Marshal.SizeOf(typeof(SYSTEM_PROCESS_INFORMATION));
long offset = 0;
while (true)
{
    long cur = baseAddr + offset;
    if (cur < baseAddr || cur + structSize > endAddr) break;           // 경계 검사
    var info = (SYSTEM_PROCESS_INFORMATION)Marshal.PtrToStructure(new IntPtr(cur), typeof(SYSTEM_PROCESS_INFORMATION));

    string name = "System";
    long nameAddr = info.ImageName.Buffer.ToInt64();
    if (nameAddr != 0 && info.ImageName.Length > 0 &&
        nameAddr >= baseAddr && nameAddr + info.ImageName.Length <= endAddr)
        name = Marshal.PtrToStringUni(info.ImageName.Buffer, info.ImageName.Length / 2);

    // ... (기존 CPU/메모리 계산 동일) ...

    if (info.NextEntryOffset == 0) break;
    offset += info.NextEntryOffset;
}
// 맨 아래 Marshal.FreeHGlobal(buffer) 는 삭제 (버퍼 재사용)
```

### 2-5. 스레드 동기화 (검수 보고서 5번 질문)

stdin 스레드는 플래그만 바꾸고, 실제 작업은 모두 메인 루프에서 한다. 이렇게 하면 락이 필요 없다.

```csharp
static volatile bool procsKick = false;        // 플라이아웃 열림 직후 즉시 1회
static volatile bool procsResetRequested = false;
static volatile string pendingDisk = null;

// stdin 스레드
if (line.StartsWith("SET_DISK:")) pendingDisk = line.Substring(9).Trim();
else if (line == "PROCS_ON")  { procsResetRequested = true; procsEnabled = true; procsKick = true; }
else if (line == "PROCS_OFF") { procsEnabled = false; procsResetRequested = true; }
// while 루프가 끝나면(= ReadLine이 null, 부모 파이프 닫힘) 즉시 종료
// ... } if (nvmlLoaded) { try { nvmlShutdown(); } catch { } } Environment.Exit(0);

// 메인 루프
string d = pendingDisk; if (d != null) { pendingDisk = null; SetupDiskCounters(d); }
if (procsResetRequested) { procsResetRequested = false; prevProcTimes = new Dictionary<int, ProcTime>(); prevProcSnapshotTime = DateTime.MinValue; }
if (procsEnabled && (procsKick || tickCounter % 8 == 0)) { procsKick = false; ReadTopProcesses(); }
```

부모 감시(770–786줄)도 고친다. 지금은 2초마다 `Process` 객체를 만들고 해제하지 않으며, 부모가 죽고 같은 PID가 재사용되면 헬퍼가 영원히 남는다. 핸들을 한 번 열어 두고 확인한다. 위의 stdin EOF 종료와 함께 쓰면 고아 프로세스가 생기지 않는다.

```csharp
[DllImport("kernel32.dll")] static extern uint WaitForSingleObject(IntPtr h, uint ms);
const uint SYNCHRONIZE = 0x00100000;
// Main 시작부
IntPtr hParent = ownPid > 0 ? OpenProcess(SYNCHRONIZE, false, ownPid) : IntPtr.Zero;
// 루프 안 (기존 GetProcessById 블록 대체)
if (hParent != IntPtr.Zero && tickCounter % 8 == 0 && WaitForSingleObject(hParent, 0) == 0)
{ if (nvmlLoaded) { try { nvmlShutdown(); } catch { } } Environment.Exit(0); }
```

### 2-6. NVML 로드 (검수 보고서 3·6번 질문)

- `LoadLibrary("nvml.dll")`는 실행 파일 폴더를 먼저 찾는다. 설치본(Program Files)은 관리자 권한 폴더라 위험이 낮지만, 포터블판은 사용자 폴더에서 실행되므로 같은 폴더의 `nvml.dll`이 먼저 로드될 수 있다.
- 시스템 폴더에서만 로드하면 이후 `DllImport("nvml.dll")`는 이미 로드된 모듈을 그대로 쓴다.
- NVIDIA가 없는 PC: 로드 실패 → `nvmlLoaded=false` → GPU 갱신 생략. 폴백은 안전하다.
- `nvmlShutdown()` 누락은 프로세스 종료 시 드라이버가 정리하므로 하드웨어 위험은 없다.
- `nvmlDeviceGetCount`/`GetHandleByIndex` 반환값을 검사하지 않는 점은 고친다.

```csharp
[DllImport("kernel32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
static extern IntPtr LoadLibraryExW(string path, IntPtr hFile, uint flags);
const uint LOAD_LIBRARY_SEARCH_SYSTEM32 = 0x00000800;
const uint LOAD_WITH_ALTERED_SEARCH_PATH = 0x00000008;

IntPtr hModule = LoadLibraryExW("nvml.dll", IntPtr.Zero, LOAD_LIBRARY_SEARCH_SYSTEM32);
if (hModule == IntPtr.Zero) // 구형 드라이버 위치
{
    string pf = Environment.GetEnvironmentVariable("ProgramW6432") ?? Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles);
    string p = Path.Combine(pf, @"NVIDIA Corporation\NVSMI\nvml.dll");
    if (File.Exists(p)) hModule = LoadLibraryExW(p, IntPtr.Zero, LOAD_WITH_ALTERED_SEARCH_PATH);
}
if (hModule == IntPtr.Zero) { nvmlLoaded = false; return; }
// 이후: if (nvmlDeviceGetCount(out count) != 0 || count == 0) return;
//       if (nvmlDeviceGetHandleByIndex(0, out nvmlDeviceHandle) != 0) { nvmlDeviceHandle = IntPtr.Zero; return; }
```

### 2-7. 전체화면·숨김 상태의 측정 중지

- 헬퍼: `lastFullscreen == true`이면 전체화면 감지(250ms)만 유지하고 디스크·네트워크·GPU·트레이 위치 측정은 건너뛴다.
- 헬퍼: 디스크 속도(`ReadDiskSpeed`)는 매초 `PerformanceCounter.NextValue()`를 2번 부른다. .NET `PerformanceCounter`는 호출할 때마다 LogicalDisk 범주 전체를 읽는다. 디스크 표시가 꺼져 있거나 플라이아웃이 닫혀 있으면 측정하지 않도록 `DISK_ON/DISK_OFF` 명령을 둔다. M3 디스크 기능에서 PDH로 바꾼다(3절).
- main.js: `measureLatency`(10초마다 1.1.1.1 TCP 접속)는 창이 숨겨져 있거나 전체화면이면 건너뛴다.

### 2-8. 낮은 우선순위

- `setAlwaysOnTop` 2초 주기(828줄): `blur` 이벤트와 `showInactive` 시점 호출로 충분하다. 주기 호출은 10초로 늘리거나 없앤다.
- 자동 시작: `setLoginItemSettings`와 `reg add`가 Run 키를 각각 써서 로그인 시 두 번 실행될 수 있다. 단일 인스턴스 잠금이 두 번째를 끄지만 Electron이 한 번 더 부팅된다. 한쪽만 쓴다.
- 렌더러 `.pill-bar`의 `backdrop-filter: blur(20px)`: 투명 창이라 뒤의 바탕화면을 흐리게 하지 못하므로 매초 블러 연산만 하고 효과는 없다. M3 계획대로 단색 반투명 또는 DWM 백드롭으로 바꾼다.

## 3. Gemini M3 디스크 기능 요구사항 검토

방향은 타당하다. PDH(`PdhAddEnglishCounterW`)로 커널 카운터를 읽으면 HDD에 물리 I/O가 생기지 않고, 한글 Windows에서도 동작한다. 다만 그대로 구현하면 다음 문제가 생긴다.

1. **기존 기능과 중복된다.** 헬퍼에는 이미 `SET_DISK:` 명령과 `PerformanceCounter` 기반 `DISK_SPEED:` 출력이 있다. 요구사항은 `DISK_WATCH:`라는 새 프로토콜을 만든다. 새로 추가하지 말고 **기존 `SET_DISK`/`DISK_SPEED`를 PDH로 교체**하라고 명시해야 한다. `OFF`는 `SET_DISK:OFF`로 처리한다.
2. **PDH 첫 값.** 속도 카운터는 `PdhCollectQueryData`를 두 번 호출해야 첫 값이 나온다. 드라이브를 바꿀 때마다 첫 1초는 `0`으로 표시하고, 두 카운터는 한 쿼리에 넣어 1회 수집으로 읽는다(지금은 2회).
3. **용량 갱신 조건은 "쓰기(W) > 0"이어야 한다.** 읽기는 여유 공간을 바꾸지 않는다. "R/W > 0"이면 파일을 읽기만 해도 불필요하게 조회한다.
4. **비동기 + 타임아웃만으로는 부족하다.** 2-1절처럼 드라이브별 진행 중 플래그가 없으면 응답 없는 드라이브가 libuv 스레드 풀을 고갈시킨다.
5. **드라이브 목록 조회 방식이 빠져 있다.** "마운트된 드라이브 목록"을 지금처럼 `statfsSync` 24번으로 만들면 요구사항의 HDD 보호 목표와 충돌한다. 2-1절의 `GetLogicalDrives`/`GetDriveType` 방식을 쓰고, 네트워크 드라이브는 자동 갱신에서 뺀다.
6. **창 폭.** `PILL_WIDTH = 480`이 상수라서 "항목 ON/OFF 시 너비 자동 재계산"은 `getTargetBounds`에 렌더러가 보고한 실제 폭을 받는 구조가 필요하다.
7. **화면 잠금 감지가 없다.** 헬퍼는 시작할 때 `OpenInputDesktop`을 한 번만 연다. "화면잠금 시 정지"를 하려면 main.js에서 `powerMonitor.on('lock-screen'/'unlock-screen')`으로 `SET_DISK:OFF`/복구를 보내는 것이 가장 간단하다.
8. 검증 기준 3번(5분간 statfs 추가 호출 없음)은 좋다. 여기에 "플라이아웃 닫힘 상태에서 헬퍼 단독 CPU"를 추가로 잰다.

## 4. 재측정 요구사항 (수정 후)

`test_spawn.ps1` 60초, 플라이아웃 닫힘·유휴 상태로 다음을 표로 보고한다.

| 항목 | 기준 |
|---|---|
| 상시 스폰 | 0개 |
| 평균 CPU | **1% 이하** (원래 계획 기준) — 메인 / 렌더러 / GPU 프로세스 / 헬퍼 각각 표시 |
| 메모리 | 프로세스별 표시, 개발·설치본 차이가 50MB를 넘으면 원인 설명 |
| 플라이아웃 열림 60초 | Chrome·Antigravity 프로세스 CPU·RAM이 열기 전과 비교해 늘지 않는지 |
| NAS(Z:) 연결 해제 상태 기동 | 기동 시간·창 멈춤 없음 |
| 헬퍼 강제 종료 반복 | 재실행 간격이 2→4→8…60초로 늘어나는지 |
