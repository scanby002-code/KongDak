Add-Type @"
using System;
using System.Runtime.InteropServices;
public class Win {
    [DllImport("user32.dll")]
    public static extern IntPtr FindWindow(string lpClassName, string lpWindowName);
}
"@

Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes

$hWnd = [Win]::FindWindow("Shell_TrayWnd", $null)
Write-Output "hWnd: $hWnd"
if ($hWnd -ne [IntPtr]::Zero) {
    $elem = [System.Windows.Automation.AutomationElement]::FromHandle($hWnd)
    Write-Output "Taskbar BoundingRectangle: $($elem.Current.BoundingRectangle)"
    
    $children = $elem.FindAll([System.Windows.Automation.TreeScope]::Descendants, [System.Windows.Automation.Condition]::TrueCondition)
    Write-Output "Found $($children.Count) descendants"
    foreach ($c in $children) {
        $rect = $c.Current.BoundingRectangle
        if ($rect.Width -gt 0 -and $rect.Height -gt 0) {
            Write-Output "Elem: Type=$($c.Current.ControlType.ProgrammaticName) Class='$($c.Current.ClassName)' Name='$($c.Current.Name)' Rect=$rect"
        }
    }
}
