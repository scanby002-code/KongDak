@echo off
title PulseDock Launcher
cd /d "%~dp0"
if exist "PulseDock.exe" (
  start "" "PulseDock.exe"
) else if exist "node_modules\electron\dist\electron.exe" (
  start "" "node_modules\electron\dist\electron.exe" .
) else (
  start "" node_modules\.bin\electron.cmd .
)
exit
