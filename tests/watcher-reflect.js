// Runs a PowerShell snippet with the real fullscreen_watcher.exe loaded, so tests call the shipped code.
const { execFileSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const EXE = process.env.KONGDAK_WATCHER_EXE || path.join(__dirname, '..', 'fullscreen_watcher.exe');

function runWithWatcher(body) {
  const script = path.join(os.tmpdir(), `kongdak-test-${process.pid}-${Date.now()}.ps1`);
  const head = `
[Console]::OutputEncoding=[Text.Encoding]::UTF8
$ErrorActionPreference='Stop'
Add-Type -AssemblyName System.Drawing
$asm=[Reflection.Assembly]::Load([IO.File]::ReadAllBytes('${EXE.replace(/'/g, "''")}'))
$F=[Reflection.BindingFlags]'Static,NonPublic,Public'
$WT=$asm.GetTypes() | Where-Object { $_.GetMethod('ComputeStripRect',$F) } | Select-Object -First 1
function M($n){ $WT.GetMethod($n,$F) }
function SetF($n,$v){ $WT.GetField($n,$F).SetValue($null,$v) }
function GetF($n){ $WT.GetField($n,$F).GetValue($null) }
`;
  fs.writeFileSync(script, '\uFEFF' + head + body, 'utf8');
  try {
    return execFileSync('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', script], { encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 });
  } finally {
    fs.unlinkSync(script);
  }
}

module.exports = { runWithWatcher, EXE };
