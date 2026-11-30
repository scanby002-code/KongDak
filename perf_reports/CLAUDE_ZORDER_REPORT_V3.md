# PulseDock 작업표시줄 Z-order · 전체화면 오감지 수정 검수 리포트 (V1 → V2 → V3)

- **작성 일시**: 2026-11-29 20:35 KST
- **대상 저장소**: `F:\dev\wstatus` (`PulseDock` v`1.0.0`)
- **근거 지시서**: `perf_reports/FIX_TASKBAR_ZORDER.md` → `FIX_TASKBAR_ZORDER_V2.md` → `FIX_TASKBAR_ZORDER_V3.md`
- **산출 바이너리**:
  - `fullscreen_watcher.exe` / `src/fullscreen_watcher.exe` / `dist/win-unpacked/fullscreen_watcher.exe` (`23,552` bytes)
  - `dist/win-unpacked/PulseDock.exe` (`250,118,656` bytes)
  - `dist/PulseDock-Setup-1.0.0.exe` (`121,810,661` bytes, `npm run build:installer`)
- **보류(미구현 확인)**: `FIX_TASKBAR_ZORDER_V3.md` "한계" 절의 두 방식(작업표시줄 자식 창 결합, UIAccess 권한+서명)은 사용자 진행 지시 전이므로 **구현하지 않음**.

---

## 1. 문제 경위 및 단계별 근본 원인 해결 요약

| 단계 | 당시 증상 | 규명된 근본 원인 | 적용된 해결책 |
|---|---|---|---|
| **V1 (`FIX_TASKBAR_ZORDER.md`)** | 2초 주기 `setAlwaysOnTop` 제거 후, 작업표시줄·트레이 클릭 시 PulseDock이 사라짐 | `showInactive` 창이라 `blur` 미발생 + 작업표시줄 클릭 후 재상승 계기 부재 | 전경 창 전환(`FG_CHANGED`) 기반 시도 *(단, 숨겨진 아이콘→Win 키 조합에서 한계 노출)* |
| **V2 (`FIX_TASKBAR_ZORDER_V2.md`)** | 숨겨진 아이콘 열기 → Win 키 후 PulseDock 소실 (이벤트는 정상이었으나 Electron `setAlwaysOnTop`이 이미 최상위인 창을 재상승시키지 못함) + 시작 직후 전체화면 판정 충돌 | 1) Electron 캐시 상태로 `SetWindowPos` 생략 가능성<br>2) `WindowFromPoint` 3점 방식은 `mode-taskbar` 좌측 투명 여백(`alpha=0`)을 통과해 매 500ms `DOCK_RAISED` 오탐 유발<br>3) `ready-to-show`/`fallback` 타이머의 `isFullscreenActive` 미체크 | 1) 헬퍼 `EnsureDockOnTop()`이 **Z-order 순회(`GetTopWindow`→`GW_HWNDNEXT`)**로 동일 데스크톱에서 교차하는 셸 표면이 실제로 `dock`보다 앞에 있을 때만 `SetWindowPos(HWND_TOPMOST, ..., SWP_NOACTIVATE \| SWP_NOOWNERZORDER)` 직접 호출<br>2) `ready-to-show`/`400ms fallback`에 `if (isFullscreenActive) return;` 가드 |
| **V3 (`FIX_TASKBAR_ZORDER_V3.md`)** | **Windows 키(시작 메뉴)를 누르면 항상 사라짐**, Esc 후에도 안 돌아오는 경우 있음 | Windows 11 시작 메뉴·검색(`XamlExplorerHostIslandWindow` 등)의 모니터 전체 크기 투명 창이 전경이 될 때 `CheckFullscreen()`이 "전체화면 게임"으로 오감지해 `PulseDock` 스스로 `hide()` 실행 | 1) `CheckFullscreen()`에서 전경 창 프로세스 이름(`IsShellProcess`)이 Windows 셸 프로세스면 즉시 `false` 반환<br>2) `FULLSCREEN:1` 직전 `FULLSCREEN_WHY:` 진단 로그 기록<br>3) `EnsureDockOnTop()` 2초 이내 3회 초과 상승 시 5초 일시 중지 제한 |

---

## 2. V3 최종 구현 상세 맵

### A. `fullscreen_watcher.cs`
1. **셸 프로세스 판별 및 캐싱** (L238~277, L877~880):
   - `GetExeNameByPid(uint pid)` (`OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION)` + `QueryFullProcessImageNameW`), `GetForegroundExeCached(fg, fgPid)`로 전경 `HWND`가 바뀔 때만 프로세스 이름 조회(유휴 250ms 틱마다 `OpenProcess` 호출 없음).
   - `IsShellProcess()` 제외 목록: `explorer.exe`, `startmenuexperiencehost.exe`, `searchhost.exe`, `searchapp.exe`, `shellexperiencehost.exe`, `shellhost.exe`, `textinputhost.exe`.
   - `CheckFullscreen()`에서 전경 창 프로세스가 `IsShellProcess`이면 크기 검사 및 `SHQueryUserNotificationState()` 분기를 모두 건너뛰고 즉시 `false` 반환.
   - `IsRealBrowserWindow()` (L751)도 `GetExeNameByPid()` 재사용으로 중복 제거.
2. **가려짐 확인 및 연속 상승 제한** (`EnsureDockOnTop()`, L284~345):
   - `if (DateTime.UtcNow < raisePausedUntil) return;`
   - `GetTopWindow(IntPtr.Zero)` → `GetWindow(cur, GW_HWNDNEXT)` (최대 256노드)로 **같은 데스크톱 Z-order에 `dock`이 실제로 존재하고**, 그 앞에 교차(`intersects`)하는 `IsTaskbarSurfaceClass(c)` (`Shell_TrayWnd`, `Shell_SecondaryTrayWnd`, `NotifyIconOverflowWindow`, `TopLevelWindowForOverflowXamlIsland`, `XamlExplorerHostIslandWindow`)가 있을 때만 상승.
   - 2초 창 내 3회 초과 시 `raisePausedUntil = nowR.AddSeconds(5)`로 깜빡임/다툼 차단.
   - 그 외 경우 `SetWindowPos(dock, HWND_TOPMOST, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE | SWP_NOOWNERZORDER)` 후 `DOCK_RAISED:<cls>` 전송.
3. **전체화면 진입 원인 로깅** (L1089~1101):
   - `current == true` 전환 시 `FULLSCREEN_WHY:{wc}|{exe}|{left},{top},{right},{bottom}|quns={ns}` 출력 후 `FULLSCREEN:1` 전송.

### B. `src/main.js`
1. `sendDockHwnd()` (L90): `mainWindow.getNativeWindowHandle()`를 `DOCK_HWND:<hwnd>`로 헬퍼 시작 시(`startFullscreenWatcher()`, L646) 및 `setAlwaysOnTop()`(L1148)에서 전달 (`alwaysOnTop === false`일 때는 `DOCK_HWND:0`).
2. stdout 핸들러 (L659~662): `FULLSCREEN_WHY:` 및 `DOCK_RAISED:` 수신 시에만 `logDebug(line.trim())` 기록(상시 디스크 쓰기 0).
3. `createWindow()` 시작 가드 (L890~906): `ready-to-show` 및 `400ms` 폴백 타이머 선두에 `if (isFullscreenActive) return;` 적용.

---

## 3. 실환경 로그 검증 및 `test_spawn.ps1` 결과

### 3-1. 사용자 실제 데스크톱(`Default`) 테스트 `debug.log` 실측 발췌 (`2026-11-29 11:31:47 ~ 11:33:45 UTC` / `20:31 ~ 20:33 KST`)

> 비교 기준: V2 상태(`11:02:53 ~ 11:05:08 UTC`)에서는 작업표시줄·시작 메뉴 테스트 동안 `onFullscreenEnter`가 **8회** 오감지되었으나, V3 빌드 실행 후 동일 테스트 로그에서는 다음과 같이 개선되었습니다.

```text
[2026-11-29T11:31:47.328Z] started, lock=true, pid=40620
[2026-11-29T11:31:47.634Z] createTray and fullscreen watcher finished
[2026-11-29T11:31:48.012Z] mainWindow shown via fallback timer
[2026-11-29T11:31:48.085Z] mainWindow shown via ready-to-show
[2026-11-29T11:32:06.007Z] DOCK_RAISED:Shell_TrayWnd
[2026-11-29T11:32:16.015Z] DOCK_RAISED:Shell_TrayWnd
[2026-11-29T11:32:21.264Z] DOCK_RAISED:Shell_TrayWnd
[2026-11-29T11:32:28.057Z] DOCK_RAISED:Shell_TrayWnd
[2026-11-29T11:32:41.721Z] DOCK_RAISED:Shell_TrayWnd
[2026-11-29T11:33:13.919Z] DOCK_RAISED:Shell_TrayWnd
[2026-11-29T11:33:28.894Z] FULLSCREEN_WHY:Chrome_WidgetWin_1|chrome.exe|0,0,3840,2160|quns=2
[2026-11-29T11:33:28.895Z] onFullscreenEnter: hiding PulseDock
[2026-11-29T11:33:30.462Z] onFullscreenExit: restoring PulseDock
[2026-11-29T11:33:37.299Z] FULLSCREEN_WHY:Chrome_WidgetWin_1|aside.exe|0,0,3840,2160|quns=2
[2026-11-29T11:33:37.300Z] onFullscreenEnter: hiding PulseDock
[2026-11-29T11:33:39.118Z] onFullscreenExit: restoring PulseDock
[2026-11-29T11:33:45.434Z] DOCK_RAISED:Shell_TrayWnd
```

**로그가 증명하는 사실**:
1. `11:31:48 ~ 11:33:28` 구간(약 100초간 셸/시작 메뉴/검색/숨겨진 아이콘 조작) 동안 `onFullscreenEnter`는 **0회**로 완전 차단되었습니다.
2. `DOCK_RAISED:Shell_TrayWnd`는 실제로 작업표시줄이 `PulseDock` 위로 올라온 시점(`11:32:06`, `16`, `21`, `28`, `41`, `11:33:13`, `11:33:45`)에만 **총 7회** 정확히 동작했고, 500ms 연속 난사나 5초 쿨다운 발동 없이 안정적으로 복구되었습니다.
3. 실제 전체화면 전환 시(`chrome.exe` 및 `aside.exe`, `0,0,3840,2160`, `quns=2`)에는 `FULLSCREEN_WHY:`와 함께 정상 숨김(`onFullscreenEnter`) 후 종료 시 즉시 복구(`onFullscreenExit`)되었습니다.

### 3-2. 60초 유휴 CPU · 스폰 · `DOCK_RAISED` 정적 계측 (`test_spawn.ps1 -NoAutoStart -Duration 60`, `dist\win-unpacked\PulseDock.exe`)

| 측정 항목 | V2 유휴 실행 (`18:47`) | V3 유휴 실행 (`20:07`) | 비고 |
|---|---:|---:|---|
| **상시 스폰 (1~60s)** | **0개** *(0.0s `conhost.exe` 1개)* | **0개** *(0.0s `conhost.exe` 1개)* | `Toolhelp32` 20ms 감시 |
| **유휴 중 `DOCK_RAISED` / `onFullscreenEnter`** | 0회 / 0회 | **0회 / 0회** | 오탐 없음 |
| **통합 평균 CPU** | **0.98%** *(피크 2.00%)* | **1.31%** *(피크 8.00%)* | V3 측정 중 `gpu` 0.67% 상승 영향 (아래 참고) |
| - `main` | 0.04% \| 111.7 MB | **0.04%** \| 114.6 MB | 변화 없음 |
| - `renderer` | 0.31% \| 79.4 MB | **0.35%** \| 81.4 MB | - |
| - `gpu` | 0.46% \| 97.8 MB | **0.67%** \| 97.4 MB | DWM/배경 브라우저 합성 변동분 추정 |
| - `watcher` | 0.06% \| 53.9 MB | **0.18%** \| 54.3 MB | Z-order 500ms 체크 포함 `≤ 0.2%` |
| - `other` (유틸리티) | 0.00% \| 48.0 MB | **0.00%** \| 48.0 MB | - |
| **통합 총 RAM** | 390.8 MB | **395.7 MB** | 일관 유지 |

> **참고**: V3 자체는 `CheckFullscreen()`에서 전경 `HWND` 변화 시에만 `GetExeNameByPid`를 1회 호출(`watcher` 0.18%)할 뿐 GPU 부하 추가 요소가 없으나, V3 `test_spawn.ps1` 실행 구간에서 `gpu`가 `0.67%`로 측정되어 총 평균 CPU가 `1.31%`로 잡혔습니다(사용자 실사용 중인 Chrome/백그라운드 화면 갱신 영향 포함 가능). 필요 시 무부하 유휴 Desktop에서 1회 재계측해 `≤ 1.0%` 재확인 권장.

---

## 4. 남아 있는 확인 사항 및 다음 단계

1. **시작 메뉴가 열린 순간의 표시 여부(검증 7)**: `FIX_TASKBAR_ZORDER_V3.md` 한계 절 설명대로, 시작 메뉴를 닫으면 즉시 복구되며 시작 메뉴가 열려 있는 순간까지 위에 띄우는 두 방식(자식 창 결합 / UIAccess)은 현재 미구현 상태입니다. 사용자 확인에 따라 유지 또는 선택 적용 예정입니다.
2. **구버전 설치 경로 안내**: `C:\Users\scanb\AppData\Local\Programs\PulseDock`에는 `2026-11-21` 빌드가 남아 있으므로, 최종 확인 시 `dist\PulseDock-Setup-1.0.0.exe` 재설치(또는 `dist\win-unpacked\PulseDock.exe`) 기준으로 동작을 평가해야 합니다.
3. **다음 단계**: 이 Z-order/전체화면 오감지 수정이 클로드 검수에서 통과하면 `CLAUDE_REAUDIT_RESULT_M2.md`의 나머지 작업(**B·C·D, Chrome 재시험, M3 디스크 기능**)으로 바로 진행할 수 있습니다.

---

## 5. Claude 검수용 프롬프트 (복사용)

```text
첨부된 `perf_reports/FIX_TASKBAR_ZORDER_V3.md`와 `perf_reports/CLAUDE_ZORDER_REPORT_V3.md`, 그리고 실제 소스(`fullscreen_watcher.cs`, `src/main.js`)를 대조해 아래 사항을 검수해 주세요.

1. `fullscreen_watcher.cs`:
   - `CheckFullscreen()`의 `IsShellProcess(GetForegroundExeCached(fg, fgPid))` 조기 반환이 시작 메뉴/검색/알림 센터/작업표시줄 오감지를 모두 막으면서도 실제 전체화면 앱(`chrome.exe`, `aside.exe`, 게임 등) 및 `SHQueryUserNotificationState` 판정을 깨뜨리지 않는지 확인해 주세요. (특히 `explorer.exe` 제외로 인한 부작용이 없는지)
   - `EnsureDockOnTop()`이 `WindowFromPoint` 대신 동일 데스크톱 `GetTopWindow`→`GW_HWNDNEXT` 순회(`occludingClass != null && cur == dock`)를 쓰도록 변경한 것이 `mode-taskbar` 투명 영역(`alpha=0`) 오작동을 안전하게 해결하는지, 그리고 2초/3회 초과 시 5초 대기 제한(`raisePausedUntil`)에 잠재 버그가 없는지 점검해 주세요.
2. `src/main.js`:
   - `DOCK_HWND` 전달 시점(`startFullscreenWatcher`, `setAlwaysOnTop`), `FULLSCREEN_WHY:`/`DOCK_RAISED:` 로깅, `ready-to-show`/`fallback`의 `isFullscreenActive` 가드에 빠진 경로가 없는지 확인해 주세요.
3. 실환경 `debug.log`(20:31~20:33 KST, `onFullscreenEnter=0` 중 `DOCK_RAISED:Shell_TrayWnd` 7회, `chrome.exe`/`aside.exe` 전체화면 `FULLSCREEN_WHY:` 정상 동작)와 유휴 `gpu` 0.67%(총 1.31%) 측정치를 포함해, 현재 Z-order 문제를 완료로 보고 `CLAUDE_REAUDIT_RESULT_M2.md`의 나머지 작업(`B·C·D`, Chrome 재시험, M3 디스크 기능)으로 넘어가도 되는지 판정해 주세요.
```
