# 수정 요청 v3: 시작 메뉴를 "전체화면 게임"으로 잘못 판정해 PulseDock을 숨기는 문제

## 사용자 실측 (2026-11-29 18:59~19:03 KST)
1. 숨겨진 아이콘 열기 → Windows 키: PulseDock이 사라짐
2. 숨겨진 아이콘 열기 → 바탕화면 클릭: 정상. 이어서 Windows 키 → 사라짐, Esc → 돌아옴
3. 작업표시줄 빈 곳 클릭: 정상(가끔 깜빡임)
4. **Windows 키(시작 메뉴)를 누르면 항상 사라진다.** Esc를 눌러도 안 돌아오는 경우가 있고, 그때는 Claude·Antigravity 같은 다른 창을 클릭해야 다시 나타난다.

## 로그로 확인한 원인 (`%APPDATA%\PulseDock\debug.log`, 09:59~10:03 UTC)
```
10:02:25.243 onFullscreenEnter: hiding PulseDock
10:02:26.805 onFullscreenExit: restoring PulseDock
10:03:30.982 onFullscreenEnter: hiding PulseDock
10:03:32.021 onFullscreenExit: restoring PulseDock
```
- 사용자가 시작 메뉴를 연 순간 `CheckFullscreen()`이 **전체화면 앱 실행 중**으로 판정했다. 그래서 PulseDock이 스스로 `hide()`했다. 가려진 것이 아니라 **숨겨진 것**이다. 그래서 v2의 가려짐 복구(`EnsureDockOnTop`)가 소용없었다(숨겨진 창은 `IsWindowVisible == false`라 건너뜀).
- `IsExcludedClass`는 `Windows.UI.Core.CoreWindow`만 제외한다. 최신 Windows 11 시작 메뉴·검색·알림 센터는 다른 클래스(예: `XamlExplorerHostIslandWindow`)의 **모니터 전체 크기 투명 창**을 전경으로 쓴다. 그래서 크기 검사(모니터 전체를 덮음)에 걸린다.
- Esc를 눌러도 안 돌아오는 경우: 시작 메뉴가 닫혀도 그 셸 창이 전경으로 남아 있으면 "전체화면" 판정이 계속된다. 사용자가 다른 앱 창을 클릭해 전경이 바뀌어야 해제된다. 사용자 관찰과 정확히 일치한다.
- 참고: `DOCK_RAISED:Shell_TrayWnd`가 75회 기록되었다. 작업표시줄에 가려지는 경우는 v2가 정상 복구하고 있다. 다만 09:45:26~29처럼 0.5초마다 연속으로 나오는 구간이 있으니 아래 3)의 제한을 넣는다.

## 수정

### 1) 셸 프로세스가 전경이면 전체화면이 아니다 (클래스 대신 실행 파일 이름으로 판정)
클래스 이름은 Windows 업데이트마다 바뀌므로 프로세스 이름으로 제외한다.

```csharp
static string GetExeNameByPid(uint pid)
{
    if (pid == 0) return "";
    IntPtr h = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid);
    if (h == IntPtr.Zero) return "";
    try
    {
        StringBuilder sb = new StringBuilder(520);
        int len = sb.Capacity;
        if (!QueryFullProcessImageNameW(h, 0, sb, ref len)) return "";
        return Path.GetFileName(sb.ToString()).ToLowerInvariant();
    }
    finally { CloseHandle(h); }
}

static bool IsShellProcess(string exe)
{
    return exe == "explorer.exe" || exe == "startmenuexperiencehost.exe" ||
           exe == "searchhost.exe" || exe == "searchapp.exe" ||
           exe == "shellexperiencehost.exe" || exe == "shellhost.exe" ||
           exe == "textinputhost.exe";
}

// 전경 창이 바뀔 때만 프로세스 이름을 다시 조회 (250ms마다 OpenProcess 하지 않음)
static IntPtr fsCacheHwnd = IntPtr.Zero;
static string fsCacheExe = "";
static string GetForegroundExeCached(IntPtr fg, uint fgPid)
{
    if (fg != fsCacheHwnd) { fsCacheHwnd = fg; fsCacheExe = GetExeNameByPid(fgPid); }
    return fsCacheExe;
}
```

`CheckFullscreen()`에서 `GetWindowThreadProcessId(fg, out fgPid)` 바로 뒤에 넣는다:

```csharp
if (IsShellProcess(GetForegroundExeCached(fg, fgPid)))
{
    return false; // 시작 메뉴·검색·알림 센터·작업표시줄·탐색기는 전체화면 앱이 아니다 (SHQueryUserNotificationState 분기도 건너뜀)
}
```

`IsRealBrowserWindow()`도 `GetExeNameByPid()`를 쓰도록 바꿔 중복 코드를 없앤다.

### 2) 전체화면 판정 이유를 기록 (다음에 또 오판하면 바로 원인을 알 수 있게)
`FULLSCREEN:1`을 출력하기 직전에 한 줄 더 출력한다. 전체화면에 들어갈 때만 나오므로 드물다.

```csharp
// FULLSCREEN:1 출력 직전
IntPtr fgw = GetForegroundWindow();
uint wpid = 0; GetWindowThreadProcessId(fgw, out wpid);
StringBuilder wc = new StringBuilder(256); GetClassName(fgw, wc, 256);
RECT wr; GetWindowRect(fgw, out wr);
int ns = 0; SHQueryUserNotificationState(out ns);
Console.WriteLine(string.Format("FULLSCREEN_WHY:{0}|{1}|{2},{3},{4},{5}|quns={6}",
    wc, GetExeNameByPid(wpid), wr.Left, wr.Top, wr.Right, wr.Bottom, ns));
```

main.js: `FULLSCREEN_WHY:`로 시작하는 줄은 `logDebug(line.trim())`만 한다.

### 3) 가려짐 복구 연속 실행 제한
`EnsureDockOnTop()`에서 올린 직후 다시 가려져 2초 안에 3회 넘게 올리게 되면, 5초 동안 쉬었다가 다시 확인한다. 작업표시줄과 서로 맨 위를 다투며 깜빡이는 것(사용자가 본 "간혹 깜빡임")을 막는다.

```csharp
static DateTime raiseWindowStart = DateTime.MinValue;
static int raiseCount = 0;
static DateTime raisePausedUntil = DateTime.MinValue;
// EnsureDockOnTop() 맨 앞
if (DateTime.UtcNow < raisePausedUntil) return;
// SetWindowPos 호출 직전
DateTime nowR = DateTime.UtcNow;
if ((nowR - raiseWindowStart).TotalSeconds > 2) { raiseWindowStart = nowR; raiseCount = 0; }
if (++raiseCount > 3) { raisePausedUntil = nowR.AddSeconds(5); return; }
```

## 검증 (각 3회, 설치본 기준)
1. Windows 키 → Esc
2. Windows 키 → 앱 하나 실행
3. 숨겨진 아이콘 열기 → Windows 키 → Esc
4. 검색(Win+S) → Esc, 알림 센터(Win+N) → Esc
5. **실제 전체화면 앱**(유튜브 전체화면 F11, 게임 하나)에서는 여전히 숨는지 확인. 셸 제외 때문에 진짜 전체화면 판정이 깨지면 안 된다.
6. `debug.log`에서 위 1~4 동안 `onFullscreenEnter`가 0회인지, 5에서는 `FULLSCREEN_WHY:`와 함께 나오는지 확인해 보고서에 그대로 붙인다.
7. 시작 메뉴가 열려 있는 동안 PulseDock이 작업표시줄에 계속 보이는지 따로 적는다(아래 "한계" 참고).

## 한계 — 시작 메뉴가 열려 있는 동안에도 계속 보이게 할 수 있는가
- 1)을 적용하면 PulseDock이 **스스로 숨는 일은 없어진다.** Esc 후 안 돌아오거나 다른 창을 눌러야 나오는 현상도 함께 사라진다.
- 다만 시작 메뉴가 **열려 있는 그 순간**에는, Windows가 시작 메뉴(와 작업표시줄)를 일반 프로그램이 올라갈 수 없는 더 높은 층에 둘 수 있다. 그때는 일반 앱이 어떤 명령을 써도 그 위로 올라갈 수 없다. 이 경우 v2의 가려짐 복구가 시작 메뉴를 닫는 즉시(0.5초 안) 다시 올린다.
- 시작 메뉴가 열려 있는 동안에도 반드시 보이게 하는 방법은 두 가지뿐이며, 둘 다 지금 단계에서는 권하지 않는다.
  1. PulseDock 창을 작업표시줄 창의 자식으로 끼워 넣는 방식(TrafficMonitor의 작업표시줄 모드 방식). 탐색기 프로세스와 묶이므로 한쪽이 멈추면 다른 쪽도 멈출 수 있다. Electron 투명 창에서는 렌더링이 깨질 위험이 크다.
  2. UIAccess 권한 앱으로 만드는 방식(화상 키보드가 시작 메뉴 위에 뜨는 원리). 코드 서명 인증서와 Program Files 설치가 필요하다.
- 검증 7의 결과를 보고 사용자가 결정한다. **사용자가 "진행"이라고 하기 전에는 위 두 방식을 구현하지 않는다.**
