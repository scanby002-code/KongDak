# 수정 요청 v2: 숨겨진 아이콘 → Windows 키 순서에서 PulseDock이 사라지는 문제

## 증상 (사용자 실측, 2026-11-29 18:20)
- 작업표시줄 단순 클릭은 이번 수정(`FIX_TASKBAR_ZORDER.md`)으로 해결되었다.
- **숨겨진 아이콘(트레이 화살표)을 연 다음 Windows 키를 누르면** PulseDock이 작업표시줄에서 사라진다.

## 로그로 확인한 사실 (`%APPDATA%\PulseDock\debug.log`, 09:18~09:20 UTC)
- 이 시간대에 `onFullscreenEnter`는 한 번도 없다. → 전체화면 오감지로 숨긴 것이 아니다.
- `FG_CHANGED:SHELL`이 1초마다, 전환 시 `FG_CHANGED:APP`도 정상으로 들어왔다. → 이벤트는 오고 `setAlwaysOnTop(true,'screen-saver')`도 호출되었다.
- **결론: 이미 최상위인 창에 `setAlwaysOnTop(true)`를 다시 불러도 작업표시줄 위로 다시 올라오지 않는 경우가 있다.** 이벤트 방식만으로는 부족하다.

## 수정 방침
"전경 창이 바뀌면 다시 올린다"(추측) 대신, **PulseDock이 실제로 가려졌는지 헬퍼가 직접 확인하고, 가려졌을 때만 헬퍼가 직접 `SetWindowPos(HWND_TOPMOST)`로 올린다.** 확인은 500ms마다 `WindowFromPoint` 3번(마이크로초 단위)이라 부하가 없다. 평소에는 올리는 호출이 0회다.

### 1) main.js — PulseDock 창 핸들을 헬퍼에 전달

```js
function sendDockHwnd() {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  const buf = mainWindow.getNativeWindowHandle();
  const hwnd = buf.length >= 8 ? buf.readBigUInt64LE(0) : BigInt(buf.readUInt32LE(0));
  sendWatcherCommand(`DOCK_HWND:${hwnd.toString()}`);
}
// startFullscreenWatcher()에서 SET_DISK / DISK_ON / PROCS_ON 명령을 보내는 곳 바로 뒤에 sendDockHwnd();
// (헬퍼가 재시작되어도 다시 전달됨)

// stdout 처리부: FG_CHANGED 분기는 삭제하고 아래로 교체
} else if (line.startsWith('DOCK_RAISED:')) {
  logDebug(line.trim()); // 실제로 가려져서 올렸을 때만 기록 (드묾)
}
```

- 기존 `FG_CHANGED` 처리와 매 이벤트 `logDebug`(1초마다 동기 파일 쓰기)는 삭제한다.
- `reassertTopmost()`는 남겨 두되 `blur`·전체화면 복귀 시점에서만 쓴다.

### 2) fullscreen_watcher.cs — 가려짐 확인 후 직접 올리기

```csharp
[StructLayout(LayoutKind.Sequential)] public struct POINT { public int X; public int Y; }
[DllImport("user32.dll")] static extern IntPtr WindowFromPoint(POINT p);
[DllImport("user32.dll")] static extern IntPtr GetAncestor(IntPtr hwnd, uint flags);
[DllImport("user32.dll", SetLastError = true)]
static extern bool SetWindowPos(IntPtr hWnd, IntPtr after, int x, int y, int cx, int cy, uint flags);
const uint GA_ROOT = 2;
static readonly IntPtr HWND_TOPMOST = new IntPtr(-1);
const uint SWP_NOSIZE = 0x1, SWP_NOMOVE = 0x2, SWP_NOACTIVATE = 0x10, SWP_NOOWNERZORDER = 0x200;

static long dockHwndValue = 0; // Interlocked로 읽고 씀 (stdin 스레드 → 메인 루프)

// 작업표시줄/트레이 계열만 대상. 시작 메뉴(Windows.UI.Core.CoreWindow)는 원래 PulseDock보다 위에 있어야 하므로 제외.
static bool IsTaskbarSurfaceClass(string cls)
{
    return cls == "Shell_TrayWnd" || cls == "Shell_SecondaryTrayWnd" ||
           cls == "NotifyIconOverflowWindow" || cls == "TopLevelWindowForOverflowXamlIsland" ||
           cls == "XamlExplorerHostIslandWindow";
}

static void EnsureDockOnTop()
{
    IntPtr dock = new IntPtr(Interlocked.Read(ref dockHwndValue));
    if (dock == IntPtr.Zero || !IsWindowVisible(dock)) return;
    RECT r;
    if (!GetWindowRect(dock, out r) || r.Right - r.Left < 30) return;
    int y = (r.Top + r.Bottom) / 2;
    int[] xs = { r.Left + 12, (r.Left + r.Right) / 2, r.Right - 12 };
    foreach (int x in xs)
    {
        POINT p; p.X = x; p.Y = y;
        IntPtr hit = WindowFromPoint(p);
        if (hit == IntPtr.Zero) continue;
        IntPtr root = GetAncestor(hit, GA_ROOT);
        if (root == IntPtr.Zero || root == dock) continue;
        StringBuilder cls = new StringBuilder(256);
        GetClassName(root, cls, 256);
        string c = cls.ToString();
        if (IsTaskbarSurfaceClass(c))
        {
            SetWindowPos(dock, HWND_TOPMOST, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE | SWP_NOOWNERZORDER);
            Console.WriteLine("DOCK_RAISED:" + c);
            Console.Out.Flush();
            return;
        }
    }
}

// stdin 스레드에 추가
else if (line.StartsWith("DOCK_HWND:"))
{
    long v;
    if (long.TryParse(line.Substring(10).Trim(), out v)) Interlocked.Exchange(ref dockHwndValue, v);
}

// 메인 루프 if (!lastFullscreen) 블록: FG_CHANGED 출력 코드를 삭제하고 아래로 교체
if (tickCounter % 2 == 0) // 500ms
{
    EnsureDockOnTop();
}
```

- 헬퍼는 `SetProcessDPIAware()` 상태라 `GetWindowRect`와 `WindowFromPoint` 좌표가 같은 물리 픽셀 기준이다(125/150% 배율에서도 맞음).
- 시작 메뉴가 열려 있는 동안에는 시작 메뉴가 위에 있는 것이 정상이므로 올리지 않는다. 시작 메뉴가 닫히고 작업표시줄이 PulseDock을 덮고 있으면 다음 500ms 안에 올린다.

### 3) 함께 고칠 시작 시 버그 (로그에서 발견)
08:26, 08:27 실행 기록에 `onFullscreenEnter: hiding PulseDock` 직후 `mainWindow shown via fallback timer` / `ready-to-show`가 이어진다. 시작 순간 전체화면으로 판정되어 숨겼는데, 시작용 표시 코드가 그 상태를 무시하고 다시 보여 준 것이다. 이때 `isFullscreenActive`가 `true`로 남아 있어 **최상위 재지정이 모두 건너뛰어지고 측정 주기도 5초로 늦어진다.**

```js
// createWindow()의 ready-to-show 와 400ms fallback 타이머 두 곳 모두
if (isFullscreenActive) return; // 전체화면 판정 중이면 보이지 않는다. 해제되면 onFullscreenExit()가 보여 준다.
```

## 검증
1. 아래 순서를 각각 3회 해 보고, PulseDock이 0.5초 안에 다시 보이는지 확인한다.
   - 숨겨진 아이콘 열기 → Windows 키 → Esc
   - 숨겨진 아이콘 열기 → 바탕화면 클릭
   - Windows 키 → 앱 실행
   - 작업표시줄 빈 곳 클릭, 시작 버튼 클릭
2. `debug.log`의 `DOCK_RAISED:` 기록에서 어떤 창 클래스가 PulseDock을 덮었는지 확인해 보고서에 적는다.
3. 유휴 60초 동안 `DOCK_RAISED:`가 0회인지 확인한다(가만히 있는데 계속 나오면 판정이 잘못된 것이다).
4. `test_spawn.ps1` 60초 CPU가 이전(0.64~0.70%)과 같은지 재측정한다.
