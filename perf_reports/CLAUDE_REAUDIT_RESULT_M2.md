# PulseDock M2 재검수 결과 (Claude)

- 대상: `CLAUDE_REAUDIT_REPORT_M2.md` + 실제 수정 파일 (`fullscreen_watcher.cs` 36,347B, `src/main.js` 52,991B, `preload.js`, `renderer/app.js`, `style.css`, `test_spawn.ps1`)
- 문법 검사: `main.js`, `app.js` 통과. C#은 이 환경에 컴파일러가 없어 코드 대조만 했다(보고서상 `csc` 빌드 성공).

## 0. 판정

**2-1 ~ 2-8 수정은 모두 코드에 반영되어 있다. 보고서 설명과 코드가 일치한다.** CPU 0.64~0.70%(전체 12스레드 기준)로 원래 기준 1% 이하를 통과했다.

**M3로 넘어가도 된다.** 단, 아래 A는 착수 전에 1분 수동 확인을 하고, B·C는 M3 첫 커밋에 같이 넣는다.

## 1. 착수 전 확인 (A)

**A. 작업표시줄 클릭 후 PulseDock이 가려지는지 확인한다.**
2초 주기 `setAlwaysOnTop` 재지정을 삭제했다(감사서 2-8 제안). 그런데 PulseDock은 `showInactive`로 떠서 포커스를 받지 않으므로 `blur` 이벤트가 오지 않는다. 사용자가 작업표시줄·시작 메뉴·트레이를 누르면 작업표시줄(역시 최상위 창)이 PulseDock 위로 올라오고, 다시 올려 줄 계기가 없다. 2초 루프가 있었던 이유가 이것일 가능성이 높다.

- 확인 방법: 설치본 실행 → 작업표시줄 빈 곳 클릭, 시작 버튼 클릭, 트레이 화살표 클릭을 각각 해 본다. PulseDock이 계속 보이면 통과.
- 가려지면: 주기 루프를 되살리지 말고, 헬퍼가 이미 250ms마다 읽는 전경 창으로 처리한다. 전경 창 클래스가 `Shell_TrayWnd` / `Shell_SecondaryTrayWnd` / `NotifyIconOverflowWindow` / `TopLevelWindowForOverflowXamlIsland`로 **바뀌는 순간에만** `TASKBAR_FG` 한 줄을 출력하고, main.js는 그 줄을 받을 때 `setAlwaysOnTop(true, 'screen-saver')`를 1회 호출한다.

## 2. M3 첫 커밋에 같이 넣을 것

**B. 시작 직후 드라이브 종류를 모르는 상태에서 조회한다.** (`main.js` 397–403)
`updateSelectedDiskSpace()`가 모듈 로드 시 바로 실행되어, 헬퍼의 `DRIVES:`가 오기 전(`driveTypes`가 비어 있을 때) 선택 드라이브를 조회한다. 선택 드라이브가 `Z:`(NAS)이면 네트워크 제외 규칙을 우회한다. 비동기라 창은 멈추지 않지만 규칙과 어긋난다.
- 수정: `if (driveTypes.size === 0) return;`을 맨 앞에 넣는다. `DRIVES:` 처리부(641–660)가 이미 선택 드라이브를 1회 조회하므로 첫 값은 그대로 나온다.

**C. 기존 자동 시작 키가 남아 로그인 시 두 번 실행될 수 있다.** (`main.js` 184–206)
예전 버전이 `reg add`로 만든 `Run\PulseDock` 값은 자동 시작을 **끌 때만** 지운다. 켜 둔 기존 사용자는 Electron이 만든 값과 예전 값이 둘 다 남는다.
- 확인: `Get-ItemProperty HKCU:\Software\Microsoft\Windows\CurrentVersion\Run | Format-List`
- 수정: 켤 때도 `wStats`, `wStat`, 그리고 Electron이 쓰는 값 이름과 다른 경우의 `PulseDock`을 지운다. `exec('reg delete…')` 대신 Electron만으로 처리하려면 켜기 직전에 `app.setLoginItemSettings({ openAtLogin: false, name: 'PulseDock' })`를 한 번 호출해 예전 값을 지운다(자식 프로세스 0개).

**D. (M3 PDH 교체 시) 성능 카운터가 없는 드라이브 처리.**
네트워크 드라이브(`Z:`)나 분리된 USB를 선택하면 `LogicalDisk(Z:)` 인스턴스가 없어서, 상세 창이 열려 있는 동안 매초 `NextValue()`가 예외를 던진다. 부하는 작지만 M3에서 PDH로 바꿀 때 "인스턴스 없음 → `DISK_SPEED:Z:|NA|NA` 1회 출력 후 측정 중지, `DRIVES:` 변경 시에만 재시도"로 처리한다.

## 3. 측정 방식 검토 (`test_spawn.ps1`)

- **CPU 계산은 맞다.** 프로세스별 `TotalProcessorTime` 차분 ÷ (경과 시간 × 논리 코어 12) — 작업 관리자와 같은 기준이다. 0.70%는 코어 1개 기준 약 8.4%다.
- **역할 합계가 대체로 맞는다.** 개발 0.04+0.20+0.32+0.22 = 0.78% vs 통합 0.70%, 패키징 0.68% vs 0.64%. 분모(샘플별 vs 전체 경과)가 달라 생기는 수준의 차이다.
- **RAM은 WorkingSet 합계라 프로세스 간 공유 페이지가 중복 계산된다.** 실제 점유보다 크게 나온다. 개발·패키징 비교에는 문제없다. 예전 297.8MB의 원인은 "판단됩니다"로 추정만 했고 증명하지 않았다. 지금 두 값이 일치하므로 더 따지지 않는다.
- **Chrome·Antigravity 영향 시험은 검증이 되지 않았다.** 탭 조회(UI Automation)는 이제 브라우저 행에 마우스를 올릴 때만 실행되는데, 시험은 상세 창만 열고 마우스를 올리지 않았다. UIA가 한 번도 돌지 않은 상태라 "증가 없음"은 당연하다. 또 Chrome이 28% CPU를 쓰는 실사용 중이라 잡음이 결과보다 크다.
  - 재시험: Chrome을 탭 10개 정도 열어 둔 채 **유휴 상태**로 두고, 상세 창을 연 뒤 브라우저 행에 마우스를 올려 `TABS_SCAN`이 실제로 1회 실행된 것(`BROWSER_TABS:` 수신)을 로그로 확인한다. 그 전후 60초씩 Chrome·Antigravity CPU/RAM을 비교한다.
- **NAS 응답 없음 시나리오는 시험하지 못했다(보고서도 인정).** 코드상 메인 스레드는 막히지 않는다. 실환경 확인은 NAS 전원을 끈 상태에서 `Z:`를 선택해 창이 반응하는지 보는 것으로 충분하며, 블로커는 아니다.

## 4. 보고서 질문에 대한 답

1. **빠진 수정**: 없다. 질문의 엣지 케이스 판정 —
   - `DISK_ON/OFF`: 정상. 상세 창 열림/닫힘·`SET_DISK:OFF`와 연동된다.
   - `QueryProcessSnapshot` 경계: 정상. 상태 코드 검사, 64MB 상한, 구조체·이름 범위 검사가 모두 있다.
   - `hParent` 정리: 문제없다. 프로세스 종료 시 OS가 핸들을 닫는다.
   - `DRIVES:`/`refreshDiskAsync` 레이스: 위 B 하나만 있다. 중복 호출은 `diskInFlight`가 막는다.
   - 첫 hover 지연: 수십 ms 후 다음 틱에 갱신되므로 허용한다.
2. **측정 왜곡**: CPU는 정확하다. Chrome 영향 시험만 다시 해야 한다(3절).
3. **M3 진행**: 가능하다. A 확인 후 진행하고 B·C는 첫 커밋에 넣는다.

## 5. M3 진행 시 추가 주의

- 작업표시줄에 디스크 R/W를 표시하면 상세 창이 닫혀 있어도 속도를 재야 한다. 현재 `diskEnabled`는 상세 창 상태에만 묶여 있으므로, "디스크 표시 켜짐 또는 상세 창 열림"으로 조건을 바꾼다. 디스크 표시를 끄면 측정도 멈춰야 한다.
- 위젯 폭이 늘어나므로 `PILL_WIDTH` 고정값(480)을 렌더러가 보고한 실제 폭으로 바꾼다.
- M3 끝난 뒤 같은 `test_spawn.ps1` 조건으로 **디스크 표시 켜짐/꺼짐** 두 번 재서 CPU 증가 0.1%p 이내인지 보고한다.
