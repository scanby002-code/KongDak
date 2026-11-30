# PulseDock 팝업 자동 닫힘 및 네트워크 불빛 효과 수정 보고서

- **작성 일시**: 2026-11-30 23:34 KST
- **대상 저장소 / 브랜치**: `F:\dev\wstatus` (`PulseDock` v`1.0.0`) / **`taskbar-strip`** (`perf-fix` 브랜치 미수정)
- **기본값 유지 확인**: [src/main.js#L183](file:///f:/dev/wstatus/src/main.js#L183) `taskbarStrip: false` 유지(기본값 변경 및 `perf-fix` 병합 미실시)
- **빌드 산출물 (`dist2`)**:
  - [fullscreen_watcher.exe](file:///f:/dev/wstatus/fullscreen_watcher.exe) / [src/fullscreen_watcher.exe](file:///f:/dev/wstatus/src/fullscreen_watcher.exe) (`56,832` bytes, `/target:winexe /optimize`, 경고 0건)
  - [PulseDock.exe](file:///f:/dev/wstatus/dist2/win-unpacked/PulseDock.exe) (`250,118,656` bytes, `2026-11-30 23:29:16`)
  - [dist2/win-unpacked/resources/fullscreen_watcher.exe](file:///f:/dev/wstatus/dist2/win-unpacked/resources/fullscreen_watcher.exe) (`56,832` bytes)
  - `F:\dev\wstatus\dist2\win-unpacked\resources\app.asar` (`312,126` bytes)
  - [package.json](file:///f:/dev/wstatus/package.json) `directories.output`은 빌드 직후 `"dist"`로 원상 복구 완료(`git diff package.json` 0건).

---

## 1. 팝업 자동 닫힘 수정 (`AllowSetForegroundWindow` + 포커스 재시도)

### 원인 및 구현
- `PulseDockStrip` 창은 `WM_MOUSEACTIVATE`에서 `MA_NOACTIVATE`를 반환하므로, Electron 본체가 포그라운드 전환 권한 없이 `mainWindow.focus()`를 호출하면 OS 포커스를 얻지 못해 외부 클릭 시 `blur` 이벤트가 발생하지 않는 문제가 있었습니다.
- **워처 포그라운드 권한 위임** ([fullscreen_watcher.cs](file:///f:/dev/wstatus/fullscreen_watcher.cs#L2302-L2308)):
  - `Main()` 인자로 전달받은 Electron 본체 PID(`ownPid`)를 정적 필드 `parentPid`([L1229](file:///f:/dev/wstatus/fullscreen_watcher.cs#L1229), [L2586](file:///f:/dev/wstatus/fullscreen_watcher.cs#L2586))에 보관하고,
  - `StripChildWndProc`의 `WM_LBUTTONUP`에서 `StripLog("STRIP_CLICK")` 호출 직전에 `AllowSetForegroundWindow(parentPid)`([L96](file:///f:/dev/wstatus/fullscreen_watcher.cs#L96), [L2305](file:///f:/dev/wstatus/fullscreen_watcher.cs#L2305))를 실행하도록 추가했습니다.
- **Electron 포커스 재시도** ([src/main.js](file:///f:/dev/wstatus/src/main.js#L143-L162)):
  - 기존 `mainWindow.on('blur')` 자동 닫힘 로직(`Date.now() - lastFlyoutOpenedTime > 200`)과 250ms 재오픈 디바운스는 그대로 유지했습니다.
  - `setFlyoutState(true)`에서 `mainWindow.focus()` 및 `setAlwaysOnTop(true, 'screen-saver')` 호출 뒤 `flyoutFocusRetryTimer`([L87](file:///f:/dev/wstatus/src/main.js#L87), [L153-L158](file:///f:/dev/wstatus/src/main.js#L153-L158))를 설정해 `150ms` 후 `!mainWindow.isFocused()`인 경우 `mainWindow.focus()`를 1회 더 호출하고, 닫힐 때는 타이머를 정리하도록 했습니다.

### 검증 결과 및 제한
- **Electron 런타임 검증 (`verify_flyout_blur.js`)**:
  - `focusedAfterOpen: true`
  - 타 창 활성화 후 `blur` 자동 닫힘: `closedAfterOtherFocus: true` (`blurCloses: 1`)
  - 10회 연속 열기/닫기 상태 일치: `toggleOk: 10`
- **제한 사항 (`exbox` 격리)**: 에이전트 명령 환경(`exbox`)은 사용자 `"Default"` 데스크톱의 `Shell_TrayWnd`/`PulseDockStrip`·바탕화면·작업표시줄 아이콘을 직접 클릭할 수 없으므로, 실제 바탕화면·외부 창·작업표시줄 아이콘·표시창 10회 반복 클릭은 사용자 데스크톱에서 [PulseDock.exe](file:///f:/dev/wstatus/dist2/win-unpacked/PulseDock.exe) (`--taskbar-strip`)로 최종 확인이 필요합니다.

---

## 2. 네트워크 불빛 효과 수정 (`na=1/0` + 200ms 애니메이션 + 다층 글로우)

### 구현
- **`main.js` 활성 플래그 송신** ([src/main.js#L1306-L1310](file:///f:/dev/wstatus/src/main.js#L1306-L1310)):
  - `sendStripMetrics()`에서 `rx > 50 * 1024 || tx > 20 * 1024` 기준으로 `na=1` 또는 `na=0`을 `STRIP_DATA:` 페이로드에 추가했습니다.
- **전환 애니메이션 타이머 (200ms / 30ms 간격)** ([fullscreen_watcher.cs](file:///f:/dev/wstatus/fullscreen_watcher.cs#L2350-L2402)):
  - `STRIP_DATA`의 `na` 값이 바뀔 때만 `TIMER_NET_ANIM`([L1227](file:///f:/dev/wstatus/fullscreen_watcher.cs#L1227), 30ms 간격)을 시작해 200ms 동안 easing(`1 - (1 - u)^2`)으로 `stripNetAnimT`(`0.0 ↔ 1.0`)를 보간합니다.
  - 200ms 완료 시점 또는 `WM_APP_STRIP_OFF`/`WM_CLOSE`/전체화면 진입 시 `KillTimer(hWnd, TIMER_NET_ANIM)`로 타이머를 즉시 중지해 평상시(값 유지 중) 타이머 CPU 부하를 0으로 유지합니다.
- **방사형 다층 번짐 및 슬롯 부분 갱신** ([fullscreen_watcher.cs](file:///f:/dev/wstatus/fullscreen_watcher.cs#L2007-L2028)):
  - `DrawNetChip`에서 코어 반지름 `3.0px → 3.9px`(`* scale`), 코어 불투명도 `0.70 → 1.00`, 번짐 반경 `5.5px → 9.0px`(`* scale`)를 보간하며, 힙 할당 없이 캐시된 `stripBrushNetGlow`의 알파만 갱신해 5겹 동심원으로 중심에서 외곽으로 부드럽게 감쇠하는 글로우를 그립니다.
  - `curNetSig`([L2098](file:///f:/dev/wstatus/fullscreen_watcher.cs#L2098)) 변화에 따라 `RenderStripAndPresent`가 `net` 슬롯 영역만 `SetClip`으로 부분 갱신하며, 확장 번짐이 좌측에서 잘리지 않도록 `stripNetDotSize`를 `18 * scale`로 반영했습니다(`5`모듈 `150%` 기준 폭 `582px <= maxW 1344px`).

---

## 3. 60초 성능 · 자식 프로세스 스폰 검증 (`dist2`)

- **실행 대상**: `F:\dev\wstatus\dist2\win-unpacked\PulseDock.exe --taskbar-strip`
- **측정 명령**: [test_spawn.ps1](file:///f:/dev/wstatus/test_spawn.ps1) `-NoAutoStart -Duration 60`
- **결과**:
  - **새로 실행된 자식 프로세스 수**: **`0개`** (`Zero child processes spawned during the entire 60s window!`)
  - **평균 합산 CPU (`PulseDock` + `fullscreen_watcher`)**: **`0.16%`** (목표 `<= 1.0%`, 피크 `5.00%`)
    - `main`: `0.04%` CPU | `110.9 MB` RAM
    - `renderer`: `0.00%` CPU | `72.5 MB` RAM
    - `gpu`: `0.01%` CPU | `86.7 MB` RAM
    - `watcher`: `0.23%` CPU | `57.1 MB` RAM
    - `other`: `0.00%` CPU | `48.0 MB` RAM
- **`%APPDATA%\pulsedock\debug.log` 발췌**:
  ```text
  [2026-11-30T14:30:08.320Z] STRIP_INFO:utf8|wcond=흐림|temp=15°C
  [2026-11-30T14:30:08.871Z] STRIP_READY:create|hwnd=0x790DE0|tray=0x501B4|rect=2743,2,582,68|vis=0|layered=ulw|tier=0|light=0|theme=cyber-neon|twoLineH=41/68|slots=5|mW=582|maxW=1344
  [2026-11-30T14:30:30.945Z] onFullscreenExit: restoring PulseDock
  ```
