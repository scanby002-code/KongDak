# PulseDock 작업표시줄 표시창(STRIP) SVG 재디자인 및 UTF-8 · 팝업 로고 수정 보고서

- **작성 일시**: 2026-11-30 23:20 KST
- **대상 저장소 / 브랜치**: `F:\dev\wstatus` (`PulseDock` v`1.0.0`) / **`taskbar-strip`** (`perf-fix` 브랜치 미수정)
- **기본값 유지 확인**: [src/main.js#L172](file:///f:/dev/wstatus/src/main.js#L172) `taskbarStrip: false` 유지(기본값 변경 및 `perf-fix` 병합 미실시)
- **최신 빌드 실행 파일 (`dist2`)**:
  - [PulseDock.exe](file:///f:/dev/wstatus/dist2/win-unpacked/PulseDock.exe) (`250,118,656` bytes)
  - [fullscreen_watcher.exe](file:///f:/dev/wstatus/dist2/win-unpacked/resources/fullscreen_watcher.exe) (`55,808` bytes, `winexe` + UTF-8 입출력 포함)
  - `F:\dev\wstatus\dist2\win-unpacked\resources\app.asar` (`310,498` bytes, `src/renderer/assets/logo.png` 및 UTF-8/SVG 수정 포함)

---

## 1. 작업표시줄 표시창(STRIP) SVG 및 CSS 테마 기준 재구현

- **PNG 아이콘 제거**: `resources\strip-icons` 폴더의 PNG 파일들과 [package.json](file:///f:/dev/wstatus/package.json) `extraResources`의 `strip-icons` 매핑을 제거하고, 모든 게이지·점·날씨 아이콘을 GDI+ 벡터(`32-bit` 프리멀티플라이드 DIB + `UpdateLayeredWindow`)로 통일했습니다.
- **원형 SVG 링 게이지 (`CPU → GPU → RAM`)** ([fullscreen_watcher.cs](file:///f:/dev/wstatus/fullscreen_watcher.cs)):
  - [index.html](file:///f:/dev/wstatus/src/renderer/index.html#L20-L59) `ring-svg`(`22x22`, `.ring-container` `24x24`, `cx=11`, `cy=11`, `r=8`), [style.css](file:///f:/dev/wstatus/src/renderer/style.css#L692-L704) `stroke-width: 2.8`, [app.js](file:///f:/dev/wstatus/src/renderer/app.js#L181-L187) `setRingProgress`(`RING_CIRCUMFERENCE = 56.55`, `-90°` 시작 시계 방향) 비율과 가운데 배지 `C`/`G`/`M`을 그대로 이식했습니다.
  - `CPU`/`RAM` `>= 85%` 주황(`#f59e0b`/`#d97706`), `>= 95%` 빨강(`#ef4444`/`#dc2626`) 경고색을 유지했습니다.
- **테마별 `--gauge-*` 변수 연동**:
  - [style.css](file:///f:/dev/wstatus/src/renderer/style.css#L22-L137)의 4개 테마(`cyber-neon`, `sapphire`, `emerald`, `stealth-dark`) 및 Windows 작업표시줄 라이트/다크(`SystemUsesLightTheme`) 색상을 `ResolveStripGaugeColors`에 반영하고, [src/main.js](file:///f:/dev/wstatus/src/main.js#L1277-L1296), [src/preload.js](file:///f:/dev/wstatus/src/preload.js#L23-L24), [src/renderer/app.js](file:///f:/dev/wstatus/src/renderer/app.js#L1205-L1215)를 통해 `theme=` 및 `set-theme`/`set-lang` 변경이 즉시 전달되도록 연결했습니다.
- **네트워크 & 날씨 SVG**:
  - `NET`: `--gauge-net` 컬러 점(`net-pulse-indicator`) + [app.js](file:///f:/dev/wstatus/src/renderer/app.js#L172-L178) `formatBytes()` 규칙(`0 B/s`, `34.1 KB/s`, `1.8 MB/s`)의 `↓`/`↑` 2줄 속도 표시.
  - `Weather`: [index.html](file:///f:/dev/wstatus/src/renderer/index.html#L80-L82) 및 [app.js](file:///f:/dev/wstatus/src/renderer/app.js#L776-L785)의 `weather-svg`(`viewBox="0 0 24 24"`, `stroke-width="2"`) `sunny`/`rain`/`cloudy` 경로를 `CreateWeatherSvgBitmap` GDI+ `GraphicsPath`로 이식했습니다.
- **캐싱 및 더티 슬롯 갱신**:
  - `(scale, stripLightTheme, stripThemeName)` 조합당 배경 링+배지 비트맵(`stripTrackCpuBmp`/`Gpu`/`Ram`), 날씨 SVG 비트맵(`stripWeatherSunnyBmp`/`Rain`/`Cloudy`), 폰트/펜/브러시를 1회만 생성해 캐시하며, `RenderStripAndPresent`는 값이 변경된 슬롯만 클리핑 영역으로 다시 그립니다.
- **DPI 배율별 2줄 높이 및 전체 폭 (`BuildWorstCaseTemplate`)**:
  - **100% (`44px`)**: `twoLineH = 27/44`, `netTwoH = 28/44`, `tier=0` 폭 `383px`
  - **125% (`56px`)**: `twoLineH = 34/56`, `netTwoH = 34/56`, `tier=0` 폭 `476px`
  - **150% (`68px`)**: `twoLineH = 41/68`, `netTwoH = 40/68`, `tier=0` 폭 `570px`

---

## 2. 한글/특수문자(°C) 깨짐 수정 (`UTF-8` 입출력 통일)

- **원인**: `/target:winexe`로 컴파일된 `fullscreen_watcher.exe`는 연결된 콘솔 핸들이 없어 `Main` 시작부의 `Console.InputEncoding`/`Console.OutputEncoding` 지정이 `try/catch` 안에서 실패했고, `Console.ReadLine()`·`Console.WriteLine()`이 CP949(`Encoding.Default`)로 동작해 UTF-8 `"13°C"`(`C2 B0`) → `"13째C"`, `"맑음"` 등이 깨졌습니다.
- **수정** ([fullscreen_watcher.cs](file:///f:/dev/wstatus/fullscreen_watcher.cs)):
  - `stdin` 루프를 `new StreamReader(Console.OpenStandardInput(), new UTF8Encoding(false))`로 교체했습니다.
  - `stdout` 출력을 `WriteStdoutLine()`(`new StreamWriter(Console.OpenStandardOutput(), new UTF8Encoding(false)) { AutoFlush = true }`, `stdoutLock` 동기화)으로 통일해 `STRIP_*` 로그, `TOP_PROCS:`(프로세스명), `BROWSER_TABS:`(브라우저 탭 제목), `FULLSCREEN*`, `DRIVES:`, `DISK_SPEED:`, `GPU_*`, `NET_BYTES:`, `TRAY_LEFT:`, `DOCK_RAISED:` 전체를 UTF-8로 출력하도록 고쳤습니다.
- **검증**:
  - `csc.exe /target:winexe /optimize`로 [fullscreen_watcher.exe](file:///f:/dev/wstatus/fullscreen_watcher.exe) (`55,808` bytes) 및 [src/fullscreen_watcher.exe](file:///f:/dev/wstatus/src/fullscreen_watcher.exe) 컴파일 완료(경고 0건).
  - UTF-8 파이프로 `STRIP_DATA:...|temp=13°C|wico=sunny|wcond=맑음|...` 전송 시 `STRIP_INFO:utf8|wcond=맑음|temp=13°C` (UTF-8 hex `EB A7 91 EC 9D 8C`, `31 33 C2 B0 43`) 수신 확인.

---

## 3. 팝업 상단 PulseDock 로고 경로 수정

- **원인**: [src/renderer/index.html#L99](file:///f:/dev/wstatus/src/renderer/index.html#L99)의 `<img src="../../tray-icon.png">`가 `src` 바깥 경로를 가리켜 패키징/경로 해석 시 깨졌습니다.
- **수정**: 기존 원형 게이지 모양을 유지하기 위해 [tray-icon.png](file:///f:/dev/wstatus/tray-icon.png)(`256x256`)를 [src/renderer/assets/logo.png](file:///f:/dev/wstatus/src/renderer/assets/logo.png)로 복사하고, `index.html`에서 `./assets/logo.png`(기존 `border-radius: 50%` 및 시안 글로우 스타일 유지)로 변경했습니다.
- **검증 (개발 실행)**: Electron 개발 런타임 오프스크린 렌더링에서 `src="./assets/logo.png"`, `complete: true`, `naturalWidth: 256`, `naturalHeight: 256`, `20x20` 표시를 확인했습니다.

---

## 4. `dist2` 빌드 및 60초 성능 · 스폰 최종 검증

- **빌드 경위**:
  - `dist\win-unpacked` 삭제 시도는 외부 프로세스 `Claude` (PID `11664`)가 `dist\win-unpacked\resources\app.asar`를 점유(`EBUSY`)해 실패했으므로, [package.json](file:///f:/dev/wstatus/package.json) `directories.output`을 일시적으로 `"dist2"`로 바꿔 `npx electron-builder --win dir` 빌드를 완료(종료 코드 0)한 뒤 즉시 `"dist"`로 원상 복구했습니다(`git diff package.json` 0건).
- **최신 빌드(`dist2\win-unpacked\PulseDock.exe --taskbar-strip`) 60초 측정 ([test_spawn.ps1](file:///f:/dev/wstatus/test_spawn.ps1) `-NoAutoStart -Duration 60`)**:
  - **평균 합산 CPU (`PulseDock` + `fullscreen_watcher`)**: **`0.05%`** (목표 `<= 1.0%`, 피크 `2.00%`)
    - `main`: `0.04%` CPU | `114.1 MB` RAM
    - `renderer`: `0.01%` CPU | `73.3 MB` RAM
    - `gpu`: `0.00%` CPU | `86.9 MB` RAM
    - `watcher`: `0.13%` CPU | `66.1 MB` RAM
    - `other`: `0.01%` CPU | `48.0 MB` RAM
  - **새로 실행된 자식 프로세스 수**: **`0개`** (`Zero child processes spawned during the entire 60s window!`)
- **실행 로그 (`%APPDATA%\pulsedock\debug.log`) 발췌**:
  ```text
  [2026-11-30T14:15:20.857Z] STRIP_INFO:utf8|wcond=흐림|temp=15°C
  [2026-11-30T14:15:22.014Z] STRIP_READY:create|hwnd=0x221304|tray=0x501B4|rect=2797,2,570,68|vis=1|layered=ulw|tier=0|light=0|theme=cyber-neon|twoLineH=41/68|slots=5|mW=570|maxW=1344
  ```
  - 실제 패키징 실행(`PulseDock.exe` → `fullscreen_watcher.exe`)에서 한글 날씨(`흐림`) 및 온도(`15°C`)가 깨짐 없이 수신되고 `UpdateLayeredWindow` 오류 0건을 확인했습니다.
- **캡처 제한**:
  - `exbox` 실행 환경과 사용자 `"Default"` 데스크톱(`Shell_TrayWnd`) 간 격리로 인해 실제 작업표시줄 위 스크린샷은 직접 촬영할 수 없었습니다. 대신 Electron 개발 실행 팝업 상단 캡처(`popup_header_capture.png`)와 동일 GDI+ 수식 기반 `맑음 / 13°C` 렌더링 확인 이미지(`weather_sunny_strip_preview.png`)를 별도 확인 자료로 생성했습니다.
