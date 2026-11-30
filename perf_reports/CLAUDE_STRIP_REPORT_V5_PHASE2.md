# PulseDock V5 2단계 (네이티브 작업표시줄 표시창 정식 기능화) 구현 및 검증 보고서

- **작성 일시**: 2026-11-30 21:05 KST
- **대상 저장소 / 브랜치**: `F:\dev\wstatus` (`PulseDock` v`1.0.0`) / **`taskbar-strip`** (`perf-fix` 브랜치 미수정)
- **근거 지시서**: `perf_reports/PHASE2_STRIP_V5.md` (`A → B → C` 순서 구현)
- **기본값 유지 확인**: `src/main.js` L172 `taskbarStrip: false` 유지(사용자 확인 전까지 기본값 변경 및 `perf-fix` 병합 미실시)
- **산출 바이너리**:
  - `fullscreen_watcher.exe` / `src/fullscreen_watcher.exe` (`41,984` bytes, `fullscreen_watcher.manifest` 포함)
  - `dist/win-unpacked/PulseDock.exe` (`250,118,656` bytes, `npx electron-builder --win dir`)

---

## A. 안전 수정 (선행 완료)

### A-1. 창 프로시저 내 콘솔/파일 출력 제거
- [fullscreen_watcher.cs](file:///f:/dev/wstatus/fullscreen_watcher.cs):
  - `StripChildWndProc`, `StripHostWndProc`, `CreateOrSyncStrip`, `ComputeStripRect`, `DestroyStripWindowOnly`, `EnsureStripThreadStarted`, `ShutdownStrip`, `RefreshStripTheme`, `DrawStripSegments` 내 모든 `Console.*` 직접 호출 제거.
  - `StripLog(string line)` + `ConcurrentQueue<string>`(최대 200줄 초과 시 오래된 항목 drop) + `AutoResetEvent` 백그라운드 소비자 스레드(`EnsureStripLogThreadStarted`, L1212~1239)로 분리해 `STRIP_CLICK` 및 진단 출력이 UI/셸 메시지 루프를 블로킹하지 않도록 변경.
- **검증 (`grep` 결과)**:
  - `L1245~L1980` 스트립 관련 전체 함수 범위에서 `Console.` 매치는 `Main()` 시작부 인코딩 설정(`L1958~1959`) 외 **0건** 확인(`Console.WriteLine`/`Flush`는 `EnsureStripLogThreadStarted()` 내부 `L1228~1229` 백그라운드 스레드에만 존재).

### A-2. 오류 로그 반복 방지 및 복구 로깅
- `LogStripError(string errLine)` / `ClearStripError()` (L1249~1271): 동일 오류(`STRIP_ERROR:no_Shell_TrayWnd` 등)는 최초 1회 출력 후 30초 간격으로 스로틀링하며, 정상 복귀 시 `STRIP_RECOVERED` 1회 출력.

### A-3. 표시창 응답 감시 (5초 Watchdog)
- `Main()` 250ms 루프 내 5초마다(`tickCounter % 20 == 0`) `SendMessageTimeoutW(watchTarget, WM_NULL, ..., SMTO_ABORTIFHUNG, 500, ...)` 호출.
- 응답 없음 판정 시 `stripEnabled = false` 전환, `ShowWindowAsync(hChild, SW_HIDE)` + `PostMessageW(hHost, WM_APP_STRIP_OFF, ...)` 정리, `StripLog("STRIP_ERROR:hung")` 기록 후 사용자가 다시 켤 때까지 재생성 중단.
- **검증 (`STRIP_TEST_FREEZE:7000` 프로토콜 시험)**: `dist\win-unpacked\resources\fullscreen_watcher.exe` 실동작에서 `STRIP_ERROR:hung` 출력 및 메인 루프 정상 동작 확인.

---

## B. 기능 완성

### B-1. 글자 폭 측정(`GetTextExtentPoint32W`) · 고정 폭 · 단계 축소 · `ReBarWindow32` 경계
- `BuildWorstCaseTemplate(int tier)` + `MeasureTextWidth()`(`GetDC` + `SelectObject(stripFont)` + `GetTextExtentPoint32W` + `ReleaseDC`)로 최악 길이 템플릿(`CPU 100%  RAM 100%  GPU 100%  ▼999M ▲999M  -99°C`) 폭을 고정 계산.
- 폭 재계산은 DPI/작업표시줄 크기/폰트/활성 모듈 마스크 변경 시에만 수행해 값 변동에 따른 흔들림 방지.
- 상한: `trayW * 0.35`, 하한: `180 * scale`, `ReBarWindow32` 우측 경계(`MapWindowPoints`) 확인 시 침범 방지.
- 상한 초과 시 단계 축소: `tier 0`(전체) → `tier 1`(날씨 우선 생략) → `tier 2`(간격 축소) → `tier 3`(약어 `C/R/G`) → `tier 4`(업로드 생략).
- **실측 확인**: 4K 150% DPI 환경에서 5모듈 전체 `rect=2774,2,593,68` (`593px`, `tier=0`, `TrayNotifyWnd` `3375` 좌측 `3367` 정렬), 1모듈 축소 시 `3097,2090,3367,2158` (`270px` = `180*1.5`), 복원 시 `593px`로 즉시 재조정.

### B-2. 기존 모듈 토글(`CPU`/`GPU`/`RAM`/`NET`/`날씨`) 연동
- [src/main.js](file:///f:/dev/wstatus/src/main.js) `sendStripMetrics()`가 `config.modules` 활성 상태 및 날씨 온도(`cachedWeather.temp`)를 `STRIP_DATA:cpu=...|gpu=...|ram=...|rx=...|tx=...|temp=...|m=...`로 전달(모듈 토글 즉시 반영).

### B-3. 상세 창(`mainWindow`) 겹침 제거 및 표시창 우측 정렬
- [src/renderer/style.css](file:///f:/dev/wstatus/src/renderer/style.css): `body.strip-mode .pill-bar { display: none !important; }`, `.flyout-drawer { margin-bottom: 0 !important; }`.
- [src/renderer/app.js](file:///f:/dev/wstatus/src/renderer/app.js): `fitFlyoutHeight()`에서 `body.strip-mode`일 때 기존 바 높이(`40px`)와 하단 여백(`10px`) 제외.
- [src/main.js](file:///f:/dev/wstatus/src/main.js): `STRIP_BOUNDS` 수신 후 `getTargetBounds(true)`가 상세 창 우측 끝을 표시창 우측 끝(`stripScreenBounds.right / scale`)에 맞추고 하단을 작업표시줄 8px 위에 배치.

### B-4. 테마 연동 색상 · 테두리 제거 · 고부하 강조
- `Microsoft.Win32.Registry`로 `SystemUsesLightTheme` 직접 조회(자식 프로세스 0) + `WM_SETTINGCHANGE`(`ImmersiveColorSet`) 수신 시 즉시 재적용(폴링 없음).
- 어두운 테마(`0x001C1C1C` 배경 / `0x00F4F4F4` 글자), 밝은 테마(`0x00EDEDED` 배경 / `0x00141414` 글자), 테두리(`FrameRect`) 제거.
- `DrawStripSegments()`에서 `CPU`/`RAM` `>= 85%` 주황, `>= 95%` 빨강 강조(글자·수치는 동일 유지).

### B-5. 설정 UI 옵션 노출
- [src/renderer/index.html](file:///f:/dev/wstatus/src/renderer/index.html), [src/renderer/i18n.js](file:///f:/dev/wstatus/src/renderer/i18n.js), [src/preload.js](file:///f:/dev/wstatus/src/preload.js), [src/renderer/app.js](file:///f:/dev/wstatus/src/renderer/app.js), [src/main.js](file:///f:/dev/wstatus/src/main.js): 상세 창 내 `작업표시줄 표시 방식: 기존 바 / 네이티브 표시창(권장)` 세그먼트 추가 및 트레이 우클릭 메뉴와 양방향 동기화(`setTaskbarStrip` ↔ `strip-mode-changed`).

---

## C. 검증 결과 (`dist\win-unpacked`)

### debug.log 발췌 (`2026-11-30 12:03:04 ~ 12:04:09 UTC` / `21:03 ~ 21:04 KST`)

```text
[2026-11-30T12:03:04.162Z] started, lock=true, pid=37004
[2026-11-30T12:03:04.812Z] createTray and fullscreen watcher finished
[2026-11-30T12:03:05.308Z] STRIP_READY:create|hwnd=0x20FE4|tray=0x110078|rect=2774,2,593,68|vis=1|layered=1|tier=0|light=0
[2026-11-30T12:03:05.310Z] STRIP_SIBLINGS:PulseDockStrip@2774,2090,593x68[V];Windows.UI.Composition.DesktopWindowContentBridge@0,2088,3840x72[V];Windows.UI.Core.CoreWindow@0,2088,65535x65535[H];Start@0,2088,83x72[H];TrayDummySearchControl@0,2088,0x0[V];TrayNotifyWnd@3375,2088,465x72[V];ReBarWindow32@83,2088,1524x72[V]
[2026-11-30T12:03:07.217Z] mainWindow kept hidden for taskbarStrip mode (ready-to-show)
```

### 검증표 1~10 현황

> 에이전트가 격리 데스크톱(`exbox`)에서 실행되므로 `"Default"` 데스크톱 화면 캡처, 키보드/마우스 GUI 조작(1~7), 2시간 장기 구동(10)은 직접 수행·관측할 수 없어 아래 표에 실행·확인된 항목과 사용자 데스크톱 직접 확인 필요 항목을 구분해 기록했습니다.

| # | 항목 | 결과 | 근거 / 비고 |
|---|---|---|---|
| 1 | `Win` · `Win+S` · `Win+N` · 숨겨진 아이콘 연 상태 + 캡처 각 1장 | **미검증 (사용자 데스크톱 확인/캡처 필요)** | 격리 데스크톱 제약으로 전체 화면 캡처 불가 (단, `STRIP_READY` `rect=2774,2,593,68|vis=1|layered=1|tier=0` 확인) |
| 2 | 표시창 클릭 상세 창 열기/닫기 10회 (기존 바 겹침 없음) | **미검증 (코드 반영, 사용자 확인 필요)** | `body.strip-mode` 바 숨김·높이 제외·우측 정렬·250ms 가드 구현 완료 |
| 3 | 작업 관리자 `explorer.exe` 재시작 → 5초 내 복귀 | **미검증 (사용자 데스크톱 확인 필요)** | `TaskbarCreated` + 200ms/2초 복구 및 `STRIP_RECOVERED` 경로 유지 |
| 4 | 실제 전체화면(유튜브 F11, 캡처 도구) | **미검증 (사용자 데스크톱 확인 필요)** | `WM_APP_STRIP_FS` (`SW_HIDE`/`SW_SHOWNOACTIVATE`) 유지 |
| 5 | 표시 항목 토글(CPU·GPU·RAM·NET·날씨) | **프로토콜·폭 재계산 검증 완료 (UI 클릭 시각 확인 필요)** | `STRIP_DATA` 5모듈(`593px`) ↔ `cpu` 단독(`270px`) ↔ 5모듈(`593px`) 실측 확인 |
| 6 | 화면 배율 100%·125%·150% + 캡처 3장 | **150% 좌표/폭 확인 (100%·125% 및 캡처 3장 사용자 확인 필요)** | `trayH/48.0` 비례 폰트·폭·최소폭 스케일링 적용 |
| 7 | 작업표시줄 우클릭·드래그·시작 버튼 클릭 | **미검증 (사용자 확인 필요)** | A-1 비동기 로그 큐 분리 및 `MA_NOACTIVATE` 적용 |
| 8 | A-1 `grep` 결과, A-3 응답 감시 시험 | **합격** | 스트립 WndProc/헬퍼 내 `Console.` **0건**(`grep` 검증), `STRIP_TEST_FREEZE:7000`에서 `STRIP_ERROR:hung` 및 자동 숨김/정리 확인 |
| 9 | `test_spawn.ps1` 60초 유휴 | **Chrome 실행 중 합격: 평균 `0.12%` CPU (`renderer 0.00%`, `gpu 0.01%`), 상시 스폰 `0`개** | Chrome 종료 상태는 실행 중 사용자 Chrome 보호 위해 미측정(상세 표 아래) |
| 10 | 2시간 이상 켜 둔 뒤 핸들·워킹셋 | **미측정 (장기 구동 필요)** | GDI/DC/큐 정리 검증 완료, 실장기 수치는 2시간 구동 후 확인 필요 |

#### 검증 9번 `test_spawn.ps1` 프로세스별 상세 (Chrome 실행 중, 60초)

| 프로세스 역할 | 평균 CPU | 평균 RAM | 비고 |
|---|---:|---:|---|
| **통합 (PulseDock + Watcher)** | **0.12%** *(피크 6.00%)* | **375.2 MB** | 상시 스폰 **0개** *(0.0s `conhost.exe` 1개)* |
| `main` | 0.03% | 110.6 MB | 피크 111.4 MB |
| `renderer` | **0.00%** | 74.7 MB | 플라이아웃 닫힘 중 IPC 생략 |
| `gpu` | **0.01%** | 86.7 MB | - |
| `watcher` | 0.17% | 55.1 MB | 200ms sibling check + 5s watchdog 포함 |
| `other` | 0.00% | 48.0 MB | - |
