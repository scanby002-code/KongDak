$p = Start-Process -FilePath ".\fullscreen_watcher.exe" -ArgumentList "99999" -PassThru -NoNewWindow -RedirectStandardOutput "fs_test.txt"
Start-Sleep -Milliseconds 800
Stop-Process -Id $p.Id -Force
Get-Content "fs_test.txt"
