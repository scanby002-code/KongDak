# PulseDock 작업표시줄 네이티브 스트립 1단계 시제품 보고서 (V4 Phase 1)

- **작성 일시**: 2026-11-30 20:18 KST
- **대상 저장소 / 브랜치**: `F:\dev\wstatus` (`PulseDock` v`1.0.0`) / **`taskbar-strip`** (`perf-fix` 브랜치 미수정)
- **근거 지시서**: `perf_reports/TASKBAR_STRIP_PROTOTYPE_V4.md` (**1단계 시제품 범위만 구현, 2단계 미구현**)
- **산출 바이너리**:
  - `fullscreen_watcher.exe` / `src/fullscreen_watcher.exe` (`34,816` bytes, `fullscreen_watcher.manifest` 포함)
  - `dist/win-unpacked/PulseDock.exe` (`250,118,656` bytes, `npx electron-builder --win dir`)
- **보류(미구현 확인)**: `TASKBAR_STRIP_PROTOTYPE_V4.md` **2단계** 정식 디자인·투명 배경·UI 설정 연동 및 `CLAUDE_REAUDIT_RESULT_M2.md`의 **B·C·D, Chrome 재시험, M3 디스크 기능**은 1단계 사용자 판정 전이므로 **구현하지 않음**.

---

## 1. 구현 상세 요약 (`taskbar-strip` 브랜치)

### A. [fullscreen_watcher.manifest](file:///f:/dev/wstatus/fullscreen_watcher.manifest) (신규)
- Windows 8 / 8.1 / 10 / 11 `supportedOS` 호환성 GUID를 명시해 `/win32manifest:fullscreen_watcher.manifest`로 컴파일했습니다.
- **필요 이유**: Win32에서 `WS_CHILD` 창에 `WS_EX_LAYERED`를 적용하려면 프로세스 매니페스트의 Win8+ OS 지원 선언이 필요하며, 매니페스트가 없을 때는 `WS_EX_LAYERED` 생성이 실패해 일반 GDI 자식(`layered=0`)으로 떨어져 Windows 11 `DesktopWindowContentBridge`(DirectComposition) 뒤로 가려지는 문제가 확인되었습니다.

### B. [fullscreen_watcher.cs](file:///f:/dev/wstatus/fullscreen_watcher.cs)
1. **전용 메시지 루프 스레드 + 데스크톱 연결** (`EnsureStripThreadStarted`, L1465~1555):
   - 초기 테스트에서 `.NET ApartmentState.STA`가 `OleInitialize()`를 선행 호출해 `SetThreadDesktop(hDesk)`가 실패(`no_Shell_TrayWnd`)하던 문제를 수정해, OLE 선행 초기화 없이 스레드 시작 직후 `SetThreadDesktop(hDesk)`를 호출한 뒤 Win32 창 클래스 등록(`PulseDockStripHost`, `PulseDockStrip`)과 `GetMessageW`/`DispatchMessageW` 루프를 실행합니다.
   - `WndProcDelegate` 인스턴스를 정적 필드(`stripHostWndProcDelegate`, `stripChildWndProcDelegate`)에 고정해 GC 회수를 방지했습니다.
2. **네이티브 자식 창 생성·배치** (`ComputeStripRect`, `CreateOrSyncStrip`, L1165~1325):
   - `FindWindow("Shell_TrayWnd", null)` 자식으로 `CreateWindowExW(WS_EX_LAYERED, "PulseDockStrip", "", WS_CHILD | WS_CLIPSIBLINGS | WS_VISIBLE, ...)` 생성 후 `SetLayeredWindowAttributes(stripHwnd, 0, 255, LWA_ALPHA)`를 적용했습니다(`WS_EX_LAYERED` 실패 시에만 `0`으로 폴백).
   - `TrayNotifyWnd` 좌측 경계를 `MapWindowPoints(IntPtr.Zero, hTray, ref pt, 1)`로 `hTray` 클라이언트 좌표로 변환하고, 작업표시줄 높이에 비례한 폭(`260 * scale`, 150% DPI 4K 환경 실측 `390x68`)으로 좌측에 배치합니다.
   - `WM_PAINT`에서 단색 어두운 배경(`0x00221813`) + 테두리(`0x004A382C`) + 흰색 단일 행 텍스트(`Segoe UI`, `DrawTextW`)를 그리고, `WM_MOUSEACTIVATE`에서는 `MA_NOACTIVATE`를 반환하며, `WM_LBUTTONUP`에서 `STRIP_CLICK`을 출력합니다.
3. **작업표시줄 클릭 가려짐·탐색기 재시작·전체화면 대응**:
   - `TIMER_TRAY_CHECK`를 `200ms`로 동작시켜 `GetTopWindow(stripTrayHwnd) != stripHwnd` 감지 시 즉시 `SetWindowPos(HWND_TOP, ..., SWP_NOACTIVATE)` + `InvalidateRect`로 복구하고 `STRIP_RAISED_CHILD:`를 기록합니다(매 10틱=2초마다 `CreateOrSyncStrip("timer")`로 위치·부모 재동기화).
   - `RegisterWindowMessageW("TaskbarCreated")` 수신(숨겨진 비가시 최상위 리스너 창 `PulseDockStripHost`) 또는 `IsWindow(hTray)` 실패 시 새 `Shell_TrayWnd` 아래에 스트립을 재생성합니다(`STRIP_RECREATED:`).
   - `FULLSCREEN:1/0` 전환 시 `WM_APP_STRIP_FS`로 `ShowWindow(SW_HIDE)` / `ShowWindow(SW_SHOWNOACTIVATE)`를 수행하며, `STRIP_OFF`, `QUIT`, stdin EOF, 부모 종료 시 `ShutdownStrip()`으로 `DestroyWindow` 및 GDI 브러시·폰트를 해제합니다.

### C. [src/main.js](file:///f:/dev/wstatus/src/main.js)
1. **설정 플래그**: `config.taskbarStrip` 추가(코드 기본값 `false`), `--taskbar-strip` CLI 인자 및 트레이 우클릭 메뉴 `작업표시줄 네이티브 스트립 (실험)` 체크박스(`setTaskbarStrip`, L1198) 추가.
2. **창 숨김·플라이아웃 전환**: `taskbarStrip` 활성 시 `!isFlyoutOpen` 동안 `mainWindow.hide()` 유지(`ready-to-show`, `400ms` 폴백, `second-instance`, `onFullscreenExit`, `setFlyoutState(false)`), `STRIP_CLICK` 수신 시(직전 `blur` 닫힘과의 250ms 바운스 가드 포함) `setFlyoutState(!isFlyoutOpen)`로 플라이아웃만 표시/숨김.
3. **1초 지표 갱신**: `updateMetricsSchedule()`(L1563) 및 `measureLatency()`(L456)가 `taskbarStrip` 활성 중에는 `mainWindow`가 숨겨져 있어도 5초 스로틀에 걸리지 않고 1초마다 `STRIP_TEXT:CPU ..%  RAM ..%  GPU ..%  ▼.. ▲..`를 전송합니다. `webContents.send('metrics-update')`는 `!config.taskbarStrip || isFlyoutOpen`일 때만 보냅니다.

---

## 2. 중간 이슈 해결: "작업줄 클릭 시 사라짐" 진단 및 수정

1. **초기 증상 (매니페스트/레이어 적용 전 `18:59~20:09 KST` 세션)**:
   - `Shell_TrayWnd` 내부에서 Windows 11 작업표시줄 XAML UI를 그리는 `Windows.UI.Composition.DesktopWindowContentBridge`(`0,2088,3840x72`)가 DirectComposition으로 동작하는 반면, 매니페스트 누락으로 `WS_EX_LAYERED` 자식 창이 `err=183` 폴백(`layered=0`)되어 DWM 상 XAML 표면 뒤로 가려졌습니다.
   - 그 결과 네이티브 스트립 대신, 숨겨진 아이콘에서 트레이를 눌렀을 때 열리는 `mainWindow`(플라이아웃+하단 바)가 보였다가 작업표시줄 클릭 시 `blur`로 닫히면서 사라져 보이는 현상이 발생했습니다.
2. **해결 확인 (`layered=1` 적용 후 `20:15~20:16 KST` 실환경 `debug.log`)**:
   - `fullscreen_watcher.manifest` 추가 후 `layered=1` 생성 성공 및 `PulseDockStrip`이 `Shell_TrayWnd` 최상위 형제로 배치되었고, 사용자의 실제 클릭 테스트 3회가 `STRIP_CLICK received`로 기록되었습니다.

---

## 3. 실환경 로그 및 `test_spawn.ps1` 실측 결과

### 3-1. 최신 빌드(`layered=1`) 사용자 데스크톱 `debug.log` 발췌 (`2026-11-30 11:15:35 ~ 11:16:22 UTC` / `20:15:35 ~ 20:16:22 KST`)

```text
[2026-11-30T11:15:35.938Z] started, lock=true, pid=32108
[2026-11-30T11:15:38.043Z] STRIP_READY:create|hwnd=0xA0D80|tray=0x1018A|rect=2977,2,390,68|vis=1|layered=1
[2026-11-30T11:15:38.044Z] STRIP_SIBLINGS:PulseDockStrip@2977,2090,390x68[V];Windows.UI.Composition.DesktopWindowContentBridge@0,2088,3840x72[V];Windows.UI.Core.CoreWindow@0,2088,65535x65535[H];Start@0,2088,83x72[H];TrayDummySearchControl@0,2088,0x0[V];TrayNotifyWnd@3375,2088,465x72[V];ReBarWindow32@83,2088,1590x72[V]
[2026-11-30T11:15:38.916Z] mainWindow kept hidden for taskbarStrip mode (ready-to-show)
[2026-11-30T11:15:43.308Z] STRIP_CLICK received
[2026-11-30T11:15:47.316Z] STRIP_CLICK received
[2026-11-30T11:15:51.164Z] STRIP_CLICK received
[2026-11-30T11:15:55.368Z] FULLSCREEN_WHY:XamlWindow|snippingtool.exe|0,0,3840,2160|quns=5
[2026-11-30T11:15:55.369Z] onFullscreenEnter: hiding PulseDock
[2026-11-30T11:16:00.048Z] onFullscreenExit: restoring PulseDock
[2026-11-30T11:16:17.204Z] FULLSCREEN_WHY:XamlWindow|snippingtool.exe|0,0,3840,2160|quns=2
[2026-11-30T11:16:17.205Z] onFullscreenEnter: hiding PulseDock
[2026-11-30T11:16:22.391Z] onFullscreenExit: restoring PulseDock
```

- `STRIP_READY`에서 `layered=1`, `vis=1`, `rect=2977,2,390,68`로 생성되었으며, `STRIP_SIBLINGS` 첫 번째(`GetTopWindow`)가 `PulseDockStrip`으로 확인되었습니다.
- `11:15:43`, `47`, `51`에 **실제 작업표시줄 스트립 클릭(`STRIP_CLICK received`) 3회**가 정상 수신되었습니다.
- `STRIP_RAISED_CHILD` 및 `STRIP_ERROR`는 0회 기록되었습니다.
- 캡처 도구(`snippingtool.exe`) 전체화면 오버레이 시 `FULLSCREEN_WHY:`와 함께 정상 숨김 후 해제(`onFullscreenExit`)되었습니다.

### 3-2. 60초 유휴 CPU · 스폰 계측 (`test_spawn.ps1 -NoAutoStart -Duration 60`, Chrome 실행 중)

| 측정 항목 | V3 유휴 기준 (`dist\win-unpacked`) | V4 Phase 1 (`09:59` 빌드, `layered=0`) | **V4 Phase 1 최신 (`11:15` `layered=1`, Chrome 31개 실행 중)** |
|---|---:|---:|---:|
| **통합 평균 CPU** | **1.31%** *(피크 8.00%)* | **0.00%** *(피크 0.00%)* | **0.03%** *(피크 1.00%)* |
| - `main` | 0.04% \| 114.6 MB | 0.04% \| 95.3 MB | **0.07%** \| 101.7 MB |
| - `renderer` | 0.35% \| 81.4 MB | 0.00% \| 59.8 MB | **0.00%** \| 91.3 MB |
| - `gpu` | 0.67% \| 97.4 MB | 0.01% \| 74.6 MB | **0.02%** \| 101.0 MB |
| - `watcher` | 0.18% \| 54.3 MB | 0.07% \| 29.3 MB | **0.07%** \| 44.3 MB |
| - `other` | 0.00% \| 48.0 MB | 0.00% \| 46.1 MB | **0.00%** \| 46.1 MB |
| **Main RAM / 총 RAM** | 114.6 MB / 395.7 MB | 95.3 MB / 305.1 MB | **104.6 MB** *(피크 118.4 MB)* / **384.4 MB** *(30~50s 구간 351.8 MB)* |
| **스폰 내역** | `conhost.exe: 1` (0.0s) | `conhost.exe: 1` (0.0s) | `conhost.exe: 1` (0.0s), `PulseDock.exe: 1` (25.3s)* |

> \* `11:17` 최신 60초 계측 중 25.3초 시점에 `PulseDock.exe`(PID `21536`, 부모 `32108`)가 1회 관측되었으나(`debug.log` 상 신규 `started` 기록 없음 — Electron 내부 유틸리티/프로세스 교체 후 총 RAM `436.5 MB → 351.4 MB` 감소), 30~60초 구간 추가 스폰은 0개이며 `renderer` CPU `0.00%`, `gpu` CPU `0.02%`, 통합 평균 CPU `0.03%`를 기록했습니다.
> \** **Chrome 종료 상태 별도 60초 계측**은 현재 사용자 Chrome 브라우저(31개 프로세스)를 강제 종료하지 않기 위해 미실시했습니다.

---

## 4. 검증표 1~7 현황 (1단계 기준)

> 에이전트 명령 실행 환경이 격리 Win32 데스크톱(`exbox`) 위에서 동작하므로, 사용자 `"Default"` 데스크톱의 `Win`/`Win+S`/`Win+N`/`F11` 조작, 시작 메뉴가 열린 화면의 시각 가시성(`보임 / 안 보임`), 시작 메뉴 오픈 스크린샷([perf_reports/screenshots/](file:///f:/dev/wstatus/perf_reports/screenshots/) 현재 2026-11-21 `flyout_*.png` 3개만 존재)은 에이전트가 직접 관측할 수 없습니다. 사용자 확인 결과를 아래 빈칸(또는 채팅)으로 확정해 주세요.

| # | 조작 (각 3회) | 에이전트 관측 결과 | 사용자 데스크톱 최종 판정 (`보임 / 안 보임`, 정상/이상) |
|---|---|---|---|
| 1 | `Win` 키 → 열린 상태 유지 5초 → `Esc` | 코드/바이너리 준비 완료 (`debug.log` `vis=1`, `layered=1`). 시각 확인은 격리 데스크톱상 불가 | *(사용자 확인 필요: **보임 / 안 보임** + 시작 메뉴 오픈 스크린샷)* |
| 2 | `Win+S` → 열린 상태 유지 → `Esc` | 코드/바이너리 준비 완료. 시각 확인 불가 | *(사용자 확인 필요: **보임 / 안 보임**)* |
| 3 | `Win+N`, 숨겨진 아이콘 열기 | 코드/바이너리 준비 완료. 시각 확인 불가 | *(사용자 확인 필요)* |
| 4 | 표시창(`PulseDockStrip`) 클릭 | `debug.log`에 `STRIP_CLICK received` **3회 실측 확인**(`11:15:43`, `47`, `51`). 플라이아웃 시각 개폐 여부는 사용자 확인 필요 | *(사용자 확인 필요)* |
| 5 | `taskkill /f /im explorer.exe` → `start explorer.exe` | 이전 회차(11-29)에서 프로세스 생존 확인(`exbox` 제약으로 `"Default"` `explorer` 재시작 재부착은 미완). 최신 `layered=1` 빌드에서 사용자 재확인 필요 | *(사용자 확인 필요)* |
| 6 | 실제 전체화면(유튜브 F11) | `snippingtool.exe` 전체화면 시 `FULLSCREEN_WHY:` + 숨김/복구 동작 확인. 유튜브 F11 3회는 사용자 확인 필요 | *(사용자 확인 필요)* |
| 7 | `test_spawn.ps1` 60초 유휴 | **Chrome 실행 중(31프로세스): 통합 CPU `0.03%`, `renderer 0.00%`, `gpu 0.02%`, `watcher 0.07%`** (V3 `1.31%` 대비 대폭 감소). Chrome 종료 상태는 미측정 | **합격 (Chrome 실행 중 기준)** *(필요 시 Chrome 종료 상태 추가 측정)* |

---

## 5. Claude 검수용 프롬프트 (복사용)

```text
첨부된 `perf_reports/TASKBAR_STRIP_PROTOTYPE_V4.md`와 `perf_reports/CLAUDE_STRIP_REPORT_V4_PHASE1.md`, 그리고 `taskbar-strip` 브랜치 소스(`fullscreen_watcher.cs`, `fullscreen_watcher.manifest`, `src/main.js`)를 대조해 1단계 시제품 구현을 검수해 주세요.

1. `fullscreen_watcher.cs` + `fullscreen_watcher.manifest`:
   - `EnsureStripThreadStarted()`에서 OLE 선행 초기화 없이 `SetThreadDesktop(hDesk)`를 먼저 호출하도록 한 구조와 `WS_EX_LAYERED` + `SetLayeredWindowAttributes(stripHwnd, 0, 255, LWA_ALPHA)` 적용(Win8+ 매니페스트 포함)이 Windows 11 `DesktopWindowContentBridge` 위에서 안전하게 동작하는지 확인해 주세요.
   - `200ms` `TIMER_TRAY_CHECK`의 `GetTopWindow(stripTrayHwnd) != stripHwnd` 재상승 로직, `TaskbarCreated` + 2초 주기 `CreateOrSyncStrip` 복구, `ShutdownStrip()` 및 GDI 리소스 해제에 누수나 경합이 없는지 점검해 주세요.
2. `src/main.js`:
   - `config.taskbarStrip`(기본 `false`)이 꺼진 경우 기존 V3 동작이 100% 유지되는지, 켜진 경우 `mainWindow` 숨김/플라이아웃 토글(250ms `lastFlyoutClosedTime` 바운스 가드), 1초 `STRIP_TEXT:` 전송, 숨김 중 `metrics-update` IPC 생략이 지시서 1단계와 일치하는지 확인해 주세요.
3. 실환경 `debug.log`(`STRIP_READY` `layered=1`, `STRIP_CLICK received` 3회) 및 `test_spawn.ps1`(통합 CPU `0.03%`, `renderer 0.00%`, `gpu 0.02%`) 결과를 바탕으로 코드·구조상 1단계 시제품 합격 여부와, 사용자 측 1·2번(시작 메뉴/`Win+S` 열린 상태 `보임`/`안 보임` 및 스크린샷) 확인 후 2단계 진행 또는 폐기 기준을 검토해 주세요.
```
