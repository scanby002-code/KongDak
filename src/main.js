const { app, BrowserWindow, ipcMain, screen, Tray, Menu, nativeImage, clipboard } = require('electron');
const path = require('path');
const fs = require('fs');
const os = require('os');
const net = require('net');
const { exec, spawn, execFile } = require('child_process');
const si = require('systeminformation');

// App identity & clean custom data directory
app.setName('PulseDock');
const customUserData = path.join(app.getPath('appData'), 'PulseDock');
const legacyUserData1 = path.join(app.getPath('appData'), 'wStat');
const legacyUserData2 = path.join(app.getPath('appData'), 'wStats');
const legacyUserData3 = path.join(app.getPath('appData'), 'wStatus');

if (!fs.existsSync(customUserData)) {
  try { 
    fs.mkdirSync(customUserData, { recursive: true });
    // Migrate legacy config if exists (wStat, wStats, or wStatus)
    const legacyCfg1 = path.join(legacyUserData1, 'wstat-config.json');
    const legacyCfg2 = path.join(legacyUserData2, 'wstats-config.json');
    const legacyCfg3 = path.join(legacyUserData3, 'wstatus-config.json');
    const targetCfg = path.join(customUserData, 'pulsedock-config.json');

    if (fs.existsSync(legacyCfg1)) {
      fs.copyFileSync(legacyCfg1, targetCfg);
    } else if (fs.existsSync(legacyCfg2)) {
      fs.copyFileSync(legacyCfg2, targetCfg);
    } else if (fs.existsSync(legacyCfg3)) {
      fs.copyFileSync(legacyCfg3, targetCfg);
    }
  } catch (e) {}
}
app.setPath('userData', customUserData);

function logDebug(msg) {
  try {
    const userData = app.getPath('userData');
    const logPath = path.join(userData, 'debug.log');
    try {
      if (fs.existsSync(logPath) && fs.statSync(logPath).size > 1024 * 1024) {
        fs.writeFileSync(logPath, `[${new Date().toISOString()}] (log reset > 1MB)\n`);
      }
    } catch (_) {}
    fs.appendFileSync(logPath, `[${new Date().toISOString()}] ${msg}\n`);
  } catch (e) {}
}

// Prevent Chromium shader disk cache conflict errors on Windows
app.commandLine.appendSwitch('disable-gpu-shader-disk-cache');

// Single Instance Lock: Prevents duplicate process conflicts
const gotTheLock = app.requestSingleInstanceLock();
logDebug(`started, lock=${gotTheLock}, pid=${process.pid}`);

if (!gotTheLock) {
  app.quit();
  process.exit(0);
}

app.on('second-instance', () => {
  logDebug('second-instance triggered: restoring and displaying PulseDock');
  if (mainWindow && !mainWindow.isDestroyed()) {
    isFullscreenActive = false;
    mainWindow.setBounds(getTargetBounds(false));
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.showInactive();
    mainWindow.setAlwaysOnTop(true, 'screen-saver');
  } else {
    createWindow();
  }
});

let mainWindow = null;
let isFullscreenActive = false; // updateGpuMetrics 등에서 일찍 참조하므로 파일 상단에서 선언
let fullscreenWatcherProcess = null;
let tray = null;
let isFlyoutOpen = false;
let lastFlyoutOpenedTime = 0;
let isModalOpen = false;

function sendWatcherCommand(cmd) {
  if (fullscreenWatcherProcess && fullscreenWatcherProcess.stdin && !fullscreenWatcherProcess.stdin.destroyed) {
    try {
      fullscreenWatcherProcess.stdin.write(`${cmd}\r\n`);
    } catch (e) {}
  }
}

function setFlyoutState(open) {
  isFlyoutOpen = open;
  if (isFlyoutOpen) {
    lastFlyoutOpenedTime = Date.now();
    sendWatcherCommand('TABS_ON');
  } else {
    sendWatcherCommand('TABS_OFF');
  }
  if (mainWindow && !mainWindow.isDestroyed()) {
    const curBounds = mainWindow.getBounds();
    const currentPoint = {
      x: curBounds.x + Math.floor(curBounds.width / 2),
      y: curBounds.y + Math.floor(curBounds.height / 2)
    };
    const curDisplay = screen.getDisplayNearestPoint(currentPoint) || screen.getPrimaryDisplay();

    mainWindow.setBounds(getTargetBounds(isFlyoutOpen));
    mainWindow.webContents.send('toggle-flyout-state', {
      isOpen: isFlyoutOpen,
      workAreaHeight: curDisplay.workArea.height,
      scaleFactor: curDisplay.scaleFactor || 1
    });
    if (isFlyoutOpen) {
      mainWindow.focus();
    } else {
      mainWindow.setAlwaysOnTop(true, 'screen-saver');
    }
  }
}

function closeFlyout() {
  if (!isFlyoutOpen) return;
  setFlyoutState(false);
}

// Default configuration
const configPath = path.join(app.getPath('userData'), 'pulsedock-config.json');
let config = {
  mode: 'taskbar', // default to taskbar docking
  theme: 'cyber-neon', // 'cyber-neon' | 'sapphire' | 'emerald' | 'stealth-dark'
  bgMode: 'dark', // 'dark' | 'light' | 'system'
  lang: 'auto', // 'auto' | 'ko' | 'en'
  alwaysOnTop: true,
  autoStart: false, // Windows startup auto-run
  selectedDrive: 'C:',
  floatingPos: null,
  taskbarX: null,
  trayOffset: 263, // Calibrated: perfectly flush next to Windows 11 tray chevron (~12px margin)
  refreshRate: 1000,
  modules: { cpu: true, gpu: true, ram: true, net: true, weather: true }
};

// Load config
try {
  if (fs.existsSync(configPath)) {
    const data = JSON.parse(fs.readFileSync(configPath, 'utf8'));
    config = { ...config, ...data };
    // Migrate legacy or oversized test offset (365px created 102px blank space)
    if (config.trayOffset === 365 || !config.trayOffset) {
      config.trayOffset = 263;
    }
    saveConfig();
  }
} catch (e) {
  console.error('Failed to load config:', e);
}

function saveConfig() {
  try {
    fs.writeFileSync(configPath, JSON.stringify(config, null, 2), 'utf8');
  } catch (e) {
    console.error('Failed to save config:', e);
  }
}

function getAutoStartExecutablePath() {
  if (app.isPackaged) {
    return process.execPath;
  }
  const pulseExe = path.join(__dirname, '..', 'PulseDock.exe');
  if (fs.existsSync(pulseExe)) return pulseExe;
  const wstatsExe = path.join(__dirname, '..', 'wStats.exe');
  if (fs.existsSync(wstatsExe)) return wstatsExe;
  const rootExe = path.join(__dirname, '..', 'wStat.exe');
  if (fs.existsSync(rootExe)) return rootExe;
  return process.execPath;
}

function setAutoStart(enable) {
  config.autoStart = !!enable;
  saveConfig();

  const exeTarget = getAutoStartExecutablePath();

  // 1. Electron built-in LoginItemSettings
  try {
    app.setLoginItemSettings({
      openAtLogin: config.autoStart,
      path: exeTarget,
      args: app.isPackaged ? [] : [path.join(__dirname, '..')]
    });
  } catch (err) {
    console.error('setLoginItemSettings error:', err);
  }

  // 2. Windows Registry HKCU\Software\Microsoft\Windows\CurrentVersion\Run
  if (process.platform === 'win32') {
    if (config.autoStart) {
      const regCmd = `reg add "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run" /v "PulseDock" /t REG_SZ /d "\\"${exeTarget}\\"" /f`;
      exec(regCmd, (err) => {
        if (err) console.error('Failed to add registry run key:', err);
      });
    } else {
      exec('reg delete "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run" /v "PulseDock" /f', () => {});
      exec('reg delete "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run" /v "wStats" /f', () => {});
      exec('reg delete "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run" /v "wStat" /f', () => {});
    }
  }

  if (tray && typeof updateContextMenu === 'function') {
    updateContextMenu();
  }

  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('auto-start-changed', config.autoStart);
  }
}

function syncAutoStartState() {
  if (process.platform === 'win32') {
    exec('reg query "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run" /v "PulseDock"', (err, stdout) => {
      const regExists = !err && stdout && stdout.includes('PulseDock');
      if (regExists) {
        config.autoStart = true;
      } else if (config.autoStart) {
        setAutoStart(true);
        return;
      } else {
        config.autoStart = false;
      }
      saveConfig();
      if (tray && typeof updateContextMenu === 'function') {
        updateContextMenu();
      }
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('auto-start-changed', config.autoStart);
      }
    });
  }
}

// Cached Hardware Specs
let cachedCpuInfo = {
  brand: '12th Gen Intel(R) Core(TM) i5-12400F',
  speed: '2.50 GHz',
  cores: '6 코어 / 12 스레드'
};

async function updateCpuStaticInfo() {
  try {
    const c = await si.cpu();
    if (c) {
      let brand = c.brand || '12th Gen Intel Core i5-12400F';
      if (!brand.startsWith('12th Gen') && brand.includes('i5-12400F')) {
        brand = '12th Gen Intel(R) Core(TM) i5-12400F';
      }
      cachedCpuInfo.brand = brand;
      cachedCpuInfo.speed = c.speed ? `${c.speed} GHz` : '2.50 GHz';
      cachedCpuInfo.cores = `${c.physicalCores || 6} 코어 / ${c.cores || 12} 스레드`;
    }
  } catch (e) {}
}
updateCpuStaticInfo();

let cachedGpu = {
  model: 'NVIDIA GeForce RTX 2060 (12 GB)',
  usage: 0,
  temp: null,
  memUsedMB: 2786,
  memTotalMB: 12288,
  memUsedGB: '2.7',
  memTotalGB: '12.0'
};

function initGpuStaticInfo() {
  execFile('nvidia-smi', ['--query-gpu=name,memory.total', '--format=csv,noheader,nounits'], { windowsHide: true }, (err, stdout) => {
    if (!err && stdout) {
      const parts = stdout.trim().split(',');
      if (parts.length >= 2) {
        const model = parts[0].trim();
        const totalMB = parseInt(parts[1].trim(), 10) || 12288;
        const totalGB = Math.round(totalMB / 1024);
        cachedGpu.model = `${model} (${totalGB} GB)`;
        cachedGpu.memTotalMB = totalMB;
        cachedGpu.memTotalGB = (totalMB / 1024).toFixed(1);
      }
    }
  });
}
initGpuStaticInfo();

function updateGpuMetrics() {
  const visible = mainWindow && !mainWindow.isDestroyed() && mainWindow.isVisible();
  if (!visible || isFullscreenActive) {
    logDebug(`updateGpuMetrics skipped: visible=${visible}, fullscreen=${isFullscreenActive}`);
    return;
  }
  logDebug('updateGpuMetrics: executing nvidia-smi');
  execFile('nvidia-smi', ['--query-gpu=utilization.gpu,temperature.gpu,memory.used,memory.total', '--format=csv,noheader,nounits'], { windowsHide: true }, (err, stdout) => {
    if (!err && stdout) {
      const parts = stdout.trim().split(',');
      if (parts.length >= 4) {
        cachedGpu.usage = parseInt(parts[0].trim(), 10) || 0;
        cachedGpu.temp = parseInt(parts[1].trim(), 10) || null;
        const usedMB = parseInt(parts[2].trim(), 10) || 0;
        const totalMB = parseInt(parts[3].trim(), 10) || cachedGpu.memTotalMB;
        cachedGpu.memUsedMB = usedMB;
        cachedGpu.memUsedGB = (usedMB / 1024).toFixed(1);
        cachedGpu.memTotalMB = totalMB;
        cachedGpu.memTotalGB = (totalMB / 1024).toFixed(1);
      }
    }
  });
}
updateGpuMetrics();
setInterval(updateGpuMetrics, 5000);

// Weather Data Cache
let cachedWeather = {
  temp: 15,
  condition: '흐림',
  desc: '구름 많음',
  icon: 'cloudy',
  humidity: 78
};

async function fetchWeather() {
  try {
    const res = await fetch('https://wttr.in/?format=j1&lang=ko');
    if (res.ok) {
      const data = await res.json();
      const current = data.current_condition[0];
      const temp = parseInt(current.temp_C, 10);
      let desc = current.lang_ko && current.lang_ko[0] ? current.lang_ko[0].value : current.weatherDesc[0].value;
      
      let icon = 'cloudy';
      let condition = '흐림';
      const rawDesc = desc.toLowerCase();
      if (rawDesc.includes('맑') || rawDesc.includes('sun') || rawDesc.includes('clear')) {
        icon = 'sunny';
        condition = '맑음';
      } else if (rawDesc.includes('비') || rawDesc.includes('rain') || rawDesc.includes('drizzle')) {
        icon = 'rain';
        condition = '비';
      } else if (rawDesc.includes('눈') || rawDesc.includes('snow')) {
        icon = 'snow';
        condition = '눈';
      } else if (rawDesc.includes('안개') || rawDesc.includes('fog') || rawDesc.includes('mist')) {
        icon = 'fog';
        condition = '안개';
      }

      cachedWeather = {
        temp: isNaN(temp) ? 15 : temp,
        condition: condition,
        desc: desc,
        icon: icon,
        humidity: parseInt(current.humidity, 10) || 75
      };
    }
  } catch (e) {
    // Keep cached weather
  }
}

fetchWeather();
setInterval(fetchWeather, 15 * 60 * 1000);

// Network Adapter & Local IP Cache (via native os.networkInterfaces)
let cachedNetInfo = {
  iface: '이더넷',
  ip4: '192.168.0.210'
};

function updateNetInfo() {
  try {
    const ifaces = os.networkInterfaces();
    if (ifaces) {
      for (const [name, addrs] of Object.entries(ifaces)) {
        if (!addrs || !Array.isArray(addrs)) continue;
        const found = addrs.find(a => !a.internal && a.family === 'IPv4' && a.address !== '127.0.0.1');
        if (found) {
          cachedNetInfo = {
            iface: name,
            ip4: found.address
          };
          break;
        }
      }
    }
  } catch (e) {}
}
updateNetInfo();
setInterval(updateNetInfo, 30000);

// Disk Space Cache (via native fs.statfsSync, drive letters C~Z detected once at startup)
const driveLetters = 'CDEFGHIJKLMNOPQRSTUVWXYZ'.split('');
const detectedDrives = [];
for (const l of driveLetters) {
  try {
    fs.statfsSync(l + ':\\');
    detectedDrives.push(l + ':');
  } catch (e) {}
}

let cachedDisks = [];
function updateDiskSpace() {
  const disks = [];
  for (const mount of detectedDrives) {
    try {
      const s = fs.statfsSync(mount + '\\');
      const total = s.bsize * s.blocks;
      const free = s.bsize * s.bavail;
      const used = total - free;
      disks.push({
        mount,
        type: 'NTFS',
        sizeGB: Math.round(total / (1024 * 1024 * 1024)),
        usedGB: Math.round(used / (1024 * 1024 * 1024)),
        availableGB: Math.round(free / (1024 * 1024 * 1024)),
        usePercent: total > 0 ? Math.round((used / total) * 100) : 0
      });
    } catch (e) {}
  }
  if (disks.length > 0) {
    cachedDisks = disks;
  }
}
updateDiskSpace();
setInterval(updateDiskSpace, 30000);

// Latency Measurement (via native net.Socket TCP connect to 1.1.1.1:443, 10s interval, 2s timeout, overlap protection)
let isLatencyChecking = false;
let cachedLatency = 24;

function measureLatency() {
  if (isLatencyChecking) return;
  isLatencyChecking = true;
  const start = Date.now();
  const socket = new net.Socket();
  socket.setTimeout(2000);

  const cleanup = () => {
    socket.removeAllListeners();
    socket.destroy();
    isLatencyChecking = false;
  };

  socket.connect(443, '1.1.1.1', () => {
    cachedLatency = Math.round(Date.now() - start);
    cleanup();
  });

  socket.on('error', cleanup);
  socket.on('timeout', cleanup);
}
measureLatency();
setInterval(measureLatency, 10000);

// CPU Load Calculation (via native os.cpus previous vs current diff)
let lastCpuTimes = null;

function calculateCpuLoad() {
  const cpus = os.cpus();
  if (!cpus || cpus.length === 0) {
    return { current: 0, coresLoad: [] };
  }

  if (!lastCpuTimes || lastCpuTimes.length !== cpus.length) {
    lastCpuTimes = cpus.map(c => ({ ...c.times }));
    return { current: 0, coresLoad: cpus.map(() => 0) };
  }

  let totalIdle = 0;
  let totalTick = 0;
  const coresLoad = cpus.map((c, i) => {
    const prev = lastCpuTimes[i];
    const curr = c.times;
    const idle = curr.idle - prev.idle;
    const total = (curr.user - prev.user) + (curr.nice - prev.nice) +
                  (curr.sys - prev.sys) + (curr.irq - prev.irq) + idle;
    totalIdle += idle;
    totalTick += total;
    return total > 0 ? Math.min(100, Math.max(0, Math.round(((total - idle) / total) * 100))) : 0;
  });

  lastCpuTimes = cpus.map(c => ({ ...c.times }));
  const overall = totalTick > 0 ? Math.min(100, Math.max(0, Math.round(((totalTick - totalIdle) / totalTick) * 100))) : 0;
  return { current: overall, coresLoad };
}

const PILL_WIDTH = 480;
const PILL_HEIGHT = 40;
const DEFAULT_FLYOUT_HEIGHT = 560; // Compact natural height: fits Top 10 + footer without clipping
let dynamicFlyoutHeight = DEFAULT_FLYOUT_HEIGHT;

let dynamicTrayLeft = 0;
let cachedDiskSpeed = { drive: 'C:', readBytes: 0, writeBytes: 0 };
let cachedBrowserTabs = [];

function getTargetBounds(forFlyout = isFlyoutOpen) {
  let currentPoint = { x: 0, y: 0 };
  if (mainWindow && !mainWindow.isDestroyed()) {
    const curBounds = mainWindow.getBounds();
    currentPoint = {
      x: curBounds.x + Math.floor(curBounds.width / 2),
      y: curBounds.y + Math.floor(curBounds.height / 2)
    };
  } else {
    currentPoint = (screen.getCursorScreenPoint && screen.getCursorScreenPoint()) || { x: 0, y: 0 };
  }
  const display = screen.getDisplayNearestPoint(currentPoint) || screen.getPrimaryDisplay();
  const bounds = display.bounds;
  const workArea = display.workArea;

  const pillWidth = PILL_WIDTH;
  const pillHeight = PILL_HEIGHT;

  // Determine taskbar orientation
  const isTopTaskbar = workArea.y > bounds.y;
  const isLeftTaskbar = workArea.x > bounds.x;
  const isRightTaskbar = workArea.width < bounds.width && workArea.x === bounds.x;

  let taskbarHeight = bounds.height - workArea.height;
  if (taskbarHeight < 40) taskbarHeight = 40;

  // Dynamic Tray Tracking: Docks exactly 12px to the left of Windows 11 Tray chevron (TrayNotifyWnd)
  const scale = display.scaleFactor || 1;
  let logicalTrayLeft = dynamicTrayLeft;
  if (logicalTrayLeft > bounds.width) {
    logicalTrayLeft = Math.round(logicalTrayLeft / scale);
  }

  let defaultX;
  if (logicalTrayLeft > 500) {
    defaultX = logicalTrayLeft - 12 - pillWidth;
  } else {
    defaultX = bounds.x + bounds.width - 322 - pillWidth;
  }
  let x = (config.taskbarX !== null && config.taskbarX !== undefined) ? config.taskbarX : defaultX;
  // Ensure x is within screen bounds
  x = Math.max(bounds.x + 8, Math.min(x, bounds.x + bounds.width - pillWidth - 8));

  // The taskbar pill bar is strictly anchored in the taskbar:
  let pillY;
  if (isTopTaskbar) {
    const tbH = workArea.y - bounds.y;
    pillY = bounds.y + Math.floor((tbH - pillHeight) / 2);
  } else if (isLeftTaskbar || isRightTaskbar) {
    pillY = workArea.y + workArea.height - pillHeight - 8;
  } else {
    // Bottom taskbar
    const tbY = workArea.y + workArea.height;
    pillY = tbY + Math.floor((taskbarHeight - pillHeight) / 2);
  }

  if (forFlyout) {
    // Target height cannot exceed workArea.height - 16
    const maxAllowedHeight = Math.max(300, workArea.height - 16);
    const flyoutHeight = Math.min(dynamicFlyoutHeight, maxAllowedHeight);

    let y;
    if (isTopTaskbar) {
      y = pillY;
    } else {
      y = (pillY + pillHeight) - flyoutHeight;
      if (y < workArea.y + 8) {
        y = workArea.y + 8;
      }
    }
    return { x, y, width: pillWidth, height: flyoutHeight };
  } else {
    return { x, y: pillY, width: pillWidth, height: pillHeight };
  }
}

process.on('uncaughtException', (err) => {
  logDebug('uncaughtException: ' + (err ? err.stack || err : ''));
});

app.on('will-quit', () => {
  if (fullscreenWatcherProcess) {
    try { fullscreenWatcherProcess.kill(); } catch (e) {}
  }
  logDebug('will-quit');
});

app.on('before-quit', (e) => {
  logDebug('before-quit');
});

app.on('quit', (e, exitCode) => {
  logDebug('quit exitCode=' + exitCode);
});

process.on('exit', (code) => {
  logDebug('process.exit code=' + code);
});

let lastNetBytes = null;
let cachedNetRxSec = 0;
let cachedNetTxSec = 0;

function getWatcherExePath() {
  const candidates = [
    path.join(__dirname, '..', 'fullscreen_watcher.exe'),
    path.join(process.resourcesPath || '', 'fullscreen_watcher.exe'),
    path.join(path.dirname(process.execPath), 'fullscreen_watcher.exe'),
    path.join(__dirname, 'fullscreen_watcher.exe')
  ];
  for (const c of candidates) {
    if (fs.existsSync(c)) return c;
  }
  return null;
}

function startFullscreenWatcher() {
  const exePath = getWatcherExePath();
  if (!exePath) {
    console.warn('fullscreen_watcher.exe not found at any candidate path');
    return;
  }

  try {
    fullscreenWatcherProcess = spawn(exePath, [process.pid.toString()], {
      windowsHide: true,
      stdio: ['pipe', 'pipe', 'ignore']
    });
    if (fullscreenWatcherProcess.stdout) {
      fullscreenWatcherProcess.stdout.setEncoding('utf8');
    }

    if (config.selectedDrive && fullscreenWatcherProcess.stdin && !fullscreenWatcherProcess.stdin.destroyed) {
      try {
        fullscreenWatcherProcess.stdin.write(`SET_DISK:${config.selectedDrive}\r\n`);
      } catch (e) {}
    }
    sendWatcherCommand(isFlyoutOpen ? 'TABS_ON' : 'TABS_OFF');

    let buffer = '';
    fullscreenWatcherProcess.stdout.on('data', (data) => {
      buffer += data.toString();
      const lines = buffer.split(/\r?\n/);
      buffer = lines.pop();

      for (const line of lines) {
        if (line.includes('FULLSCREEN:1')) {
          onFullscreenEnter();
        } else if (line.includes('FULLSCREEN:0')) {
          onFullscreenExit();
        } else if (line.startsWith('TRAY_LEFT:')) {
          const tLeft = parseInt(line.substring(10), 10);
          if (tLeft > 200 && Math.abs(tLeft - dynamicTrayLeft) >= 2) {
            dynamicTrayLeft = tLeft;
            if (mainWindow && !mainWindow.isDestroyed() && config.taskbarX === null) {
              mainWindow.setBounds(getTargetBounds(isFlyoutOpen));
            }
          }
        } else if (line.startsWith('DISK_SPEED:')) {
          const parts = line.substring(11).split('|');
          if (parts.length >= 3) {
            cachedDiskSpeed = {
              drive: parts[0],
              readBytes: parseFloat(parts[1]) || 0,
              writeBytes: parseFloat(parts[2]) || 0
            };
          }
        } else if (line.startsWith('NET_BYTES:')) {
          const parts = line.substring(10).split('|');
          if (parts.length >= 2) {
            const rx = parseInt(parts[0], 10) || 0;
            const tx = parseInt(parts[1], 10) || 0;
            const now = Date.now();
            if (lastNetBytes) {
              const dt = Math.max(0.1, (now - lastNetBytes.time) / 1000);
              if (rx >= lastNetBytes.rx) {
                cachedNetRxSec = Math.round((rx - lastNetBytes.rx) / dt);
              }
              if (tx >= lastNetBytes.tx) {
                cachedNetTxSec = Math.round((tx - lastNetBytes.tx) / dt);
              }
            }
            lastNetBytes = { rx, tx, time: now };
          }
        } else if (line.startsWith('BROWSER_TABS:')) {
          try {
            const jsonStr = line.substring(13);
            cachedBrowserTabs = JSON.parse(jsonStr);
          } catch (e) {}
        }
      }
    });

    fullscreenWatcherProcess.on('exit', () => {
      fullscreenWatcherProcess = null;
      if (!app.isQuitting) {
        setTimeout(startFullscreenWatcher, 2000);
      }
    });
  } catch (err) {
    console.error('Failed to spawn fullscreen watcher:', err);
  }
}

function onFullscreenEnter() {
  if (isFullscreenActive) return;
  isFullscreenActive = true;
  logDebug('onFullscreenEnter: hiding PulseDock');
  if (mainWindow && !mainWindow.isDestroyed()) {
    if (isFlyoutOpen) closeFlyout();
    mainWindow.hide();
  }
  updateMetricsSchedule();
}

function onFullscreenExit() {
  if (!isFullscreenActive) return;
  isFullscreenActive = false;
  logDebug('onFullscreenExit: restoring PulseDock');
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.showInactive();
    mainWindow.setAlwaysOnTop(true, 'screen-saver');
  }
  updateMetricsSchedule();
}

function createWindow() {
  try {
    logDebug('createWindow start');
    const bounds = getTargetBounds(false);
    logDebug('bounds: ' + JSON.stringify(bounds));

    const icoPath = path.join(__dirname, '..', 'icon.ico');
    const pngPath = path.join(__dirname, '..', 'icon.png');
    const appIcon = fs.existsSync(icoPath) ? nativeImage.createFromPath(icoPath) : nativeImage.createFromPath(pngPath);

    mainWindow = new BrowserWindow({
      title: 'PulseDock',
      x: bounds.x,
      y: bounds.y,
      width: bounds.width,
      height: bounds.height,
      frame: false,
      transparent: true,
      backgroundColor: '#00000000', // 100% transparent backing: eliminates square/rectangular corner smudge
      alwaysOnTop: config.alwaysOnTop,
      skipTaskbar: true,
      resizable: false,
      hasShadow: false,
      icon: appIcon,
      show: false,
      webPreferences: {
        preload: path.join(__dirname, 'preload.js'),
        contextIsolation: true,
        nodeIntegration: false
      }
    });
    logDebug('BrowserWindow created');

    mainWindow.loadFile(path.join(__dirname, 'renderer', 'index.html'));
    logDebug('loadFile called');

    mainWindow.webContents.on('did-fail-load', (e, code, desc) => {
      logDebug('did-fail-load: ' + desc);
    });
    mainWindow.webContents.on('render-process-gone', (e, details) => {
      logDebug('render-process-gone: ' + JSON.stringify(details));
    });
    mainWindow.webContents.on('console-message', (e, level, message, line, sourceId) => {
      logDebug('console: ' + message + ' (' + line + ')');
    });

    // Immediately show inactive on launch so it renders above taskbar without stealing focus
    mainWindow.once('ready-to-show', () => {
      mainWindow.showInactive();
      mainWindow.setAlwaysOnTop(true, 'screen-saver');
      logDebug('mainWindow shown via ready-to-show');
    });

    // Fallback ensure visible
    setTimeout(() => {
      if (mainWindow && !mainWindow.isDestroyed() && !mainWindow.isVisible()) {
        mainWindow.showInactive();
        mainWindow.setAlwaysOnTop(true, 'screen-saver');
        logDebug('mainWindow shown via fallback timer');
      }
    }, 400);

    // Auto-close flyout when user clicks outside (loses focus)
    mainWindow.on('blur', () => {
      if (isFlyoutOpen && !isModalOpen) {
        if (Date.now() - lastFlyoutOpenedTime > 200) {
          closeFlyout();
        }
      }
      if (mainWindow && !mainWindow.isDestroyed() && mainWindow.isVisible() && !isFullscreenActive) {
        mainWindow.setAlwaysOnTop(true, 'screen-saver');
      }
    });

    setInterval(() => {
      if (mainWindow && !mainWindow.isDestroyed() && mainWindow.isVisible() && !isFullscreenActive) {
        mainWindow.setAlwaysOnTop(true, 'screen-saver');
      }
    }, 2000);

    mainWindow.on('closed', () => {
      logDebug('mainWindow closed');
    });

    createTray();
    syncAutoStartState();
    startFullscreenWatcher();
    logDebug('createTray and fullscreen watcher finished');
  } catch (err) {
    logDebug('createWindow error: ' + (err ? err.stack || err : ''));
  }
}

function getAssetPath(filename) {
  if (process.resourcesPath) {
    const resPath = path.join(process.resourcesPath, filename);
    if (fs.existsSync(resPath)) return resPath;
  }
  const appRootPath = path.join(__dirname, '..', filename);
  if (fs.existsSync(appRootPath)) return appRootPath;
  return path.join(__dirname, filename);
}

function createTray() {
  if (tray) return;
  try {
    const trayIcoPath = getAssetPath('tray-icon.ico');
    const trayPngPath = getAssetPath('tray-icon.png');
    const icoPath = getAssetPath('icon.ico');
    const pngPath = getAssetPath('icon.png');
    
    let targetPath = null;
    if (fs.existsSync(trayIcoPath)) targetPath = trayIcoPath;
    else if (fs.existsSync(trayPngPath)) targetPath = trayPngPath;
    else if (fs.existsSync(icoPath)) targetPath = icoPath;
    else if (fs.existsSync(pngPath)) targetPath = pngPath;

    logDebug(`createTray targetPath: ${targetPath}`);
    let icon = null;
    if (targetPath) {
      icon = nativeImage.createFromPath(targetPath);
    }
    if (!icon || icon.isEmpty()) {
      const buf = createDefaultTrayIconBuffer();
      icon = nativeImage.createFromBuffer(buf, { width: 16, height: 16 });
    } else {
      const size = icon.getSize();
      if (size.width > 32 || size.height > 32) {
        icon = icon.resize({ width: 32, height: 32, quality: 'best' });
      }
    }

    tray = new Tray(icon);
    tray.setToolTip(config.lang === 'en' ? 'PulseDock - Windows Hardware Monitor' : 'PulseDock - 실시간 시스템 상태 툴바');

    const updateContextMenu = () => {
      const isEn = config.lang === 'en';
      const contextMenu = Menu.buildFromTemplate([
        {
          label: 'PulseDock v1.0',
          enabled: false
        },
        { type: 'separator' },
        {
          label: isEn ? 'Open Detailed Flyout' : '상세 정보 창 열기/닫기',
          click: () => {
            setFlyoutState(!isFlyoutOpen);
          }
        },
        {
          label: isEn ? 'Reset to Default Position' : '기본 위치로 재설정 (트레이 옆 밀착)',
          click: () => {
            config.taskbarX = null;
            config.trayOffset = 263;
            saveConfig();
            mainWindow.setBounds(getTargetBounds(isFlyoutOpen));
          }
        },
        {
          label: isEn ? 'Language (언어)' : '언어 선택 (Language)',
          submenu: [
            {
              label: '한국어 (Korean)',
              type: 'radio',
              checked: config.lang !== 'en',
              click: () => {
                config.lang = 'ko';
                saveConfig();
                updateContextMenu();
                if (mainWindow) mainWindow.webContents.send('set-lang-from-main', 'ko');
              }
            },
            {
              label: 'English',
              type: 'radio',
              checked: config.lang === 'en',
              click: () => {
                config.lang = 'en';
                saveConfig();
                updateContextMenu();
                if (mainWindow) mainWindow.webContents.send('set-lang-from-main', 'en');
              }
            }
          ]
        },
        {
          label: isEn ? 'Position Fine-Tuning' : '툴바 위치 미세 조정',
          submenu: [
            {
              label: isEn ? 'Reset to Default (12px to Tray)' : '기본 밀착 위치로 재설정 (트레이 옆 12px)',
              click: () => {
                config.taskbarX = null;
                config.trayOffset = 263;
                saveConfig();
                mainWindow.setBounds(getTargetBounds(isFlyoutOpen));
              }
            },
            {
              label: isEn ? 'Move Right (+10px)' : '오른쪽으로 10px 이동 (더 밀착)',
              click: () => {
                const b = mainWindow.getBounds();
                config.taskbarX = b.x + 10;
                saveConfig();
                mainWindow.setBounds(getTargetBounds(isFlyoutOpen));
              }
            },
            {
              label: isEn ? 'Move Left (-10px)' : '왼쪽으로 10px 이동 (간격 넓힘)',
              click: () => {
                const b = mainWindow.getBounds();
                config.taskbarX = b.x - 10;
                saveConfig();
                mainWindow.setBounds(getTargetBounds(isFlyoutOpen));
              }
            }
          ]
        },
        {
          label: isEn ? 'Always on Top' : '항상 위에 표시 (Always on Top)',
          type: 'checkbox',
          checked: config.alwaysOnTop,
          click: (menuItem) => setAlwaysOnTop(menuItem.checked)
        },
        {
          label: isEn ? 'Start with Windows' : '윈도우 시작 시 자동 실행',
          type: 'checkbox',
          checked: !!config.autoStart,
          click: (menuItem) => setAutoStart(menuItem.checked)
        },
        { type: 'separator' },
        {
          label: isEn ? 'Quit PulseDock' : 'PulseDock 종료 (Quit)',
          click: () => {
            logDebug('Quit PulseDock clicked from tray menu');
            app.isQuitting = true;
            if (tray) {
              try { tray.destroy(); } catch (_) {}
              tray = null;
            }
            if (fullscreenWatcherProcess) {
              try {
                sendWatcherCommand('QUIT');
                fullscreenWatcherProcess.kill();
              } catch (_) {}
            }
            app.quit();
          }
        }
      ]);
      tray.setContextMenu(contextMenu);
    };

    updateContextMenu();

    tray.on('click', () => {
      if (mainWindow) {
        if (!mainWindow.isVisible()) {
          mainWindow.showInactive();
          mainWindow.setAlwaysOnTop(true, 'screen-saver');
        } else {
          setFlyoutState(!isFlyoutOpen);
        }
      }
    });
  } catch (err) {
    logDebug('createTray error: ' + (err ? err.message || err : ''));
    console.error('Tray creation error:', err);
    setTimeout(() => {
      if (!tray) createTray();
    }, 2000);
  }
}

// Generate simple 16x16 PNG/RGBA icon for tray
function createDefaultTrayIconBuffer() {
  const size = 16;
  const buffer = Buffer.alloc(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const idx = (y * size + x) * 4;
      const dist = Math.hypot(x - 7.5, y - 7.5);
      if (dist <= 6.5) {
        // Cyan / Blue neon gradient
        buffer[idx] = 0;       // R
        buffer[idx + 1] = 242; // G
        buffer[idx + 2] = 254; // B
        buffer[idx + 3] = dist > 5.5 ? 160 : 255; // A
      } else {
        buffer[idx + 3] = 0;
      }
    }
  }
  return buffer;
}

function setMode(newMode) {
  config.mode = newMode;
  saveConfig();
  const bounds = getTargetBounds();
  mainWindow.setBounds(bounds);
  if (tray) {
    tray.emit('click');
  }
  mainWindow.webContents.send('config-changed', config);
}

function setAlwaysOnTop(enabled) {
  config.alwaysOnTop = enabled;
  mainWindow.setAlwaysOnTop(enabled);
  saveConfig();
}

// IPC Handlers
ipcMain.on('toggle-flyout', (event, expand) => {
  setFlyoutState(expand);
});

ipcMain.on('set-modal-open', (event, isOpen) => {
  isModalOpen = !!isOpen;
});

ipcMain.on('update-flyout-height', (event, newHeight) => {
  if (typeof newHeight === 'number' && newHeight >= 350 && newHeight <= 1300) {
    if (Math.abs(dynamicFlyoutHeight - newHeight) >= 2) {
      dynamicFlyoutHeight = newHeight;
      if (isFlyoutOpen && mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.setBounds(getTargetBounds(true));
      }
    }
  }
});

ipcMain.on('set-bg-mode', (event, mode) => {
  if (['dark', 'light', 'system'].includes(mode)) {
    config.bgMode = mode;
    saveConfig();
  }
});

ipcMain.on('copy-to-clipboard', (event, text) => {
  if (text) {
    clipboard.writeText(text);
  }
});

ipcMain.on('set-refresh-rate', (event, rate) => {
  const r = parseInt(rate, 10);
  if (r >= 500 && r <= 5000) {
    config.refreshRate = r;
    saveConfig();
    restartMetricsInterval();
  }
});

ipcMain.on('set-modules', (event, modules) => {
  if (modules && typeof modules === 'object') {
    config.modules = { ...config.modules, ...modules };
    saveConfig();
  }
});

ipcMain.on('set-lang', (event, lang) => {
  if (['ko', 'en', 'auto'].includes(lang)) {
    config.lang = lang;
    saveConfig();
    if (tray) {
      // updateContextMenu will re-render tray menu
      tray.setToolTip(lang === 'en' ? 'PulseDock - Windows Hardware Monitor' : 'PulseDock - 윈도우 작업표시줄 하드웨어 모니터');
    }
  }
});

ipcMain.on('set-mode', (event, mode) => {
  setMode(mode);
});

ipcMain.on('set-always-on-top', (event, enabled) => {
  setAlwaysOnTop(enabled);
});

ipcMain.on('set-auto-start', (event, enabled) => {
  setAutoStart(enabled);
});

ipcMain.handle('get-auto-start', () => {
  return config.autoStart;
});

ipcMain.on('minimize-window', () => {
  if (mainWindow) mainWindow.minimize();
});

ipcMain.on('close-window', () => {
  app.quit();
});

ipcMain.on('set-selected-drive', (event, drive) => {
  if (drive && typeof drive === 'string') {
    config.selectedDrive = drive;
    saveConfig();
    if (fullscreenWatcherProcess && fullscreenWatcherProcess.stdin && !fullscreenWatcherProcess.stdin.destroyed) {
      try {
        fullscreenWatcherProcess.stdin.write(`SET_DISK:${drive}\r\n`);
      } catch (e) {}
    }
    collectMetrics();
  }
});

ipcMain.handle('get-config', () => {
  return config;
});

let saveConfigTimer = null;
function debouncedSaveConfig() {
  if (saveConfigTimer) clearTimeout(saveConfigTimer);
  saveConfigTimer = setTimeout(() => {
    saveConfig();
  }, 400);
}

ipcMain.on('nudge-taskbar-x', (event, deltaX) => {
  // Disabled: Toolbar is permanently fixed and docked next to the tray
});

ipcMain.on('update-taskbar-x', (event, newX) => {
  if (!mainWindow) return;
  const primaryDisplay = screen.getPrimaryDisplay();
  const bounds = primaryDisplay.bounds;
  const pillWidth = PILL_WIDTH;
  
  const clampedX = Math.max(0, Math.min(bounds.width - pillWidth, newX));
  config.taskbarX = clampedX;
  saveConfig();
  
  mainWindow.setBounds(getTargetBounds(isFlyoutOpen));
});

function getSystemProcessProtection(name, pid) {
  const pName = (name || '').toLowerCase();
  const nPid = parseInt(pid, 10) || 0;

  if (nPid <= 4 || pName === 'system' || pName === 'system idle process' || pName === 'registry') {
    return {
      isProtected: true,
      reason: '윈도우 OS 커널 및 시스템 하드웨어 인터럽트 관리 프로세스입니다. 강제 종료 시 즉시 블루스크린이 발생하므로 종료할 수 없습니다.'
    };
  }

  if (pName === 'explorer.exe' || pName === 'explorer') {
    return {
      isProtected: true,
      reason: '윈도우 탐색기 및 작업표시줄 핵심 셸(Shell)입니다. 강제 종료 시 바탕화면과 작업표시줄이 사라지고 컴퓨터가 먹통이 되므로 안전을 위해 강제 종료가 차단되었습니다.'
    };
  }

  if (pName === 'dwm.exe' || pName === 'dwm') {
    return {
      isProtected: true,
      reason: '바탕 화면 창 관리자(Desktop Window Manager)입니다. 모든 그래픽 합성 및 화면 렌더링을 총괄하므로 종료 시 화면 블랙아웃이 발생하여 보호됩니다.'
    };
  }

  if (pName === 'csrss.exe' || pName === 'csrss') {
    return {
      isProtected: true,
      reason: '클라이언트-서버 런타임 하위 시스템(CSRSS)입니다. 윈도우 필수 서브시스템으로 종료 시 즉시 블루스크린(BSOD)이 발생합니다.'
    };
  }

  if (pName === 'smss.exe' || pName === 'smss') {
    return {
      isProtected: true,
      reason: '윈도우 세션 관리자(SMSS) 시스템 프로세스입니다. 종료 시 즉각적인 시스템 정지(BSOD)가 발생합니다.'
    };
  }

  if (pName === 'services.exe' || pName === 'services') {
    return {
      isProtected: true,
      reason: '윈도우 서비스 제어 관리자(Services)입니다. 백그라운드 필수 시스템 서비스 전체를 총괄하므로 종료할 수 없습니다.'
    };
  }

  if (pName === 'lsass.exe' || pName === 'lsass') {
    return {
      isProtected: true,
      reason: '로컬 보안 인증 하위 시스템(LSASS)입니다. 종료 시 윈도우 보안 정책에 의해 강제 자동 재부팅이 실행됩니다.'
    };
  }

  if (pName === 'wininit.exe' || pName === 'wininit') {
    return {
      isProtected: true,
      reason: '윈도우 시작 초기화 프로세스(WinInit)입니다. 윈도우 핵심 서비스의 상위 프로세스로 강제 종료가 차단되었습니다.'
    };
  }

  if (pName === 'winlogon.exe' || pName === 'winlogon') {
    return {
      isProtected: true,
      reason: '윈도우 사용자 로그온 프로세스(WinLogon)입니다. 종료 시 사용자 세션이 강제 종료되거나 블루스크린이 발생합니다.'
    };
  }

  if (pName === 'svchost.exe' || pName === 'svchost') {
    return {
      isProtected: true,
      reason: '윈도우 서비스 호스트(svchost)입니다. RPC, DCOM, 오디오, 네트워크 등 OS 필수 서비스가 상주하여 보호됩니다.'
    };
  }

  if (pName === 'sihost.exe' || pName === 'sihost') {
    return {
      isProtected: true,
      reason: '셸 인프라 호스트(Shell Infrastructure Host)입니다. 작업표시줄 UI와 시작 메뉴 작동에 필수적입니다.'
    };
  }

  if (pName === 'taskhostw.exe' || pName === 'taskhostw') {
    return {
      isProtected: true,
      reason: '윈도우 작업 호스트(Task Host)입니다. OS 주요 이벤트와 백그라운드 태스크를 총괄합니다.'
    };
  }

  if (pName === 'fontdrvhost.exe' || pName === 'fontdrvhost') {
    return {
      isProtected: true,
      reason: '유저 모드 폰트 드라이버 호스트입니다. 종료 시 글꼴 렌더링 락이 걸립니다.'
    };
  }

  if (pName.includes('pulsedock')) {
    return {
      isProtected: true,
      reason: '현재 구동 중인 PulseDock 모니터링 본체입니다. 펄스닥 종료를 원하시면 트레이 아이콘 우클릭 후 [종료]를 선택하세요.'
    };
  }

  return {
    isProtected: false,
    reason: ''
  };
}

ipcMain.handle('kill-process', async (event, pid) => {
  try {
    const targetPid = parseInt(pid, 10);
    const found = cachedTopProcesses.find(p => p.pid === targetPid);
    const targetName = found ? found.name : '';
    const protection = getSystemProcessProtection(targetName, targetPid);

    if (protection.isProtected) {
      logDebug(`Refused kill of protected system process PID ${targetPid} (${targetName}): ${protection.reason}`);
      return {
        success: false,
        isProtected: true,
        error: protection.reason || '시스템 필수 프로세스는 안전을 위해 강제 종료할 수 없습니다.'
      };
    }

    process.kill(targetPid, 'SIGKILL');
    return { success: true };
  } catch (err) {
    return { success: false, error: err.message };
  }
});

// Real Metrics Collection Loop
let tickCount = 0;
let cachedTopProcesses = [];

function resolveProcessRole(name, cmd = '', pPath = '') {
  const lowerName = (name || '').toLowerCase();
  const lowerCmd = (cmd || '').toLowerCase();

  if (lowerName.includes('chrome') || lowerName.includes('msedge') || lowerName.includes('whale') || lowerName.includes('brave')) {
    if (lowerCmd.includes('--type=renderer')) {
      if (lowerCmd.includes('--extension-process')) return { role: '확장 프로그램 (Extension)', short: '확장', isSub: true };
      if (lowerCmd.includes('--top-chrome-webui') || lowerCmd.includes('--webui')) return { role: '브라우저 내부 UI', short: 'UI', isSub: true };
      return { role: '웹 페이지 탭 (Web Tab)', short: '탭', isSub: true };
    }
    if (lowerCmd.includes('--type=gpu-process')) return { role: 'GPU 그래픽 가속', short: 'GPU', isSub: true };
    if (lowerCmd.includes('--type=utility')) {
      if (lowerCmd.includes('network.mojom')) return { role: '네트워크 서비스', short: '네트워크', isSub: true };
      if (lowerCmd.includes('storage.mojom')) return { role: '스토리지 캐시', short: '스토리지', isSub: true };
      if (lowerCmd.includes('audio')) return { role: '오디오 엔진', short: '오디오', isSub: true };
      return { role: '유틸리티 보조 프로세스', short: '보조', isSub: true };
    }
    if (lowerCmd.includes('--type=crashpad-handler')) return { role: '오류 보고 핸들러', short: '오류', isSub: true };
    return { role: '메인 브라우저 창 (Main Window)', short: '메인', isSub: false };
  }

  if (lowerName.includes('code') || lowerName.includes('cursor') || lowerName.includes('antigravity') || lowerName.includes('electron')) {
    if (lowerCmd.includes('--type=renderer')) return { role: '에디터 작업창 (Editor UI)', short: '화면', isSub: true };
    if (lowerCmd.includes('extensionhost')) return { role: '확장 플러그인 호스트', short: '플러그인', isSub: true };
    if (lowerCmd.includes('filewatcher')) return { role: '파일 감시 서비스', short: '감시', isSub: true };
    if (lowerCmd.includes('ptyhost')) return { role: '통합 터미널 호스트', short: '터미널', isSub: true };
    return { role: '메인 개발 에디터', short: '메인', isSub: false };
  }

  if (lowerName.includes('claude')) {
    if (lowerCmd.includes('--type=renderer')) return { role: '클로드 대화창 (UI)', short: '대화창', isSub: true };
    if (lowerCmd.includes('--type=gpu-process')) return { role: 'GPU 그래픽 가속', short: 'GPU', isSub: true };
    return { role: 'Claude 메인 앱', short: '메인', isSub: false };
  }

  if (lowerName.includes('explorer')) return { role: '윈도우 탐색기 / 작업표시줄 (Shell)', short: '탐색기', isSub: false };
  if (lowerName.includes('msmpeng')) return { role: 'Microsoft Defender 백신', short: '보안', isSub: false };
  if (lowerName.includes('searchhost')) return { role: 'Windows 검색 인덱서', short: '검색', isSub: true };
  if (lowerName.includes('startmenuexperiencehost')) return { role: '윈도우 시작 메뉴 호스트', short: '시작', isSub: true };
  if (lowerName.includes('taskmgr')) return { role: '작업 관리자', short: '관리', isSub: false };

  return { role: pPath ? pPath.split('\\').pop() : '응용 프로그램', short: '', isSub: false };
}

let isCollectingMetrics = false;
let isProcessesChecking = false;
let lastProcessesCheckTime = 0;
let metricsInterval = null;
let currentMetricsIntervalMs = 1000;

function updateMetricsSchedule() {
  const isHiddenOrFullscreen = isFullscreenActive || !mainWindow || mainWindow.isDestroyed() || !mainWindow.isVisible();
  const desiredMs = isHiddenOrFullscreen ? 5000 : (config.refreshRate || 1000);
  if (desiredMs !== currentMetricsIntervalMs || !metricsInterval) {
    if (metricsInterval) clearInterval(metricsInterval);
    currentMetricsIntervalMs = desiredMs;
    metricsInterval = setInterval(collectMetrics, currentMetricsIntervalMs);
  }
}

async function collectMetrics() {
  if (isCollectingMetrics) return;
  isCollectingMetrics = true;

  try {
    tickCount++;

    const load = calculateCpuLoad();

    const totalBytes = os.totalmem();
    const freeBytes = os.freemem();
    const usedBytes = totalBytes - freeBytes;
    const memPercent = Math.round((usedBytes / totalBytes) * 100);

    const rx_sec = cachedNetRxSec;
    const tx_sec = cachedNetTxSec;

    // Processes check only if flyout is open (every 5 seconds, no overlap)
    let systemSummary = {
      uptime: '1시간 0분',
      totalProcesses: 180,
      threadCount: 2200
    };

    if (isFlyoutOpen) {
      const now = Date.now();
      if (!isProcessesChecking && (now - lastProcessesCheckTime >= 5000 || cachedTopProcesses.length === 0)) {
        isProcessesChecking = true;
        si.processes().then(procs => {
          try {
            let tabIndex = 0;
            const validList = procs.list
              .filter(p => p.name !== 'System Idle Process' && p.pid > 4)
              .sort((a, b) => (b.cpu + (b.mem * 2)) - (a.cpu + (a.mem * 2)))
              .slice(0, 20)
              .map(p => {
                const roleInfo = resolveProcessRole(p.name, p.command, p.path);
                const protection = getSystemProcessProtection(p.name, p.pid);
                let tabTitle = null;
                const pLower = p.name.toLowerCase();
                if ((pLower.includes('chrome') || pLower.includes('aside') || pLower.includes('msedge') || pLower.includes('whale')) && roleInfo.roleShort === '탭') {
                  if (cachedBrowserTabs.length > 0) {
                    tabTitle = cachedBrowserTabs[tabIndex % cachedBrowserTabs.length];
                    tabIndex++;
                  }
                }
                return {
                  pid: p.pid,
                  parentPid: p.parentPid || 0,
                  name: p.name,
                  cpu: Math.round(p.cpu * 10) / 10,
                  mem: Math.round((p.mem / 100) * (totalBytes / (1024 * 1024 * 1024)) * 1024),
                  command: p.command || '',
                  path: p.path || '',
                  role: roleInfo.role,
                  roleShort: roleInfo.short,
                  isSub: roleInfo.isSub,
                  isProtected: protection.isProtected,
                  protectReason: protection.reason,
                  tabTitle: tabTitle,
                  openTabs: cachedBrowserTabs
                };
              });
            cachedTopProcesses = validList;

            const uptimeSec = os.uptime();
            const upHours = Math.floor(uptimeSec / 3600);
            const upMins = Math.floor((uptimeSec % 3600) / 60);
            systemSummary = {
              uptime: `${upHours}시간 ${upMins}분`,
              upHours,
              upMins,
              totalProcesses: procs.all || procs.list.length || 0,
              threadCount: procs.threads || ((procs.list.length || 100) * 14)
            };
          } catch (e) {
            console.error('Processes error:', e);
          } finally {
            isProcessesChecking = false;
            lastProcessesCheckTime = Date.now();
          }
        }).catch(() => {
          isProcessesChecking = false;
          lastProcessesCheckTime = Date.now();
        });
      }
    } else {
      const uptimeSec = os.uptime();
      const upHours = Math.floor(uptimeSec / 3600);
      const upMins = Math.floor((uptimeSec % 3600) / 60);
      systemSummary = {
        uptime: `${upHours}시간 ${upMins}분`,
        upHours,
        upMins,
        totalProcesses: 180,
        threadCount: 2200
      };
    }

    const selectedMount = config.selectedDrive || (cachedDisks[0] ? cachedDisks[0].mount : 'C:');
    const diskInfo = cachedDisks.find(d => d.mount.toLowerCase() === selectedMount.toLowerCase()) || cachedDisks[0] || null;

    const payload = {
      weather: cachedWeather,
      cpu: {
        brand: cachedCpuInfo.brand,
        speed: cachedCpuInfo.speed,
        cores: cachedCpuInfo.cores,
        current: Math.round(load.current),
        coresLoad: (load.coresLoad || []).map(c => Math.round(c))
      },
      mem: {
        totalGB: (totalBytes / (1024 * 1024 * 1024)).toFixed(1),
        usedGB: (usedBytes / (1024 * 1024 * 1024)).toFixed(1),
        freeGB: (freeBytes / (1024 * 1024 * 1024)).toFixed(1),
        percent: memPercent
      },
      net: {
        rx_sec: Math.round(rx_sec),
        tx_sec: Math.round(tx_sec),
        latency: cachedLatency
      },
      netInfo: cachedNetInfo,
      gpu: cachedGpu,
      disk: diskInfo,
      diskSpeed: cachedDiskSpeed,
      allDisks: cachedDisks,
      topProcesses: cachedTopProcesses,
      systemSummary: systemSummary
    };

    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('metrics-update', payload);
    }
  } catch (err) {
    console.error('Error collecting metrics:', err);
  } finally {
    isCollectingMetrics = false;
    updateMetricsSchedule();
  }
}

app.whenReady().then(() => {
  createWindow();

  // Run initial tick and start refresh interval
  collectMetrics();
  updateMetricsSchedule();

  app.on('will-quit', () => {
    if (metricsInterval) clearInterval(metricsInterval);
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});
