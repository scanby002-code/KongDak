const { app, BrowserWindow, ipcMain, screen, Tray, Menu, nativeImage, clipboard } = require('electron');
const path = require('path');
const fs = require('fs');
const { exec, spawn } = require('child_process');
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

// Prevent Chromium shader disk cache conflict errors on Windows
app.commandLine.appendSwitch('disable-gpu-shader-disk-cache');

// Single Instance Lock: Prevents duplicate process conflicts
const gotTheLock = app.requestSingleInstanceLock();
try {
  fs.appendFileSync(path.join(__dirname, '..', 'debug.log'), new Date().toISOString() + ' started, lock=' + gotTheLock + '\n');
} catch (e) {}

if (!gotTheLock) {
  app.quit();
  process.exit(0);
}

app.on('second-instance', () => {
  if (mainWindow) {
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.show();
    mainWindow.focus();
  }
});

let mainWindow = null;
let tray = null;
let isFlyoutOpen = false;
let lastFlyoutOpenedTime = 0;
let isModalOpen = false;

function closeFlyout() {
  if (!isFlyoutOpen) return;
  isFlyoutOpen = false;
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.setBounds(getTargetBounds(false));
    mainWindow.webContents.send('toggle-flyout-state', false);
    mainWindow.setAlwaysOnTop(true, 'screen-saver');
  }
}

const os = require('os');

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

async function updateGpuSpecs() {
  try {
    const graphics = await si.graphics();
    if (graphics && graphics.controllers && graphics.controllers.length > 0) {
      const primaryGpu = graphics.controllers.find(g => g.utilizationGpu !== undefined) || graphics.controllers[0];
      const model = primaryGpu.model || 'NVIDIA GeForce RTX 2060';
      const vramMB = primaryGpu.memoryTotal || primaryGpu.vram || 12288;
      const vramGB = Math.round(vramMB / 1024);
      cachedGpu.model = `${model} (${vramGB} GB)`;
      cachedGpu.usage = primaryGpu.utilizationGpu || 0;
      cachedGpu.temp = primaryGpu.temperatureGpu || null;
      if (primaryGpu.memoryTotal) {
        cachedGpu.memTotalMB = primaryGpu.memoryTotal;
        cachedGpu.memTotalGB = (primaryGpu.memoryTotal / 1024).toFixed(1);
      }
      if (primaryGpu.memoryUsed) {
        cachedGpu.memUsedMB = primaryGpu.memoryUsed;
        cachedGpu.memUsedGB = (primaryGpu.memoryUsed / 1024).toFixed(1);
      }
    }
  } catch (e) {}
}
updateGpuSpecs();
setInterval(updateGpuSpecs, 30000); // 30s background refresh (never chokes 1s loop!)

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

// Network Adapter & Local IP Cache (Stats-inspired)
let cachedNetInfo = {
  iface: '이더넷',
  ip4: '192.168.0.210'
};

async function updateNetInfo() {
  try {
    const ifaces = await si.networkInterfaces();
    if (ifaces && Array.isArray(ifaces)) {
      const active = ifaces.find(i => i.operstate === 'up' && i.ip4 && i.ip4 !== '127.0.0.1') || ifaces[0];
      if (active) {
        cachedNetInfo = {
          iface: active.iface || '이더넷',
          ip4: active.ip4 || '127.0.0.1'
        };
      }
    }
  } catch (e) {}
}
updateNetInfo();
setInterval(updateNetInfo, 15000);

const PILL_WIDTH = 480;
const PILL_HEIGHT = 40;
const DEFAULT_FLYOUT_HEIGHT = 840; // Calibrated natural height: exactly fits Top 10 + footer with zero bottom dead space
let dynamicFlyoutHeight = DEFAULT_FLYOUT_HEIGHT;

let dynamicTrayLeft = 0;
let cachedDiskSpeed = { drive: 'C:', readBytes: 0, writeBytes: 0 };
let cachedBrowserTabs = [];

function getTargetBounds(forFlyout = isFlyoutOpen) {
  const primaryDisplay = screen.getPrimaryDisplay();
  const bounds = primaryDisplay.bounds;
  const workArea = primaryDisplay.workArea;

  const taskbarHeight = Math.max(40, bounds.height - workArea.height);
  const taskbarY = workArea.height;
  const pillWidth = PILL_WIDTH;
  const pillHeight = PILL_HEIGHT;
  // Dynamic height fitted to content: zero bottom dead space and zero scroll
  const maxAllowedHeight = workArea.height - 20;
  const flyoutHeight = Math.min(dynamicFlyoutHeight, maxAllowedHeight);

  // Dynamic Tray Tracking: Docks exactly 12px to the left of Windows 11 Tray chevron (TrayNotifyWnd)
  const scale = primaryDisplay.scaleFactor || 1;
  let logicalTrayLeft = dynamicTrayLeft;
  if (logicalTrayLeft > bounds.width) {
    logicalTrayLeft = Math.round(logicalTrayLeft / scale);
  }

  let defaultX;
  if (logicalTrayLeft > 500) {
    defaultX = logicalTrayLeft - 12 - pillWidth;
  } else {
    // Calibrated safe default (~12px before tray)
    defaultX = bounds.width - 322 - pillWidth;
  }
  const x = (config.taskbarX !== null && config.taskbarX !== undefined) ? config.taskbarX : defaultX;

  if (forFlyout) {
    const y = taskbarY - flyoutHeight + taskbarHeight;
    return { x, y, width: pillWidth, height: flyoutHeight };
  } else {
    const y = taskbarY + Math.floor((taskbarHeight - pillHeight) / 2);
    return { x, y, width: pillWidth, height: pillHeight };
  }
}

process.on('uncaughtException', (err) => {
  try { fs.appendFileSync(path.join(__dirname, '..', 'debug.log'), 'uncaughtException: ' + err.stack + '\n'); } catch (e) {}
});

app.on('will-quit', () => {
  if (fullscreenWatcherProcess) {
    try { fullscreenWatcherProcess.kill(); } catch (e) {}
  }
  try { fs.appendFileSync(path.join(__dirname, '..', 'debug.log'), 'will-quit\n'); } catch (e) {}
});

app.on('before-quit', (e) => {
  try { fs.appendFileSync(path.join(__dirname, '..', 'debug.log'), 'before-quit\n'); } catch (e) {}
});

app.on('quit', (e, exitCode) => {
  try { fs.appendFileSync(path.join(__dirname, '..', 'debug.log'), 'quit exitCode=' + exitCode + '\n'); } catch (e) {}
});

process.on('exit', (code) => {
  try { fs.appendFileSync(path.join(__dirname, '..', 'debug.log'), 'process.exit code=' + code + '\n'); } catch (e) {}
});

let fullscreenWatcherProcess = null;
let isFullscreenActive = false;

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

    if (config.selectedDrive && fullscreenWatcherProcess.stdin && !fullscreenWatcherProcess.stdin.destroyed) {
      try {
        fullscreenWatcherProcess.stdin.write(`SET_DISK:${config.selectedDrive}\r\n`);
      } catch (e) {}
    }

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
  try { fs.appendFileSync(path.join(__dirname, '..', 'debug.log'), 'onFullscreenEnter: hiding wStat\n'); } catch (e) {}
  if (mainWindow && !mainWindow.isDestroyed()) {
    if (isFlyoutOpen) closeFlyout();
    mainWindow.hide();
  }
}

function onFullscreenExit() {
  if (!isFullscreenActive) return;
  isFullscreenActive = false;
  try { fs.appendFileSync(path.join(__dirname, '..', 'debug.log'), 'onFullscreenExit: restoring wStat\n'); } catch (e) {}
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.showInactive();
    mainWindow.setAlwaysOnTop(true, 'screen-saver');
  }
}

function createWindow() {
  try {
    fs.appendFileSync(path.join(__dirname, '..', 'debug.log'), 'createWindow start\n');
    const bounds = getTargetBounds(false);
    fs.appendFileSync(path.join(__dirname, '..', 'debug.log'), 'bounds: ' + JSON.stringify(bounds) + '\n');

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
    fs.appendFileSync(path.join(__dirname, '..', 'debug.log'), 'BrowserWindow created\n');

    mainWindow.loadFile(path.join(__dirname, 'renderer', 'index.html'));
    fs.appendFileSync(path.join(__dirname, '..', 'debug.log'), 'loadFile called\n');

    mainWindow.webContents.on('did-fail-load', (e, code, desc) => {
      fs.appendFileSync(path.join(__dirname, '..', 'debug.log'), 'did-fail-load: ' + desc + '\n');
    });
    mainWindow.webContents.on('render-process-gone', (e, details) => {
      fs.appendFileSync(path.join(__dirname, '..', 'debug.log'), 'render-process-gone: ' + JSON.stringify(details) + '\n');
    });
    mainWindow.webContents.on('console-message', (e, level, message, line, sourceId) => {
      fs.appendFileSync(path.join(__dirname, '..', 'debug.log'), 'console: ' + message + ' (' + line + ')\n');
    });

    // Immediately show inactive on launch so it renders above taskbar without stealing focus
    mainWindow.once('ready-to-show', () => {
      mainWindow.showInactive();
      mainWindow.setAlwaysOnTop(true, 'screen-saver');
      fs.appendFileSync(path.join(__dirname, '..', 'debug.log'), 'mainWindow shown via ready-to-show\n');
    });

    // Fallback ensure visible
    setTimeout(() => {
      if (mainWindow && !mainWindow.isDestroyed() && !mainWindow.isVisible()) {
        mainWindow.showInactive();
        mainWindow.setAlwaysOnTop(true, 'screen-saver');
        fs.appendFileSync(path.join(__dirname, '..', 'debug.log'), 'mainWindow shown via fallback timer\n');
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
    }, 400);

    mainWindow.on('closed', () => {
      fs.appendFileSync(path.join(__dirname, '..', 'debug.log'), 'mainWindow closed\n');
    });

    createTray();
    syncAutoStartState();
    startFullscreenWatcher();
    fs.appendFileSync(path.join(__dirname, '..', 'debug.log'), 'createTray and fullscreen watcher finished\n');
  } catch (err) {
    fs.appendFileSync(path.join(__dirname, '..', 'debug.log'), 'createWindow error: ' + err.stack + '\n');
  }
}

function createTray() {
  try {
    const trayIcoPath = path.join(__dirname, '..', 'tray-icon.ico');
    const trayPngPath = path.join(__dirname, '..', 'tray-icon.png');
    const icoPath = path.join(__dirname, '..', 'icon.ico');
    const pngPath = path.join(__dirname, '..', 'icon.png');
    const targetPath = fs.existsSync(trayIcoPath) ? trayIcoPath : (fs.existsSync(trayPngPath) ? trayPngPath : (fs.existsSync(icoPath) ? icoPath : pngPath));
    const icon = nativeImage.createFromPath(targetPath);
    tray = new Tray(icon);
    tray.setToolTip('PulseDock - 실시간 시스템 상태 툴바');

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
            isFlyoutOpen = !isFlyoutOpen;
            if (isFlyoutOpen) {
              lastFlyoutOpenedTime = Date.now();
            }
            mainWindow.setBounds(getTargetBounds(isFlyoutOpen));
            mainWindow.webContents.send('toggle-flyout-state', isFlyoutOpen);
            if (isFlyoutOpen) {
              mainWindow.focus();
            }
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
            app.isQuitting = true;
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
          isFlyoutOpen = !isFlyoutOpen;
          if (isFlyoutOpen) {
            lastFlyoutOpenedTime = Date.now();
          }
          mainWindow.setBounds(getTargetBounds(isFlyoutOpen));
          mainWindow.webContents.send('toggle-flyout-state', isFlyoutOpen);
          if (isFlyoutOpen) {
            mainWindow.focus();
          }
        }
      }
    });
  } catch (err) {
    console.error('Tray creation skipped:', err);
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
  isFlyoutOpen = expand;
  if (isFlyoutOpen) {
    lastFlyoutOpenedTime = Date.now();
  }
  const bounds = getTargetBounds(isFlyoutOpen);
  mainWindow.setBounds(bounds);
  if (isFlyoutOpen) {
    mainWindow.focus();
  }
});

ipcMain.on('set-modal-open', (event, isOpen) => {
  isModalOpen = !!isOpen;
});

ipcMain.on('update-flyout-height', (event, newHeight) => {
  if (typeof newHeight === 'number' && newHeight >= 500 && newHeight <= 1300) {
    if (Math.abs(dynamicFlyoutHeight - newHeight) >= 2) {
      dynamicFlyoutHeight = newHeight;
      if (isFlyoutOpen && mainWindow) {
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

ipcMain.on('nudge-taskbar-x', (event, deltaX) => {
  if (!mainWindow) return;
  const currentBounds = mainWindow.getBounds();
  const primaryDisplay = screen.getPrimaryDisplay();
  const bounds = primaryDisplay.bounds;
  const pillWidth = PILL_WIDTH;
  
  let newX = currentBounds.x + deltaX;
  newX = Math.max(0, Math.min(bounds.width - pillWidth, newX));
  
  config.taskbarX = newX;
  saveConfig();
  
  mainWindow.setBounds(getTargetBounds(isFlyoutOpen));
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

ipcMain.handle('kill-process', async (event, pid) => {
  try {
    process.kill(pid, 'SIGKILL');
    return { success: true };
  } catch (err) {
    return { success: false, error: err.message };
  }
});

// Real Metrics Collection Loop
let tickCount = 0;
let cachedTopProcesses = [];
let cachedLatency = 24;
let cachedDisks = [];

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

async function collectMetrics() {
  try {
    tickCount++;

    // Ultra-fast metrics: Node.js native os (< 1ms) + fast CPU/Net (~30ms)
    const [load, net] = await Promise.all([
      si.currentLoad(),
      si.networkStats()
    ]);

    const totalBytes = os.totalmem();
    const freeBytes = os.freemem();
    const usedBytes = totalBytes - freeBytes;
    const memPercent = Math.round((usedBytes / totalBytes) * 100);

    // Sum network stats over active interfaces
    let rx_sec = 0;
    let tx_sec = 0;
    if (net && Array.isArray(net)) {
      for (const iface of net) {
        if (iface.operstate === 'up' || iface.rx_sec > 0 || iface.tx_sec > 0) {
          rx_sec += iface.rx_sec || 0;
          tx_sec += iface.tx_sec || 0;
        }
      }
    }

    // Ping check every 4 ticks (4s)
    if (tickCount % 4 === 0) {
      si.inetLatency('1.1.1.1').then(lat => {
        if (lat) cachedLatency = Math.round(lat);
      }).catch(() => {});
    }

    // Processes check only if flyout is open
    let systemSummary = {
      uptime: '1시간 0분',
      totalProcesses: 180,
      threadCount: 2200
    };

    if (isFlyoutOpen && (tickCount % 2 === 0 || cachedTopProcesses.length === 0)) {
      try {
        const procs = await si.processes();
        let tabIndex = 0;
        const validList = procs.list
          .filter(p => p.name !== 'System Idle Process' && p.pid > 4)
          .sort((a, b) => (b.cpu + (b.mem * 2)) - (a.cpu + (a.mem * 2)))
          .slice(0, 20)
          .map(p => {
            const roleInfo = resolveProcessRole(p.name, p.command, p.path);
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

    // Disk space check every 10 ticks
    if (tickCount % 10 === 0 || tickCount === 1 || cachedDisks.length === 0) {
      try {
        const fsSize = await si.fsSize();
        if (fsSize && fsSize.length > 0) {
          cachedDisks = fsSize.map(d => ({
            mount: d.mount,
            type: d.type,
            sizeGB: Math.round(d.size / (1024 * 1024 * 1024)),
            usedGB: Math.round(d.used / (1024 * 1024 * 1024)),
            availableGB: Math.round((d.size - d.used) / (1024 * 1024 * 1024)),
            usePercent: Math.round(d.use)
          }));
        }
      } catch (e) {}
    }

    const selectedMount = config.selectedDrive || (cachedDisks[0] ? cachedDisks[0].mount : 'C:');
    const diskInfo = cachedDisks.find(d => d.mount.toLowerCase() === selectedMount.toLowerCase()) || cachedDisks[0] || null;

    const payload = {
      weather: cachedWeather,
      cpu: {
        brand: cachedCpuInfo.brand,
        speed: cachedCpuInfo.speed,
        cores: cachedCpuInfo.cores,
        current: Math.round(load.currentLoad),
        coresLoad: (load.cpus || []).map(c => Math.round(c.load))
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
  }
}

let metricsInterval = null;
function restartMetricsInterval() {
  if (metricsInterval) clearInterval(metricsInterval);
  const rate = config.refreshRate || 1000;
  metricsInterval = setInterval(collectMetrics, rate);
}

app.whenReady().then(() => {
  createWindow();

  // Run initial tick and start refresh interval
  collectMetrics();
  restartMetricsInterval();

  app.on('will-quit', () => {
    if (metricsInterval) clearInterval(metricsInterval);
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});
