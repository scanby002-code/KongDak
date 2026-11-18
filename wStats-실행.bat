@echo off
title wStat Launcher
cd /d "%~dp0"
start "" node_modules\.bin\electron.cmd .
exit
