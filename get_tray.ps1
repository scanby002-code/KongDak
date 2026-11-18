$code = @"
using System;
using System.Runtime.InteropServices;
public class WinRect {
  [DllImport("user32.dll")]
  public static extern IntPtr FindWindow(string lpClassName, string lpWindowName);
  [DllImport("user32.dll")]
  public static extern IntPtr FindWindowEx(IntPtr hwndParent, IntPtr hwndChildAfter, string lpszClass, string lpszWindow);
  [DllImport("user32.dll")]
  public static extern bool GetWindowRect(IntPtr hWnd, out RECT lpRect);
  [StructLayout(LayoutKind.Sequential)]
  public struct RECT {
    public int Left;
    public int Top;
    public int Right;
    public int Bottom;
  }
}
"@
Add-Type -TypeDefinition $code
$tray = [WinRect]::FindWindow("Shell_TrayWnd", $null)
$notify = [WinRect]::FindWindowEx($tray, [IntPtr]::Zero, "TrayNotifyWnd", $null)
$rect = New-Object WinRect+RECT
[WinRect]::GetWindowRect($notify, [ref]$rect)
Write-Output "TrayNotifyWnd: Left=$($rect.Left), Right=$($rect.Right), Width=$($rect.Right - $rect.Left)"

# Also let's check all children of Shell_TrayWnd
$child = [IntPtr]::Zero
while (($child = [WinRect]::FindWindowEx($tray, $child, $null, $null)) -ne [IntPtr]::Zero) {
  $cRect = New-Object WinRect+RECT
  [WinRect]::GetWindowRect($child, [ref]$cRect)
  Write-Output "Child: Left=$($cRect.Left), Right=$($cRect.Right), Width=$($cRect.Right - $cRect.Left)"
}
