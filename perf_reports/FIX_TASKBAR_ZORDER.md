# 수정 요청: 작업표시줄·트레이를 누르면 PulseDock이 사라지는 문제

## 증상 (사용자 실측, 2026-11-29 16:51 빌드)
- 작업표시줄을 누르면 PulseDock이 사라진다.
- 숨겨진 아이콘(트레이 화살표)에서 PulseDock 아이콘을 누르면 다시 나타난다.
- 다시 숨겨진 아이콘 창을 열면 또 사라진다. 다른 조작이 생길 때마다 같은 일이 반복된다.

## 원인
- M2 보완 작업(2-8)에서 2초마다 `setAlwaysOnTop(true, 'screen-saver')`를 다시 호출하던 반복 동작을 지웠다.
- PulseDock은 `showInactive`로 떠서 포커스를 받지 않는다. 그래서 `blur` 이벤트가 오지 않는다.
- 작업표시줄·트레이 창은 PulseDock과 같은 최상위(TOPMOST) 창이다. 누르면 그 창들이 PulseDock 위로 올라오는데, 이후 PulseDock을 다시 올려 주는 계기가 없다.
- 트레이 아이콘을 누르면 다시 보이는 이유: 그 경로(`setFlyoutState`)에서만 `setAlwaysOnTop`이 호출되기 때문이다.

## 수정 방침
2초 주기 반복을 되살리지 않는다. 헬퍼가 이미 250ms마다 확인하는 전경 창 정보를 쓴다. **전경 창이 바뀔 때만** 이벤트를 보내고, 사용자가 작업표시줄·트레이를 쓰고 있는 동안에만 1초마다 다시 보낸다. 평소(다른 앱 사용 중, 전경 창 변화 없음)에는 추가 호출이 0회다.

### 1) fullscreen_watcher.cs

```csharp
static IntPtr lastFgHwnd = IntPtr.Zero;

static bool IsShellSurfaceClass(string cls)
{
    return cls == "Shell_TrayWnd" || cls == "Shell_SecondaryTrayWnd" ||
           cls == "NotifyIconOverflowWindow" || cls == "TopLevelWindowForOverflowXamlIsland" ||
           cls == "Windows.UI.Core.CoreWindow" || cls == "XamlExplorerHostIslandWindow";
}

// 메인 루프의 if (!lastFullscreen) { ... } 블록 맨 앞에 추가
IntPtr fgNow = GetForegroundWindow();
if (fgNow != IntPtr.Zero)
{
    uint fgPid = 0;
    GetWindowThreadProcessId(fgNow, out fgPid);
    if (fgPid != ownPid)
    {
        StringBuilder fgCls = new StringBuilder(256);
        GetClassName(fgNow, fgCls, 256);
        bool isShell = IsShellSurfaceClass(fgCls.ToString());
        // 전경 창이 바뀌었을 때 1회, 작업표시줄/트레이가 전경인 동안에는 1초마다
        if (fgNow != lastFgHwnd || (isShell && tickCounter % 4 == 0))
        {
            Console.WriteLine(isShell ? "FG_CHANGED:SHELL" : "FG_CHANGED:APP");
            Console.Out.Flush();
        }
    }
    lastFgHwnd = fgNow;
}
```

### 2) src/main.js

```js
function reassertTopmost() {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  if (!mainWindow.isVisible() || isFullscreenActive) return;
  mainWindow.setAlwaysOnTop(true, 'screen-saver');
}

// stdout 줄 처리부에 추가
} else if (line.startsWith('FG_CHANGED:')) {
  reassertTopmost();
  // 작업표시줄·시작 메뉴는 열리는 애니메이션 뒤에 자기 창을 다시 올리므로 한 번 더
  if (line.endsWith('SHELL')) setTimeout(reassertTopmost, 350);
}
```

- `setAlwaysOnTop`만 호출한다. `focus()`나 `show()`는 호출하지 않는다(포커스를 빼앗으면 안 된다).
- 전체화면일 때는 호출하지 않는다(기존 숨김 동작 유지).

## 검증
1. 설치본(또는 `dist\win-unpacked`)으로 다음을 각각 3회씩 해 보고 PulseDock이 계속 보이는지 확인한다.
   - 작업표시줄 빈 곳 클릭
   - 시작 버튼 클릭 → 닫기
   - 숨겨진 아이콘(트레이 화살표) 열기 → 닫기
   - 다른 앱 창을 클릭해 전환
2. 사라지면 0.5초 이내에 다시 나타나야 한다.
3. `test_spawn.ps1` 60초(유휴, 다른 앱 조작 없음)로 CPU가 이전(0.64~0.70%)과 같은지 재측정한다.
4. `debug.log`나 콘솔에 `FG_CHANGED` 수를 세어, 유휴 60초 동안 0~수 회인지 확인한다(매 틱 나오면 잘못된 것이다).
