Add-Type @"
using System;
using System.Text;
using System.Runtime.InteropServices;
public class WinHelper {
    [DllImport("shell32.dll")]
    public static extern int SHQueryUserNotificationState(out int pquns);

    [DllImport("user32.dll")]
    public static extern IntPtr GetForegroundWindow();

    [DllImport("user32.dll")]
    public static extern bool GetWindowRect(IntPtr hWnd, out RECT lpRect);

    [DllImport("user32.dll")]
    public static extern int GetClassName(IntPtr hWnd, StringBuilder lpClassName, int nMaxCount);

    [StructLayout(LayoutKind.Sequential)]
    public struct RECT {
        public int Left;
        public int Top;
        public int Right;
        public int Bottom;
    }
}
"@

$state = 0
$hr = [WinHelper]::SHQueryUserNotificationState([ref]$state)
Write-Output "NotificationState: $state"

$fg = [WinHelper]::GetForegroundWindow()
$rect = New-Object WinHelper+RECT
[WinHelper]::GetWindowRect($fg, [ref]$rect)
$sb = New-Object System.Text.StringBuilder 256
[WinHelper]::GetClassName($fg, $sb, 256)
Write-Output "Foreground: hWnd=$fg Class=$($sb.ToString()) Rect=$($rect.Left),$($rect.Top),$($rect.Right),$($rect.Bottom)"
