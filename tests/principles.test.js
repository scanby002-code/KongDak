// The taskbar strip's sizes and gaps are fixed (project principle 1). If this fails, revert the code, not the test.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { runWithWatcher } = require('./watcher-reflect');

const src = fs.readFileSync(path.join(__dirname, '..', 'fullscreen_watcher.cs'), 'utf8');
const pkg = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'package.json'), 'utf8'));
const mainJs = fs.readFileSync(path.join(__dirname, '..', 'src', 'main.js'), 'utf8');

test('gaps, icon sizes and font sizes keep their values', () => {
  for (const line of [
    'int gap = (tier >= 2) ? Math.Max(2, (int)Math.Round(3.5 * vScale)) : Math.Max(3, (int)Math.Round(5.5 * vScale));',
    'stripRingBoxSize = Math.Max(18, (int)Math.Round(24.0 * vScale));',
    'stripNetDotSize = Math.Max(9, (int)Math.Round(10.0 * vScale));',
    'stripWeatherIconSize = Math.Max(12, (int)Math.Round(18.0 * vScale));',
    'stripInnerGap = Math.Max(2, (int)Math.Round(4.0 * vScale));',
    'stripOuterPad = Math.Max(3, (int)Math.Round(4.0 * vScale));',
    'double labelPx = 8.2 * vScale;',
    'double netPx = 9.5 * vScale;',
    'labelPx = Math.Max(labelPx, 10.0);',
    'netPx = Math.Max(netPx, 11.0);',
    'stripFontVal = new System.Drawing.Font("Segoe UI", (float)(11.0 * vScale), System.Drawing.FontStyle.Bold',
    'int rightMargin = Math.Max(2, (int)Math.Round(2.0 * scale));'
  ]) assert.ok(src.includes(line), line);
});

const ORDER = "$order=[Collections.Generic.List[string]]@('net','cpu','gpu','ram','disk','weather')";
const out = runWithWatcher(`
${ORDER}
SetF 'stripCpuMhzVal' 2400; SetF 'stripGpuTempVal' 45; SetF 'stripRamUsedMB' 14438; SetF 'stripRamTotMB' 16300
SetF 'stripModDisk' $true; SetF 'stripDiskDisplayMode' 'percent'; SetF 'stripTempStr' '8\u00B0C'
$vis=M 'GetStripVisualScale'; $build=M 'BuildTemplateFromOrder'
foreach($size in 'compact','normal','large'){ SetF 'stripSizeMode' $size; "SCALE|$size|"+$vis.Invoke($null,@([double]1.0)).ToString([Globalization.CultureInfo]::InvariantCulture) }
SetF 'stripSizeMode' 'normal'
function W($cond){ SetF 'stripWeatherCondStr' $cond; $a=@(0,[double]1.5,$order,$false,$true,$false,$true,$true,$false,$null); $w=$build.Invoke($null,$a); "$w,"+(($a[9]|ForEach-Object{ $_.Kind+':'+$_.Width }) -join ',') }
$first=W '\uD750\uB9BC'; "WEATHER|$first"; "WEATHER|"+(W '\uAD6C\uB984\uC870\uAE08'); "WEATHER|"+(W '\uD750\uB9BC')
foreach($v in @(0,'0 B/s',0),@(100,'999.9 KB/s',1023897)){ SetF 'stripCpuVal' $v[0]; SetF 'stripGpuVal' $v[0]; SetF 'stripRamVal' $v[0]; SetF 'stripRxStr' $v[1]; SetF 'stripTxStr' $v[1]; SetF 'stripNetRxBps' ([long]$v[2]); SetF 'stripNetTxBps' ([long]$v[2]); "STEADY|"+(W '\uD750\uB9BC') }
SetF 'stripRamTotMB' 16300; SetF 'stripWeatherCondStr' '\uB9D1\uC74C'
`).trim().split(/\r?\n/);
const pick = (k) => out.filter(l => l.startsWith(k + '|')).map(l => l.slice(k.length + 1));

test('size modes keep their factors', () => {
  assert.deepStrictEqual(pick('SCALE'), ['compact|0.85', 'normal|1', 'large|1.16']);
});

test('slots are not padded to a common width', () => {
  assert.ok(!/tryUniforms = [^;]*true/.test(src));
  const w = Object.fromEntries(pick('WEATHER')[0].split(',').slice(1).map(s => s.split(':')));
  assert.notStrictEqual(w.cpu, w.ram);
});

test('the weather slot follows its text both ways, other slots stay', () => {
  const [a, b, c] = pick('WEATHER');
  assert.ok(parseInt(b, 10) > parseInt(a, 10), `${a} -> ${b}`);
  assert.strictEqual(c, a);
});

test('changing numbers never moves a slot', () => {
  const s = pick('STEADY');
  assert.strictEqual(s[0], s[1]);
});

test('names that settings, autostart and updates depend on are unchanged', () => {
  assert.strictEqual(pkg.build.appId, 'com.pulsedock.app');
  assert.strictEqual(pkg.build.productName, 'KongDak');
  assert.strictEqual(pkg.build.nsis.artifactName, '${productName}-Setup-${version}.${ext}');
  assert.strictEqual(pkg.build.portable.artifactName, '${productName}-Portable-${version}.${ext}');
  assert.ok(mainJs.includes("'pulsedock-config.json'"));
  assert.ok(mainJs.includes("app.setAppUserModelId('com.pulsedock.app')"));
});
