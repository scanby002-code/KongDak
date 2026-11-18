@echo off
title PulseDock Launcher
cd /d "%~dp0"
start "" node_modules\.bin\electron.cmd .
exit
