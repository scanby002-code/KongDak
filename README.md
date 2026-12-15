# 콩닥 (KongDak)

**KongDak** — 가볍고 초저부하로 동작하는 Windows 11 작업표시줄 내장형 시스템 하드웨어 모니터입니다.  
*A lightweight, zero-spawn Windows 11 taskbar-integrated hardware & system status monitor.*

---

## 주요 기능 (Features)
- **작업표시줄 네이티브 표시창 (Taskbar Strip)**: Windows 작업표시줄 트레이 옆에 CPU · GPU · RAM · DISK · 네트워크 속도 · 실시간 날씨를 깔끔한 원형 게이지로 표시합니다.
- **초저부하 · Zero-Spawn 아키텍처**: 외부 CLI(`PowerShell`, `wmic`, `nvidia-smi`)를 반복 실행하지 않고 Win32 API, NVML, PDH 카운터, `NtQuerySystemInformation`을 직접 호출하여 상시 평균 CPU **0.1% 미만**, 자식 프로세스 생성 **0개**로 동작합니다.
- **상세 팝업 (Flyout)**: CPU/RAM/네트워크 실시간 히스토리 그래프, GPU(VRAM/온도), 드라이브별 용량 및 제외 목록(`excludedDrives`), 상위 점유 프로세스(Top 10) 및 브라우저 탭 정보를 한눈에 제공합니다.
- **절전 & 전체화면 친화적**: 전체화면 앱이나 화면 잠금 중에는 수집을 자동 일시 중지하며, 네트워크 드라이브 및 제외된 드라이브의 불필요한 디스크 깨우기를 방지합니다.
- **다국어 및 테마 지원**: 한국어(`KO`) / 영어(`EN`), 다크·라이트 모드 및 4가지 테마(`cyber-neon`, `sapphire`, `emerald`, `stealth-dark`)를 지원합니다.

---

## 다운로드 및 설치 (Download & Install)
GitHub **Releases** 페이지에서 원하는 버전을 다운로드해 바로 실행할 수 있습니다.

- **설치 버전 (권장)**: `KongDak-Setup-1.1.1.exe` (NSIS 설치 마법사)
- **무설치 포터블 버전**: `KongDak-Portable-1.1.1.exe` (단일 실행 파일)

### v1.1.1 주요 변경 사항 (What's New)
- **비페이지 풀(Non-paged pool) 메모리 누수 감시**: 커널 비페이지 풀 사용량을 상시 추적하고 임계치 초과 시 팝업 RAM 카드에 자동 경고 배지(`높음` / `누수 의심`)를 표시합니다.
- **C: 드라이브 기본 안전 모드**: 기본으로 `C:` 드라이브만 안전 조회하며, 추가 로컬 드라이브만 팝업 UI에서 선택 추가/해제할 수 있습니다(네트워크·클라우드 가상 드라이브 자동 제외).
- **GPU 온도 · 팬 속도(%) 표시**: NVIDIA(`nvml.dll`) 및 AMD(`atiadlxx.dll`) 드라이버 내장 API만 사용해 별도 커널 드라이버나 관리자 권한 없이 GPU 온도와 팬 속도를 표시합니다.
- **표시창 크기(보통/작게) & Win10 4방향 작업표시줄**: 톱니바퀴(`⚙`) 메뉴에서 표시창 크기를 조절할 수 있으며, Windows 10 상·하·좌·우 작업표시줄 자동 감지 및 이동을 지원합니다.
- **통합 4버튼 위치 UI & 바탕화면 좌/우 사이드 위젯**:
  - 2x2 위치 그리드(`작업줄 왼쪽/오른쪽` · `화면 왼쪽/오른쪽`)로 직관적 전환.
  - 바탕화면 좌/우 모드에서 380ms Quartic Ease-Out 슬라이드 인/아웃, 상단 직접 드래그 **가로 투명도 슬라이더 바**, 화면 고정(`📌`), 마우스 드래그 이동(팝업 실시간 동반 이동 + 자동 숨김 동시 동기화), 라이트/다크 100% 연동을 지원합니다.
- **Honey Butter 라이트/다크 자동 아이콘 · 동적 버전 배지 · 절전 복귀 재동기화**: 테마에 맞춰 자동 전환되는 Honey Butter 아이콘, `v1.1.1` 동적 버전 배지, 절전 복귀 후 작업표시줄 자동 재도킹, iStat 스타일 파랑/빨강 듀얼 LED·스파크라인 및 트레이 클릭 위치 기준 팝업 열기를 적용했습니다.

### ❓ FAQ: 왜 GPU 온도·팬만 지원하고 CPU/RAM/HDD/파워 온도·팬은 제외했나요?
- CPU·메인보드·저장장치 센서나 팬 속도까지 읽으려면 **`WinRing0` 같은 커널 드라이버 설치 및 관리자 권한**이 필요합니다.
- KongDak은 **무설치·비관리자 권한·백신 오진(오탐) 방지·보안 리스크 차단**을 최우선 원칙으로 삼고 있으며, 절전 중인 보조 HDD를 깨우지 않기 위해 드라이버 기본 내장 API(`nvml.dll`, `atiadlxx.dll`)만 사용하는 GPU 온도·팬 정보만 안전하게 제공합니다.

### ⚠️ Windows 스마트스크린 (SmartScreen) 안내
코드 서명 인증서가 적용되지 않은 공개 빌드이므로 최초 실행 시 **"Windows의 PC 보호"** 파란색 창이 나타날 수 있습니다.
1. 화면 왼쪽의 **[추가 정보]** 링크를 클릭합니다.
2. 아래에 나타나는 **[실행]** 버튼을 눌러 실행합니다.

---

## 소스에서 빌드하기 (Build from Source)

```bash
# 1. 의존성 설치
npm install

# 2. Windows 배포 패키지 빌드 (dist 폴더에 생성)
npm run build
```

*(개발 모드로 바로 실행하려면 `npm start`)*

---

## 오픈소스 라이선스 및 고지 (Open Source & Notices)
- 본 프로젝트는 **MIT License**로 배포됩니다. ([LICENSE](LICENSE))
- **Pretendard Variable**: 본 앱에는 [Pretendard](https://github.com/orioncactus/pretendard) 글꼴이 포함되어 있으며, **SIL Open Font License 1.1**을 따릅니다. (`src/renderer/fonts/LICENSE-Pretendard.txt`)
- **Electron & Chromium**: 데스크톱 런타임으로 Electron(MIT) 및 Chromium 오픈소스 구성 요소가 사용됩니다.
