# PulseDock → Stats 스타일 재설계 지시서

> 이 문서를 처음부터 끝까지 읽고, 마일스톤(M0~M5)을 **순서대로** 진행한다.
> 각 마일스톤이 끝나면 "검증 결과 표"를 보고하고 **멈춘다**. 사용자가 "다음"이라고 하면 다음 마일스톤으로 간다.
> UI 모양과 표시되는 값은 사용자가 바꾸라고 하지 않는 한 그대로 유지한다.

## 0. 배경 (측정된 문제)

- PulseDock이 켜져 있는 60초 동안 PowerShell 91개, cmd 132개, conhost 173개가 새로 생기고 CPU를 약 30% 썼다.
- 원인: `src/main.js`가 `systeminformation`(si)을 짧은 주기로 호출하고, Windows에서 si는 호출할 때마다 PowerShell / netstat / ping 등 자식 프로세스를 새로 실행한다.
  - `si.networkStats()` 1초마다, `si.inetLatency()` 4초마다, `si.networkInterfaces()` 15초마다, `si.graphics()` 30초마다, `si.fsSize()` 10초마다, `si.processes()` 플라이아웃이 열려 있을 때 2초마다.
- `fullscreen_watcher.cs`는 4초마다 UI Automation으로 브라우저 탭을 훑는다. 이 때문에 Chrome이 접근성 모드를 켜서 CPU와 메모리를 더 쓸 수 있다.
- `logDebug`가 `app.asar` 안에 파일을 쓰려다 실패한다(`stderr.log`의 ENOENT).

## 1. 목표 수치 (Stats / iStat Menus 수준)

| 항목 | 목표 |
|---|---|
| 평균 CPU (플라이아웃 닫힘, 1초 갱신) | 1% 이하 |
| 메모리 | Electron 유지 시 100MB 이하, Tauri 이전 시 40MB 이하 |
| 새로 만드는 자식 프로세스 | 0개 (시작 직후 제외) |
| 측정 한 번의 비용 | 1ms 이하 |
| 디스크 쓰기 | 로그 외 거의 없음 |

## 2. Stats에서 배울 설계 원칙

1. **Reader(측정) / Widget(작은 막대) / Popup(상세 창)을 분리한다.**
2. Reader는 운영체제 함수를 **직접 호출**한다. 다른 프로그램을 실행해서 글자를 파싱하지 않는다.
3. **구독자가 없으면 측정을 멈춘다.** 상세 창이 닫혀 있으면 프로세스 목록, 탭 제목 같은 무거운 측정은 하지 않는다.
4. 모듈(CPU, GPU, RAM, Disk, Network, Sensors)마다 켜기/끄기와 갱신 주기를 따로 가진다.
5. 이벤트로 알 수 있는 것은 폴링하지 않는다(전체화면, 디스플레이 변경, 작업표시줄 위치).
6. 이전 틱이 끝나기 전에 다음 틱을 시작하지 않는다(중복 실행 방지).

## 3. 측정 방법 표 (Windows 직접 호출)

| 항목 | 방법 | 비고 |
|---|---|---|
| CPU 전체·코어별 | `GetSystemTimes` 또는 `NtQuerySystemInformation(SystemProcessorPerformanceInformation)` | 이전/현재 차이로 계산 |
| 메모리 | `GlobalMemoryStatusEx`, `GetPerformanceInfo` | 사용률은 Windows 작업 관리자 기준과 일치시킨다 |
| 네트워크 속도 | `GetIfTable2`의 `InOctets/OutOctets` 증가분 | 루프백·가상 어댑터 제외, `OperStatus == Up`만 |
| 네트워크 정보(어댑터, IP) | `GetAdaptersAddresses` 또는 `os.networkInterfaces()` | 30초마다 또는 네트워크 변경 이벤트 시 |
| 지연 시간 | 1.1.1.1:443 TCP 연결 시간 | ping 금지, 10초마다, 타임아웃 2초 |
| 디스크 용량 | `GetDiskFreeSpaceExW` 또는 `fs.statfsSync` | 드라이브 문자는 시작할 때 한 번 찾고 30초마다 갱신 |
| 디스크 속도 | `DeviceIoControl(IOCTL_DISK_PERFORMANCE)` 또는 PDH | 1초마다 |
| GPU (엔비디아) | `nvml.dll`을 동적 로드(`nvmlDeviceGetUtilizationRates`, 온도, VRAM) | 없으면 `nvidia-smi` 5초 주기로 대체 |
| GPU (그 외) | PDH `GPU Engine` 카운터 | |
| 프로세스 TOP N | `NtQuerySystemInformation(SystemProcessInformation)` | **플라이아웃이 열려 있을 때만**, 5초 주기 |
| 전체화면 감지 | `SHQueryUserNotificationState` 또는 `SetWinEventHook(EVENT_SYSTEM_FOREGROUND)` | 250ms 폴링 제거 |
| 작업표시줄 위치 | 시작할 때 + `WM_DISPLAYCHANGE` / `WM_SETTINGCHANGE` 이벤트 | 500ms 폴링 제거 |
| 날씨 | HTTP 요청, 15분마다 | 현재 방식 유지 |
| CPU 온도 | 선택 모듈, **기본 꺼짐** (드라이버·관리자 권한 필요) | 사용자가 켤 때만 |
| 브라우저 탭 제목 | **제거**하거나 선택 기능(기본 꺼짐, 플라이아웃 열림 중에만) | UI Automation은 Chrome 부하를 키운다 |

**금지:** PowerShell, cmd, wmic, netstat, ping, ipconfig 등 어떤 외부 프로그램도 실행하지 않는다(시작 시 등록/삭제용 `reg` 호출은 예외로 한다).

## 4. 마일스톤

### M0 — 백업과 기준선
- 현재 상태를 git에 커밋하고 `stats-style` 브랜치를 만든다.
- `test_spawn.ps1`을 만든다: PulseDock과 그 자식이 60초 동안 새로 만든 프로세스 수, 평균 CPU, 작업 집합 메모리를 출력한다.
- 현재 수치를 기록해 둔다(이후 비교용).
- 검증: 기준선 표.

### M1 — 폭주 제거 (Electron 유지)
- `si.networkStats()`, `si.inetLatency()`, `si.networkInterfaces()`, `si.graphics()`, `si.fsSize()`를 위 3절의 직접 호출 방식으로 교체한다(네트워크 속도는 `fullscreen_watcher`에 1초마다 `NetworkInterface.GetIPv4Statistics()` 값을 출력하는 기능을 추가해서 받는다).
- `si.currentLoad()`는 `os.cpus()` 차이로 직접 계산한다.
- `si.processes()`는 플라이아웃이 열려 있을 때만, 5초마다, 중복 실행 없이 호출한다.
- `collectMetrics`에 중복 실행 방지 플래그를 넣는다. 창이 숨겨져 있거나 전체화면이면 갱신 주기를 5초로 늦춘다.
- 브라우저 탭 조회는 플라이아웃이 열렸을 때만 실행한다(`TABS_ON` / `TABS_OFF` 명령).
- `logDebug`는 `app.getPath('userData')`에 쓰고, 1MB를 넘으면 처음부터 다시 쓴다.
- `setAlwaysOnTop` 400ms 반복은 2초로 늘리거나 이벤트 기반으로 바꾼다.
- 검증: M0와 비교한 표. 자식 프로세스 0에 가까워야 한다.

### M2 — 측정 전담 프로그램 하나로 통합
- `metrics_sidecar`(Rust 권장, 또는 C# .NET 8)를 만든다. 켜져 있는 동안 1초마다 모든 수치를 JSON 한 줄로 stdout에 출력한다.
- `fullscreen_watcher.exe`의 기능(전체화면 감지, 작업표시줄 위치, 디스크 속도)을 여기로 합쳐서 프로세스를 하나로 줄인다.
- `main.js`에서 `systeminformation` 의존성을 제거한다.
- 구독자가 없으면 상세 측정을 멈추는 구조(2절 3번)를 구현한다.
- 검증: 자식 프로세스 수 0~1(sidecar만), 평균 CPU 1% 이하.

### M3 — 화면 가볍게 만들기
- 투명한 맨 위 창의 `backdrop-filter: blur`를 쓰지 않는다. 대신 DWM이 그리는 Mica/Acrylic(`DwmSetWindowAttribute`의 `DWMWA_SYSTEMBACKDROP_TYPE`)을 쓰거나, 단색 반투명 배경으로 바꾼다. 쓰지 않았을 때와 비교한 GPU/CPU 수치를 보고한다.
- 값이 바뀔 때만 DOM을 갱신한다. 숫자는 1초에 한 번만 바꾼다.
- 그래프는 `canvas`의 고리 버퍼(ring buffer)로 그린다. 애니메이션은 `transform`과 `opacity`만 사용한다.
- 창이 숨겨져 있거나 전체화면이면 `visibilitychange`로 렌더를 멈춘다.
- 검증: 렌더 비용 비교 표, 화면 캡처 전후 비교.

### M4 — Tauri 이전 검토 (구현 전 보고만)
- Electron을 Tauri 2(Rust + WebView2)로 옮길 때의 예상 메모리 절감량, 작업량, 위험 요소를 표로 비교해서 보고한다.
- **사용자가 "진행"이라고 할 때까지 구현하지 않는다.**
- 진행하면: 측정 코드는 Rust 모듈로 같은 프로세스에 두고 sidecar를 없앤다. HTML/CSS 화면은 최대한 그대로 사용한다.

### M5 — 마무리
- 모듈별(CPU, GPU, RAM, Disk, Network, 날씨) 켜기/끄기와 갱신 주기를 설정에 추가한다.
- 단일 인스턴스, 자동 시작(Run 키), 오류가 났을 때 조용히 복구하는 동작을 점검한다.
- 설치 파일을 만들고 설치 후에도 M0 테스트를 다시 통과하는지 확인한다.

## 5. 검증 방법과 합격 기준

- `test_spawn.ps1`로 60초 동안 측정한다(플라이아웃 닫힘 상태, 유휴 상태).
- 합격 기준: 새 자식 프로세스 0개(시작 직후 제외), 평균 CPU 1% 이하, 메모리는 1절 목표 이하.
- 화면의 CPU, RAM, 네트워크 속도, GPU, 디스크, 날씨 표시가 이전과 같아야 한다.
- 위 수치가 기준에 못 미치면 원인을 찾아서 고친 뒤 다시 측정한다. 못 고치면 이유와 대안을 보고한다.

## 6. 작업 규칙

- 마일스톤마다 커밋한다. 커밋 메시지에 한국어로 변경 내용을 쓴다.
- 새 의존성을 추가할 때는 이유와 크기를 보고한다.
- 사용자의 다른 폴더와 파일은 건드리지 않는다.
- 문제가 생기면 임시방편으로 덮지 말고 원인과 증거를 보고한다.
