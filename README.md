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

- **설치 버전 (권장)**: `KongDak-Setup-1.1.0.exe` (NSIS 설치 마법사)
- **무설치 포터블 버전**: `KongDak-Portable-1.1.0.exe` (단일 실행 파일)

### v1.1.0 주요 변경 사항 (What's New)
- **자동 빈자리 배치(`auto`) 및 좌/우 선택**: 첫 실행 시 Windows 시작 버튼 정렬을 건드리지 않고 빈자리(가운데 정렬 시 왼쪽, 왼쪽 정렬 시 오른쪽)에 자동 배치됩니다.
- **헤더 톱니바퀴(⚙) 1클릭 짝 맞춤 프리셋**: `콩닥 왼쪽 · 시작 가운데` / `콩닥 오른쪽 · 시작 왼쪽` 원클릭 프리셋과 `시작 버튼은 그대로 두기` 옵션, `업데이트 확인`을 제공합니다.
- **GitHub 새 버전 자동 알림**: 앱 시작 10초 후 조용히 최신 릴리즈를 확인해 새 버전이 있으면 헤더 배지 및 트레이 알림을 표시합니다.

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
