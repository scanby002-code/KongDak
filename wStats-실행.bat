@echo off
title wStats Launcher
cd /d "%~dp0"
start "" node_modules\.bin\electron.cmd .
exit
