// PulseDock - Internationalization (i18n) Module
// Supports Korean (ko) and English (en) with automatic system locale detection

const I18N = {
  ko: {
    brandDock: 'PRO',
    themeLabel: '테마:',
    themeCyber: '사이버 네온',
    themeSapphire: '사파이어 블루',
    themeEmerald: '에메랄드 테크',
    themeStealth: '스텔스 OLED',
    moduleLabel: '모듈:',
    refreshLabel: '갱신 주기:',
    refreshLabelTitle: '센서 값을 새로 읽는 간격 (10분 이상 그래프 시간 범위는 고정)',
    refresh1s: '1초',
    refresh2s: '2초',
    refresh3s: '3초',
    modWeather: '날씨',
    rangeLabel: '그래프 구간:',
    rangeLabelTitle: '시간대별 CPU · 메모리 · 네트워크 그래프 (실시간 = 최근 30초)',
    rangeRealtime: '실시간',
    rangeRealtimeTitle: '최근 30초 (실시간 측정값)',
    range1m: '1분',
    range1mTitle: '최근 1분 (실시간 측정값)',
    range10m: '10분',
    range10mTitle: '최근 10분 (10초 평균)',
    range30m: '30분',
    range30mTitle: '최근 30분 (30초 평균)',
    range1h: '1시간',
    range1hTitle: '최근 1시간 (60초 평균)',
    cpuChartTitle: 'CPU 부하 히스토리',
    ramChartTitle: '메모리 (RAM) 점유 히스토리',
    netChartTitle: '네트워크 트래픽 스트림 (다운로드 / 업로드)',
    weatherTitle: '실시간 지역 날씨',
    weatherHumidity: '습도: {hum}% · {loc}',
    gpuCardName: 'NVIDIA GeForce RTX 2060 (12 GB)',
    vramSub: 'VRAM {used} / {total} GB',
    ramCardName: '시스템 메모리 ({total} GB)',
    ramSub: '{pct}% 점유 중 ({free} GB 여유 / {total} GB 사용 가능)',
    storageCardName: '저장공간 ({drive})',
    storageCardPrefix: '저장공간',
    drivePickerTitle: '드라이브 선택',
    driveAddSection: '추가 가능한 로컬 드라이브',
    driveAddBtn: '+ 추가',
    driveRemoveTitle: '모니터링에서 제거',
    driveNoCandidates: '추가 가능한 로컬 드라이브 없음',
    storageSub: '{pct}% 여유 공간',
    storageCalculating: '여유 공간 계산 중',
    pingCardName: '네트워크 반응속도 (Ping)',
    pingExcellent: '초고속 (쾌적)',
    pingGood: '보통 (양호)',
    pingSlow: '지연 (불안정)',
    pingDns: 'DNS 서버 (1.1.1.1) 기준',
    procSectionTitle: '🔥 리소스 점유 상위 프로세스 (Top 10)',
    procSectionSub: '헤더 클릭 시 정렬',
    thName: '프로그램',
    thPid: 'PID',
    thCpu: 'CPU',
    thMem: '메모리',
    thAction: '관리',
    procAnalyzing: '프로세스 정보 분석 중...',
    killBtn: '종료',
    protectedBtn: '보호됨',
    protectedTitle: '시스템 필수 보호 프로세스 (종료 불가)',
    killKilled: '종료됨',
    killConfirm: 'PID [{pid}] 프로세스를 강제 종료하시겠습니까?',
    killFailed: '종료 실패: {err}',
    sumProcesses: '프로세스:',
    sumThreads: '스레드:',
    sumUptime: '가동 시간:',
    uptimeFormat: '{h}시간 {m}분',
    weatherClear: '맑음',
    weatherPartly: '구름조금',
    weatherCloudy: '흐림',
    weatherRain: '비',
    weatherSnow: '눈',
    weatherFog: '안개',
    weatherThunder: '뇌우',
    bgDarkTitle: '다크 모드',
    bgLightTitle: '라이트 모드',
    bgSystemTitle: '시스템 설정 동기화',
    bgModeGroupTitle: '배경 테마 선택 (다크 / 라이트 / 시스템)',
    langSwitcherTitle: '언어 선택 / Language',
    chipDiskTitle: '디스크 용량 및 I/O 속도 (클릭: 상세 정보 / 드래그: 순서 변경)',
    modMovePrevTitle: '이전으로 이동',
    modMoveNextTitle: '다음으로 이동',
    modToggleCpuTitle: 'CPU 칩 표시 토글 (끌어서 순서 변경)',
    modToggleGpuTitle: 'GPU 칩 표시 토글 (끌어서 순서 변경)',
    modToggleRamTitle: 'RAM 칩 표시 토글 (끌어서 순서 변경)',
    modToggleNetTitle: '네트워크 칩 표시 토글 (끌어서 순서 변경)',
    modToggleWeatherTitle: '날씨 칩 표시 토글 (끌어서 순서 변경)',
    modToggleDiskTitle: '디스크 칩 표시 토글 (끌어서 순서 변경)',
    cpuCardTitle: '클릭하여 Top 10 프로세스를 CPU 점유율 순으로 정렬',
    ramCardTitle: '클릭하여 Top 10 프로세스를 메모리 점유율 순으로 정렬',
    weatherCardTitle: '클릭하여 실시간 날씨 새로고침',
    pingCardTitle: '클릭하여 Ping 반응속도 즉시 재측정 (IP 배지 클릭 시 복사)',
    storageCardTitle: '클릭하여 저장공간 표기(GB / %) 전환 (드라이브 변경: 우측 ▾)',
    gpuCardTitle: '클릭하여 작업줄·위젯 GPU 온도 표시 켜기/끄기',
    miniPosGroupTitle: '콩닥 표시창 위치 빠른 전환 (화면좌 / 작업줄좌 / 작업줄우 / 화면우)',
    diskSpeedTitle: '실시간 디스크 I/O (R: 읽기 / W: 쓰기)',
    driveTriggerTitle: '드라이브 변경',
    netIpTitle: '클릭 시 IP 주소가 클립보드에 복사됩니다',
    fontSizeGroupTitle: '글자 크기 (창과 작업줄 함께)',
    fontSizeGlyph: '가',
    fontSizeSmall: '작게',
    fontSizeMedium: '보통',
    fontSizeLarge: '크게',
    refresh1sTitle: '1초마다 측정 (실시간 모니터링)',
    refresh2sTitle: '2초마다 측정 (균형 모드)',
    refresh3sTitle: '3초마다 측정 (절전 모드)',
    ramSubFormat: '{pct}% 점유 중 ({free} GB 여유 / {total} GB 사용 가능)',
    nppLabel: '비페이지 풀: {val}',
    nppHigh: '높음',
    nppLeak: '누수 의심',
    nppLeakTip: '작업 관리자 → 성능 → 메모리 → 비페이지 풀 확인 권장',
    storageCardNameMount: '저장공간 ({mount})',
    storageFreeFormat: '{pct}% 여유 공간',
    storageUsedPctFormat: '{pct}% 사용 중',
    storageFreeOfTotalFormat: '{free} GB 여유 / {total} GB',
    diskSpeedDetailFormat: '<span style="color:var(--io-read);">읽기</span> <span style="color:var(--text-sub);font-weight:600;">{r}</span> · <span style="color:var(--io-write);">쓰기</span> <span style="color:var(--text-sub);font-weight:600;">{w}</span>',
    weatherSubFormat: '습도: {hum}% · 기상청 관측소 기준',
    netIfaceFormat: '어댑터: {iface} · DNS (1.1.1.1) 기준',
    netIpCopied: '✓ 복사 완료!',
    diskNetworkHint: '네트워크 (선택 시 조회)',
    diskDisconnectedHint: '연결 안 됨 (-- GB)',
    diskStatusDisconnected: '연결 상태: --',
    closeTitle: '상세 정보 창 닫기',
    chipCpuTitle: 'CPU 사용량 (클릭: 상세 정보 / 드래그: 순서 변경)',
    chipGpuTitle: 'GPU 사용률 (클릭: 상세 정보 / 드래그: 순서 변경)',
    chipRamTitle: '메모리 사용량 (클릭: 상세 정보 / 드래그: 순서 변경)',
    chipNetTitle: '실시간 네트워크 속도 (클릭: 상세 정보 / 드래그: 순서 변경)',
    chipWeatherTitle: '실시간 날씨 (클릭: 상세 정보 / 드래그: 순서 변경)',
    gearAutoStart: '윈도우 시작 시 자동 실행',
    gearAutoStartTookOver: '자동 실행을 이 버전으로 바꿨습니다.',
    gearAutoStartOtherVer: '다른 콩닥(v{ver})이 자동 실행됩니다.',
    gearAutoStartOther: '다른 콩닥이 자동 실행됩니다.',
    gearAutoStartSwitchBtn: '이 버전으로 바꾸기',
    runModeInstalled: '설치 버전',
    runModePortable: '포터블',
    runModePage: '압축 버전',
    trayAutoStart: '윈도우 시작 시 자동 실행',
    gearTitle: '표시창 및 작업표시줄 위치 설정',
    gearPosLabel: '콩닥 위치',
    gearPosTaskbarLeft: '작업줄 왼쪽',
    gearPosTaskbarRight: '작업줄 오른쪽',
    gearPosScreenLeft: '화면 왼쪽',
    gearPosScreenRight: '화면 오른쪽',
    gearKeepStartBefore: '시작(',
    gearKeepStartAfter: ') 버튼은 그대로 두기',
    gearKeepStartAria: '윈도우 시작 버튼은 그대로 두기',
    gearSidePin: '위젯 화면 고정',
    gearSideOpacityLabel: '카드 불투명도',
    opacityTipTitle: '카드의 비치는 정도',
    opacityTipWhere: '콩닥을 화면 왼쪽(◧)이나 오른쪽(◨)에 카드로 띄웠을 때 적용됩니다.',
    opacityTipHow: '왼쪽으로 밀면 뒤가 더 비치고, 오른쪽으로 밀면 진해집니다.',
    gearPosDeskLeft: '화면 왼쪽',
    gearPosTaskLeft: '작업줄 왼쪽',
    gearPosTaskRight: '작업줄 오른쪽',
    gearPosDeskRight: '화면 오른쪽',
    gearShowTemp: 'GPU 온도',
    gearShowCpuClock: 'CPU 클럭',
    gearShowRamUsed: 'RAM 사용량',
    weatherAutoHideBtn: '숨김',
    weatherAutoShowBtn: '표시',
    gearStripStyleLabel: '작업줄 표시',
    gearStripShapeLabel: '모양',
    gearStripStyleRing: '링',
    gearStripStyleText: '숫자',
    gearStripSizeLabel: '작업줄만',
    gearStripSizeNormal: '보통',
    gearStripSizeCompact: '작게',
    gearStripSizeLarge: '크게',
    stripSizeShownNormal: '자리가 부족해 보통으로 표시 중',
    stripSizeShownSmall: '자리가 부족해 작게로 표시 중',
    stripHiddenNoRoom: '작업줄에 자리가 없어 잠시 숨김',
    gearPosWindowLabel: '위치와 창',
    gearMonitorLabel: '모니터 선택',
    gearMonitorPrimary: '주 모니터 (1)',
    gearMonitorSecondary: '모니터 {n}',
    gearWin10TrayLabel: '작업표시줄 위치 (Win10)',
    gearEdgeTop: '상',
    gearEdgeBottom: '하',
    gearEdgeLeft: '좌',
    gearEdgeRight: '우',
    gearCheckUpdate: '업데이트 확인',
    gearWeatherLocLabel: '날씨 지역',
    gearWeatherAutoBtn: '자동',
    gearWeatherSearchPh: '도시 검색 (예: 서울, Manila)',
    gearWeatherSearching: '검색 중...',
    gearWeatherNoResult: '검색 결과 없음',
    gearWeatherLimitHint: '최대 3곳 등록됨 (3/3)',
    gearWeatherPinOnlyHint: '최대 3곳 등록됨 (3/3) · 검색 후 📌 내 위치로 변경 가능',
    weatherCurrentLoc: '📍 현재 위치 ({loc} · Windows 위치)',
    weatherCurrentLocWinAcc: '📍 현재 위치 ({loc} · Windows 위치 · 약 {km}km 오차)',
    weatherCurrentLocIp: '📍 현재 위치 ({loc} · IP 기준 · 부정확할 수 있음)',
    weatherCurrentLocHome: '📍 현재 위치 ({loc} · 직접 지정)',
    weatherCurrentLocSimple: '📍 현재 위치',
    weatherFallbackName: '현재 위치',
    weatherIpSuffix: ' · IP 기준 · 부정확할 수 있음',
    weatherWinSuffix: ' · Windows 위치',
    weatherWinAccSuffix: ' · Windows 위치 · 약 {km}km 오차',
    weatherHomeSuffix: ' · 직접 지정',
    weatherPinHomeBtn: '📌 내 위치로',
    weatherPinHomeClear: '해제',
    weatherHintWinDisabled: 'Windows 설정 › 개인 정보 › 위치를 켜면 더 정확해집니다',
    weatherHintLowAcc: '📌 내 위치로 고정하거나, Wi-Fi가 있는 PC는 Wi-Fi를 켜 두면(연결하지 않아도 됨) 더 정확해집니다',
    weatherAutoUnhideNotice: 'Windows 위치로 현재 위치를 다시 찾아 표시했습니다. 원하지 않으면 숨김을 누르세요.',
    weatherRefreshTitle: '현재 지역 날씨 새로고침',
    gearUpdateDownload: '자동 다운로드 및 설치',
    gearUpdateDownloading: '다운로드 중... {pct}%',
    gearUpdatePortableReady: '새 파일을 임시 폴더에 받았습니다. 폴더를 열었습니다.',
    gearUpdateInstalling: '콩닥을 {verTo} 업데이트합니다. 잠시 꺼졌다가 다시 켜집니다.',
    gearUpdateAllowHint: '허용 창이 뜨면 "예"를 눌러 주세요.',
    gearUpdateDownloadFail: '업데이트하지 못했습니다. 지금 버전을 그대로 씁니다.',
    gearUpdateCancelled: '업데이트를 취소했습니다. 지금 버전을 그대로 씁니다.',
    gearUpdatePageManual: '압축 버전은 직접 받아 주세요.',
    gearUpdateDone: '{verTo} 업데이트했습니다.',
    gearUpdateOldFileHint: '예전 파일은 지우셔도 됩니다.',
    gearUpdateRetry: '다시 시도',
    gearUpdateManualDownload: '직접 받기',
    updateBadgeInstalling: '설치 중',
    gearUpdateChecking: '업데이트 확인 중...',
    gearUpdateLatest: '현재 최신 버전(v{ver})을 사용 중입니다.',
    gearUpdateFound: '새 버전 {tag}이(가) 나왔습니다. (바뀐 내용 보기)',
    gearUpdateFoundBefore: '새 버전 {tag}이(가) 나왔습니다. (',
    gearUpdateChangelogLink: '바뀐 내용 보기',
    gearUpdateFoundAfter: ')',
    gearUpdateFailed: '업데이트 확인에 실패했습니다. 네트워크를 확인해 주세요.',
    updateBadgeTitle: '눌러서 새 버전으로 업데이트'
  },
  en: {
    brandDock: 'PRO',
    themeLabel: 'Theme:',
    themeCyber: 'Cyber Neon',
    themeSapphire: 'Sapphire Blue',
    themeEmerald: 'Emerald Tech',
    themeStealth: 'Stealth OLED',
    moduleLabel: 'Modules:',
    refreshLabel: 'Refresh interval:',
    refreshLabelTitle: 'How often sensor readings are polled (10m+ graph windows remain time-locked)',
    refresh1s: '1s',
    refresh2s: '2s',
    refresh3s: '3s',
    modWeather: 'Weather',
    rangeLabel: 'Graph range:',
    rangeLabelTitle: 'Time-based CPU, Memory & Network history (Live = last 30s)',
    rangeRealtime: 'Live',
    rangeRealtimeTitle: 'Last 30 seconds (raw readings)',
    range1m: '1m',
    range1mTitle: 'Last 1 minute (raw readings)',
    range10m: '10m',
    range10mTitle: 'Last 10 minutes (10s average)',
    range30m: '30m',
    range30mTitle: 'Last 30 minutes (30s average)',
    range1h: '1h',
    range1hTitle: 'Last 1 hour (60s average)',
    cpuChartTitle: 'CPU Load History',
    ramChartTitle: 'Memory (RAM) History',
    netChartTitle: 'Network Traffic Stream (Download / Upload)',
    weatherTitle: 'Live Local Weather',
    weatherHumidity: 'Humidity: {hum}% · {loc}',
    gpuCardName: 'NVIDIA GeForce RTX 2060 (12 GB)',
    vramSub: 'VRAM {used} / {total} GB',
    ramCardName: 'System Memory ({total} GB)',
    ramSub: '{pct}% in use ({free} GB free / {total} GB total)',
    storageCardName: 'Storage ({drive})',
    storageCardPrefix: 'Storage',
    drivePickerTitle: 'Select Drive',
    driveAddSection: 'Available Local Drives',
    driveAddBtn: '+ Add',
    driveRemoveTitle: 'Remove from monitoring',
    driveNoCandidates: 'No additional local drives',
    storageSub: '{pct}% free space',
    storageCalculating: 'Calculating free space...',
    pingCardName: 'Network Latency (Ping)',
    pingExcellent: 'Ultra Fast (Optimal)',
    pingGood: 'Normal (Good)',
    pingSlow: 'High Latency (Lag)',
    pingDns: 'via DNS (1.1.1.1)',
    procSectionTitle: '🔥 Top Resource Processes (Top 10)',
    procSectionSub: 'Click header to sort',
    thName: 'Application',
    thPid: 'PID',
    thCpu: 'CPU',
    thMem: 'Memory',
    thAction: 'Action',
    procAnalyzing: 'Analyzing processes...',
    killBtn: 'Kill',
    protectedBtn: 'Protected',
    protectedTitle: 'Protected System Process (Cannot Terminate)',
    killKilled: 'Killed',
    killConfirm: 'Are you sure you want to force terminate process PID [{pid}]?',
    killFailed: 'Failed to terminate: {err}',
    sumProcesses: 'Processes:',
    sumThreads: 'Threads:',
    sumUptime: 'Uptime:',
    uptimeFormat: '{h}h {m}m',
    weatherClear: 'Clear',
    weatherPartly: 'Fair',
    weatherCloudy: 'Cloudy',
    weatherRain: 'Rain',
    weatherSnow: 'Snow',
    weatherFog: 'Fog',
    weatherThunder: 'Storm',
    bgDarkTitle: 'Dark Mode',
    bgLightTitle: 'Light Mode',
    bgSystemTitle: 'Sync with System Theme',
    bgModeGroupTitle: 'Background Mode (Dark / Light / System)',
    langSwitcherTitle: 'Language / 언어 선택',
    chipDiskTitle: 'Disk Usage & I/O Speed (Click: Details / Drag: Reorder)',
    modMovePrevTitle: 'Move left',
    modMoveNextTitle: 'Move right',
    modToggleCpuTitle: 'Toggle CPU chip (Drag to reorder)',
    modToggleGpuTitle: 'Toggle GPU chip (Drag to reorder)',
    modToggleRamTitle: 'Toggle RAM chip (Drag to reorder)',
    modToggleNetTitle: 'Toggle Network chip (Drag to reorder)',
    modToggleWeatherTitle: 'Toggle Weather chip (Drag to reorder)',
    modToggleDiskTitle: 'Toggle Disk chip (Drag to reorder)',
    cpuCardTitle: 'Click to sort Top 10 processes by CPU usage',
    ramCardTitle: 'Click to sort Top 10 processes by Memory usage',
    weatherCardTitle: 'Click to refresh live weather',
    pingCardTitle: 'Click to re-measure Ping latency (click IP badge to copy)',
    storageCardTitle: 'Click to toggle storage format (GB / %) · Use ▾ to change drive',
    gpuCardTitle: 'Click to toggle GPU temperature on taskbar & widget',
    miniPosGroupTitle: 'Quick switch KongDak position (Screen Left / Taskbar Left / Taskbar Right / Screen Right)',
    diskSpeedTitle: 'Real-time Disk I/O (R: Read / W: Write)',
    driveTriggerTitle: 'Change drive',
    netIpTitle: 'Click to copy the IP address to the clipboard',
    fontSizeGroupTitle: 'Text size (window and taskbar)',
    fontSizeGlyph: 'A',
    fontSizeSmall: 'Small',
    fontSizeMedium: 'Normal',
    fontSizeLarge: 'Large',
    refresh1sTitle: 'Poll every 1s (Real-time)',
    refresh2sTitle: 'Poll every 2s (Balanced)',
    refresh3sTitle: 'Poll every 3s (Power Saver)',
    ramSubFormat: '{pct}% used ({free} GB free / {total} GB total)',
    nppLabel: 'Non-paged: {val}',
    nppHigh: 'High',
    nppLeak: 'Leak Suspected',
    nppLeakTip: 'Recommended: Check Task Manager -> Performance -> Memory -> Non-paged pool',
    storageCardNameMount: 'Storage ({mount})',
    storageFreeFormat: '{pct}% free',
    storageUsedPctFormat: '{pct}% used',
    storageFreeOfTotalFormat: '{free} GB free / {total} GB',
    diskSpeedDetailFormat: '<span style="color:var(--io-read);">Read</span> <span style="color:var(--text-sub);font-weight:600;">{r}</span> · <span style="color:var(--io-write);">Write</span> <span style="color:var(--text-sub);font-weight:600;">{w}</span>',
    weatherSubFormat: 'Humidity: {hum}% · KMA Station',
    netIfaceFormat: 'Adapter: {iface} · DNS (1.1.1.1)',
    netIpCopied: '✓ Copied!',
    diskNetworkHint: 'Network (Click to query)',
    diskDisconnectedHint: 'Disconnected (-- GB)',
    diskStatusDisconnected: 'Status: --',
    closeTitle: 'Close Flyout Window',
    chipCpuTitle: 'CPU Usage (Click: Details / Drag: Reorder)',
    chipGpuTitle: 'GPU Usage (Click: Details / Drag: Reorder)',
    chipRamTitle: 'RAM Usage (Click: Details / Drag: Reorder)',
    chipNetTitle: 'Network Speed (Click: Details / Drag: Reorder)',
    chipWeatherTitle: 'Local Weather (Click: Details / Drag: Reorder)',
    gearAutoStart: 'Start with Windows',
    gearAutoStartTookOver: 'Autostart now points to this version.',
    gearAutoStartOtherVer: 'Another KongDak (v{ver}) starts at login.',
    gearAutoStartOther: 'Another KongDak starts at login.',
    gearAutoStartSwitchBtn: 'Use this version',
    runModeInstalled: 'Installed',
    runModePortable: 'Portable',
    runModePage: 'Archive',
    trayAutoStart: 'Start with Windows',
    gearTitle: 'Strip & Taskbar Position Settings',
    gearPosLabel: 'KongDak Position',
    gearPosTaskbarLeft: 'Taskbar Left',
    gearPosTaskbarRight: 'Taskbar Right',
    gearPosScreenLeft: 'Screen Left',
    gearPosScreenRight: 'Screen Right',
    gearKeepStartBefore: 'Keep Start (',
    gearKeepStartAfter: ') button unchanged',
    gearKeepStartAria: 'Keep Windows Start button unchanged',
    gearSidePin: 'Pin Side Widget',
    gearSideOpacityLabel: 'Card Opacity',
    opacityTipTitle: 'How see-through the card is',
    opacityTipWhere: 'Applies when KongDak is shown as a card on the left (◧) or right (◨) of the screen.',
    opacityTipHow: 'Slide left to see more behind it, right to make it more solid.',
    gearPosDeskLeft: 'Screen Left',
    gearPosTaskLeft: 'Taskbar Left',
    gearPosTaskRight: 'Taskbar Right',
    gearPosDeskRight: 'Screen Right',
    gearShowTemp: 'GPU Temp',
    gearShowCpuClock: 'CPU Clock',
    gearShowRamUsed: 'RAM Usage',
    weatherAutoHideBtn: 'Hide',
    weatherAutoShowBtn: 'Show',
    gearStripStyleLabel: 'Taskbar Display',
    gearStripShapeLabel: 'Style',
    gearStripStyleRing: 'Ring',
    gearStripStyleText: 'Text',
    gearStripSizeLabel: 'Taskbar only',
    gearStripSizeNormal: 'Normal',
    gearStripSizeCompact: 'Compact',
    gearStripSizeLarge: 'Large',
    stripSizeShownNormal: 'Not enough room: showing Normal',
    stripSizeShownSmall: 'Not enough room: showing Small',
    stripHiddenNoRoom: 'No room on taskbar: hidden for now',
    gearPosWindowLabel: 'Position & Window',
    gearMonitorLabel: 'Monitor',
    gearMonitorPrimary: 'Primary (1)',
    gearMonitorSecondary: 'Monitor {n}',
    gearWin10TrayLabel: 'Taskbar Position (Win10)',
    gearEdgeTop: 'Top',
    gearEdgeBottom: 'Bottom',
    gearEdgeLeft: 'Left',
    gearEdgeRight: 'Right',
    gearCheckUpdate: 'Check for Updates',
    gearWeatherLocLabel: 'Weather Location',
    gearWeatherAutoBtn: 'Auto',
    gearWeatherSearchPh: 'Search city (e.g. Manila)',
    gearWeatherSearching: 'Searching...',
    gearWeatherNoResult: 'No results',
    gearWeatherLimitHint: 'Max 3 locations (3/3)',
    gearWeatherPinOnlyHint: 'Max 3 locations (3/3) · Search to change 📌 home',
    weatherCurrentLoc: '📍 My location ({loc} · Windows location)',
    weatherCurrentLocWinAcc: '📍 My location ({loc} · Windows location · ~{km}km accuracy)',
    weatherCurrentLocIp: '📍 My location ({loc} · by IP · may be inaccurate)',
    weatherCurrentLocHome: '📍 My location ({loc} · set manually)',
    weatherCurrentLocSimple: '📍 Current location',
    weatherFallbackName: 'Current location',
    weatherIpSuffix: ' · by IP · may be inaccurate',
    weatherWinSuffix: ' · Windows location',
    weatherWinAccSuffix: ' · Windows location · ~{km}km accuracy',
    weatherHomeSuffix: ' · set manually',
    weatherPinHomeBtn: '📌 Set home',
    weatherPinHomeClear: 'Reset',
    weatherHintWinDisabled: 'Turn on Windows Settings › Privacy › Location for better accuracy',
    weatherHintLowAcc: 'Pin your location with 📌, or turn on Wi-Fi (no connection needed) for better accuracy',
    weatherAutoUnhideNotice: 'Current location was restored using Windows Location. Click Hide if you do not want it.',
    weatherRefreshTitle: 'Refresh current location weather',
    gearUpdateDownload: 'Download & Install',
    gearUpdateDownloading: 'Downloading... {pct}%',
    gearUpdatePortableReady: 'Downloaded to the temp folder. Folder opened.',
    gearUpdateInstalling: 'Updating KongDak to {ver}. It will close briefly and reopen.',
    gearUpdateAllowHint: 'If Windows asks for permission, choose "Yes".',
    gearUpdateDownloadFail: 'Could not update. You are still on the current version.',
    gearUpdateCancelled: 'Update cancelled. You are still on the current version.',
    gearUpdatePageManual: 'Please download the archive version manually.',
    gearUpdateDone: 'Updated to {ver}.',
    gearUpdateOldFileHint: 'You can delete the old file.',
    gearUpdateRetry: 'Retry',
    gearUpdateManualDownload: 'Download manually',
    updateBadgeInstalling: 'Installing',
    gearUpdateChecking: 'Checking for updates...',
    gearUpdateLatest: 'You are using the latest version (v{ver}).',
    gearUpdateFound: 'New version {tag} is available. (See what changed)',
    gearUpdateFoundBefore: 'New version {tag} is available. (',
    gearUpdateChangelogLink: 'See what changed',
    gearUpdateFoundAfter: ')',
    gearUpdateFailed: 'Update check failed. Please check your network.',
    updateBadgeTitle: 'Click to update'
  }
};

let currentLang = 'ko';

function t(key, vars = {}) {
  const dict = I18N[currentLang] || I18N.ko;
  let str = dict[key] || I18N.ko[key] || key;
  for (const [k, v] of Object.entries(vars)) {
    str = str.replace(new RegExp(`\\{${k}\\}`, 'g'), v);
  }
  return str;
}

function detectDefaultLanguage() {
  const navLang = (navigator.language || navigator.userLanguage || '').toLowerCase();
  return navLang.startsWith('ko') ? 'ko' : 'en';
}

function applyLanguage(lang) {
  if (lang !== 'ko' && lang !== 'en') {
    lang = detectDefaultLanguage();
  }
  currentLang = lang;
  document.documentElement.setAttribute('data-lang', lang);
  localStorage.setItem('wstat_lang', lang);

  if (window.api && window.api.setLang) {
    window.api.setLang(lang);
  }

  // Update active status on KO / EN buttons
  document.querySelectorAll('.lang-btn').forEach(btn => {
    btn.classList.toggle('active', btn.dataset.lang === lang);
  });

  // Translate all DOM elements with data-i18n
  document.querySelectorAll('[data-i18n]').forEach(el => {
    const key = el.getAttribute('data-i18n');
    el.textContent = t(key);
  });

  // Translate tooltips with data-i18n-title
  document.querySelectorAll('[data-i18n-title]').forEach(el => {
    const key = el.getAttribute('data-i18n-title');
    el.setAttribute('title', t(key));
  });

  // Translate aria-labels with data-i18n-aria
  document.querySelectorAll('[data-i18n-aria]').forEach(el => {
    const key = el.getAttribute('data-i18n-aria');
    el.setAttribute('aria-label', t(key));
  });

  // Translate tooltips for buttons and chips
  const bgDarkBtn = document.querySelector('.bg-mode-btn[data-bg="dark"]');
  if (bgDarkBtn) bgDarkBtn.setAttribute('title', t('bgDarkTitle'));
  const bgLightBtn = document.querySelector('.bg-mode-btn[data-bg="light"]');
  if (bgLightBtn) bgLightBtn.setAttribute('title', t('bgLightTitle'));
  const bgSystemBtn = document.querySelector('.bg-mode-btn[data-bg="system"]');
  if (bgSystemBtn) bgSystemBtn.setAttribute('title', t('bgSystemTitle'));

  const btnClose = document.getElementById('btn-close');
  if (btnClose) btnClose.setAttribute('title', t('closeTitle'));

  const chipCpu = document.getElementById('chip-cpu');
  if (chipCpu) chipCpu.setAttribute('title', t('chipCpuTitle'));
  const chipGpu = document.getElementById('chip-gpu');
  if (chipGpu) chipGpu.setAttribute('title', t('chipGpuTitle'));
  const chipRam = document.getElementById('chip-ram');
  if (chipRam) chipRam.setAttribute('title', t('chipRamTitle'));
  const chipNet = document.getElementById('chip-net');
  if (chipNet) chipNet.setAttribute('title', t('chipNetTitle'));
  const chipWeather = document.getElementById('chip-weather');
  if (chipWeather) chipWeather.setAttribute('title', t('chipWeatherTitle'));

  // Translate kill buttons inside process table
  document.querySelectorAll('.kill-btn').forEach(btn => {
    if (btn.textContent !== '종료됨' && btn.textContent !== 'Killed') {
      btn.textContent = t('killBtn');
    }
  });

  if (typeof updateStorageCardTitle === 'function') {
    updateStorageCardTitle();
  } else {
    const storageNameEl = document.getElementById('card-storage-name');
    if (storageNameEl) {
      const knownMount = window.__knownStorageMount || '';
      storageNameEl.textContent = knownMount
        ? t('storageCardName', { drive: knownMount })
        : t('storageCardPrefix');
    }
  }
  ['sum-proc-count', 'sum-thread-count'].forEach(id => {
    const el = document.getElementById(id);
    if (el) {
      const txt = el.textContent.trim();
      if (txt === '--개' || txt === '--') {
        el.textContent = lang === 'en' ? '--' : '--개';
      } else if (lang === 'en' && txt.endsWith('개')) {
        el.textContent = txt.slice(0, -1);
      } else if (lang === 'ko' && /^\d+$/.test(txt)) {
        el.textContent = `${txt}개`;
      }
    }
  });

  if (typeof fitFlyoutHeight === 'function') {
    setTimeout(fitFlyoutHeight, 20);
  }
}

const BROWSER_STATUS_EN = {
  '메모리 사용량 많음': 'High memory usage',
  '비활성 탭': 'Inactive tab',
  '소리 재생 중': 'Playing audio',
  '음소거됨': 'Muted'
};

function translateBrowserTabStatus(title) {
  if (!title) return '';
  if (currentLang !== 'en') return title;
  const parts = String(title).split(' - ');
  let changed = false;
  const translated = parts.map(seg => {
    if (Object.prototype.hasOwnProperty.call(BROWSER_STATUS_EN, seg)) {
      changed = true;
      return BROWSER_STATUS_EN[seg];
    }
    const freedMatch = seg.match(/^(\d+(?:[.,]\d+)?)\s*(KB|MB|GB|TB|B)\s*확보됨$/i);
    if (freedMatch) {
      changed = true;
      return `${freedMatch[1]} ${freedMatch[2].toUpperCase()} freed`;
    }
    return seg;
  });
  return changed ? translated.join(' - ') : title;
}

// Expose on window
window.t = t;
window.applyLanguage = applyLanguage;
window.detectDefaultLanguage = detectDefaultLanguage;
window.getCurrentLang = () => currentLang;
window.BROWSER_STATUS_EN = BROWSER_STATUS_EN;
window.translateBrowserTabStatus = translateBrowserTabStatus;
