# 작업 지시 V4: 시작 메뉴·검색을 열어도 PulseDock을 작업표시줄에 계속 보이게 하기 (1단계: 가능성 시제품)

## 현재 상태 판정 (V3 검수 결과)
- V3로 **PulseDock이 스스로 숨는 문제는 해결되었다.** 20:31~20:33 KST 기록에서 시작 메뉴·검색 조작 중 `onFullscreenEnter` 0회. 실제 전체화면(`chrome.exe`, `aside.exe`)은 `FULLSCREEN_WHY`와 함께 정상으로 숨고 돌아온다. `explorer.exe` 제외로 인한 부작용은 없다(탐색기 창이 진짜 전체화면이 되는 경우는 F11뿐이며 이때 숨지 않는 것은 허용한다).
- `EnsureDockOnTop()`의 Z-order 순회와 2초/3회 제한에 버그는 없다. 작업표시줄에 가려진 경우 7회 모두 정상 복구.
- **남은 증상 (사용자 실측 20:36):** Windows 키(시작 메뉴), Win+S(검색)를 **열어 둔 동안** PulseDock이 작업표시줄에서 보이지 않는다. Win+N(알림 센터)은 괜찮다. 닫으면 돌아온다.

## 원인 — 명령으로는 해결할 수 없다
- Windows 8부터 시작 메뉴·검색 같은 셸 화면은 일반 창보다 높은 별도의 층(window band)에 있다. 시작 메뉴가 열리면 작업표시줄도 그 층과 함께 그려진다.
- 일반 프로그램의 "항상 위"(`WS_EX_TOPMOST`, `SetWindowPos(HWND_TOPMOST)`)는 이 층을 넘지 못한다. 작업 관리자의 "항상 위"도 이 때문에 별도 방식을 쓴다(Raymond Chen, *The Old New Thing*, 2023-05-02). 그 방식(`SetWindowBand`)은 일반 앱에 공개되어 있지 않다.
- 따라서 **`setAlwaysOnTop`/`SetWindowPos`를 더 자주 부르거나 순서를 바꾸는 방식은 시도하지 않는다.** 효과가 없고 깜빡임만 늘어난다.

## 해결 방법 — 작업표시줄 안에 끼워 넣는 작은 표시창
작업표시줄 창(`Shell_TrayWnd`) 자체는 시작 메뉴가 열려도 보인다. 그 **안쪽 자식 창**으로 들어간 표시창도 작업표시줄과 함께 보인다. TrafficMonitor의 "작업표시줄 창" 모드가 이 방식이다.

Electron 창을 통째로 끼워 넣지 않는다. 다음 위험 때문이다.
- 다른 프로세스 창의 자식이 되면 두 프로세스의 입력 처리가 묶인다. PulseDock(Electron)이 멈추면 작업표시줄도 멈출 수 있다.
- 탐색기가 재시작되면 부모가 사라지면서 자식인 Electron 창도 강제로 파괴된다.
- Electron의 `setBounds`는 화면 좌표를 쓰는데, 자식 창이 되면 좌표 기준이 바뀌어 위치가 어긋난다. 상세 창은 작업표시줄보다 커서 잘린다.

**대신 C# 헬퍼(`fullscreen_watcher.exe`)가 아주 작은 네이티브 표시창을 만들어 작업표시줄 안에 넣는다.** Electron은 상세 창(플라이아웃)만 담당한다.

## 1단계 — 가능성 확인용 시제품 (이번 작업 범위)
목표는 "이 PC의 Windows 11에서 시작 메뉴·검색이 열려 있는 동안에도 보이는가"를 확인하는 것 하나다. 디자인은 신경 쓰지 않는다.

1. `git checkout -b taskbar-strip`에서 작업한다. `perf-fix` 브랜치는 건드리지 않는다.
2. 설정에 실험 옵션 `taskbarStrip`(기본 `false`)을 추가한다. `false`이면 지금과 완전히 같게 동작한다.
3. `taskbarStrip: true`이면 main.js가 헬퍼에 `STRIP_ON`을 보낸다. 그리고 기존 Electron 바(pill)는 숨긴다(`mainWindow.hide()`, 상세 창을 열 때만 보임).
4. 헬퍼: 별도 STA 스레드에서 메시지 루프를 돌리고 표시창을 만든다.
   - `FindWindow("Shell_TrayWnd", null)`의 자식으로 생성한다: `CreateWindowEx(0, "PulseDockStrip", "", WS_CHILD | WS_VISIBLE | WS_CLIPSIBLINGS, x, y, w, h, hTray, ...)`.
   - 위치: `TrayNotifyWnd` 왼쪽 끝에서 폭(우선 260px)만큼 왼쪽. 좌표는 `MapWindowPoints(HWND_DESKTOP, hTray, ...)`로 작업표시줄 기준으로 바꾼다. 높이는 작업표시줄 높이에 맞춘다.
   - 그리기: `WM_PAINT`에서 단색 배경(작업표시줄과 비슷한 어두운 색) + 흰 글자 한 줄. 1단계에서는 투명 배경을 시도하지 않는다.
   - 글자: main.js가 측정할 때마다(1초) `STRIP_TEXT:CPU 12%  RAM 41%  GPU 3%  ▼1.2M ▲0.3M`를 보내면 저장하고 `InvalidateRect`만 한다.
   - 클릭: `WM_LBUTTONUP`에서 `STRIP_CLICK`을 stdout으로 출력한다. main.js는 이를 받으면 상세 창을 연다/닫는다(기존 `toggleFlyout`).
   - **탐색기 재시작 대응:** `RegisterWindowMessage("TaskbarCreated")`를 받으면, 또는 2초마다 `IsWindow(hTray)`가 거짓이면 표시창을 새 `Shell_TrayWnd` 아래에 다시 만든다. 1단계에서도 반드시 넣는다. 빠지면 탐색기를 재시작할 때 표시창이 영구히 사라진다.
   - 전체화면 판정(`FULLSCREEN:1`) 중에는 `ShowWindow(SW_HIDE)`, 해제되면 `SW_SHOWNOACTIVATE`.
   - `STRIP_OFF`, stdin 종료(부모 종료) 시 `DestroyWindow` 후 종료한다. 작업표시줄에 빈 창이 남으면 안 된다.
5. 표시창이 작업표시줄의 앱 아이콘 영역을 덮지 않도록 폭을 고정하고, 작업표시줄 아이콘이 많아 겹치면 그대로 둔다(1단계는 확인용).

## 1단계 검증 (각 3회, 결과를 그대로 보고)
| # | 조작 | 확인할 것 |
|---|---|---|
| 1 | Windows 키 → 열린 상태 유지 5초 → Esc | **열려 있는 동안** 표시창이 보이는가 |
| 2 | Win+S → 열린 상태 유지 → Esc | 열려 있는 동안 보이는가 |
| 3 | Win+N, 숨겨진 아이콘 열기 | 보이는가 |
| 4 | 표시창 클릭 | 상세 창이 열리고 닫히는가 |
| 5 | `taskkill /f /im explorer.exe` → `start explorer.exe` | 5초 안에 표시창이 다시 나타나는가, PulseDock이 죽지 않는가 |
| 6 | 실제 전체화면(유튜브 F11) | 숨었다가 돌아오는가 |
| 7 | `test_spawn.ps1` 60초 유휴 | 스폰 0개, CPU가 현재(약 1%)보다 늘지 않는가. Electron 바를 숨겼으므로 오히려 줄어드는지 renderer/gpu 값을 따로 적는다 |

보고서에는 1·2번을 **보임 / 안 보임**으로 분명히 적고, 가능하면 시작 메뉴가 열린 상태의 스크린샷을 `perf_reports/screenshots/`에 넣는다.

## 1단계 결과에 따른 다음 단계 (사용자가 결정)
- **1·2번이 "보임"이면:** 2단계로 표시창을 정식 기능으로 만든다(기존 바와 같은 항목·색·글꼴, DPI 100/125/150%, 투명 배경 검토, 설정에서 기존 방식과 선택). 이 경우 작업표시줄 표시를 네이티브 창이 맡으므로 Electron 렌더러가 상시 그릴 필요가 없어 CPU·메모리도 줄어든다.
- **"안 보임"이면:** 이 PC의 Windows 버전에서는 일반 앱으로 불가능하다는 뜻이다. 브랜치를 버리고 현재 방식(닫으면 0.5초 안에 복귀)을 유지한다. UIAccess(서명 인증서 필요) 방식은 사용자가 따로 요청할 때만 검토한다.
- **어느 경우든 2단계는 사용자가 "진행"이라고 할 때 시작한다.**

## 이번에 같이 확인된 사항
- V3 측정에서 CPU가 1.31%로 기준(1%)을 넘었다. 보고서 추정대로 Chrome 사용 중 GPU 프로세스 변동일 수 있으나 증명되지 않았다. 7번 측정을 Chrome을 닫은 상태와 연 상태로 각각 한 번씩 해서 구분한다.
- `CLAUDE_REAUDIT_RESULT_M2.md`의 B·C·D, Chrome 재시험, M3 디스크 기능은 이 1단계 결과가 나온 뒤로 미룬다. 작업표시줄 표시 방식이 바뀌면 M3의 작업표시줄 디스크 표시 설계도 바뀌기 때문이다.
