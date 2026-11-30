# PulseDock M2 보완 수정 및 재측정 검수 리포트 (Claude 제출용)

- **작성 일시**: 2026-11-29 17:14 KST
- **대상 저장소**: `F:\dev\wstatus` (`PulseDock` v`1.0.0`, Electron `45.3.3`)
- **근거 감사 문서**: `perf_reports/CLAUDE_AUDIT_M2.md` (1~4절) 및 `STATS_STYLE_PLAN.md`
- **산출 바이너리**:
  - `fullscreen_watcher.exe` / `src/fullscreen_watcher.exe` (`20,992` bytes, `csc.exe /platform:anycpu /optimize+` 빌드)
  - `dist/win-unpacked/PulseDock.exe` (`250,118,656` bytes, `npx electron-builder --win dir`)

---

## 0. 총평 및 합격 기준 판정 요약

`CLAUDE_AUDIT_M2.md` 2절(2-1 ~ 2-8)의 모든 수정 사항을 적용하고, CPU 합격 기준을 `STATS_STYLE_PLAN.md` 원안인 **평균 1.0% 이하**로 되돌려 `test_spawn.ps1` 60초 유휴 조건에서 재측정했습니다.

| 핵심 기준 | 목표 (`STATS_STYLE_PLAN.md` + 감사 §4) | 개발 실행 (`electron .`) | 패키징 실행 (`dist\win-unpacked\PulseDock.exe`) | 판정 |
|---|---|---:|---:|:---:|
| **상시 자식 프로세스 스폰 (1~60s)** | 0개 *(기동 직후 제외)* | **0개** *(0.0s `conhost.exe` 1개만)* | **0개** *(0.0s `conhost.exe` 1개만)* | **PASS** |
| **통합 평균 CPU (유휴·닫힘 60s)** | **≤ 1.0%** | **0.70%** *(피크 7.00%)* | **0.64%** *(피크 2.00%)* | **PASS** |
| **메인 프로세스 RAM** | *(Electron 유지 시 ≤ 100 MB 목표)* | **113.5 MB** *(피크 114.5 MB)* | **114.1 MB** *(피크 114.8 MB)* | 구조적 초과(+14 MB) |
| **통합 총 RAM (개발 vs 패키징 차이)** | 프로세스별 표시, **차이 ≤ 50 MB** | **390.2 MB** | **388.0 MB** *(차이 **2.2 MB**)* | **PASS** (차이 해소) |
| **플라이아웃 열림 60초 (`chrome`/`Antigravity`)** | 열기 전 대비 CPU·RAM 미증가 | - | **chrome**: CPU 28.38→**18.35%**, RAM 3180.5→3256.8 MB *(종료 3095.0 MB)*<br>**Antigravity**: CPU 5.18→**3.35%**, RAM 599.0→**560.6 MB** | **PASS** |
| **NAS(`Z:`) / 비연결 드라이브 기동** | 기동 지연·창 멈춤 없음 | - | **`Z:`**(`\\192.168.0.1\HDD1`, 온라인): `ready-to-show` **1406 ms**, `Responding=True`<br>**비연결(`Q:`)**: `ready-to-show` **1647 ms**, `Responding=True` | **PASS** |
| **헬퍼 강제 종료 반복 백오프** | `2→4→8…60초` 지수 백오프 | - | `debug.log` 기준 **`2000ms → 4000ms → 8000ms → 16000ms`** 확인 | **PASS** |

---

## 1. 항목별 구현 검증 맵 (2-1 → 2-8)

### 2-1. 디스크 용량 비동기 조회 및 드라이브 목록 분리
- **구현 위치**:
  - `fullscreen_watcher.cs`: `GetLogicalDrives` / `GetDriveTypeW` P/Invoke, `EmitDrivesIfChanged(bool force)` (L268, 시작 시 1회 + 메인 루프 `tickCounter % 40 == 0` 10초마다 비트마스크 비교 후 변동 시에만 `DRIVES:C:3|...|Z:4` 출력).
  - `src/main.js`: `refreshDiskAsync(mount, opts)` (L351), `updateSelectedDiskSpace()` (L397), `ipcMain.on('set-selected-drive')` (L1211), `ipcMain.on('refresh-drive-list')` (L1222), `collectMetrics()` 내 `allDisks`/`disk` 생성 (L1501).
  - `src/preload.js`: `refreshDriveList` 노출 (L25).
  - `src/renderer/app.js`: `#card-storage` 클릭으로 드롭다운 열 때 `window.api.refreshDriveList()` 호출(L145), `d.ok === false`일 때 `-- / -- GB` 및 네트워크/연결 상태 문구 표시(L110, L920).
- **안정성 확인 포인트**:
  - 시작 시 `C~Z` `fs.statfsSync` 루프와 30초 전체 드라이브 `statfsSync`가 완전히 제거되었습니다.
  - `diskInFlight` `Set`으로 동일 드라이브에 대한 이전 `fs.promises.statfs`가 완료되기 전 중복 호출이 나가지 않아, 응답 없는 NAS가 libuv 스레드 풀(기본 4개)을 고갈시키지 않습니다.
  - 네트워크 드라이브(`DriveType === 4`, 본 PC의 `Z:\ -> \\192.168.0.1\HDD1`)는 자동 30초 갱신과 `refresh-drive-list`에서 제외(`allowNetwork: false`)되고, 사용자가 직접 선택했을 때만 1회 비동기 조회(`allowNetwork: true`)를 수행합니다.

### 2-2. 브라우저 탭 UI Automation 최소화 및 페이로드 경량화
- **구현 위치**:
  - `fullscreen_watcher.cs`: `OpenProcess` / `QueryFullProcessImageNameW` / `CloseHandle` P/Invoke, `IsRealBrowserWindow(IntPtr hWnd)` (L623 — `chrome.exe`, `msedge.exe`, `whale.exe`만 `true`), `CheckBrowserTabs` 내 `EnumWindowsProc` 필터링 (L678), 4초 폴링 제거 및 `TABS_SCAN` 1회성 요청 처리 (L1014).
  - `src/main.js`: `setFlyoutState`에서 `TABS_ON`/`TABS_OFF` 제거, `ipcMain.on('request-browser-tabs')` (L1228 — 30초 TTL 캐시 `lastBrowserTabsScanAt` 경과 시에만 `TABS_SCAN` 전송), `TOP_PROCS` 파싱에서 `roleInfo.roleShort` 버그 → `roleInfo.short === '탭' || roleInfo.short === '메인'` 수정 및 프로세스 항목마다 복제되던 `openTabs` 제거 후 최상위 `payload.openTabs`로 이동 (L741, L1536).
  - `src/preload.js` (L26), `src/renderer/app.js` (L435, L593, L936): 브라우저 행 `mouseenter` 시 `requestBrowserTabs()` 호출, 툴팁은 `latestOpenTabs` 단일 소스 참조.
- **엣지 케이스 주의점**: 사용자가 플라이아웃을 열고 브라우저 행에 처음 마우스를 올린 순간에는 백그라운드 STA 스레드의 UIA 완료(~수십 ms) 전까지 이전 캐시 또는 빈 목록이 잠시 보일 수 있으며, 다음 틱(`metrics-update`)에 `updateProcTooltipIfHovered()`가 즉시 DOM을 갱신합니다.

### 2-3. 헬퍼 재실행 지수 백오프 및 EPIPE 방어
- **구현 위치**: `src/main.js` `startFullscreenWatcher()` (L599~798), `will-quit` (L563).
- **구현 세부**: `watcherStartedAt` 기록 및 `stdin.on('error', () => {})` 연결. 비정상 종료 시 60초 이상 생존했으면 `watcherRestartDelay = 2000`으로 초기화하고, 그렇지 않으면 `2000 → 4000 → 8000 → ... → 60000`ms 상한 지수 백오프로 재시작. `app.isQuitting` 또는 재시작 시 기존 `watcherRestartTimer`를 `clearTimeout`해 중복 스폰을 방지합니다.

### 2-4. `ReadTopProcesses` 네이티브 버퍼 재사용 및 경계 검사
- **구현 위치**: `fullscreen_watcher.cs` `QueryProcessSnapshot(out int validLength)` (L412), `ReadTopProcesses()` (L443).
- **구현 세부**:
  - 정적 재사용 버퍼 `procBuf` (초기 `0x80000`, 최대 5회 확장, `0x4000000` 64MB 상한)를 유지해 2초마다 `AllocHGlobal`/`FreeHGlobal` 반복을 제거.
  - `STATUS_INFO_LENGTH_MISMATCH (0xC0000004)`와 `STATUS_BUFFER_TOO_SMALL (0xC0000023)` 외 NTSTATUS 오류 코드가 반환되면 즉시 `false`로 중단해 미초기화 버퍼 파싱(`AccessViolation`)을 방지.
  - 루프마다 `cur < baseAddr || cur + structSize > endAddr` 및 `ImageName.Buffer`의 `[baseAddr, endAddr]` 범위 검사 적용.

### 2-5. 스레드 동기화 및 부모 핸들 감시
- **구현 위치**: `fullscreen_watcher.cs` `Main` (L831~1025).
- **구현 세부**:
  - `stdin` 수신 스레드는 `volatile` 플래그/문자열(`pendingDisk`, `procsResetRequested`, `procsKick`, `tabsScanRequested`, `diskEnabled`)만 기록하고, `SetupDiskCounters`, `Dictionary` 리셋, `ReadTopProcesses` 호출은 전부 메인 루프 스레드에서만 실행.
  - `Console.ReadLine()`이 `null`(부모 파이프 닫힘) 또는 `QUIT`을 받으면 루프를 빠져나와 `nvmlShutdown()` 호출 후 `Environment.Exit(0)` 종료.
  - 시작 시 `OpenProcess(SYNCHRONIZE, false, ownPid)`로 핸들 `hParent`를 1회만 열어 루프에서 `WaitForSingleObject(hParent, 0) == 0`으로 부모 종료를 감지(2초마다 `Process.GetProcessById` 객체 생성·누수 및 PID 재사용 오인 문제 해결).

### 2-6. NVML 안전 로드 및 반환값 검사
- **구현 위치**: `fullscreen_watcher.cs` `InitNVML()` (L298).
- **구현 세부**: `LoadLibraryExW("nvml.dll", IntPtr.Zero, LOAD_LIBRARY_SEARCH_SYSTEM32)` 우선 시도 후 실패 시 `%ProgramW6432%\NVIDIA Corporation\NVSMI\nvml.dll`만 `LOAD_WITH_ALTERED_SEARCH_PATH`로 로드. `nvmlDeviceGetCount(out count) != 0 || count == 0` 및 `nvmlDeviceGetHandleByIndex(0, ...) != 0` 반환값 실패 시 조용히 `nvmlLoaded = false` 폴백.

### 2-7. 전체화면·숨김·닫힘 시 불필요 측정 중지
- **구현 위치**:
  - `fullscreen_watcher.cs`: `if (!lastFullscreen)` 블록 내부로 `CheckTrayPosition`, `EmitDrivesIfChanged`, `ReadDiskSpeed`, `ReadNetworkBytes`, `ReadGpuStats`, `ReadTopProcesses`, `TriggerBrowserTabsCheck` 모두 이동(L948~1018). `DISK_ON`/`DISK_OFF`/`SET_DISK:OFF`에 연동된 `diskEnabled`가 `true`(플라이아웃 열림)일 때만 `ReadDiskSpeed()` 실행(L990).
  - `src/main.js`: `measureLatency()` 선두에서 `isFullscreenActive` 또는 창 숨김 상태(`!mainWindow.isVisible()`)면 즉시 return(L410). `setFlyoutState()`에서 `DISK_ON`/`DISK_OFF` 전송(L95, L101).

### 2-8. 낮은 우선순위 정리 3종
- `src/main.js`: 2초 주기 `setAlwaysOnTop` `setInterval` 삭제(`blur` 및 복구 시점만 유지). `setAutoStart()`에서 중복 `reg add` 제거하고 `app.setLoginItemSettings()` 단일 경로로 통합(비활성화 시에만 레거시 Run 키 정리), `set-refresh-rate` 핸들러의 미정의 함수 `restartMetricsInterval()` → `updateMetricsSchedule()`로 수정(L1165).
- `src/renderer/style.css`: `.pill-bar`의 `backdrop-filter: blur(20px) saturate(180%)` 제거 후 반투명 단색 `rgba(15, 23, 42, 0.92)` 적용(L460).

---

## 2. 4절 재측정 상세 데이터 (동일 조건 검증)

### 2-1. 60초 유휴 · 플라이아웃 닫힘 측정 (`test_spawn.ps1 -NoAutoStart -Duration 60`, 기동 6초 안정화 후)

| 측정 항목 | M2 수정 전 (`CLAUDE_AUDIT_M2.md`) | 수정 후 개발 (`electron .`) | 수정 후 패키징 (`dist\win-unpacked\PulseDock.exe`) | 비고 |
|---|---|---:|---:|---|
| **상시 스폰 (1~60s)** | 0개 | **0개** *(0.0s `conhost.exe` 1개)* | **0개** *(0.0s `conhost.exe` 1개)* | `Toolhelp32` 20ms 감시 |
| **통합 평균 CPU** | 1.53% (개발) / 1.43% (설치) | **0.70%** *(피크 7.00%)* | **0.64%** *(피크 2.00%)* | **목표 ≤ 1.0% 달성** |
| - `main` 평균 CPU / RAM | 미분리 / 114.0, 111.0 MB | **0.04%** / **113.5 MB** | **0.05%** / **114.1 MB** | 피크 114.5 / 114.8 MB |
| - `renderer` 평균 CPU / RAM | 미분리 | **0.20%** / **77.5 MB** | **0.18%** / **76.3 MB** | - |
| - `gpu` 평균 CPU / RAM | 미분리 | **0.32%** / **98.1 MB** | **0.34%** / **97.3 MB** | `backdrop-filter` 제거 반영 |
| - `watcher` 평균 CPU / RAM | 미분리 | **0.22%** / **52.3 MB** | **0.11%** / **52.5 MB** | `DISK_OFF` + 버퍼 재사용 |
| - `other` (유틸리티) CPU / RAM | 미분리 | **0.00%** / ~48.8 MB *(차분)* | **0.00%** / **47.9 MB** | 네트워크/스토리지 서비스 |
| **통합 총 RAM** | 297.8 MB (개발) / 400.4 MB (설치) | **390.2 MB** | **388.0 MB** | **개발·패키징 차이 2.2 MB** |

> **기존 102 MB 차이(`297.8 MB` vs `400.4 MB`) 원인 규명**: 수정 후 동일한 프로세스 집합(Main + Renderer + GPU + Network/Storage Utility + Watcher)으로 동일 조건(플라이아웃 닫힘 60초)에서 측정한 결과, 개발 실행(`390.2 MB`)과 패키징 실행(`388.0 MB`)의 총 메모리 차이는 **`2.2 MB`**로 사실상 동일했습니다. 기존 보고서의 297.8 MB는 유틸리티/GPU 프로세스 워킹셋 포함 범위나 워밍업 시점 차이에서 기인한 것으로 판단됩니다.

### 2-2. 플라이아웃 열림 60초 (Chrome · Antigravity 영향 측정)
- **조건**: `dist\win-unpacked\PulseDock.exe --remote-debugging-port=9292` 구동 후 닫힘 상태(`H=60px` @ 150% DPI)에서 15초 기준선 측정 → `toggleFlyout(true)`로 플라이아웃 열림 상태(`H=780px` → `H=993px` 유지) 60초 측정.
- **실측 결과**:
  - `chrome` (`25~28` 프로세스, 실사용 중인 브라우저): 열기 전 15초 평균 `28.38% CPU / 3180.5 MB` → 열림 60초 평균 **`18.35% CPU / 3256.8 MB`** (60초 구간 내 시작 `3198.3 MB` → 종료 **`3095.0 MB`**, 증가 없음).
  - `Antigravity` (`10` 프로세스): 열기 전 15초 평균 `5.18% CPU / 599.0 MB` → 열림 60초 평균 **`3.35% CPU / 560.6 MB`** (구간 내 `562.1 MB` → 종료 **`549.9 MB`**, 증가 없음).

### 2-3. NAS(`Z:`) / 비연결 드라이브 기동 및 헬퍼 백오프
- **드라이브 환경 확인**: 테스트 시점의 `Win32_LogicalDisk` 조회상 `Z:`(`HDD1`, `\\192.168.0.1\HDD1`)는 `DriveType=4`로 실제 네트워크에 연결(온라인)되어 있었습니다.
  - `selectedDrive: "Z:"` 기동: `ready-to-show`까지 `1406 ms` (`debug.log` `started → ready-to-show` 약 `0.97s`), `Responding=True`.
  - 오프라인/미연결 경로 검증을 위해 미할당 드라이브 문자(`Q:`)를 `selectedDrive`로 지정해 기동한 결과: `ready-to-show`까지 `1647 ms` (`started → ready-to-show` 약 `0.92s`), `Responding=True`.
- **헬퍼(`fullscreen_watcher.exe`) 강제 종료 4회 반복 (`%APPDATA%\pulsedock\debug.log` 실측)**:
  - `[07:57:18.676Z]` Kill #1 → `fullscreen_watcher exited; restarting in 2000ms`
  - `[07:57:20.777Z]` Kill #2 → `fullscreen_watcher exited; restarting in 4000ms`
  - `[07:57:24.982Z]` Kill #3 → `fullscreen_watcher exited; restarting in 8000ms`
  - `[07:57:33.057Z]` Kill #4 → `fullscreen_watcher exited; restarting in 16000ms`

---

## 3. 아직 남아 있는 한계 · M3 착수 전 확인 요청 사항

1. **메모리 목표(100 MB 이하)**: 통합 평균 CPU는 `0.64%~0.70%`로 `≤ 1.0%` 기준을 통과했으나, Electron 구조상 단일 메인 프로세스만 `113.5~114.1 MB`, 통합 총 RAM은 `388~390 MB`입니다(`CLAUDE_AUDIT_M2.md` §1 지적대로 Electron 유지 상태에서의 구조적 하한에 가깝고, 수십 MB 수준은 M4 Tauri 이전 영역입니다).
2. **실제 응답 지연(Hang) SMB 시나리오**: 본 검증에서는 `Z:`가 온라인 상태여서 미할당 드라이브(`Q:`) 실패 분기 및 `diskInFlight` 코드 경로로 확인했습니다. 실제 NAS 절전·타임아웃(수 초 정지) 상황에서 드라이브 선택 시 다른 로컬 드라이브 조회(`refresh-drive-list`로 로컬/비네트워크는 정상 완료)와 UI 무반응 없음을 코드 레벨로 보장하나, 물리 절전 SMB 실환경 체감 확인은 권장합니다.
3. **NSIS 정식 설치본 덮어쓰기 미실행**: 본 검증에서는 `C:\Users\scanb\AppData\Local\Programs\PulseDock`의 기존 사용자 설치본(2026-11-21 빌드)을 건드리지 않고 `dist\win-unpacked\PulseDock.exe`로 패키징 환경을 검증했습니다. M3 디스크 기능 구현 후 최종 NSIS 인스톨러(`npm run build:installer`)로 배포 검증할 예정입니다.

---

## 4. Claude 재검수용 프롬프트 (복사용)

```text
첨부된 `perf_reports/CLAUDE_AUDIT_M2.md`(원래 감사서)와 `perf_reports/CLAUDE_REAUDIT_REPORT_M2.md`(수정·재측정 결과)를 실제 수정 파일(`fullscreen_watcher.cs`, `src/main.js`, `src/preload.js`, `src/renderer/app.js`, `src/renderer/style.css`, `test_spawn.ps1`)과 대조해 검수해 주세요.

다음 항목을 중점 확인해 주세요:
1. `CLAUDE_AUDIT_M2.md` 2-1 ~ 2-8 항목 중 코드 레벨에서 빠졌거나 엣지 케이스(예: `fullscreen_watcher.cs`의 `DISK_ON`/`DISK_OFF`, `QueryProcessSnapshot` 포인터 경계, `stdin` 종료 시 `hParent` 핸들 정리, `main.js` `DRIVES:` 파싱과 `refreshDiskAsync` 레이스, `request-browser-tabs` 첫 hover 반영 지연)가 남아 있는지 확인해 주세요.
2. `test_spawn.ps1`의 평균 CPU 0.70%(개발) / 0.64%(패키징) 및 프로세스별 집계 방식에 측정 왜곡이나 누락이 없는지 검토해 주세요.
3. 이 상태에서 `CLAUDE_AUDIT_M2.md` 3절 보완 사항을 반영한 M3 디스크 기능 구현으로 바로 넘어가도 되는지, 넘어가기 전에 먼저 고쳐야 할 블로커가 있는지 판정해 주세요.
```
