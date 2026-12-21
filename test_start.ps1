$psi = New-Object System.Diagnostics.ProcessStartInfo
$psi.FileName = Join-Path $PSScriptRoot "node_modules\electron\dist\electron.exe"
$psi.Arguments = "."
$psi.WorkingDirectory = $PSScriptRoot
$psi.UseShellExecute = $true
$psi.WindowStyle = [System.Diagnostics.ProcessWindowStyle]::Hidden

$p = [System.Diagnostics.Process]::Start($psi)
Start-Sleep -Seconds 2
Get-Process -Id $p.Id -ErrorAction SilentlyContinue
