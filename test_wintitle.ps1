Add-Type @"
using System;
using System.Text;
using System.Runtime.InteropServices;
public class WinTitle {
    [DllImport("user32.dll")] public static extern bool EnumWindows(EnumWindowsProc lpEnumFunc, IntPtr lParam);
    public delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);
    [DllImport("user32.dll")] public static extern int GetWindowText(IntPtr hWnd, StringBuilder lpString, int nMaxCount);
    [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint lpdwProcessId);
    [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr hWnd);
}
"@
[WinTitle]::EnumWindows({ param($hwnd, $lparam)
    if ([WinTitle]::IsWindowVisible($hwnd)) {
        $sb = New-Object System.Text.StringBuilder 256
        [WinTitle]::GetWindowText($hwnd, $sb, 256) | Out-Null
        $t = $sb.ToString()
        if ($t.Length -gt 0 -and $t -ne "Program Manager" -and $t -ne "wStat") {
            $pId = 0
            [WinTitle]::GetWindowThreadProcessId($hwnd, [ref]$pId) | Out-Null
            Write-Output "$pId : $t"
        }
    }
    return $true
}, [System.IntPtr]::Zero)
