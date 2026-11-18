Add-Type @"
using System;
using System.Text;
using System.Runtime.InteropServices;
public class WindowFinder {
    public delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);
    [DllImport("user32.dll")]
    public static extern bool EnumWindows(EnumWindowsProc enumProc, IntPtr lParam);
    [DllImport("user32.dll", SetLastError = true, CharSet = CharSet.Auto)]
    public static extern int GetClassName(IntPtr hWnd, StringBuilder lpClassName, int nMaxCount);
    [DllImport("user32.dll", SetLastError = true, CharSet = CharSet.Auto)]
    public static extern int GetWindowText(IntPtr hWnd, StringBuilder lpString, int nMaxCount);
    [DllImport("user32.dll")]
    public static extern bool GetWindowRect(IntPtr hWnd, out RECT lpRect);
    [StructLayout(LayoutKind.Sequential)]
    public struct RECT { public int Left, Top, Right, Bottom; }
}
"@

$windows = New-Object System.Collections.ArrayList
[WindowFinder]::EnumWindows({
    param($hWnd, $lParam)
    $sbClass = New-Object System.Text.StringBuilder 256
    [WindowFinder]::GetClassName($hWnd, $sbClass, 256) | Out-Null
    $className = $sbClass.ToString()
    if ($className -match "Tray|Shell|Taskbar") {
        $sbText = New-Object System.Text.StringBuilder 256
        [WindowFinder]::GetWindowText($hWnd, $sbText, 256) | Out-Null
        $rect = New-Object WindowFinder+RECT
        [WindowFinder]::GetWindowRect($hWnd, [ref]$rect) | Out-Null
        Write-Output "Class: $className, Text: '$($sbText.ToString())', Rect: ($($rect.Left), $($rect.Top), $($rect.Right), $($rect.Bottom))"
    }
    return $true
}, [IntPtr]::Zero) | Out-Null
