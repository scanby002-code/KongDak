@echo off
chcp 65001 >nul
echo ========================================================
echo  [wStats] v1.0 복원 스크립트 (Restore to wStats)
echo ========================================================
echo 기존 wStats 코드로 안전하게 복원합니다...

taskkill /f /im electron.exe >nul 2>&1
taskkill /f /im fullscreen_watcher.exe >nul 2>&1
taskkill /f /im PulseDock.exe >nul 2>&1
taskkill /f /im wStats.exe >nul 2>&1
taskkill /f /im wStat.exe >nul 2>&1

xcopy /y /e /i "backup\wStats_v1.0\src" "src" >nul
copy /y "backup\wStats_v1.0\package.json" "package.json" >nul
copy /y "backup\wStats_v1.0\launcher.cs" "launcher.cs" >nul

echo.
echo wStats v1.0 복원이 완료되었습니다!
echo 'wStats-실행.bat' 또는 'wStats.exe'를 실행하시면 됩니다.
echo ========================================================
pause
