// The strip must never cover the taskbar icons or the tray (fullscreen_watcher.cs: ResolveStripRoom, PlaceStripInRoom)
const test = require('node:test');
const assert = require('node:assert');
const { runWithWatcher } = require('./watcher-reflect');

const out = runWithWatcher(`
SetF 'stripCpuMhzVal' 2400; SetF 'stripGpuTempVal' 45; SetF 'stripRamUsedMB' 14438; SetF 'stripRamTotMB' 16300
SetF 'stripModDisk' $true; SetF 'stripDiskDisplayMode' 'percent'
$order=[Collections.Generic.List[string]]@('net','cpu','gpu','ram','disk','weather')
$build=M 'BuildWorstCaseTemplate'; $room=M 'ResolveStripRoom'; $place=M 'PlaceStripInRoom'
foreach($scale in 1.0,1.25,1.5,2.0){
  $widths=@()
  foreach($size in 'normal','tight','compact'){ SetF 'stripAutoSize' $size
    foreach($t in 0..4){ $a=@($t,[double]$scale,$order,$false,($t -le 1),($t -eq 0),$false,$null); $widths+=[int]$build.Invoke($null,$a) } }
  $trayW=[int](1920*$scale); $anchor=$trayW-[int](230*$scale); $margin=[Math]::Max(2,[int](2*$scale))
  foreach($al in 0,1){ foreach($pos in 'left','right','auto'){
    $eff=$pos; if($pos -eq 'auto'){ $eff=if($al -eq 0){'right'}else{'left'} }
    foreach($icons in 'few','many','full','over'){
      $need=@{few=300;many=1000;full=($anchor/$scale-20);over=($anchor/$scale)}[$icons]
      if($al -eq 0){ $il=0; $ir=[int]($need*$scale) } else { $mid=$trayW/2; $il=[int][Math]::Max(0,$mid-$need*$scale/2); $ir=[int][Math]::Min($anchor,$mid+$need*$scale/2) }
      foreach($uia in 1,0){ foreach($legacy in 'true','short'){
        $guard=if($legacy -eq 'true'){$ir+8}else{[int]($ir*0.7)}
        $a=@($al,$eff,$(if($uia){$il}else{-1}),$(if($uia){$ir}else{-1}),$guard,[int](6*$scale),$anchor,$margin,$null,0,0)
        $known=$room.Invoke($null,$a); $side=$a[8]; $lo=$a[9]; $hi=$a[10]
        $w=$widths | Where-Object { $_ -le $hi-$lo } | Select-Object -First 1
        if($w){ $x=$place.Invoke($null,[object[]]@([string]$side,[int]$lo,[int]$hi,[int]$w)) } else { $w=0; $x=-1 }
        "CASE|$scale|$al|$pos|$icons|$uia|$legacy|$known|$side|$x|$w|$il|$ir|$anchor"
      } }
    } } }
}
$b=M 'IsTaskbarIconButton'
$tests=@(
 @($true,'Taskbar.TaskListButtonAutomationPeer','Appid: X',1541.0,1607.0,3840,0),
 @($true,'ToggleButton','StartButton',0.0,83.0,3840,0),
 @($true,'ToggleButton','SearchButton',86.0,416.0,3840,0),
 @($true,'ToggleButton','TaskViewButton',416.0,480.0,3840,1),
 @($true,'SystemTray.NormalButton','NotifyItemIcon',1000.0,1048.0,3840,0),
 @($true,'ToggleButton','WidgetsButton',0.0,300.0,3840,1),
 @($true,'ToggleButton','WidgetsButton',3000.0,3300.0,3840,0),
 @($false,'PulseDockStrip','',2000.0,2600.0,3840,0))
foreach($t in $tests){ "ICON|"+$b.Invoke($null,[object[]]$t) }
$s=M 'StepIconExtent'
$a=@(-1,-1,0,900,[long]0,[long]5000); "STEP|"+$s.Invoke($null,$a)+"|"+$a[1]
$a=@(0,900,0,966,[long]0,[long]5000); "STEP|"+$s.Invoke($null,$a)+"|"+$a[1]
$a=@(0,966,0,900,[long]0,[long]5000); "STEP|"+$s.Invoke($null,$a)+"|"+$a[1]
$a2=@(0,966,0,900,$a[4],[long]5900); "STEP|"+$s.Invoke($null,$a2)+"|"+$a2[1]
$a3=@(0,966,0,900,$a[4],[long]6000); "STEP|"+$s.Invoke($null,$a3)+"|"+$a3[1]
$a4=@(0,966,0,966,$a[4],[long]5500); "STEP|"+$s.Invoke($null,$a4)+"|"+$a4[4]
`).trim().split(/\r?\n/);

const cases = out.filter(l => l.startsWith('CASE')).map(l => {
  const [, scale, al, pos, icons, uia, legacy, known, side, x, w, il, ir, anchor] = l.split('|');
  return { l, al: +al, pos, icons, uia: +uia, legacy, known: known === 'True', side, x: +x, w: +w, il: +il, ir: +ir, anchor: +anchor };
});

test('every alignment, position, scale and icon count is covered', () => {
  assert.strictEqual(cases.length, 4 * 2 * 3 * 4 * 2 * 2);
});

test('with readable icons the strip never overlaps icons or tray', () => {
  for (const c of cases.filter(c => c.uia)) {
    assert.ok(c.known, c.l);
    if (!c.w) continue; // hidden
    assert.ok(c.x + c.w <= c.il || c.x >= c.ir, `icons: ${c.l}`);
    assert.ok(c.x >= 0 && c.x + c.w <= c.anchor, `tray: ${c.l}`);
  }
});

test('the strip is hidden only when there is no room, and shown otherwise', () => {
  for (const c of cases.filter(c => c.uia)) {
    if (c.icons === 'few') assert.ok(c.w > 0, c.l);
    if (c.icons === 'over' && c.al === 0) assert.strictEqual(c.w, 0, c.l);
  }
});

test('without readable icons a left-aligned taskbar never gets the strip on the icon side', () => {
  for (const c of cases.filter(c => !c.uia && c.al === 0)) {
    assert.strictEqual(c.side, 'right', c.l);
    if (!c.w) continue;
    assert.ok(c.x + c.w <= c.anchor, c.l);
    if (c.legacy === 'true') assert.ok(c.x >= c.ir, c.l);
  }
});

test('icon buttons are told apart from tray, widgets and the strip', () => {
  assert.deepStrictEqual(out.filter(l => l.startsWith('ICON')).map(l => l.slice(5)),
    ['True', 'True', 'True', 'True', 'False', 'False', 'False', 'False']);
});

test('growing icons apply at once, freed room only after one second', () => {
  assert.deepStrictEqual(out.filter(l => l.startsWith('STEP')).map(l => l.slice(5)),
    ['True|900', 'True|966', 'False|966', 'False|966', 'True|900', 'False|0']);
});
