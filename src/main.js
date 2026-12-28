const { app, BrowserWindow, ipcMain, screen, Tray, Menu, Notification, nativeImage, clipboard, powerMonitor, net: electronNet, shell, dialog, nativeTheme } = require('electron');
const path = require('path');
const fs = require('fs');
const os = require('os');
const osBuildNum = (() => { const m = os.release().split('.'); return parseInt(m[2], 10) || 0; })();
const isWin10 = (process.platform === 'win32' && osBuildNum > 0 && osBuildNum < 22000);
const net = require('net');
const https = require('https');
const crypto = require('crypto');
const { spawn } = require('child_process');
const { createMetricsHistory } = require('./metricsHistory');
const metricsHistory = createMetricsHistory();
const {
  parseRunKeyExePath,
  compareSemver,
  isNewerVersion,
  getLaunchItemEnabled,
  decideAutoStartAction
} = require('./autoStartDecision');
const {
  canWriteDirByProbe,
  formatUpdateMenuLabel,
  executeUpdateFlow
} = require('./updateFlow');
const {
  INSTALL_DELAY_MS,
  versionTo,
  versionSubject,
  decideLaunchNotice,
  getUpdateMessage,
  extractHeadline
} = require('./updateNotice');

// App identity & clean custom data directory
if (process.platform === 'win32') {
  try { app.setAppUserModelId('com.pulsedock.app'); } catch (_) {}
}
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
logDebug(`started, lock=${gotTheLock}, pid=${process.pid}, v=${app.getVersion()}, mode=${getUpdateMode()}, exe=${getAutoStartExecutablePath()}`);

if (!gotTheLock) {
  app.quit();
  process.exit(0);
}

app.on('second-instance', () => {
  logDebug('second-instance triggered: restoring and displaying PulseDock');
  if (mainWindow && !mainWindow.isDestroyed()) {
    isFullscreenActive = false;
    if (config.taskbarStrip && !isFlyoutOpen) {
      mainWindow.hide();
    } else {
      mainWindow.setBounds(getTargetBounds(isFlyoutOpen));
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.showInactive();
      mainWindow.setAlwaysOnTop(true, 'screen-saver');
    }
  } else {
    createWindow();
  }
});

let mainWindow = null;
let isFullscreenActive = false; // updateGpuMetrics 등에서 일찍 참조하므로 파일 상단에서 선언
let fullscreenWatcherProcess = null;
let watcherRestartDelay = 2000;
let watcherStartedAt = 0;
let watcherRestartTimer = null;
let tray = null;
let isFlyoutOpen = false;
let lastFlyoutOpenedTime = 0;
let lastFlyoutClosedTime = 0;
let flyoutFocusRetryTimer = null;
let isModalOpen = false;
let isScreenLocked = false;
let isSystemSuspended = false;
let watcherDiskState = null;
let watcherDiskIntervalMs = 0;
let runKeyCleanedAtStartup = false;

function reassertTopmost() {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  if (!mainWindow.isVisible() || isFullscreenActive || !config.alwaysOnTop) return;
  mainWindow.setAlwaysOnTop(true, 'screen-saver');
}

function getMainWindowHwndStr() {
  if (!mainWindow || mainWindow.isDestroyed()) return '';
  const buf = mainWindow.getNativeWindowHandle();
  const hwnd = buf.length >= 8 ? buf.readBigUInt64LE(0) : BigInt(buf.readUInt32LE(0));
  return hwnd.toString();
}

function sendDockHwnd() {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  const hwndStr = getMainWindowHwndStr();
  if (hwndStr) {
    sendWatcherCommand(`POPUP_HWND:${hwndStr}`);
  }
  if (!config.alwaysOnTop) {
    sendWatcherCommand('DOCK_HWND:0');
    return;
  }
  sendWatcherCommand(`DOCK_HWND:${hwndStr}`);
}

function sendWatcherCommand(cmd) {
  if (fullscreenWatcherProcess && fullscreenWatcherProcess.stdin && !fullscreenWatcherProcess.stdin.destroyed) {
    try {
      fullscreenWatcherProcess.stdin.write(`${cmd}\r\n`);
      return true;
    } catch (e) {}
  }
  return false;
}

let pendingElevatedSetupResolver = null;
function resolvePendingElevatedSetup(res) {
  if (!pendingElevatedSetupResolver) return;
  const fn = pendingElevatedSetupResolver;
  pendingElevatedSetupResolver = null;
  try { fn(res); } catch (_) {}
}

function runElevatedSetupViaHelper(hwndStr, filePath) {
  return new Promise((resolve) => {
    if (!fullscreenWatcherProcess || !fullscreenWatcherProcess.stdin || fullscreenWatcherProcess.stdin.destroyed) {
      resolve({ status: 'helper-exited', code: -1 });
      return;
    }
    if (pendingElevatedSetupResolver) {
      resolve({ status: 'error', code: 170 });
      return;
    }
    pendingElevatedSetupResolver = resolve;
    const sent = sendWatcherCommand(`RUN_UPDATE_SETUP:${hwndStr || '0'}|${filePath}`);
    if (!sent) {
      resolvePendingElevatedSetup({ status: 'helper-exited', code: -1 });
    }
  });
}

let updateNoticeSeen = false;
let updateStatusNotification = null; // kept referenced so that its click handler is not garbage collected

// Result of the last update, shown in the gear menu until the KongDak window has been opened once
function getUpdateNoticeForUI() {
  const n = config.updateNotice;
  if (!n || (n.kind !== 'updated' && n.kind !== 'failed')) return null;
  return { ...n, versionTo: versionTo(n.version) };
}

function clearUpdateNotice() {
  updateNoticeSeen = false;
  if (!config.updateNotice) return;
  config.updateNotice = null;
  saveConfig();
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('update-notice-cleared');
}

function showUpdateNotification(kind, details = {}) {
  const isEn = config.lang === 'en' || (config.lang === 'auto' && !(app.getLocale() || '').toLowerCase().startsWith('ko'));
  const { title, body } = getUpdateMessage(kind, details, isEn);
  try {
    if (Notification && Notification.isSupported && Notification.isSupported()) {
      updateStatusNotification = new Notification({ title, body });
      updateStatusNotification.on('click', () => { openFlyoutWithGear({ runCheck: false }); });
      updateStatusNotification.show();
      logDebug(`UPDATE_NOTIFY:${kind}|${body}`);
      setTimeout(() => { repairStartMenuShortcut(); }, 2500);
    }
  } catch (_) {}
}

// Always leaves the user time to read why KongDak is about to disappear
async function announceInstall({ version, elevated }) {
  showUpdateNotification('installing', { version, elevated });
  await new Promise((resolve) => setTimeout(resolve, INSTALL_DELAY_MS));
}

function setPendingUpdate(version) {
  const next = version ? { version: String(version).replace(/^v/i, ''), at: new Date().toISOString() } : null;
  if (!next && !config.pendingUpdate) return;
  config.pendingUpdate = next;
  saveConfig();
}

function openFlyoutWithGear({ runCheck = false } = {}) {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  const wasClosed = !isFlyoutOpen || !mainWindow.isVisible();
  if (wasClosed) {
    setFlyoutState(true, 'tray');
  } else {
    mainWindow.focus();
  }
  const sendOpen = () => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('open-gear-panel', { runCheck: !!runCheck });
    }
  };
  if (wasClosed) {
    setTimeout(sendOpen, 60);
  } else {
    sendOpen();
  }
}

function isStripDiskEnabled() {
  return !!(config.taskbarStrip && config.modules && config.modules.disk === true);
}

function isDiskTrackingActive() {
  return !isFullscreenActive && !isScreenLocked && !isSystemSuspended && (isFlyoutOpen || isStripDiskEnabled());
}

function syncWatcherDiskState() {
  if (!fullscreenWatcherProcess) return;
  const needFlyout = isFlyoutOpen && !isFullscreenActive && !isScreenLocked && !isSystemSuspended;
  const needStrip = isStripDiskEnabled() && !isFullscreenActive && !isScreenLocked && !isSystemSuspended;
  const shouldEnable = needFlyout || needStrip;
  const desiredInterval = needFlyout ? 1000 : 2000;
  if (shouldEnable !== watcherDiskState) {
    watcherDiskState = shouldEnable;
    sendWatcherCommand(shouldEnable ? 'DISK_ON' : 'DISK_OFF');
    if (shouldEnable) {
      watcherDiskIntervalMs = desiredInterval;
      sendWatcherCommand(`DISK_INTERVAL:${desiredInterval}`);
    }
  } else if (shouldEnable && desiredInterval !== watcherDiskIntervalMs) {
    watcherDiskIntervalMs = desiredInterval;
    sendWatcherCommand(`DISK_INTERVAL:${desiredInterval}`);
  }
}

function setFlyoutState(open, source = 'strip', anchorBounds = null) {
  isFlyoutOpen = open;
  if (isFlyoutOpen) {
    flyoutOpenSource = (source === 'tray') ? 'tray' : 'strip';
    if (flyoutOpenSource === 'tray') {
      if (anchorBounds && typeof anchorBounds.x === 'number' && typeof anchorBounds.y === 'number') {
        trayClickAnchor = {
          x: anchorBounds.x,
          y: anchorBounds.y,
          width: anchorBounds.width || 1,
          height: anchorBounds.height || 1
        };
      } else {
        const pt = (screen.getCursorScreenPoint && screen.getCursorScreenPoint()) || { x: 0, y: 0 };
        trayClickAnchor = { x: pt.x, y: pt.y, width: 1, height: 1 };
      }
    } else {
      trayClickAnchor = null;
    }
    lastFlyoutOpenedTime = Date.now();
    const hwndStr = getMainWindowHwndStr();
    sendWatcherCommand(hwndStr ? `POPUP_OPEN:1|${hwndStr}` : 'POPUP_OPEN:1');
    sendWatcherCommand('PROCS_ON');
    const selMount = (config.selectedDrive || 'C:').replace(/\\+$/, '').toUpperCase();
    if (driveTypes.size > 0 && Date.now() - lastDiskRefresh >= 60000) {
      refreshDiskAsync(selMount, { reason: 'flyout', allowNetwork: false });
    }
    if (config.updateNotice) updateNoticeSeen = true;
  } else {
    lastFlyoutClosedTime = Date.now();
    if (updateNoticeSeen) clearUpdateNotice();
    flyoutOpenSource = 'strip';
    trayClickAnchor = null;
    liveDragStripPos = null;
    disarmExplicitStripMove();
    sendWatcherCommand('POPUP_OPEN:0');
    sendWatcherCommand('PROCS_OFF');
  }
  syncWatcherDiskState();
  if (mainWindow && !mainWindow.isDestroyed()) {
    const curDisplay = getTargetDisplay() || screen.getPrimaryDisplay();

    const targetBounds = getTargetBounds(isFlyoutOpen);
    applyWindowBoundsSafe(mainWindow, targetBounds);
    if (isFlyoutOpen) {
      mainWindow.webContents.send('metrics-history-snapshot', metricsHistory.getSnapshot());
    }
    mainWindow.webContents.send('toggle-flyout-state', {
      isOpen: isFlyoutOpen,
      stripMode: !!config.taskbarStrip,
      workAreaHeight: curDisplay.workArea.height,
      workAreaWidth: curDisplay.workArea.width,
      scaleFactor: curDisplay.scaleFactor || 1
    });
    if (flyoutFocusRetryTimer) {
      clearTimeout(flyoutFocusRetryTimer);
      flyoutFocusRetryTimer = null;
    }
    if (isFlyoutOpen) {
      if (config.taskbarStrip && !mainWindow.isVisible()) {
        mainWindow.show();
      }
      applyWindowBoundsSafe(mainWindow, getTargetBounds(true));
      mainWindow.focus();
      mainWindow.setAlwaysOnTop(true, 'screen-saver');
      flyoutFocusRetryTimer = setTimeout(() => {
        flyoutFocusRetryTimer = null;
        if (isFlyoutOpen && mainWindow && !mainWindow.isDestroyed() && mainWindow.isVisible()) {
          applyWindowBoundsSafe(mainWindow, getTargetBounds(true));
          if (!mainWindow.isFocused()) {
            mainWindow.focus();
          }
        }
      }, 150);
      collectMetrics();
    } else if (config.taskbarStrip) {
      mainWindow.hide();
      if (pendingClassicBarHideAfterFallback) {
        pendingClassicBarHideAfterFallback = false;
        logDebug('strip recovered after fallback: classic bar hidden');
      }
    } else {
      mainWindow.setAlwaysOnTop(true, 'screen-saver');
    }
    updateMetricsSchedule();
  }
}

function closeFlyout() {
  if (!isFlyoutOpen) return;
  setFlyoutState(false);
}

// Default configuration
const DEFAULT_MODULE_ORDER = ['cpu', 'gpu', 'ram', 'net', 'weather', 'disk'];

function normalizeModuleOrder(order) {
  const valid = new Set(DEFAULT_MODULE_ORDER);
  const out = [];
  if (Array.isArray(order)) {
    for (const item of order) {
      const k = typeof item === 'string' ? item.trim().toLowerCase() : '';
      if (valid.has(k) && !out.includes(k)) {
        out.push(k);
      }
    }
  }
  for (const k of DEFAULT_MODULE_ORDER) {
    if (!out.includes(k)) out.push(k);
  }
  return out;
}

const configPath = path.join(app.getPath('userData'), 'pulsedock-config.json');
let config = {
  mode: 'taskbar', // default to taskbar docking
  theme: 'cyber-neon', // 'cyber-neon' | 'sapphire' | 'emerald' | 'stealth-dark'
  bgMode: 'dark', // 'dark' | 'light' | 'system'
  lang: 'auto', // 'auto' | 'ko' | 'en'
  alwaysOnTop: true,
  autoStart: false, // Windows startup auto-run
  taskbarStrip: true, // Runtime-only state (always starts true; never persisted; false only on emergency fallback)
  stripPosition: 'auto', // 'auto' | 'left' | 'right'
  selectedDrive: 'C:',
  excludedDrives: [],
  addedDrives: [],
  floatingPos: null,
  taskbarX: null,
  trayOffset: 263, // Calibrated: perfectly flush next to Windows 11 tray chevron (~12px margin)
  refreshRate: 1000,
  modules: { cpu: true, gpu: true, ram: true, net: true, weather: true, disk: false },
  moduleOrder: [...DEFAULT_MODULE_ORDER],
  showTemperature: false,
  showCpuClock: false,
  showRamUsed: false,
  stripSize: 'normal',
  stripStyle: 'default',
  diskDisplayMode: 'gb',
  targetMonitorIndex: 0,
  sidePinned: false,
  keepStartButton: false, // true: position buttons never change the Windows taskbar alignment
  sideAlignY: 'middle',
  sideOffsetY: null,
  sideOpacity: 95,
  weatherLocation: { mode: 'auto', name: '', lat: null, lon: null },
  weatherLocations: [{ mode: 'auto', name: '', lat: null, lon: null }],
  activeWeatherIndex: 0,
  weatherHideAuto: false,
  weatherHideAutoSource: '', // '' | 'ip' | 'windows' | 'legacy' | 'limit'
  weatherHomeOverride: null,
  lastRunVersion: '', // highest version that has run with this config
  pendingUpdate: null, // { version, at } while an installer that was started has not been confirmed
  updateNotice: null // { kind: 'updated' | 'failed', version, portable }
};
const hadConfigAtLaunch = fs.existsSync(configPath);
let weatherAutoUnhideNotice = false;

// Load config
try {
  if (fs.existsSync(configPath)) {
    const data = JSON.parse(fs.readFileSync(configPath, 'utf8').replace(/^\uFEFF/, ''));
    const defaultModules = { ...config.modules };
    config = { ...config, ...data };
    config.modules = { ...defaultModules, ...(data.modules || {}) };
    if (!data.modules || typeof data.modules.disk !== 'boolean') {
      config.modules.disk = false;
    }
    config.moduleOrder = normalizeModuleOrder(data.moduleOrder);
    if (!Array.isArray(config.excludedDrives)) {
      config.excludedDrives = [];
    }
    config.addedDrives = Array.isArray(config.addedDrives)
      ? [...new Set(config.addedDrives.map(normalizeDriveMount).filter(m => m && m !== 'C:' && !isDriveExcluded(m)))]
      : [];
    if (!isDriveActive(config.selectedDrive)) {
      config.selectedDrive = 'C:';
    }
    if (typeof config.showTemperature !== 'boolean') {
      config.showTemperature = false;
    }
    if (typeof config.showCpuClock !== 'boolean') {
      config.showCpuClock = false;
    }
    if (typeof data.showRamUsed === 'boolean') {
      config.showRamUsed = data.showRamUsed;
    } else {
      config.showRamUsed = Boolean(config.showCpuClock || config.showTemperature);
    }
    delete config.hideLocationName;
    if (!['normal', 'compact', 'large'].includes(config.stripSize)) {
      config.stripSize = 'normal';
    }
    if (!['default', 'text-only'].includes(config.stripStyle)) {
      config.stripStyle = 'default';
    }
    if (!['gb', 'percent'].includes(config.diskDisplayMode)) {
      config.diskDisplayMode = 'gb';
    }
    if (typeof config.targetMonitorIndex !== 'number' || !Number.isInteger(config.targetMonitorIndex) || config.targetMonitorIndex < 0) {
      config.targetMonitorIndex = 0;
    }
    if (!['auto', 'left', 'right', 'desktop-left', 'desktop-right'].includes(config.stripPosition)) {
      config.stripPosition = 'auto';
    }
    if (typeof config.keepStartButton !== 'boolean') {
      config.keepStartButton = false;
    }
    if (typeof config.sidePinned !== 'boolean') {
      config.sidePinned = false;
    }
    if (!['top', 'middle', 'bottom'].includes(config.sideAlignY)) {
      config.sideAlignY = 'middle';
    }
    if (typeof config.sideOpacity !== 'number' || isNaN(config.sideOpacity)) {
      config.sideOpacity = 95;
    } else {
      config.sideOpacity = Math.max(55, Math.min(100, Math.round(config.sideOpacity)));
    }
    if (typeof config.sideOffsetY !== 'number' || isNaN(config.sideOffsetY) || config.sideOffsetY < 0) {
      config.sideOffsetY = null;
    } else {
      config.sideOffsetY = Math.round(config.sideOffsetY);
    }
    if (!config.weatherLocation || typeof config.weatherLocation !== 'object') {
      config.weatherLocation = { mode: 'auto', name: '', lat: null, lon: null };
    } else {
      const wl = config.weatherLocation;
      const mode = wl.mode === 'manual' ? 'manual' : 'auto';
      const lat = (typeof wl.lat === 'number' && !isNaN(wl.lat)) ? wl.lat : null;
      const lon = (typeof wl.lon === 'number' && !isNaN(wl.lon)) ? wl.lon : null;
      const name = (typeof wl.name === 'string') ? wl.name.trim() : '';
      config.weatherLocation = (mode === 'manual' && lat !== null && lon !== null)
        ? { mode: 'manual', name, lat, lon }
        : { mode: 'auto', name: '', lat: null, lon: null };
    }
    if (!Array.isArray(config.weatherLocations) || config.weatherLocations.length === 0) {
      const locs = [{ mode: 'auto', name: '', lat: null, lon: null }];
      if (config.weatherLocation && config.weatherLocation.mode === 'manual' && config.weatherLocation.lat !== null) {
        locs.push({ ...config.weatherLocation });
      }
      config.weatherLocations = locs;
    } else {
      const manualLocs = config.weatherLocations
        .slice(1)
        .filter(l => l && l.mode === 'manual' && typeof l.lat === 'number' && typeof l.lon === 'number')
        .slice(0, 3)
        .map(l => ({
          mode: 'manual',
          name: String(l.name || '').trim(),
          nameKo: String(l.nameKo || l.name || '').trim(),
          nameEn: String(l.nameEn || l.name || '').trim(),
          lat: l.lat,
          lon: l.lon
        }));
      config.weatherLocations = [{ mode: 'auto', name: '', lat: null, lon: null }, ...manualLocs];
    }
    if (typeof config.activeWeatherIndex !== 'number' || !Number.isInteger(config.activeWeatherIndex) || config.activeWeatherIndex < 0) {
      config.activeWeatherIndex = 0;
    }
    if (config.activeWeatherIndex >= config.weatherLocations.length) {
      config.activeWeatherIndex = 0;
    }
    if (typeof config.weatherHideAuto !== 'boolean') {
      config.weatherHideAuto = false;
    }
    const manualCntLoad = config.weatherLocations.length - 1;
    if (config.weatherLocations.length <= 1) {
      config.weatherHideAuto = false;
      config.weatherHideAutoSource = '';
    } else if (manualCntLoad >= 3) {
      if (config.weatherHideAuto && ['ip', 'windows', 'legacy', 'limit'].includes(data.weatherHideAutoSource)) {
        config.weatherHideAutoSource = data.weatherHideAutoSource;
      } else {
        config.weatherHideAuto = true;
        config.weatherHideAutoSource = 'limit';
      }
    } else if (config.weatherHideAuto) {
      config.weatherHideAutoSource = ['ip', 'windows', 'legacy', 'limit'].includes(data.weatherHideAutoSource)
        ? data.weatherHideAutoSource
        : 'legacy';
    } else {
      config.weatherHideAutoSource = '';
    }
    if (!config.weatherHomeOverride || typeof config.weatherHomeOverride !== 'object' ||
        typeof config.weatherHomeOverride.lat !== 'number' || typeof config.weatherHomeOverride.lon !== 'number') {
      config.weatherHomeOverride = null;
    } else {
      const ho = config.weatherHomeOverride;
      config.weatherHomeOverride = {
        lat: ho.lat,
        lon: ho.lon,
        nameKo: String(ho.nameKo || ho.name || '').trim(),
        nameEn: String(ho.nameEn || ho.name || '').trim(),
        country_code: String(ho.country_code || '').trim().toUpperCase()
      };
      if (config.weatherLocations.slice(1).length <= 2) {
        config.weatherHideAuto = false;
        config.weatherHideAutoSource = '';
      }
    }
    // M4 Section 2: Always start in native taskbar strip mode regardless of any legacy saved value
    config.taskbarStrip = true;
    // Migrate legacy or oversized test offset (365px created 102px blank space)
    if (config.trayOffset === 365 || !config.trayOffset) {
      config.trayOffset = 263;
    }
    saveConfig();
  }
} catch (e) {
  console.error('Failed to load config:', e);
}

if (process.argv.includes('--taskbar-strip')) {
  config.taskbarStrip = true;
}

function formatStripRate(bytesPerSec) {
  const bytes = Number(bytesPerSec) || 0;
  if (bytes <= 0) return '0 B/s';
  const units = ['B/s', 'KB/s', 'MB/s', 'GB/s'];
  const i = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)));
  const val = (bytes / Math.pow(1024, i)).toFixed(i > 0 ? 1 : 0);
  return `${val} ${units[i]}`;
}

let suppressConfigSavesOnExit = false;

function saveConfig() {
  if (suppressConfigSavesOnExit) return;
  try {
    const { taskbarStrip, ...persisted } = config;
    fs.writeFileSync(configPath, JSON.stringify(persisted, null, 2), 'utf8');
  } catch (e) {
    console.error('Failed to save config:', e);
  }
}

function getAutoStartExecutablePath() {
  if (app.isPackaged) {
    const portableFile = (process.env.PORTABLE_EXECUTABLE_FILE || '').trim();
    if (portableFile) {
      return portableFile;
    }
    return process.execPath;
  }
  const kongdakExe = path.join(__dirname, '..', 'KongDak.exe');
  if (fs.existsSync(kongdakExe)) return kongdakExe;
  const pulseExe = path.join(__dirname, '..', 'PulseDock.exe');
  if (fs.existsSync(pulseExe)) return pulseExe;
  const wstatsExe = path.join(__dirname, '..', 'wStats.exe');
  if (fs.existsSync(wstatsExe)) return wstatsExe;
  const rootExe = path.join(__dirname, '..', 'wStat.exe');
  if (fs.existsSync(rootExe)) return rootExe;
  return process.execPath;
}

let pendingRunKeyVer = null;
let autoStartNotice = null; // { kind: 'took-over' | 'other', version: string } | null

function sendAutoStartNotice() {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('auto-start-notice-changed', autoStartNotice);
  }
}

function isRegisteredExePortable(regExe) {
  if (!regExe) return false;
  const dir = path.dirname(regExe);
  if (fs.existsSync(path.join(dir, 'Uninstall KongDak.exe'))) return false;
  if (/portable/i.test(path.basename(regExe))) return true;
  if (!fs.existsSync(path.join(dir, 'resources', 'app.asar'))) return true;
  return false;
}

function isPathUnderTemp(filePath) {
  if (!filePath) return false;
  const norm = path.normalize(String(filePath)).toLowerCase();
  const osTmp = path.normalize(os.tmpdir()).toLowerCase();
  const envTmp = (process.env.TEMP || '').trim();
  const envTmpNorm = envTmp ? path.normalize(envTmp).toLowerCase() : '';
  if (osTmp && norm.startsWith(osTmp)) return true;
  if (envTmpNorm && norm.startsWith(envTmpNorm)) return true;
  return norm.includes('\\appdata\\local\\temp\\');
}

function getTaskManagerAutoStartEnabled(targetExe) {
  try {
    const settings = app.getLoginItemSettings({
      path: targetExe,
      args: app.isPackaged ? [] : [path.join(__dirname, '..')]
    });
    return getLaunchItemEnabled(settings, 'com.pulsedock.app');
  } catch (_) {
    return null;
  }
}

function checkAndRepairAutoStartRunValue(rawVal, verMeta = null) {
  const trimmed = String(rawVal || '').trim();
  const targetExe = getAutoStartExecutablePath();
  const regExe = parseRunKeyExePath(trimmed);
  const exists = Boolean(regExe) && fs.existsSync(regExe);
  const inTemp = isPathUnderTemp(regExe);
  const regIsPortable = exists ? isRegisteredExePortable(regExe) : false;
  const taskManagerEnabled = getTaskManagerAutoStartEnabled(regExe || targetExe);

  const decision = decideAutoStartAction({
    rawVal: trimmed,
    regExe,
    regExists: exists,
    regInTemp: inTemp,
    regVer: verMeta && verMeta.version ? verMeta.version : '',
    regProd: verMeta && verMeta.product ? verMeta.product : '',
    regIsPortable,
    currentExe: targetExe,
    currentVer: app.getVersion(),
    currentMode: getUpdateMode(),
    isUpdatedLaunch: process.argv.includes('--updated'),
    taskManagerEnabled
  });

  if (decision.action === 'disabled-in-task-manager') {
    autoStartNotice = null;
    sendAutoStartNotice();
    logDebug('AUTOSTART_DISABLED_IN_TASK_MANAGER');
    if (config.autoStart !== false) {
      config.autoStart = false;
      saveConfig();
    }
    if (tray && typeof updateContextMenu === 'function') updateContextMenu();
    if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('auto-start-changed', false);
    return;
  }

  if (decision.action === 'empty') {
    autoStartNotice = null;
    sendAutoStartNotice();
    try {
      const settings = app.getLoginItemSettings({
        path: targetExe,
        args: app.isPackaged ? [] : [path.join(__dirname, '..')]
      });
      const enabled = typeof settings.openAtLogin === 'boolean' ? settings.openAtLogin : false;
      if (config.autoStart !== enabled) {
        config.autoStart = enabled;
        saveConfig();
        if (tray && typeof updateContextMenu === 'function') updateContextMenu();
        if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('auto-start-changed', config.autoStart);
      }
    } catch (_) {}
    return;
  }

  if (decision.action === 'repair') {
    logDebug(`AUTOSTART_REPAIRED:reason=${decision.reason}|to=${targetExe}`);
    setAutoStart(true);
    return;
  }

  if (decision.action === 'takeover') {
    logDebug(`AUTOSTART_TAKEOVER:from=${decision.fromVer}|to=${decision.toVer}`);
    setAutoStart(true);
    autoStartNotice = { kind: 'took-over', version: '' };
    sendAutoStartNotice();
    return;
  }

  if (decision.action === 'warn') {
    autoStartNotice = { kind: 'other', version: decision.otherVer || '' };
    sendAutoStartNotice();
    if (!config.autoStart) {
      config.autoStart = true;
      saveConfig();
      if (tray && typeof updateContextMenu === 'function') updateContextMenu();
      if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('auto-start-changed', true);
    }
    return;
  }

  if (decision.action === 'same') {
    if (autoStartNotice && autoStartNotice.kind === 'other') {
      autoStartNotice = null;
      sendAutoStartNotice();
    }
    if (!config.autoStart) {
      config.autoStart = true;
      saveConfig();
      if (tray && typeof updateContextMenu === 'function') updateContextMenu();
      if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('auto-start-changed', true);
    }
    return;
  }
}

function setAutoStart(enable) {
  config.autoStart = !!enable;
  autoStartNotice = null;
  sendAutoStartNotice();
  saveConfig();

  const exeTarget = getAutoStartExecutablePath();

  // 1. Electron built-in LoginItemSettings (single source of truth; no duplicate reg add)
  try {
    const loginOpts = {
      openAtLogin: config.autoStart,
      path: exeTarget,
      args: app.isPackaged ? [] : [path.join(__dirname, '..')]
    };
    if (config.autoStart) loginOpts.enabled = true;
    app.setLoginItemSettings(loginOpts);
  } catch (err) {
    console.error('setLoginItemSettings error:', err);
  }

  // Clean up exact PulseDock/legacy Run keys natively in helper (zero child spawns)
  if (process.platform === 'win32') {
    sendWatcherCommand(`RUNKEY_CLEAN:${config.autoStart ? 'on' : 'off'}`);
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
    try {
      const targetExe = getAutoStartExecutablePath();
      const settings = app.getLoginItemSettings({
        path: targetExe,
        args: app.isPackaged ? [] : [path.join(__dirname, '..')]
      });
      const tmEnabled = getLaunchItemEnabled(settings, 'com.pulsedock.app');
      if (tmEnabled === false) {
        if (config.autoStart !== false) {
          config.autoStart = false;
          saveConfig();
        }
        if (tray && typeof updateContextMenu === 'function') {
          updateContextMenu();
        }
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send('auto-start-changed', false);
        }
        return;
      }
      // Only confirm true immediately here; false is deferred to RUNKEY_CHECK so a Run entry
      // pointing to another KongDak exe does not flash the toggle off before inspection.
      if (typeof settings.openAtLogin === 'boolean' && settings.openAtLogin) {
        if (!config.autoStart) {
          config.autoStart = true;
          saveConfig();
        }
        if (tray && typeof updateContextMenu === 'function') {
          updateContextMenu();
        }
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send('auto-start-changed', true);
        }
      }
    } catch (e) {}
  }
}

// Cached Hardware Specs
let cachedCpuInfo = {
  brand: '12th Gen Intel(R) Core(TM) i5-12400F',
  speed: '2.50 GHz',
  cores: '6 코어 / 12 스레드'
};

function updateCpuStaticInfo() {
  try {
    const cpus = os.cpus();
    if (cpus && cpus.length > 0) {
      const first = cpus[0];
      let brand = (first.model || 'Unknown CPU').trim();
      cachedCpuInfo.brand = brand;
      cachedCpuInfo.speed = first.speed ? `${(first.speed / 1000).toFixed(2)} GHz` : '2.50 GHz';
      cachedCpuInfo.cores = `${cpus.length} 스레드`;
    }
  } catch (e) {}
}
updateCpuStaticInfo();

let cachedGpu = {
  model: '--',
  usage: 0,
  temp: null,
  fan: null,
  memUsedMB: 0,
  memTotalMB: 0,
  memUsedGB: '--',
  memTotalGB: '--'
};

// Weather Data Cache (Open-Meteo batch + IP Geolocation + Disk Cache)
const weatherCachePath = path.join(customUserData, 'weather-cache.json');
let cachedWeather = {
  temp: '--',
  condition: '흐림',
  desc: '흐림',
  icon: 'cloudy',
  humidity: '--',
  locationName: '',
  activeIndex: 0,
  totalLocations: 1
};
let cachedWeatherList = [];
let cachedAutoGeo = {
  lat: null,
  lon: null,
  name: '',
  nameKo: '',
  nameEn: '',
  country_code: '',
  source: 'ip',
  accMeters: -1,
  winGeoDisabled: false,
  nameResolvedFor: '',
  nameRetryBucket: '',
  nameRetryAt: 0,
  nameFailCount: 0,
  fetchedAt: 0
};
let pendingWinGeoResolvers = [];
let watcherReadyResolve = null;
let watcherReadyPromise = new Promise((r) => { watcherReadyResolve = r; });
let watcherStdoutReady = false;
let weatherFetchTimer = null;
let weatherRetryStep = 0;
let netChangeWeatherTimer = null;
let netChangeCoalesceTimer = null;
let lastNetChangeFetchAt = 0;
let upgradeIpRecheckDone = false;
const WEATHER_RETRY_DELAYS_MS = [30000, 60000, 120000, 300000];
const NAME_RETRY_DELAYS_MS = [30 * 60 * 1000, 2 * 60 * 60 * 1000, 6 * 60 * 60 * 1000];
const NET_CHANGE_MIN_INTERVAL_MS = 60 * 1000;

function hasGeoName(geo) {
  return Boolean(geo && ((geo.nameKo && String(geo.nameKo).trim()) || (geo.nameEn && String(geo.nameEn).trim())));
}

function shouldAttemptReverseGeo(geo, bucket, now) {
  if (!geo || geo.nameResolvedFor !== bucket || !hasGeoName(geo)) {
    if (geo && geo.nameRetryBucket === bucket && (Number(geo.nameRetryAt) || 0) > now) {
      return false;
    }
    return true;
  }
  return false;
}

function recordReverseGeoOutcome(target, fixed, bucket, now) {
  const ko = fixed && fixed.nameKo ? String(fixed.nameKo).trim() : '';
  const en = fixed && fixed.nameEn ? String(fixed.nameEn).trim() : '';
  if (ko || en) {
    target.nameKo = ko || en;
    target.nameEn = en || ko;
    target.name = target.nameKo || target.nameEn;
    if (fixed.country_code) target.country_code = fixed.country_code;
    target.nameResolvedFor = bucket;
    target.nameRetryBucket = '';
    target.nameRetryAt = 0;
    target.nameFailCount = 0;
    logDebug(`REVERSE_GEO_OK:bucket=${bucket}|resolved=1`);
  } else {
    const prevFails = (target.nameRetryBucket === bucket) ? (Number(target.nameFailCount) || 0) : 0;
    const delayMs = NAME_RETRY_DELAYS_MS[Math.min(prevFails, NAME_RETRY_DELAYS_MS.length - 1)];
    if (target.nameResolvedFor === bucket && !hasGeoName(target)) {
      target.nameResolvedFor = '';
    }
    target.nameRetryBucket = bucket;
    target.nameFailCount = prevFails + 1;
    target.nameRetryAt = now + delayMs;
    logDebug(`REVERSE_GEO_FAIL:bucket=${bucket}|fails=${target.nameFailCount}|retryInMs=${delayMs}`);
  }
}

function resetWatcherReadyPromise() {
  if (!watcherStdoutReady && watcherReadyResolve) {
    return;
  }
  watcherStdoutReady = false;
  watcherReadyPromise = new Promise((r) => { watcherReadyResolve = r; });
}

function markWatcherReady() {
  if (!watcherStdoutReady) {
    watcherStdoutReady = true;
    if (watcherReadyResolve) {
      const fn = watcherReadyResolve;
      watcherReadyResolve = null;
      fn(true);
    }
  }
}

function formatCoordBucket(lat, lon) {
  return `${Number(lat).toFixed(2)},${Number(lon).toFixed(2)}`;
}

function distanceKm(lat1, lon1, lat2, lon2) {
  const toRad = (deg) => deg * Math.PI / 180;
  const R = 6371;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a = Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) * Math.sin(dLon / 2);
  return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function pickNearestGeocodingMatch(results, lat, lon, countryCode) {
  if (!Array.isArray(results) || results.length === 0) return null;
  const cc = String(countryCode || '').trim().toUpperCase();
  let best = null;
  let bestDist = Infinity;
  for (const r of results) {
    if (!r || typeof r.latitude !== 'number' || typeof r.longitude !== 'number') continue;
    const rcc = String(r.country_code || '').trim().toUpperCase();
    if (cc && rcc && rcc !== cc) continue;
    const d = distanceKm(lat, lon, r.latitude, r.longitude);
    if (d <= 50 && d < bestDist) {
      best = r;
      bestDist = d;
    }
  }
  return best;
}

function resolveWinGeoCoords(timeoutMs = 4500) {
  return new Promise(async (resolve) => {
    if (!watcherStdoutReady) {
      const ready = await Promise.race([
        watcherReadyPromise,
        new Promise((r) => setTimeout(() => r(false), 6000))
      ]);
      if (!ready || !fullscreenWatcherProcess || fullscreenWatcherProcess.killed) {
        logDebug('WIN_GEO_SKIP:watcher_not_ready');
        return resolve({ ok: false, disabled: false });
      }
    }
    if (!fullscreenWatcherProcess || fullscreenWatcherProcess.killed) {
      return resolve({ ok: false, disabled: false });
    }
    let settled = false;
    const tid = setTimeout(() => {
      if (!settled) {
        settled = true;
        resolve({ ok: false, disabled: false });
      }
    }, timeoutMs);
    pendingWinGeoResolvers.push((res) => {
      if (!settled) {
        settled = true;
        clearTimeout(tid);
        resolve(res || { ok: false, disabled: false });
      }
    });
    sendWatcherCommand('GEO_LOCATE');
  });
}

try {
  if (fs.existsSync(weatherCachePath)) {
    const wc = JSON.parse(fs.readFileSync(weatherCachePath, 'utf8').replace(/^\uFEFF/, ''));
    if (wc && wc.autoGeo && typeof wc.autoGeo.lat === 'number' && typeof wc.autoGeo.lon === 'number') {
      cachedAutoGeo = {
        ...cachedAutoGeo,
        ...wc.autoGeo,
        accMeters: (typeof wc.autoGeo.accMeters === 'number') ? wc.autoGeo.accMeters : -1,
        winGeoDisabled: !!wc.autoGeo.winGeoDisabled,
        country_code: String(wc.autoGeo.country_code || '').trim().toUpperCase(),
        nameResolvedFor: String(wc.autoGeo.nameResolvedFor || ''),
        nameRetryBucket: String(wc.autoGeo.nameRetryBucket || ''),
        nameRetryAt: Number(wc.autoGeo.nameRetryAt) || 0,
        nameFailCount: Number(wc.autoGeo.nameFailCount) || 0
      };
    }
    if (wc && Array.isArray(wc.weatherList)) {
      cachedWeatherList = wc.weatherList.map((entry) => {
        if (entry && (entry.condition === '구름 조금' || entry.desc === '구름 조금')) {
          return {
            ...entry,
            condition: entry.condition === '구름 조금' ? '구름조금' : entry.condition,
            desc: entry.desc === '구름 조금' ? '구름조금' : entry.desc
          };
        }
        return entry;
      });
    }
    const hasHomeInit = Boolean(config.weatherHomeOverride && typeof config.weatherHomeOverride.lat === 'number');
    const idx = Math.min(Math.max(0, config.activeWeatherIndex || 0), Math.max(0, (config.weatherLocations || []).length - 1));
    if (cachedWeatherList[idx] && cachedWeatherList[idx].temp !== undefined) {
      cachedWeather = {
        ...cachedWeatherList[idx],
        nameKo: (idx === 0 && hasHomeInit) ? config.weatherHomeOverride.nameKo : (cachedWeatherList[idx].nameKo || ''),
        nameEn: (idx === 0 && hasHomeInit) ? config.weatherHomeOverride.nameEn : (cachedWeatherList[idx].nameEn || ''),
        source: (idx === 0) ? (hasHomeInit ? 'manual_home' : (cachedAutoGeo.source || 'ip')) : 'manual',
        accMeters: (idx === 0 && !hasHomeInit) ? cachedAutoGeo.accMeters : -1,
        winGeoDisabled: (idx === 0 && !hasHomeInit) ? cachedAutoGeo.winGeoDisabled : false,
        isHomeOverride: (idx === 0 && hasHomeInit),
        activeIndex: idx,
        totalLocations: (config.weatherLocations || []).length || 1
      };
    }
  }
} catch (_) {}

function saveWeatherCache() {
  try {
    fs.writeFileSync(weatherCachePath, JSON.stringify({
      autoGeo: cachedAutoGeo,
      weatherList: cachedWeatherList,
      updatedAt: Date.now()
    }));
  } catch (_) {}
}

function fetchJsonWithTimeout(url, timeoutMs = 3800, redirectCount = 0) {
  return new Promise((resolve) => {
    if (redirectCount > 3) return resolve(null);
    let settled = false;
    const done = (val) => { if (!settled) { settled = true; resolve(val); } };
    try {
      const req = https.get(url, { headers: { 'User-Agent': 'KongDak-Weather/1.2' }, timeout: timeoutMs }, (res) => {
        if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
          res.resume();
          const nextUrl = new URL(res.headers.location, url).toString();
          return done(fetchJsonWithTimeout(nextUrl, timeoutMs, redirectCount + 1));
        }
        if (res.statusCode !== 200) {
          res.resume();
          return done(null);
        }
        let body = '';
        res.setEncoding('utf8');
        res.on('data', (chunk) => { body += chunk; });
        res.on('end', () => {
          try { done(JSON.parse(body)); } catch (_) { done(null); }
        });
      });
      req.on('timeout', () => { try { req.destroy(); } catch (_) {} done(null); });
      req.on('error', () => done(null));
    } catch (_) {
      done(null);
    }
  });
}

async function reverseGeocodeBilingual(lat, lon, fallbackName = '', expectedCountryCode = '') {
  if (process.env.PULSEDOCK_TEST_BIGDATACLOUD_FAIL === '1') {
    logDebug(`REVERSE_GEO_CALL:bucket=${formatCoordBucket(lat, lon)}|test_fail=1`);
    return { nameKo: '', nameEn: '', country_code: expectedCountryCode || '' };
  }
  logDebug(`REVERSE_GEO_CALL:bucket=${formatCoordBucket(lat, lon)}`);
  const [koRes, enRes] = await Promise.all([
    fetchJsonWithTimeout(`https://api.bigdatacloud.net/data/reverse-geocode-client?latitude=${lat}&longitude=${lon}&localityLanguage=ko`, 3500),
    fetchJsonWithTimeout(`https://api.bigdatacloud.net/data/reverse-geocode-client?latitude=${lat}&longitude=${lon}&localityLanguage=en`, 3500)
  ]);
  const pickName = (d) => {
    if (!d) return '';
    return (d.city || d.locality || d.principalSubdivision || '').trim();
  };
  const countryCode = String(
    expectedCountryCode ||
    (koRes && koRes.countryCode) ||
    (enRes && enRes.countryCode) ||
    ''
  ).trim().toUpperCase();
  let nameKo = pickName(koRes);
  let nameEn = pickName(enRes) || fallbackName;
  const searchCandidate = (fallbackName || nameEn || '').split(',')[0].trim();
  if ((!nameKo || /^[A-Za-z0-9\s,.-]+$/.test(nameKo)) && searchCandidate) {
    const omKo = await fetchJsonWithTimeout(`https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(searchCandidate)}&count=10&language=ko&format=json`, 3000);
    const match = pickNearestGeocodingMatch(omKo && omKo.results, lat, lon, countryCode);
    if (match && match.name) {
      nameKo = match.name;
    }
  }
  // F3: If no Korean name exists (e.g., overseas), keep English name as normal
  if (!nameKo) nameKo = nameEn || '';
  if (!nameEn) nameEn = nameKo || '';
  return { nameKo, nameEn, country_code: countryCode };
}

let cachedCpuMhz = 0;
async function resolveAutoGeoLocation({ forceRetryWindows = false, allowIpFallback = true } = {}) {
  const now = Date.now();
  // F6: Never perform auto geolocation when home override is pinned
  if (config.weatherHomeOverride && typeof config.weatherHomeOverride.lat === 'number' && typeof config.weatherHomeOverride.lon === 'number') {
    const ho = config.weatherHomeOverride;
    return {
      lat: ho.lat,
      lon: ho.lon,
      name: ho.nameKo || ho.nameEn || '',
      nameKo: ho.nameKo || '',
      nameEn: ho.nameEn || '',
      country_code: ho.country_code || '',
      source: 'manual_home',
      accMeters: -1,
      winGeoDisabled: false
    };
  }

  const hasCoord = (typeof cachedAutoGeo.lat === 'number' && typeof cachedAutoGeo.lon === 'number');
  const ageMs = now - (cachedAutoGeo.fetchedAt || 0);
  const bucketNow = hasCoord ? formatCoordBucket(cachedAutoGeo.lat, cachedAutoGeo.lon) : '';

  // F2: 6-hour cache applies ONLY to source === 'windows'.
  // For source === 'ip', cache is display-only and Windows Location is retried every cycle (and once on upgrade).
  if (hasCoord && cachedAutoGeo.source === 'windows' && ageMs < 6 * 60 * 60 * 1000 && !forceRetryWindows) {
    // R1/F3: Reverse-geocode only when bucket is unresolved or retry window has arrived (never permanently lock empty names)
    if (shouldAttemptReverseGeo(cachedAutoGeo, bucketNow, now)) {
      const fixed = await reverseGeocodeBilingual(
        cachedAutoGeo.lat,
        cachedAutoGeo.lon,
        cachedAutoGeo.nameEn || cachedAutoGeo.name || '',
        cachedAutoGeo.country_code || ''
      );
      recordReverseGeoOutcome(cachedAutoGeo, fixed, bucketNow, now);
      saveWeatherCache();
    }
    return cachedAutoGeo;
  }

  // F2: On startup, if disk cache is IP, ignore it once and recheck (don't block startup paint!)
  let wasUpgradeIpRecheck = false;
  if (allowIpFallback && hasCoord && cachedAutoGeo.source === 'ip' && !upgradeIpRecheckDone) {
    upgradeIpRecheckDone = true;
    wasUpgradeIpRecheck = true;
  }

  // 1st priority: Windows Location Service (via fullscreen_watcher.exe, waits for watcherReadyPromise up to 6s)
  const winRes = await resolveWinGeoCoords(4500);
  const winDisabled = !!(winRes && winRes.disabled);
  if (winRes && winRes.ok && typeof winRes.lat === 'number' && typeof winRes.lon === 'number') {
    const winBucket = formatCoordBucket(winRes.lat, winRes.lon);
    const nextGeo = {
      lat: winRes.lat,
      lon: winRes.lon,
      name: '',
      nameKo: '',
      nameEn: '',
      country_code: '',
      source: 'windows',
      accMeters: (typeof winRes.accMeters === 'number') ? winRes.accMeters : -1,
      winGeoDisabled: false,
      nameResolvedFor: '',
      nameRetryBucket: (cachedAutoGeo.nameRetryBucket === winBucket) ? cachedAutoGeo.nameRetryBucket : '',
      nameRetryAt: (cachedAutoGeo.nameRetryBucket === winBucket) ? (Number(cachedAutoGeo.nameRetryAt) || 0) : 0,
      nameFailCount: (cachedAutoGeo.nameRetryBucket === winBucket) ? (Number(cachedAutoGeo.nameFailCount) || 0) : 0,
      fetchedAt: now
    };
    if (cachedAutoGeo.source === 'windows' && cachedAutoGeo.nameResolvedFor === winBucket && hasGeoName(cachedAutoGeo)) {
      nextGeo.nameKo = cachedAutoGeo.nameKo || '';
      nextGeo.nameEn = cachedAutoGeo.nameEn || '';
      nextGeo.name = nextGeo.nameKo || nextGeo.nameEn;
      nextGeo.country_code = cachedAutoGeo.country_code || '';
      nextGeo.nameResolvedFor = winBucket;
      nextGeo.nameRetryBucket = '';
      nextGeo.nameRetryAt = 0;
      nextGeo.nameFailCount = 0;
    } else if (shouldAttemptReverseGeo(cachedAutoGeo, winBucket, now)) {
      const names = await reverseGeocodeBilingual(winRes.lat, winRes.lon, '', '');
      recordReverseGeoOutcome(nextGeo, names, winBucket, now);
    }
    cachedAutoGeo = nextGeo;
    const manualCountNow = Math.max(0, (config.weatherLocations || []).length - 1);
    const hideSrc = config.weatherHideAutoSource || '';
    if (config.weatherHideAuto && manualCountNow <= 2 && (hideSrc === 'ip' || hideSrc === 'legacy' || hideSrc === 'limit')) {
      config.weatherHideAuto = false;
      config.weatherHideAutoSource = '';
      if (hideSrc === 'ip' || hideSrc === 'legacy') {
        weatherAutoUnhideNotice = true;
      }
      saveConfig();
      logDebug(`AUTO_GEO_UNHIDE:manual=${manualCountNow}|prevSrc=${hideSrc}`);
    }
    saveWeatherCache();
    logDebug(`AUTO_GEO:source=windows|bucket=${winBucket}|acc=${cachedAutoGeo.accMeters}`);
    return cachedAutoGeo;
  }

  // R3: When auto location is hidden, never fall back to IP geolocation
  if (!allowIpFallback) {
    if (hasCoord && cachedAutoGeo.winGeoDisabled !== winDisabled) {
      cachedAutoGeo.winGeoDisabled = winDisabled;
      saveWeatherCache();
    }
    logDebug(`AUTO_GEO_WIN_ONLY_MISS:winDisabled=${winDisabled}`);
    return null;
  }

  // Record disabled state even if we fall back to IP
  if (hasCoord && cachedAutoGeo.source === 'ip' && ageMs < 15 * 60 * 1000 && !wasUpgradeIpRecheck && !forceRetryWindows) {
    // Still update winGeoDisabled flag if it changed
    if (cachedAutoGeo.winGeoDisabled !== winDisabled) {
      cachedAutoGeo.winGeoDisabled = winDisabled;
      saveWeatherCache();
    }
    if (shouldAttemptReverseGeo(cachedAutoGeo, bucketNow, now)) {
      const fixed = await reverseGeocodeBilingual(cachedAutoGeo.lat, cachedAutoGeo.lon, cachedAutoGeo.nameEn || cachedAutoGeo.name || '', cachedAutoGeo.country_code || '');
      recordReverseGeoOutcome(cachedAutoGeo, fixed, bucketNow, now);
      saveWeatherCache();
    }
    return cachedAutoGeo;
  }

  // 2nd priority fallback: IP geolocation
  const ipCandidates = [
    { url: 'https://ipwho.is/', parse: (d) => (d && d.success !== false && typeof d.latitude === 'number' && typeof d.longitude === 'number') ? { lat: d.latitude, lon: d.longitude, city: (d.city || d.region || '').trim(), cc: (d.country_code || '').trim().toUpperCase() } : null },
    { url: 'https://ipapi.co/json/', parse: (d) => (d && typeof d.latitude === 'number' && typeof d.longitude === 'number') ? { lat: d.latitude, lon: d.longitude, city: (d.city || d.region || '').trim(), cc: (d.country_code || '').trim().toUpperCase() } : null }
  ];
  for (const cand of ipCandidates) {
    const raw = await fetchJsonWithTimeout(cand.url, 3800);
    const parsed = cand.parse(raw);
    if (parsed) {
      const ipBucket = formatCoordBucket(parsed.lat, parsed.lon);
      const nextGeo = {
        lat: parsed.lat,
        lon: parsed.lon,
        name: '',
        nameKo: '',
        nameEn: '',
        country_code: parsed.cc || '',
        source: 'ip',
        accMeters: -1,
        winGeoDisabled: winDisabled,
        nameResolvedFor: '',
        nameRetryBucket: (cachedAutoGeo.nameRetryBucket === ipBucket) ? cachedAutoGeo.nameRetryBucket : '',
        nameRetryAt: (cachedAutoGeo.nameRetryBucket === ipBucket) ? (Number(cachedAutoGeo.nameRetryAt) || 0) : 0,
        nameFailCount: (cachedAutoGeo.nameRetryBucket === ipBucket) ? (Number(cachedAutoGeo.nameFailCount) || 0) : 0,
        fetchedAt: now
      };
      if (cachedAutoGeo.source === 'ip' && cachedAutoGeo.nameResolvedFor === ipBucket && hasGeoName(cachedAutoGeo)) {
        nextGeo.nameKo = cachedAutoGeo.nameKo || '';
        nextGeo.nameEn = cachedAutoGeo.nameEn || parsed.city || '';
        nextGeo.name = nextGeo.nameKo || nextGeo.nameEn;
        nextGeo.nameResolvedFor = ipBucket;
        nextGeo.nameRetryBucket = '';
        nextGeo.nameRetryAt = 0;
        nextGeo.nameFailCount = 0;
      } else if (shouldAttemptReverseGeo(cachedAutoGeo, ipBucket, now)) {
        const names = await reverseGeocodeBilingual(parsed.lat, parsed.lon, parsed.city || '', parsed.cc || '');
        const merged = {
          nameKo: (names && names.nameKo) || parsed.city || '',
          nameEn: (names && names.nameEn) || parsed.city || '',
          country_code: (names && names.country_code) || parsed.cc || ''
        };
        recordReverseGeoOutcome(nextGeo, merged, ipBucket, now);
      } else if (parsed.city) {
        nextGeo.nameKo = parsed.city;
        nextGeo.nameEn = parsed.city;
        nextGeo.name = parsed.city;
      }
      cachedAutoGeo = nextGeo;
      saveWeatherCache();
      logDebug(`AUTO_GEO:source=ip|bucket=${ipBucket}|winDisabled=${winDisabled}`);
      return cachedAutoGeo;
    }
  }

  if (hasCoord) {
    if (cachedAutoGeo.winGeoDisabled !== winDisabled) {
      cachedAutoGeo.winGeoDisabled = winDisabled;
      saveWeatherCache();
    }
    return cachedAutoGeo;
  }
  return null;
}

function mapWmoWeatherCode(code, isDay = 1) {
  const c = Number(code);
  const night = (isDay === 0 || isDay === false);
  if (c === 0 || c === 1) return { icon: night ? 'clear-night' : 'sunny', condition: '맑음' };
  if (c === 2) return { icon: night ? 'partly-night' : 'partly', condition: '구름조금' };
  if (c === 3) return { icon: 'cloudy', condition: '흐림' };
  if (c === 45 || c === 48) return { icon: 'fog', condition: '안개' };
  if ((c >= 51 && c <= 67) || (c >= 80 && c <= 82)) return { icon: 'rain', condition: '비' };
  if ((c >= 71 && c <= 77) || c === 85 || c === 86) return { icon: 'snow', condition: '눈' };
  if (c >= 95 && c <= 99) return { icon: 'thunder', condition: '뇌우' };
  return { icon: 'cloudy', condition: '흐림' };
}

function buildWeatherLocationsForUI() {
  const base = Array.isArray(config.weatherLocations) && config.weatherLocations.length > 0
    ? config.weatherLocations.slice()
    : [{ mode: 'auto', name: '', lat: null, lon: null }];
  if (config.weatherHomeOverride && typeof config.weatherHomeOverride.lat === 'number') {
    const ho = config.weatherHomeOverride;
    base[0] = {
      mode: 'manual_home',
      name: ho.nameKo || ho.nameEn || '',
      nameKo: ho.nameKo || '',
      nameEn: ho.nameEn || '',
      country_code: ho.country_code || '',
      source: 'manual_home',
      accMeters: -1,
      winGeoDisabled: false,
      isHomeOverride: true,
      lat: ho.lat,
      lon: ho.lon
    };
  } else {
    base[0] = {
      mode: 'auto',
      name: cachedAutoGeo.nameKo || cachedAutoGeo.name || '',
      nameKo: cachedAutoGeo.nameKo || '',
      nameEn: cachedAutoGeo.nameEn || '',
      country_code: cachedAutoGeo.country_code || '',
      source: cachedAutoGeo.source || 'ip',
      accMeters: (typeof cachedAutoGeo.accMeters === 'number') ? cachedAutoGeo.accMeters : -1,
      winGeoDisabled: !!cachedAutoGeo.winGeoDisabled,
      isHomeOverride: false,
      lat: cachedAutoGeo.lat,
      lon: cachedAutoGeo.lon
    };
  }
  return base;
}

function pushWeatherToUI() {
  if (config.taskbarStrip) {
    sendStripMetrics();
  }
  if (mainWindow && !mainWindow.isDestroyed()) {
    try {
      mainWindow.webContents.send('weather-updated', {
        weather: cachedWeather,
        weatherLocations: buildWeatherLocationsForUI(),
        activeWeatherIndex: config.activeWeatherIndex,
        weatherHideAuto: !!config.weatherHideAuto,
        weatherHideAutoSource: config.weatherHideAutoSource || '',
        weatherAutoUnhideNotice: !!weatherAutoUnhideNotice,
        weatherHomeOverride: config.weatherHomeOverride || null
      });
    } catch (_) {}
  }
}

function applyActiveWeatherFromCache() {
  const locs = buildWeatherLocationsForUI();
  const hasHome = Boolean(config.weatherHomeOverride);
  if ((locs.length <= 1 || hasHome) && config.weatherHideAuto && locs.slice(1).length <= 2) {
    config.weatherHideAuto = false;
  }
  let idx = config.activeWeatherIndex || 0;
  if (!hasHome && config.weatherHideAuto && locs.length > 1 && idx === 0) {
    idx = 1;
  }
  if (idx < 0 || idx >= locs.length) idx = (!hasHome && config.weatherHideAuto && locs.length > 1) ? 1 : 0;
  config.activeWeatherIndex = idx;
  const hideSlot0 = (!hasHome && config.weatherHideAuto && locs.length > 1);
  const visibleTotal = hideSlot0 ? (locs.length - 1) : locs.length;
  const visibleIdx = hideSlot0 ? Math.max(0, idx - 1) : idx;
  const entry = cachedWeatherList[idx];
  const loc = locs[idx] || {};
  const fallbackName = loc.nameKo || loc.name || '';
  const fallbackNameEn = loc.nameEn || loc.name || '';
  const geoSource = (idx === 0) ? (hasHome ? 'manual_home' : (cachedAutoGeo.source || 'ip')) : 'manual';
  const accMeters = (idx === 0 && !hasHome && typeof cachedAutoGeo.accMeters === 'number') ? cachedAutoGeo.accMeters : -1;
  const winGeoDisabled = (idx === 0 && !hasHome && !!cachedAutoGeo.winGeoDisabled);
  if (entry && entry.temp !== undefined) {
    cachedWeather = {
      ...entry,
      locationName: (idx === 0) ? fallbackName : (entry.locationName || fallbackName),
      nameKo: (idx === 0) ? fallbackName : (entry.nameKo || fallbackName),
      nameEn: (idx === 0) ? fallbackNameEn : (entry.nameEn || fallbackNameEn),
      source: geoSource,
      accMeters,
      winGeoDisabled,
      isHomeOverride: (idx === 0 && hasHome),
      activeIndex: idx,
      displayIndex: visibleIdx,
      totalLocations: visibleTotal
    };
  } else {
    cachedWeather = {
      ...cachedWeather,
      locationName: fallbackName,
      nameKo: fallbackName,
      nameEn: fallbackNameEn,
      source: geoSource,
      accMeters,
      winGeoDisabled,
      isHomeOverride: (idx === 0 && hasHome),
      activeIndex: idx,
      displayIndex: visibleIdx,
      totalLocations: visibleTotal
    };
  }
  pushWeatherToUI();
}

function scheduleNextWeatherFetch(succeeded) {
  if (weatherFetchTimer) {
    clearTimeout(weatherFetchTimer);
    weatherFetchTimer = null;
  }
  let delayMs;
  if (succeeded) {
    weatherRetryStep = 0;
    delayMs = 15 * 60 * 1000;
  } else {
    delayMs = WEATHER_RETRY_DELAYS_MS[Math.min(weatherRetryStep, WEATHER_RETRY_DELAYS_MS.length - 1)];
    weatherRetryStep++;
  }
  logDebug(`WEATHER_NEXT_FETCH:ok=${succeeded}|inMs=${delayMs}|step=${weatherRetryStep}`);
  weatherFetchTimer = setTimeout(() => { fetchWeather(); }, delayMs);
}

function handleNetChangeSignal() {
  const now = Date.now();
  const elapsed = now - lastNetChangeFetchAt;
  const immediateRetry = (weatherRetryStep > 0);

  if (lastNetChangeFetchAt === 0 || elapsed >= NET_CHANGE_MIN_INTERVAL_MS) {
    if (netChangeWeatherTimer) {
      if (immediateRetry) {
        clearTimeout(netChangeWeatherTimer);
        netChangeWeatherTimer = null;
      } else {
        return;
      }
    }
    if (netChangeCoalesceTimer) {
      clearTimeout(netChangeCoalesceTimer);
      netChangeCoalesceTimer = null;
    }
    const run = () => {
      netChangeWeatherTimer = null;
      lastNetChangeFetchAt = Date.now();
      logDebug(`NET_CHANGE_FETCH:immediate=${immediateRetry ? 1 : 0}|retryStep=${weatherRetryStep}`);
      fetchWeather({ reason: 'net_change' });
    };
    if (immediateRetry) {
      run();
    } else {
      netChangeWeatherTimer = setTimeout(run, 2000);
    }
    return;
  }

  if (netChangeCoalesceTimer) {
    return;
  }
  const waitMs = Math.max(0, NET_CHANGE_MIN_INTERVAL_MS - elapsed);
  logDebug(`NET_CHANGE_COALESCED:waitMs=${waitMs}`);
  netChangeCoalesceTimer = setTimeout(() => {
    netChangeCoalesceTimer = null;
    lastNetChangeFetchAt = Date.now();
    logDebug(`NET_CHANGE_FETCH:coalesced=1|retryStep=${weatherRetryStep}`);
    fetchWeather({ reason: 'net_change' });
  }, waitMs);
}

async function fetchWeather({ reason = 'timer' } = {}) {
  const t0 = Date.now();
  let ok = false;
  try {
    const locs = Array.isArray(config.weatherLocations) && config.weatherLocations.length > 0
      ? config.weatherLocations.slice()
      : [{ mode: 'auto', name: '', lat: null, lon: null }];
    const hasHome = Boolean(config.weatherHomeOverride && typeof config.weatherHomeOverride.lat === 'number');
    let skipAuto = (!hasHome && config.weatherHideAuto && locs.length > 1);

    if (hasHome) {
      const ho = config.weatherHomeOverride;
      locs[0] = { mode: 'manual_home', name: ho.nameKo || ho.nameEn || '', nameKo: ho.nameKo || '', nameEn: ho.nameEn || '', source: 'manual_home', lat: ho.lat, lon: ho.lon };
    } else if (skipAuto) {
      // R3: When auto location is hidden, probe Windows Location ONLY (0 IP calls), respecting 6h cache
      const geo = await resolveAutoGeoLocation({ forceRetryWindows: false, allowIpFallback: false });
      const manualCountNow = Math.max(0, locs.length - 1);
      if (geo && geo.source === 'windows' && !config.weatherHideAuto && manualCountNow <= 2) {
        skipAuto = false;
        locs[0] = { mode: 'auto', name: geo.nameKo || geo.name || '', nameKo: geo.nameKo || '', nameEn: geo.nameEn || '', source: 'windows', lat: geo.lat, lon: geo.lon };
      }
    } else {
      const geo = await resolveAutoGeoLocation({ forceRetryWindows: (reason === 'net_change' || reason === 'manual') });
      if (geo && typeof geo.lat === 'number' && typeof geo.lon === 'number') {
        locs[0] = { mode: 'auto', name: geo.nameKo || geo.name || '', nameKo: geo.nameKo || '', nameEn: geo.nameEn || '', source: geo.source || 'ip', lat: geo.lat, lon: geo.lon };
      }
    }

    const reqIndices = [];
    const lats = [];
    const lons = [];
    for (let i = 0; i < locs.length; i++) {
      if (i === 0 && skipAuto) continue;
      if (locs[i] && typeof locs[i].lat === 'number' && typeof locs[i].lon === 'number') {
        reqIndices.push(i);
        lats.push(locs[i].lat.toFixed(4));
        lons.push(locs[i].lon.toFixed(4));
      }
    }
    if (reqIndices.length === 0) {
      scheduleNextWeatherFetch(false);
      return false;
    }

    const url = `https://api.open-meteo.com/v1/forecast?latitude=${lats.join(',')}&longitude=${lons.join(',')}&current=temperature_2m,relative_humidity_2m,weather_code,is_day&timezone=auto`;
    const raw = await fetchJsonWithTimeout(url, 4000);
    if (!raw) {
      scheduleNextWeatherFetch(false);
      return false;
    }
    const arr = Array.isArray(raw) ? raw : [raw];
    const nextList = cachedWeatherList.slice();
    let anyUpdated = false;
    for (let k = 0; k < reqIndices.length; k++) {
      const idx = reqIndices[k];
      const item = arr[k];
      if (item && item.current && typeof item.current.temperature_2m === 'number') {
        const temp = Math.round(item.current.temperature_2m);
        const hum = (typeof item.current.relative_humidity_2m === 'number')
          ? Math.round(item.current.relative_humidity_2m)
          : '--';
        const testWmoRaw = process.env.PULSEDOCK_TEST_WMO_CODE;
        const wmoCodeEffective = (testWmoRaw !== undefined && testWmoRaw !== '' && !isNaN(Number(testWmoRaw)))
          ? Number(testWmoRaw)
          : item.current.weather_code;
        const testDayRaw = process.env.PULSEDOCK_TEST_WMO_DAY;
        const isDayVal = (testDayRaw === '0' || testDayRaw === '1')
          ? Number(testDayRaw)
          : ((typeof item.current.is_day === 'number') ? item.current.is_day : 1);
        const mapped = mapWmoWeatherCode(wmoCodeEffective, isDayVal);
        nextList[idx] = {
          temp,
          condition: mapped.condition,
          desc: mapped.condition,
          icon: mapped.icon,
          isDay: isDayVal,
          humidity: hum,
          locationName: (locs[idx] && (locs[idx].nameKo || locs[idx].name)) ? (locs[idx].nameKo || locs[idx].name) : '',
          nameKo: (locs[idx] && (locs[idx].nameKo || locs[idx].name)) ? (locs[idx].nameKo || locs[idx].name) : '',
          nameEn: (locs[idx] && (locs[idx].nameEn || locs[idx].name)) ? (locs[idx].nameEn || locs[idx].name) : '',
          source: (idx === 0) ? (hasHome ? 'manual_home' : (cachedAutoGeo.source || 'ip')) : 'manual'
        };
        anyUpdated = true;
      }
    }
    if (anyUpdated) {
      cachedWeatherList = nextList;
      saveWeatherCache();
      applyActiveWeatherFromCache();
      ok = true;
      logDebug(`WEATHER_FETCH_OK:ms=${Date.now() - t0}|locs=${reqIndices.length}|active=${config.activeWeatherIndex}|temp=${cachedWeather.temp}|src=${cachedWeather.source}|acc=${cachedWeather.accMeters}|reason=${reason}`);
    }
  } catch (e) {
    // Keep cached weather
  }
  scheduleNextWeatherFetch(ok);
  return ok;
}

setTimeout(() => { fetchWeather({ reason: 'startup' }); }, 150);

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

// Disk Space Cache (zero sync statfsSync loops: drive list via helper GetLogicalDrives, async statfs on selected drive only)
const driveTypes = new Map();
let detectedDrives = [(config.selectedDrive || 'C:').replace(/\\+$/, '').toUpperCase()];
const diskInFlight = new Set();
const diskCache = new Map();
let lastDiskRefresh = 0;
let startupDiskDone = false;
let hadDiskWriteSinceRefresh = false;

function normalizeDriveMount(d) {
  if (!d || typeof d !== 'string') return '';
  let s = d.trim().replace(/[\\/]+$/, '').toUpperCase();
  if (s.length === 1 && s >= 'A' && s <= 'Z') s += ':';
  return s;
}

function isDriveExcluded(mount) {
  const norm = normalizeDriveMount(mount);
  if (!norm || !Array.isArray(config.excludedDrives) || config.excludedDrives.length === 0) return false;
  return config.excludedDrives.some(ex => normalizeDriveMount(ex) === norm);
}

function isDriveActive(mount) {
  const norm = normalizeDriveMount(mount);
  if (!norm || isDriveExcluded(norm)) return false;
  if (norm === 'C:') return true;
  return Array.isArray(config.addedDrives) && config.addedDrives.some(a => normalizeDriveMount(a) === norm);
}

function getActiveDrives() {
  const list = [];
  if (!isDriveExcluded('C:')) list.push('C:');
  if (Array.isArray(config.addedDrives)) {
    for (const d of config.addedDrives) {
      const norm = normalizeDriveMount(d);
      if (norm && norm !== 'C:' && !isDriveExcluded(norm) && !list.includes(norm)) {
        list.push(norm);
      }
    }
  }
  return list;
}

function refreshDiskAsync(mount, opts = {}) {
  if (!mount) return;
  if (driveTypes.size === 0) return; // Guard: do not statfs before DRIVES list arrives
  if (!opts.allowWhenOff && !isFlyoutOpen && !isStripDiskEnabled()) return;
  const normMount = normalizeDriveMount(mount);
  if (!normMount || isDriveExcluded(normMount) || !isDriveActive(normMount)) return;
  const dtype = driveTypes.get(normMount);
  if (dtype === 4 && !opts.allowNetwork) return; // Skip automatic polling on network drives (4)
  if (diskInFlight.has(normMount)) return;
  diskInFlight.add(normMount);
  lastDiskRefresh = Date.now();
  const reason = opts.reason || 'select';
  logDebug(`DISK_STATFS:${normMount}|${reason}`);

  fs.promises.statfs(normMount + '\\')
    .then((s) => {
      const total = Number(s.bsize) * Number(s.blocks);
      const free = Number(s.bsize) * Number(s.bavail);
      const used = Math.max(0, total - free);
      const GB = 1024 ** 3;
      diskCache.set(normMount, {
        mount: normMount,
        type: dtype === 4 ? 'Network' : dtype === 2 ? 'Removable' : 'NTFS',
        driveType: dtype || 3,
        isNetwork: dtype === 4,
        ok: true,
        sizeGB: Math.round(total / GB),
        usedGB: Math.round(used / GB),
        availableGB: Math.round(free / GB),
        usePercent: total > 0 ? Math.round((used / total) * 100) : 0
      });
    })
    .catch(() => {
      const prev = diskCache.get(normMount);
      if (prev && prev.ok) {
        diskCache.set(normMount, {
          ...prev,
          ok: false
        });
      } else {
        diskCache.set(normMount, {
          mount: normMount,
          type: dtype === 4 ? 'Network' : dtype === 2 ? 'Removable' : 'NTFS',
          driveType: dtype || 3,
          isNetwork: dtype === 4,
          ok: false,
          sizeGB: 0,
          usedGB: 0,
          availableGB: 0,
          usePercent: 0
        });
      }
    })
    .finally(() => {
      diskInFlight.delete(normMount);
      lastDiskRefresh = Date.now();
      if (isStripDiskEnabled()) {
        sendStripMetrics();
      }
    });
}

// Latency Measurement (via native net.Socket TCP connect to 1.1.1.1:443, 10s interval, 2s timeout, overlap protection)
let isLatencyChecking = false;
let cachedLatency = 24;

function measureLatency() {
  if (isLatencyChecking) return;
  if (isFullscreenActive) return;
  if (!config.taskbarStrip && mainWindow && !mainWindow.isDestroyed() && !mainWindow.isVisible()) return;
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

const PILL_WIDTH = 480; // Emergency classic-bar width (unchanged)
const PILL_HEIGHT = 40;
const DEFAULT_FLYOUT_WIDTH = 480;
const MAX_FLYOUT_WIDTH = 600;
const DEFAULT_FLYOUT_HEIGHT = 560; // Compact natural height: fits Top 10 + footer without clipping
let dynamicFlyoutWidth = DEFAULT_FLYOUT_WIDTH;
let dynamicFlyoutHeight = DEFAULT_FLYOUT_HEIGHT;

let dynamicTrayLeft = 0;
let stripScreenBounds = null;
let explicitStripMoveUntilMs = 0;
let explicitStripMoveTimer = null;
let explicitStripSettleTimer = null;

function disarmExplicitStripMove() {
  explicitStripMoveUntilMs = 0;
  if (explicitStripMoveTimer) {
    clearTimeout(explicitStripMoveTimer);
    explicitStripMoveTimer = null;
  }
  if (explicitStripSettleTimer) {
    clearTimeout(explicitStripSettleTimer);
    explicitStripSettleTimer = null;
  }
}

function armExplicitStripMove(windowMs = 1500) {
  if (!isFlyoutOpen) {
    disarmExplicitStripMove();
    return;
  }
  explicitStripMoveUntilMs = Date.now() + windowMs;
  if (explicitStripMoveTimer) clearTimeout(explicitStripMoveTimer);
  if (explicitStripSettleTimer) {
    clearTimeout(explicitStripSettleTimer);
    explicitStripSettleTimer = null;
  }
  explicitStripMoveTimer = setTimeout(() => {
    disarmExplicitStripMove();
  }, windowMs);
}
let liveDragStripPos = null;
let flyoutOpenSource = 'strip';
let trayClickAnchor = null;
let lastLoggedDragY = -1;
let currentTrayEdge = ['top', 'left', 'right', 'bottom'].includes((process.env.PULSEDOCK_SIMULATE_EDGE || process.env.PULSEDOCK_TEST_TRAY_EDGE || '').toLowerCase())
  ? (process.env.PULSEDOCK_SIMULATE_EDGE || process.env.PULSEDOCK_TEST_TRAY_EDGE).toLowerCase()
  : '';
let stripFallbackReason = null;
let stripHungCount = 0;
let stripResumeGraceUntilMs = 0;
let pendingClassicBarHideAfterFallback = false;
let lastStripReadyLine = '';
let lastStripReadyVis = 0;
let stripNoTraySince = 0;
let stripTestFreezeScheduled = false;
let lastStripMetrics = { cpu: 0, gpu: -1, ram: 0, ramUsedMB: 0, ramTotMB: 0, rx: 0, tx: 0 };
let cachedDiskSpeed = { drive: 'C:', readBytes: 0, writeBytes: 0 };
let cachedBrowserTabs = [];
let lastBrowserTabsScanAt = 0;

function getOrderedDisplays() {
  const all = (screen.getAllDisplays && screen.getAllDisplays()) || [screen.getPrimaryDisplay()];
  const primary = screen.getPrimaryDisplay ? screen.getPrimaryDisplay() : all[0];
  const primId = primary ? primary.id : null;
  return [...all].sort((a, b) => {
    const ap = (a.id === primId) ? 0 : 1;
    const bp = (b.id === primId) ? 0 : 1;
    if (ap !== bp) return ap - bp;
    if (a.bounds.x !== b.bounds.x) return a.bounds.x - b.bounds.x;
    return a.bounds.y - b.bounds.y;
  });
}

function getTargetDisplay() {
  const list = getOrderedDisplays();
  const idx = (typeof config.targetMonitorIndex === 'number' && config.targetMonitorIndex >= 0 && config.targetMonitorIndex < list.length)
    ? config.targetMonitorIndex
    : 0;
  return list[idx] || screen.getPrimaryDisplay();
}

function setTargetMonitorIndex(idx) {
  const list = getOrderedDisplays();
  const next = (typeof idx === 'number' && idx >= 0 && idx < list.length) ? idx : 0;
  const monChanged = (config.targetMonitorIndex !== next);
  config.targetMonitorIndex = next;
  saveConfig();
  if (monChanged) {
    stripScreenBounds = null;
    if (isFlyoutOpen) {
      armExplicitStripMove(1500);
    }
  }
  if (config.taskbarStrip) {
    sendStripMetrics();
  }
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.setBounds(getTargetBounds(isFlyoutOpen));
    mainWindow.webContents.send('target-monitor-changed', next);
  }
  if (typeof updateTrayContextMenu === 'function') {
    try { updateTrayContextMenu(); } catch (_) {}
  }
}

function clampBoundsToWorkArea(b, wa) {
  const width = Math.max(1, Math.min(Math.round(b.width), wa.width));
  const height = Math.max(1, Math.min(Math.round(b.height), wa.height));
  const x = Math.max(wa.x, Math.min(Math.round(b.x), wa.x + wa.width - width));
  const y = Math.max(wa.y, Math.min(Math.round(b.y), wa.y + wa.height - height));
  return { x, y, width, height };
}

function applyWindowBoundsSafe(win, targetBounds) {
  if (!win || win.isDestroyed() || !targetBounds) return;
  win.setBounds(targetBounds);
  const actual = win.getBounds();
  if (actual.width !== targetBounds.width || actual.height !== targetBounds.height || actual.x !== targetBounds.x || actual.y !== targetBounds.y) {
    try { win.setSize(targetBounds.width, targetBounds.height); } catch (_) {}
    try { win.setPosition(targetBounds.x, targetBounds.y); } catch (_) {}
    win.setBounds(targetBounds);
  }
}

function syncPopupBoundsAndWorkArea(reason) {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  let disp = getTargetDisplay() || screen.getPrimaryDisplay();
  if (isFlyoutOpen && flyoutOpenSource === 'tray' && trayClickAnchor) {
    disp = screen.getDisplayNearestPoint({
      x: trayClickAnchor.x + Math.floor((trayClickAnchor.width || 1) / 2),
      y: trayClickAnchor.y + Math.floor((trayClickAnchor.height || 1) / 2)
    }) || disp;
  }
  const wa = disp.workArea;
  if (isFlyoutOpen || !config.taskbarStrip) {
    const nextBounds = getTargetBounds(isFlyoutOpen);
    applyWindowBoundsSafe(mainWindow, nextBounds);
    if (reason) {
      logDebug(`syncPopupBoundsAndWorkArea(${reason}): bounds=${JSON.stringify(nextBounds)} wa=${JSON.stringify(wa)}`);
    }
  }
  try {
    mainWindow.webContents.send('sync-workarea', {
      workAreaHeight: wa.height,
      workAreaWidth: wa.width,
      scaleFactor: disp.scaleFactor || 1
    });
  } catch (_) {}
}

function getTargetBounds(forFlyout = isFlyoutOpen) {
  const display = getTargetDisplay() || screen.getPrimaryDisplay();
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
    // Target size cannot exceed workArea - 16
    const maxAllowedWidth = Math.max(360, workArea.width - 16);
    const flyoutWidth = Math.min(Math.max(PILL_WIDTH, Math.min(MAX_FLYOUT_WIDTH, dynamicFlyoutWidth)), maxAllowedWidth);
    const maxAllowedHeight = Math.max(300, workArea.height - 16);
    const defaultH = config.taskbarStrip ? (DEFAULT_FLYOUT_HEIGHT - PILL_HEIGHT) : dynamicFlyoutHeight;
    const effectiveH = (dynamicFlyoutHeight === DEFAULT_FLYOUT_HEIGHT && config.taskbarStrip) ? defaultH : dynamicFlyoutHeight;
    const flyoutHeight = Math.max(Math.min(350, workArea.height), Math.min(effectiveH, maxAllowedHeight));

    if (flyoutOpenSource === 'tray') {
      const anchor = trayClickAnchor || ((screen.getCursorScreenPoint && screen.getCursorScreenPoint()) ? { ...screen.getCursorScreenPoint(), width: 1, height: 1 } : null);
      const trayDisplay = (anchor && screen.getDisplayNearestPoint({ x: anchor.x + Math.floor((anchor.width || 1) / 2), y: anchor.y + Math.floor((anchor.height || 1) / 2) })) || display;
      const tWa = trayDisplay.workArea;
      const tBounds = trayDisplay.bounds;
      const tIsTop = tWa.y > tBounds.y;
      const anchorCx = anchor ? (anchor.x + Math.floor((anchor.width || 1) / 2)) : (tWa.x + tWa.width - 24);
      const rawX = anchorCx - Math.floor(flyoutWidth / 2);
      const flyX = Math.max(tWa.x + 8, Math.min(rawX, tWa.x + tWa.width - flyoutWidth - 8));
      const flyY = tIsTop ? (tWa.y + 8) : (tWa.y + tWa.height - flyoutHeight - 8);
      return clampBoundsToWorkArea({ x: flyX, y: flyY, width: flyoutWidth, height: flyoutHeight }, tWa);
    }

    if (config.taskbarStrip) {
      const effSidePos = liveDragStripPos || config.stripPosition;
      if (effSidePos === 'desktop-left' || effSidePos === 'desktop-right') {
        let flyX;
        if (effSidePos === 'desktop-left') {
          const rightDip = (stripScreenBounds && stripScreenBounds.right > 0) ? Math.round(stripScreenBounds.right / scale) : (workArea.x + 160);
          flyX = Math.max(workArea.x + 8, Math.min(rightDip + 8, workArea.x + workArea.width - flyoutWidth - 8));
        } else {
          const leftDip = (stripScreenBounds && stripScreenBounds.left > 0) ? Math.round(stripScreenBounds.left / scale) : (workArea.x + workArea.width - 160);
          flyX = Math.max(workArea.x + 8, Math.min(leftDip - 8 - flyoutWidth, workArea.x + workArea.width - flyoutWidth - 8));
        }
        const widgetMidY = (stripScreenBounds && stripScreenBounds.bottom > stripScreenBounds.top)
          ? Math.round(((stripScreenBounds.top + stripScreenBounds.bottom) / 2) / scale)
          : (workArea.y + Math.floor(workArea.height / 2));
        const flyY = Math.max(workArea.y + 8, Math.min(widgetMidY - Math.floor(flyoutHeight / 2), workArea.y + workArea.height - flyoutHeight - 8));
        return clampBoundsToWorkArea({ x: flyX, y: flyY, width: flyoutWidth, height: flyoutHeight }, workArea);
      }
      const edge = currentTrayEdge || (isTopTaskbar ? 'top' : isLeftTaskbar ? 'left' : isRightTaskbar ? 'right' : 'bottom');
      if (edge === 'left' || edge === 'right') {
        let flyX;
        if (edge === 'left') {
          const rightDip = (stripScreenBounds && stripScreenBounds.right > 0) ? Math.round(stripScreenBounds.right / scale) : workArea.x;
          flyX = Math.max(workArea.x + 8, Math.min(rightDip + 8, workArea.x + workArea.width - flyoutWidth - 8));
        } else {
          const leftDip = (stripScreenBounds && stripScreenBounds.left > 0) ? Math.round(stripScreenBounds.left / scale) : (workArea.x + workArea.width);
          flyX = Math.max(workArea.x + 8, Math.min(leftDip - 8 - flyoutWidth, workArea.x + workArea.width - flyoutWidth - 8));
        }
        const botDip = (stripScreenBounds && stripScreenBounds.bottom > 0)
          ? Math.round(stripScreenBounds.bottom / scale)
          : (workArea.y + workArea.height - 8);
        const flyY = Math.max(workArea.y + 8, Math.min(botDip - flyoutHeight, workArea.y + workArea.height - flyoutHeight - 8));
        return clampBoundsToWorkArea({ x: flyX, y: flyY, width: flyoutWidth, height: flyoutHeight }, workArea);
      }

      let flyX = Math.max(workArea.x + 8, Math.min(x, workArea.x + workArea.width - flyoutWidth - 8));
      if (stripScreenBounds && stripScreenBounds.right > 0) {
        const rightDip = Math.round(stripScreenBounds.right / scale);
        flyX = Math.max(workArea.x + 8, Math.min(rightDip - flyoutWidth, workArea.x + workArea.width - flyoutWidth - 8));
      } else if (logicalTrayLeft > 500) {
        flyX = Math.max(workArea.x + 8, Math.min(logicalTrayLeft - 8 - flyoutWidth, workArea.x + workArea.width - flyoutWidth - 8));
      }
      let flyY;
      if (edge === 'top') {
        const topBot = (stripScreenBounds && stripScreenBounds.bottom > 0) ? Math.round(stripScreenBounds.bottom / scale) + 8 : (workArea.y + 8);
        flyY = Math.max(workArea.y + 8, Math.min(topBot, workArea.y + workArea.height - flyoutHeight - 8));
      } else {
        flyY = Math.max(workArea.y + 8, (workArea.y + workArea.height - 8) - flyoutHeight);
      }
      return clampBoundsToWorkArea({ x: flyX, y: flyY, width: flyoutWidth, height: flyoutHeight }, workArea);
    }

    const classicFlyX = Math.max(workArea.x + 8, Math.min(x + pillWidth - flyoutWidth, workArea.x + workArea.width - flyoutWidth - 8));
    let y;
    if (isTopTaskbar) {
      y = pillY;
    } else {
      y = (pillY + pillHeight) - flyoutHeight;
      if (y < workArea.y + 8) {
        y = workArea.y + 8;
      }
    }
    return { x: classicFlyX, y, width: flyoutWidth, height: flyoutHeight };
  } else {
    return { x, y: pillY, width: pillWidth, height: pillHeight };
  }
}

process.on('uncaughtException', (err) => {
  logDebug('uncaughtException: ' + (err ? err.stack || err : ''));
});

const START_MENU_SHORTCUT_AUMID = 'com.pulsedock.app';
const START_MENU_SHORTCUT_NAME = 'KongDak.lnk';

// Electron creates %APPDATA%\Microsoft\Windows\Start Menu\Programs\<Product>.lnk pointing at the
// running executable when showing toast notifications. For portable builds that executable lives
// under %TEMP% and disappears after exit. Only repair that exact shortcut when it belongs to us
// and currently targets a temp path; never create it if missing and never touch ProgramData.
function repairStartMenuShortcut() {
  if (process.platform !== 'win32') return false;
  try {
    const mode = getUpdateMode();
    if (mode !== 'installed' && mode !== 'portable') return false;
    const desiredTarget = mode === 'portable'
      ? (process.env.PORTABLE_EXECUTABLE_FILE || '').trim()
      : process.execPath;
    if (!desiredTarget || isPathUnderTemp(desiredTarget) || !fs.existsSync(desiredTarget)) {
      return false;
    }
    const lnkPath = path.join(app.getPath('appData'), 'Microsoft', 'Windows', 'Start Menu', 'Programs', START_MENU_SHORTCUT_NAME);
    if (!fs.existsSync(lnkPath)) return false;
    const details = shell.readShortcutLink(lnkPath);
    if (!details) return false;
    const aumid = String(details.appUserModelId || '').trim().toLowerCase();
    if (aumid !== START_MENU_SHORTCUT_AUMID.toLowerCase()) return false;
    if (!details.target || !isPathUnderTemp(details.target)) return false;

    const updateDetails = {
      ...details,
      target: desiredTarget,
      cwd: path.dirname(desiredTarget)
    };
    if (updateDetails.icon && typeof updateDetails.iconIndex !== 'number') {
      updateDetails.iconIndex = 0;
    }
    const ok = shell.writeShortcutLink(lnkPath, 'update', updateDetails);
    if (ok) {
      logDebug(`SHORTCUT_REPAIRED:mode=${mode}|target=${desiredTarget}`);
    }
    return ok;
  } catch (e) {
    logDebug(`SHORTCUT_REPAIR_ERR:${e && e.message ? e.message : e}`);
    return false;
  }
}

let watcherQuitSent = false;
app.on('will-quit', () => {
  app.isQuitting = true;
  repairStartMenuShortcut();
  if (watcherRestartTimer) {
    clearTimeout(watcherRestartTimer);
    watcherRestartTimer = null;
  }
  if (fullscreenWatcherProcess) {
    try { sendWatcherCommand('STRIP_OFF'); } catch (e) {}
    try { sendWatcherCommand('QUIT'); } catch (e) {}
    try { fullscreenWatcherProcess.kill(); } catch (e) {}
  }
  logDebug('will-quit');
});

let menuHostWin = null;
function ensureMenuHostWin() {
  if (menuHostWin && !menuHostWin.isDestroyed()) return menuHostWin;
  menuHostWin = new BrowserWindow({
    width: 1,
    height: 1,
    x: -100,
    y: -100,
    frame: false,
    transparent: true,
    opacity: 0,
    skipTaskbar: true,
    hasShadow: false,
    resizable: false,
    minimizable: false,
    maximizable: false,
    show: false,
    alwaysOnTop: true,
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true
    }
  });
  menuHostWin.on('closed', () => { menuHostWin = null; });
  return menuHostWin;
}

app.on('before-quit', (e) => {
  logDebug('before-quit');
  repairStartMenuShortcut();
  if (menuHostWin && !menuHostWin.isDestroyed()) {
    try { menuHostWin.destroy(); } catch (_) {}
    menuHostWin = null;
  }
  if (!watcherQuitSent && fullscreenWatcherProcess) {
    watcherQuitSent = true;
    app.isQuitting = true;
    try { sendWatcherCommand('STRIP_OFF'); } catch (ex) {}
    try { sendWatcherCommand('QUIT'); } catch (ex) {}
    e.preventDefault();
    setTimeout(() => { app.quit(); }, 150);
  }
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

// Size the watcher shrank the taskbar strip to for lack of room (null = shown at the configured size). Not saved.
let stripAutoSize = null;

function setStripAutoSize(size) {
  if (stripAutoSize === size) return;
  stripAutoSize = size;
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('strip-auto-size-changed', stripAutoSize);
  }
}

// true while the taskbar strip is hidden because it would cover the taskbar icons
let stripNoRoom = false;
function setStripNoRoom(noRoom) {
  if (stripNoRoom === noRoom) return;
  stripNoRoom = noRoom;
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('strip-no-room-changed', stripNoRoom);
  }
}

function startFullscreenWatcher() {
  if (app.isQuitting || fullscreenWatcherProcess) return;
  if (watcherRestartTimer) {
    clearTimeout(watcherRestartTimer);
    watcherRestartTimer = null;
  }
  const exePath = getWatcherExePath();
  if (!exePath) {
    console.warn('fullscreen_watcher.exe not found at any candidate path');
    return;
  }

  try {
    const excludedArg = Array.isArray(config.excludedDrives)
      ? config.excludedDrives.map(d => normalizeDriveMount(d).slice(0, 1)).filter(Boolean).join(',')
      : '';
    const watcherArgs = excludedArg ? [process.pid.toString(), excludedArg] : [process.pid.toString()];
    fullscreenWatcherProcess = spawn(exePath, watcherArgs, {
      windowsHide: true,
      stdio: ['pipe', 'pipe', 'ignore']
    });
    setStripAutoSize(null);
    setStripNoRoom(false);
    resetWatcherReadyPromise();
    watcherStartedAt = Date.now();
    if (fullscreenWatcherProcess.stdin) {
      fullscreenWatcherProcess.stdin.on('error', () => {});
    }
    if (fullscreenWatcherProcess.stdout) {
      fullscreenWatcherProcess.stdout.setEncoding('utf8');
    }

    watcherDiskState = null;
    watcherDiskIntervalMs = 0;
    if (config.selectedDrive) {
      const initDrive = isDriveActive(config.selectedDrive) ? normalizeDriveMount(config.selectedDrive) : 'C:';
      sendWatcherCommand(`SET_DISK:${initDrive}`);
    }
    syncWatcherDiskState();
    sendWatcherCommand(isFlyoutOpen ? 'PROCS_ON' : 'PROCS_OFF');
    sendWatcherCommand(isFlyoutOpen ? 'POPUP_OPEN:1' : 'POPUP_OPEN:0');
    if (!runKeyCleanedAtStartup && process.platform === 'win32') {
      runKeyCleanedAtStartup = true;
      sendWatcherCommand(`RUNKEY_CLEAN:${config.autoStart ? 'on' : 'off'}`);
      sendWatcherCommand('RUNKEY_CHECK:com.pulsedock.app');
    }
    sendDockHwnd();
    if (config.taskbarStrip) {
      const initPos = ['auto', 'left', 'right', 'desktop-left', 'desktop-right'].includes(config.stripPosition) ? config.stripPosition : 'auto';
      sendWatcherCommand(`STRIP_POS:${initPos}`);
      sendWatcherCommand('STRIP_ON');
      sendStripMetrics();
    }

    let buffer = '';
    fullscreenWatcherProcess.stdout.on('data', (data) => {
      markWatcherReady();
      buffer += data.toString();
      const lines = buffer.split(/\r?\n/);
      buffer = lines.pop();

      for (const line of lines) {
        if (line.includes('FULLSCREEN:1')) {
          onFullscreenEnter();
        } else if (line.includes('FULLSCREEN:0')) {
          onFullscreenExit();
        } else if (line.trim() === 'STRIP_CLICK') {
          logDebug('STRIP_CLICK received');
          if (!isFullscreenActive) {
            if (!isFlyoutOpen && Date.now() - lastFlyoutClosedTime < 250) {
              return;
            }
            setFlyoutState(!isFlyoutOpen, 'strip');
          }
        } else if (line.startsWith('STRIP_RCLICK:')) {
          const parts = line.substring(13).trim().split('|');
          const dipX = parseInt(parts[0], 10);
          const dipY = parseInt(parts[1], 10);
          logDebug(`STRIP_RCLICK received: ${dipX},${dipY}`);
          if (typeof updateTrayContextMenu === 'function') {
            try {
              const menu = updateTrayContextMenu();
              if (menu && typeof menu.popup === 'function') {
                const cursorPt = (screen.getCursorScreenPoint && screen.getCursorScreenPoint()) || null;
                const pt = (cursorPt && Number.isFinite(cursorPt.x) && Number.isFinite(cursorPt.y))
                  ? cursorPt
                  : ((Number.isFinite(dipX) && Number.isFinite(dipY) && (dipX > 0 || dipY > 0)) ? { x: dipX, y: dipY } : null);
                const disp = (pt && screen.getDisplayNearestPoint && screen.getDisplayNearestPoint(pt)) || screen.getPrimaryDisplay();
                const wa = disp.workArea || disp.bounds;
                const estMenuW = 355;
                const popupX = pt ? Math.max(wa.x, Math.min(Math.round(pt.x), wa.x + wa.width - estMenuW)) : (wa.x + wa.width - estMenuW);
                let popupY = pt ? Math.round(pt.y) : (wa.y + wa.height);
                if (currentTrayEdge === 'bottom' && popupY > wa.y + wa.height) {
                  popupY = wa.y + wa.height;
                }
                const host = ensureMenuHostWin();
                host.setBounds({ x: popupX, y: popupY, width: 1, height: 1 });
                host.show();
                host.focus();
                logDebug(`STRIP_RCLICK popup(menuHostWin): cursor=${pt ? `${pt.x},${pt.y}` : 'none'} -> screen=${popupX},${popupY}`);
                menu.popup({
                  window: host,
                  x: 0,
                  y: 0,
                  callback: () => {
                    if (host && !host.isDestroyed()) {
                      try { host.hide(); } catch (_) {}
                    }
                  }
                });
              }
            } catch (err) {
              logDebug(`STRIP_RCLICK popup error: ${err && err.message ? err.message : err}`);
            }
          }
        } else if (line.startsWith('TRAY_EDGE:')) {
          const edge = line.substring(10).trim().toLowerCase();
          if (['top', 'bottom', 'left', 'right'].includes(edge)) {
            currentTrayEdge = edge;
            logDebug(`TRAY_EDGE:${edge}`);
            if (config.taskbarStrip && isFlyoutOpen && mainWindow && !mainWindow.isDestroyed()) {
              mainWindow.setBounds(getTargetBounds(true));
            }
          }
        } else if (line.startsWith('STRIP_BOUNDS:')) {
          const parts = line.substring(13).trim().split(',');
          if (parts.length === 4) {
            const l = parseInt(parts[0], 10);
            const t = parseInt(parts[1], 10);
            const r = parseInt(parts[2], 10);
            const b = parseInt(parts[3], 10);
            if (!isNaN(l) && !isNaN(t) && !isNaN(r) && !isNaN(b) && r > l) {
              stripScreenBounds = { left: l, top: t, right: r, bottom: b };
              if (config.taskbarStrip && isFlyoutOpen && explicitStripMoveUntilMs > Date.now() && mainWindow && !mainWindow.isDestroyed()) {
                mainWindow.setBounds(getTargetBounds(true));
                if (explicitStripSettleTimer) clearTimeout(explicitStripSettleTimer);
                explicitStripSettleTimer = setTimeout(() => {
                  disarmExplicitStripMove();
                }, 400);
              } else if (!isFlyoutOpen && explicitStripMoveUntilMs > 0) {
                disarmExplicitStripMove();
              }
            }
          }
        } else if (line.trim() === 'STRIP_ERROR:hung') {
          if (Date.now() < stripResumeGraceUntilMs) {
            logDebug('STRIP_ERROR:hung ignored during resume grace period');
          } else {
            stripHungCount++;
            logDebug(`STRIP_ERROR:hung (count=${stripHungCount}/3)`);
            if (config.taskbarStrip && stripHungCount >= 3) {
              fallbackStripToClassicBar('hung');
            }
          }
        } else if (line.startsWith('STRIP_ERROR:no_Shell_TrayWnd')) {
          logDebug(line.trim());
          if (config.taskbarStrip) {
            if (stripNoTraySince === 0) {
              stripNoTraySince = Date.now();
            } else if (Date.now() - stripNoTraySince >= 60000) {
              sendWatcherCommand('STRIP_OFF');
              fallbackStripToClassicBar('no_Shell_TrayWnd>60s');
            }
          }
        } else if (line.startsWith('STRIP_READY:')) {
          const trimmedReady = line.trim();
          logDebug(trimmedReady);
          lastStripReadyLine = trimmedReady;
          const visMatch = trimmedReady.match(/\|vis=(\d+)/);
          if (visMatch) lastStripReadyVis = parseInt(visMatch[1], 10);
          stripNoTraySince = 0;
          stripHungCount = 0;
          if (stripFallbackReason === 'hung' && !config.taskbarStrip && process.env.PULSEDOCK_STRIP_TEST_NO_RECOVER !== '1') {
            recoverStripFromFallback();
          }
          if (!stripTestFreezeScheduled && process.env.PULSEDOCK_STRIP_TEST === '1' && process.env.PULSEDOCK_STRIP_TEST_FREEZE_MS) {
            const freezeMs = parseInt(process.env.PULSEDOCK_STRIP_TEST_FREEZE_MS, 10);
            if (freezeMs > 0 && freezeMs <= 10000) {
              stripTestFreezeScheduled = true;
              setTimeout(() => {
                logDebug(`PULSEDOCK_STRIP_TEST: sending STRIP_TEST_FREEZE:${freezeMs}`);
                sendWatcherCommand(`STRIP_TEST_FREEZE:${freezeMs}`);
              }, 2000);
            }
          }
        } else if (line.startsWith('STRIP_RECREATED:') || line.startsWith('STRIP_RECOVERED')) {
          logDebug(line.trim());
          stripNoTraySince = 0;
          stripHungCount = 0;
        } else if (line.startsWith('SIDE_PIN_TOGGLE:')) {
          const nextPinned = line.substring('SIDE_PIN_TOGGLE:'.length).trim() === '1';
          if (config.sidePinned !== nextPinned) {
            config.sidePinned = nextPinned;
            saveConfig();
            if (mainWindow && !mainWindow.isDestroyed()) {
              mainWindow.webContents.send('side-pinned-changed', config.sidePinned);
            }
            if (config.taskbarStrip) {
              sendStripMetrics();
            }
          }
        } else if (line.startsWith('SIDE_OPACITY:') || line.startsWith('SIDE_OPACITY_SET:')) {
          const rawVal = line.startsWith('SIDE_OPACITY:')
            ? line.substring('SIDE_OPACITY:'.length)
            : line.substring('SIDE_OPACITY_SET:'.length);
          const val = parseInt(rawVal.trim(), 10);
          if (!isNaN(val)) {
            config.sideOpacity = Math.max(55, Math.min(100, val));
            saveConfig();
            logDebug(`SIDE_OPACITY:${config.sideOpacity}`);
            if (mainWindow && !mainWindow.isDestroyed()) {
              mainWindow.webContents.send('side-opacity-changed', config.sideOpacity);
            }
            if (config.taskbarStrip) {
              sendStripMetrics();
            }
          }
        } else if (line.startsWith('SLIDE_STATE:')) {
          const slideStateVal = line.substring('SLIDE_STATE:'.length).trim().toLowerCase();
          logDebug(`SLIDE_STATE:${slideStateVal}`);
          if (slideStateVal === 'hidden') {
            liveDragStripPos = null;
            const curSidePos = config.stripPosition;
            if (isFlyoutOpen && flyoutOpenSource === 'strip' && config.taskbarStrip && !config.sidePinned &&
                (curSidePos === 'desktop-left' || curSidePos === 'desktop-right')) {
              closeFlyout();
              logDebug('SLIDE_STATE:hidden synced popup close');
            }
          }
        } else if (line.startsWith('SIDE_DRAG_MOVE:')) {
          const parts = line.substring('SIDE_DRAG_MOVE:'.length).trim().split('|');
          if (parts.length >= 5) {
            const dx = parseInt(parts[0], 10);
            const dy = parseInt(parts[1], 10);
            const dw = parseInt(parts[2], 10);
            const dh = parseInt(parts[3], 10);
            const dEdge = parts[4];
            if (!isNaN(dx) && !isNaN(dy) && !isNaN(dw) && !isNaN(dh) && dw > 0 && dh > 0) {
              stripScreenBounds = { left: dx, top: dy, right: dx + dw, bottom: dy + dh };
              if (dEdge === 'desktop-left' || dEdge === 'desktop-right') {
                liveDragStripPos = dEdge;
              }
              if (config.taskbarStrip && isFlyoutOpen && mainWindow && !mainWindow.isDestroyed() && mainWindow.isVisible()) {
                const nextBounds = getTargetBounds(true);
                mainWindow.setBounds(nextBounds);
                if (lastLoggedDragY < 0 || Math.abs(dy - lastLoggedDragY) >= 12) {
                  lastLoggedDragY = dy;
                  logDebug(`SIDE_DRAG_MOVE:widget=${dx},${dy},${dEdge}|popupY=${nextBounds.y}`);
                }
              }
            }
          }
        } else if (line.startsWith('SIDE_DRAG_END:')) {
          liveDragStripPos = null;
          lastLoggedDragY = -1;
          const parts = line.substring('SIDE_DRAG_END:'.length).trim().split('|');
          const nextPos = parts[0];
          const nextY = parseInt(parts[1], 10);
          logDebug(`SIDE_DRAG_END:${nextPos}|${nextY}`);
          let changed = false;
          if (['desktop-left', 'desktop-right'].includes(nextPos) && config.stripPosition !== nextPos) {
            config.stripPosition = nextPos;
            changed = true;
          }
          if (!isNaN(nextY) && nextY >= 0 && config.sideOffsetY !== nextY) {
            config.sideOffsetY = nextY;
            changed = true;
          }
          if (changed) {
            saveConfig();
            if (mainWindow && !mainWindow.isDestroyed()) {
              mainWindow.webContents.send('strip-position-changed', config.stripPosition);
            }
            if (config.taskbarStrip) {
              sendStripMetrics();
            }
          }
          if (config.taskbarStrip && isFlyoutOpen && mainWindow && !mainWindow.isDestroyed() && mainWindow.isVisible()) {
            mainWindow.setBounds(getTargetBounds(true));
          }
        } else if (line.trim() === 'SIDE_RETURN_TASKBAR') {
          liveDragStripPos = null;
          config.stripPosition = 'auto';
          saveConfig();
          sendWatcherCommand('STRIP_POS:auto');
          if (config.taskbarStrip) {
            sendStripMetrics();
          }
          if (mainWindow && !mainWindow.isDestroyed()) {
            mainWindow.webContents.send('strip-position-changed', 'auto');
          }
        } else if (line.startsWith('TRAY_THEME:light=')) {
          const isLight = line.substring('TRAY_THEME:light='.length).trim() === '1';
          updateTrayTheme(isLight);
        } else if (line.startsWith('STRIP_THEME:light=')) {
          logDebug(line.trim());
          const isLight = line.substring('STRIP_THEME:light='.length).trim() === '1';
          updateTrayTheme(isLight);
        } else if (line.startsWith('STRIP_SIZE:')) {
          logDebug(line.trim());
          const sizeMatch = /^STRIP_SIZE:configured=(\w+)\|effective=(\w+)$/.exec(line.trim());
          if (sizeMatch) setStripAutoSize(sizeMatch[1] === sizeMatch[2] ? null : sizeMatch[2]);
        } else if (line.startsWith('STRIP_ROOM:')) {
          logDebug(line.trim());
          setStripNoRoom(line.trim() === 'STRIP_ROOM:0');
        } else if (line.startsWith('STRIP_ERROR:') || line.startsWith('STRIP_SIBLINGS:') || line.startsWith('STRIP_RAISED_CHILD:') || line.startsWith('STRIP_INFO:') || line.startsWith('STRIP_ORDER:') || line.startsWith('STRIP_GAP:') || line.startsWith('STRIP_TRACE:') || line.startsWith('SLIDE_IN:') || line.startsWith('SLIDE_OUT:') || line.startsWith('APPBAR_') || line.startsWith('ADL_INIT:') || line.startsWith('GPU_TEMP_SRC:')) {
          logDebug(line.trim());
        } else if (line.startsWith('FULLSCREEN_WHY:')) {
          logDebug(line.trim());
        } else if (line.startsWith('DOCK_RAISED:')) {
          logDebug(line.trim());
        } else if (line.startsWith('TASKBAR_AL:')) {
          const alVal = line.substring(11).trim() === '0' ? 'left' : 'center';
          cachedTaskbarAlign = alVal;
          if (mainWindow && !mainWindow.isDestroyed()) {
            mainWindow.webContents.send('taskbar-align-changed', alVal);
          }
        } else if (line.trim() === 'NET_CHANGE') {
          logDebug('NET_CHANGE received');
          handleNetChangeSignal();
        } else if (line.startsWith('WIN_GEO:')) {
          const gRaw = line.substring(8).trim();
          let geoRes = { ok: false, disabled: false };
          if (gRaw.startsWith('ok|')) {
            const gp = gRaw.split('|');
            const lat = parseFloat(gp[1]);
            const lon = parseFloat(gp[2]);
            const acc = (gp.length >= 4 && !isNaN(parseFloat(gp[3]))) ? parseFloat(gp[3]) : -1;
            if (!isNaN(lat) && !isNaN(lon)) {
              geoRes = { ok: true, lat, lon, accMeters: acc, disabled: false };
            }
          } else if (gRaw.startsWith('fail|disabled')) {
            geoRes = { ok: false, disabled: true };
          }
          const resolvers = pendingWinGeoResolvers.splice(0);
          resolvers.forEach((fn) => { try { fn(geoRes); } catch (_) {} });
        } else if (line.startsWith('UPDATE_SETUP_RESULT:')) {
          const raw = line.substring('UPDATE_SETUP_RESULT:'.length).trim();
          const sep = raw.indexOf('|');
          const status = sep >= 0 ? raw.substring(0, sep).trim() : raw;
          const code = sep >= 0 ? raw.substring(sep + 1).trim() : '';
          logDebug(`UPDATE_SETUP_RESULT:${status}|${code}`);
          resolvePendingElevatedSetup({ status, code });
        } else if (line.startsWith('RUNKEY_VER:')) {
          const rvBody = line.substring('RUNKEY_VER:'.length);
          const parts = rvBody.split('|');
          const rvName = (parts[0] || '').trim().toLowerCase();
          if (rvName === 'com.pulsedock.app') {
            pendingRunKeyVer = {
              version: (parts[1] || '').trim(),
              product: (parts[2] || '').trim()
            };
          }
        } else if (line.startsWith('RUNKEY_VAL:')) {
          const rkBody = line.substring('RUNKEY_VAL:'.length);
          const sepIdx = rkBody.indexOf('|');
          if (sepIdx > 0) {
            const rkName = rkBody.substring(0, sepIdx).trim();
            const rkVal = rkBody.substring(sepIdx + 1).trim();
            if (rkName.toLowerCase() === 'com.pulsedock.app') {
              const verMeta = pendingRunKeyVer;
              pendingRunKeyVer = null;
              checkAndRepairAutoStartRunValue(rkVal, verMeta);
            }
          }
        } else if (line.startsWith('NPP_MB:')) {
          const v = parseInt(line.substring(7).trim(), 10);
          if (!isNaN(v) && v >= 0) {
            cachedNonPagedPoolMB = v;
          }
        } else if (line.startsWith('CPU_MHZ:')) {
          const mhz = parseInt(line.substring(8).trim(), 10);
          if (!isNaN(mhz) && mhz > 0) {
            cachedCpuMhz = mhz;
            cachedCpuInfo.speed = `${(mhz / 1000).toFixed(2)} GHz`;
          }
        } else if (line.startsWith('DISK_PDH_')) {
          logDebug(line.trim());
        } else if (line.startsWith('DRIVES:')) {
          const raw = line.substring(7).trim();
          logDebug(`DRIVES:${raw}`);
          const mounts = [];
          const nextDriveTypes = new Map();
          if (raw) {
            for (const token of raw.split('|')) {
              const colonIdx = token.indexOf(':');
              if (colonIdx > 0) {
                const mount = `${token.slice(0, colonIdx).toUpperCase()}:`;
                if (isDriveExcluded(mount)) continue;
                const dtype = parseInt(token.slice(colonIdx + 1), 10) || 3;
                nextDriveTypes.set(mount, dtype);
                mounts.push(mount);
              }
            }
          }
          driveTypes.clear();
          for (const [k, v] of nextDriveTypes.entries()) {
            driveTypes.set(k, v);
          }
          if (mounts.length > 0) {
            detectedDrives = mounts;
            const activeMounts = mounts.filter(m => isDriveActive(m));
            const prevMount = normalizeDriveMount(config.selectedDrive || 'C:');
            if (!activeMounts.includes(prevMount)) {
              const firstFixed = activeMounts.find(m => (nextDriveTypes.get(m) || 3) === 3);
              const fallbackMount = activeMounts.includes('C:') ? 'C:' : (firstFixed || mounts[0]);
              logDebug(`selectedDrive corrected: ${prevMount} -> ${fallbackMount}`);
              config.selectedDrive = fallbackMount;
              hadDiskWriteSinceRefresh = false;
              saveConfig();
              sendWatcherCommand(`SET_DISK:${fallbackMount}`);
              startupDiskDone = true;
              if (isDiskTrackingActive()) {
                refreshDiskAsync(fallbackMount, { reason: 'select', allowNetwork: false });
              }
            } else if (!startupDiskDone && isDiskTrackingActive()) {
              startupDiskDone = true;
              refreshDiskAsync(prevMount, { reason: 'startup', allowNetwork: false });
            }
          }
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
            const drv = (parts[0] || '').toUpperCase();
            const rB = parseFloat(parts[1]);
            const wB = parseFloat(parts[2]);
            cachedDiskSpeed = {
              drive: drv,
              readBytes: isNaN(rB) ? -1 : rB,
              writeBytes: isNaN(wB) ? -1 : wB
            };
            const selMount = (config.selectedDrive || 'C:').replace(/\\+$/, '').toUpperCase();
            if (drv === selMount && cachedDiskSpeed.writeBytes > 0) {
              hadDiskWriteSinceRefresh = true;
            }
            if (hadDiskWriteSinceRefresh && Date.now() - lastDiskRefresh >= 60000 && isDiskTrackingActive() && driveTypes.size > 0) {
              hadDiskWriteSinceRefresh = false;
              refreshDiskAsync(selMount, { reason: 'write', allowNetwork: false });
            }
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
        } else if (line.startsWith('GPU_STATIC:')) {
          const parts = line.substring(11).split('|');
          if (parts.length >= 2) {
            cachedGpu.model = parts[0] || cachedGpu.model;
            const totalMB = parseInt(parts[1], 10) || 0;
            if (totalMB > 0) {
              cachedGpu.memTotalMB = totalMB;
              cachedGpu.memTotalGB = (totalMB / 1024).toFixed(1);
            }
          }
        } else if (line.startsWith('GPU_STATS:')) {
          const parts = line.substring(10).split('|');
          if (parts.length >= 4) {
            const usage = parseInt(parts[0], 10);
            const temp = parseInt(parts[1], 10);
            const memUsedMB = parseInt(parts[2], 10);
            const memTotalMB = parseInt(parts[3], 10);
            const model = parts[4] || cachedGpu.model;
            const fan = parts.length >= 6 ? parseInt(parts[5], 10) : -1;

            cachedGpu.usage = isNaN(usage) ? 0 : usage;
            cachedGpu.temp = (!isNaN(temp) && temp >= 0) ? temp : null;
            cachedGpu.fan = (!isNaN(fan) && fan >= 0) ? fan : null;
            cachedGpu.memUsedMB = isNaN(memUsedMB) ? 0 : memUsedMB;
            if (memTotalMB > 0) {
              cachedGpu.memTotalMB = memTotalMB;
              cachedGpu.memTotalGB = (memTotalMB / 1024).toFixed(1);
            }
            cachedGpu.memUsedGB = memUsedMB > 0 ? (memUsedMB / 1024).toFixed(1) : '0.0';
            if (model && model.trim()) {
              cachedGpu.model = model.trim();
            }
          }
        } else if (line.startsWith('GPU_TEMP:')) {
          const gp = line.substring(9).trim().split('|');
          const t = parseInt(gp[0], 10);
          cachedGpu.temp = (!isNaN(t) && t >= 0) ? t : null;
          if (gp.length >= 2) {
            const f = parseInt(gp[1], 10);
            cachedGpu.fan = (!isNaN(f) && f >= 0) ? f : null;
          }
        } else if (line.startsWith('TOP_PROCS:')) {
          try {
            const raw = line.substring(10);
            const firstPipe = raw.indexOf('|');
            const secondPipe = raw.indexOf('|', firstPipe + 1);
            if (firstPipe > 0 && secondPipe > 0) {
              const totProcs = parseInt(raw.substring(0, firstPipe), 10);
              const totThreads = parseInt(raw.substring(firstPipe + 1, secondPipe), 10);
              const list = JSON.parse(raw.substring(secondPipe + 1));

              cachedTotalProcesses = isNaN(totProcs) ? 0 : totProcs;
              cachedTotalThreads = isNaN(totThreads) ? 0 : totThreads;

              let tabIndex = 0;
              const validList = list.map(p => {
                const roleInfo = resolveProcessRole(p.name, p.command || '', p.path || '');
                const protection = getSystemProcessProtection(p.name, p.pid);
                let tabTitle = null;
                const pLower = p.name.toLowerCase();
                if ((pLower.includes('chrome') || pLower.includes('msedge') || pLower.includes('whale')) && (roleInfo.short === '탭' || roleInfo.short === '메인')) {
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
                  mem: p.mem,
                  command: p.command || '',
                  path: p.path || '',
                  role: roleInfo.role,
                  roleShort: roleInfo.short,
                  isSub: roleInfo.isSub,
                  isProtected: protection.isProtected,
                  protectReason: protection.reason,
                  tabTitle: tabTitle
                };
              });
              cachedTopProcesses = validList;
            }
          } catch (e) {}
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
      resolvePendingElevatedSetup({ status: 'helper-exited', code: -1 });
      if (app.isQuitting) return;
      if (Date.now() - watcherStartedAt > 60000) {
        watcherRestartDelay = 2000;
      }
      const delay = watcherRestartDelay;
      watcherRestartDelay = Math.min(watcherRestartDelay * 2, 60000);
      logDebug(`fullscreen_watcher exited; restarting in ${delay}ms`);
      watcherRestartTimer = setTimeout(() => {
        watcherRestartTimer = null;
        startFullscreenWatcher();
      }, delay);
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
  syncWatcherDiskState();
}

function onFullscreenExit() {
  if (!isFullscreenActive) return;
  isFullscreenActive = false;
  logDebug('onFullscreenExit: restoring PulseDock');
  if (mainWindow && !mainWindow.isDestroyed()) {
    if (config.taskbarStrip && !isFlyoutOpen) {
      mainWindow.hide();
    } else {
      mainWindow.showInactive();
      mainWindow.setAlwaysOnTop(true, 'screen-saver');
    }
  }
  updateMetricsSchedule();
  syncWatcherDiskState();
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
      title: 'KongDak',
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
      // [TEST-ONLY HOOK] PULSEDOCK_POPUP_DUMP=<dir>: 시험용 팝업 캡처(환경변수 없으면 동작 없음)
      const popupDumpDir = process.env.PULSEDOCK_POPUP_DUMP;
      if (popupDumpDir) {
        isFlyoutOpen = true;
        mainWindow.setBounds(getTargetBounds(true));
        mainWindow.showInactive();
        mainWindow.setAlwaysOnTop(true, 'screen-saver');
        mainWindow.webContents.send('toggle-flyout-state', true);
        sendWatcherCommand('PROCS_ON');
        setTimeout(() => { try { collectMetrics(); } catch (_) {} }, 500);
        const testFs = process.env.PULSEDOCK_POPUP_FONTSIZE;
        const testLang = process.env.PULSEDOCK_POPUP_LANG;
        setTimeout(async () => {
          try {
            if (!mainWindow || mainWindow.isDestroyed()) return;
            if (testLang === 'ko' || testLang === 'en') {
              await mainWindow.webContents.executeJavaScript(`document.querySelector('.lang-btn[data-lang="${testLang}"]')?.click();`);
              await new Promise(r => setTimeout(r, 200));
              try { collectMetrics(); } catch (_) {}
              await new Promise(r => setTimeout(r, 300));
            }
            if (testFs === 'normal' || testFs === 'large' || testFs === 'xlarge') {
              await mainWindow.webContents.executeJavaScript(`document.querySelector('.font-size-btn[data-size="${testFs}"]')?.click();`);
              await new Promise(r => setTimeout(r, 500));
            }
            if (process.env.PULSEDOCK_POPUP_GEAR === '1') {
              await mainWindow.webContents.executeJavaScript(`document.getElementById('btn-gear')?.click();`);
              await new Promise(r => setTimeout(r, 400));
            }
            if (process.env.PULSEDOCK_POPUP_DRIVE === '1') {
              await mainWindow.webContents.executeJavaScript(`document.getElementById('card-storage')?.click();`);
              await new Promise(r => setTimeout(r, 400));
            }
            const b = getTargetBounds(true);
            mainWindow.setBounds(b);
            const disp = screen.getDisplayNearestPoint({ x: b.x, y: b.y }) || screen.getPrimaryDisplay();
            logDebug(`POPUP_DUMP_BOUNDS:${b.x},${b.y},${b.width},${b.height}|edge=${currentTrayEdge || 'bottom'}|wa=${disp.workArea.x},${disp.workArea.y},${disp.workArea.width},${disp.workArea.height}`);
            const img = await mainWindow.webContents.capturePage();
            fs.mkdirSync(popupDumpDir, { recursive: true });
            const effectiveLang = testLang || config.lang || 'ko';
            const gearSuffix = process.env.PULSEDOCK_POPUP_GEAR === '1' ? '_gear' : '';
            const driveSuffix = process.env.PULSEDOCK_POPUP_DRIVE === '1' ? '_drive' : '';
            const tag = `${effectiveLang}_${testFs || 'normal'}${gearSuffix}${driveSuffix}`;
            fs.writeFileSync(path.join(popupDumpDir, `popup_${tag}.png`), img.toPNG());
            logDebug(`POPUP_DUMP_SAVED:${tag}`);
          } catch (e) {}
        }, 1200);
        return;
      }
      if (isFullscreenActive) return;
      if (config.taskbarStrip && !isFlyoutOpen) {
        mainWindow.hide();
        logDebug('mainWindow kept hidden for taskbarStrip mode (ready-to-show)');
        return;
      }
      mainWindow.showInactive();
      mainWindow.setAlwaysOnTop(true, 'screen-saver');
      logDebug('mainWindow shown via ready-to-show');
    });

    // Fallback ensure visible
    setTimeout(() => {
      if (isFullscreenActive) return;
      if (config.taskbarStrip && !isFlyoutOpen) return;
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
      if (mainWindow && !mainWindow.isDestroyed() && mainWindow.isVisible() && !isFullscreenActive && config.alwaysOnTop) {
        mainWindow.setAlwaysOnTop(true, 'screen-saver');
      }
    });

    mainWindow.on('closed', () => {
      logDebug('mainWindow closed');
    });

    createTray();
    syncAutoStartState();
    startFullscreenWatcher();
    nativeTheme.on('updated', () => {
      if (config.bgMode === 'system' && config.taskbarStrip) {
        sendStripMetrics();
      }
    });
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

let currentTaskbarLight = (process.env.PULSEDOCK_TEST_TRAY_LIGHT === '1');

function resolveTrayIconPath(isLight) {
  const themedName = isLight ? 'tray-icon-light.ico' : 'tray-icon-dark.ico';
  const themedPath = getAssetPath(themedName);
  if (fs.existsSync(themedPath)) return themedPath;
  const trayIcoPath = getAssetPath('tray-icon.ico');
  if (fs.existsSync(trayIcoPath)) return trayIcoPath;
  const trayPngPath = getAssetPath('tray-icon.png');
  if (fs.existsSync(trayPngPath)) return trayPngPath;
  const icoPath = getAssetPath('icon.ico');
  if (fs.existsSync(icoPath)) return icoPath;
  const pngPath = getAssetPath('icon.png');
  if (fs.existsSync(pngPath)) return pngPath;
  return null;
}

function loadTrayNativeIcon(targetPath) {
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
  return icon;
}

function updateTrayTheme(isLight) {
  if (process.env.PULSEDOCK_TEST_TRAY_LIGHT === '1') isLight = true;
  else if (process.env.PULSEDOCK_TEST_TRAY_LIGHT === '0') isLight = false;
  currentTaskbarLight = !!isLight;
  if (!tray || tray.isDestroyed()) return;
  try {
    const targetPath = resolveTrayIconPath(currentTaskbarLight);
    if (targetPath) {
      tray.setImage(loadTrayNativeIcon(targetPath));
      logDebug(`TRAY_ICON_UPDATED:light=${currentTaskbarLight ? 1 : 0}|path=${targetPath}`);
    }
  } catch (err) {
    logDebug('updateTrayTheme error: ' + (err ? err.message || err : ''));
  }
}

function createTray() {
  if (tray) return;
  try {
    const targetPath = resolveTrayIconPath(currentTaskbarLight);
    logDebug(`createTray targetPath: ${targetPath} (light=${currentTaskbarLight ? 1 : 0})`);
    const icon = loadTrayNativeIcon(targetPath);

    tray = new Tray(icon);
    tray.setToolTip(config.lang === 'en' ? 'KongDak - Windows Hardware Monitor' : '콩닥 (KongDak) - 실시간 시스템 상태 툴바');

    const updateContextMenu = () => {
      const isEn = config.lang === 'en';
      const contextMenu = Menu.buildFromTemplate([
        {
          label: `KongDak v${app.getVersion()}`,
          enabled: false
        },
        { type: 'separator' },
        {
          label: isEn ? 'Open Detailed Flyout' : '상세 정보 창 열기/닫기',
          click: () => {
            const pt = (screen.getCursorScreenPoint && screen.getCursorScreenPoint()) || null;
            setFlyoutState(!isFlyoutOpen, 'tray', pt ? { x: pt.x, y: pt.y, width: 1, height: 1 } : null);
          }
        },
        {
          label: (latestUpdateInfo && latestUpdateInfo.hasUpdate && latestUpdateInfo.latestTag)
            ? formatUpdateMenuLabel(latestUpdateInfo.latestTag, isEn)
            : (isEn ? 'Check for Updates' : '업데이트 확인'),
          enabled: !updateInProgress,
          click: () => {
            if (latestUpdateInfo && latestUpdateInfo.hasUpdate) {
              startUpdate();
            } else {
              openFlyoutWithGear({ runCheck: true });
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
        ...(() => {
          const dispList = getOrderedDisplays();
          if (dispList.length < 2) return [];
          const activeIdx = (typeof config.targetMonitorIndex === 'number' && config.targetMonitorIndex >= 0 && config.targetMonitorIndex < dispList.length) ? config.targetMonitorIndex : 0;
          return [{
            label: isEn ? 'Monitor' : '모니터 선택',
            submenu: dispList.map((d, i) => ({
              label: i === 0
                ? (isEn ? `Primary Monitor (${i + 1})` : `주 모니터 (${i + 1})`)
                : (isEn ? `Monitor ${i + 1}` : `모니터 ${i + 1}`),
              type: 'radio',
              checked: activeIdx === i,
              click: () => setTargetMonitorIndex(i)
            }))
          }];
        })(),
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
        ...(stripFallbackReason ? [{
          label: isEn ? 'Reverted to classic bar (strip error)' : '표시창 오류로 기존 바로 전환됨',
          enabled: false
        }] : []),
        { type: 'separator' },
        {
          label: isEn ? 'Quit KongDak' : '콩닥 (KongDak) 종료',
          click: () => {
            logDebug('Quit PulseDock clicked from tray menu');
            app.isQuitting = true;
            if (tray) {
              try { tray.destroy(); } catch (_) {}
              tray = null;
            }
            if (fullscreenWatcherProcess) {
              try {
                sendWatcherCommand('STRIP_OFF');
                sendWatcherCommand('QUIT');
                fullscreenWatcherProcess.kill();
              } catch (_) {}
            }
            app.quit();
          }
        }
      ]);
      tray.setContextMenu(contextMenu);
      return contextMenu;
    };

    updateTrayContextMenu = updateContextMenu;
    updateContextMenu();

    tray.on('balloon-click', () => {
      startUpdate();
    });

    tray.on('click', (_ev, bounds) => {
      logDebug(`tray.on(click): taskbarStrip=${!!config.taskbarStrip} isFlyoutOpen=${isFlyoutOpen} bounds=${JSON.stringify(bounds || null)}`);
      if (mainWindow) {
        if (config.taskbarStrip) {
          if (!isFlyoutOpen && Date.now() - lastFlyoutClosedTime < 250) {
            return;
          }
          setFlyoutState(!isFlyoutOpen, 'tray', bounds || null);
        } else if (!mainWindow.isVisible()) {
          mainWindow.showInactive();
          mainWindow.setAlwaysOnTop(true, 'screen-saver');
        } else {
          setFlyoutState(!isFlyoutOpen, 'tray', bounds || null);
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

let updateTrayContextMenu = null;

function sendStripMetrics() {
  if (!config.taskbarStrip) return;
  const mods = config.modules || {};
  const diskModOn = (mods.disk === true);
  const order = normalizeModuleOrder(config.moduleOrder);
  const enabledList = order.filter(k => (k === 'disk' ? diskModOn : mods[k] !== false));
  const cpuVal = Math.round(Number(lastStripMetrics.cpu) || 0);
  const ramVal = Math.round(Number(lastStripMetrics.ram) || 0);
  const gpuVal = (typeof lastStripMetrics.gpu === 'number' && lastStripMetrics.gpu >= 0) ? Math.round(lastStripMetrics.gpu) : -1;
  const rxStr = formatStripRate(lastStripMetrics.rx);
  const txStr = formatStripRate(lastStripMetrics.tx);
  const hasTemp = cachedWeather && cachedWeather.temp !== undefined && cachedWeather.temp !== null && cachedWeather.temp !== '--' && !isNaN(Number(cachedWeather.temp));
  const tempStr = hasTemp ? `${Math.round(Number(cachedWeather.temp))}\u00B0C` : '';
  const wico = (cachedWeather && cachedWeather.icon) ? String(cachedWeather.icon) : 'cloudy';
  let wcond = (cachedWeather && cachedWeather.condition) ? String(cachedWeather.condition) : '흐림';
  const isEn = config.lang === 'en' || (config.lang === 'auto' && !(app.getLocale() || '').toLowerCase().startsWith('ko'));
  if (isEn) {
    const condMap = { '맑음': 'Clear', '구름조금': 'Fair', '구름 조금': 'Fair', '흐림': 'Cloudy', '비': 'Rain', '눈': 'Snow', '안개': 'Fog', '뇌우': 'Storm' };
    wcond = condMap[wcond] || wcond;
  }
  const rxNum = Number(lastStripMetrics.rx) || 0;
  const txNum = Number(lastStripMetrics.tx) || 0;
  const netActive = (rxNum > 50 * 1024 || txNum > 20 * 1024) ? 1 : 0;
  const theme = config.theme || 'cyber-neon';
  const pos = ['auto', 'left', 'right', 'desktop-left', 'desktop-right'].includes(config.stripPosition) ? config.stripPosition : 'auto';
  const gpuTempEffective = (process.env.PULSEDOCK_TEST_GPU_TEMP !== undefined && process.env.PULSEDOCK_TEST_GPU_TEMP !== '')
    ? parseInt(process.env.PULSEDOCK_TEST_GPU_TEMP, 10)
    : ((cachedGpu && typeof cachedGpu.temp === 'number') ? Math.round(cachedGpu.temp) : -1);
  const stripGpuTemp = (config.showTemperature === true && !isNaN(gpuTempEffective) && gpuTempEffective >= 0) ? gpuTempEffective : -1;
  const stripSize = ['compact', 'large'].includes(config.stripSize) ? config.stripSize : 'normal';
  const stripStyle = config.stripStyle === 'text-only' ? 'text-only' : 'default';
  const diskDisplayMode = config.diskDisplayMode === 'percent' ? 'percent' : 'gb';
  const effectiveSideBg = (config.bgMode === 'light')
    ? 'light'
    : (config.bgMode === 'dark' ? 'dark' : (nativeTheme.shouldUseDarkColors ? 'dark' : 'light'));
  const sidePinnedFlag = config.sidePinned ? 1 : 0;
  const sideAlignY = ['top', 'middle', 'bottom'].includes(config.sideAlignY) ? config.sideAlignY : 'middle';
  const sideOpacity = (typeof config.sideOpacity === 'number' && !isNaN(config.sideOpacity))
    ? Math.max(55, Math.min(100, Math.round(config.sideOpacity)))
    : 95;
  const sideOffsetY = (typeof config.sideOffsetY === 'number' && !isNaN(config.sideOffsetY) && config.sideOffsetY >= 0)
    ? Math.round(config.sideOffsetY)
    : -1;
  const dispList = getOrderedDisplays();
  const monIdx = (typeof config.targetMonitorIndex === 'number' && config.targetMonitorIndex >= 0 && config.targetMonitorIndex < dispList.length)
    ? config.targetMonitorIndex
    : 0;
  const stripCpuMhz = (config.showCpuClock === true && cachedCpuMhz > 0) ? Math.round(cachedCpuMhz) : -1;
  const stripRamUsedMB = (config.showRamUsed === true && lastStripMetrics.ramUsedMB > 0) ? Math.round(lastStripMetrics.ramUsedMB) : -1;
  const stripRamTotMB = (config.showRamUsed === true && lastStripMetrics.ramTotMB > 0) ? Math.round(lastStripMetrics.ramTotMB) : -1;
  let cmd = `STRIP_DATA:cpu=${cpuVal}|cpumhz=${stripCpuMhz}|gpu=${gpuVal}|gputemp=${stripGpuTemp}|ram=${ramVal}|ramused=${stripRamUsedMB}|ramtot=${stripRamTotMB}|rx=${rxStr}|tx=${txStr}|rxb=${Math.round(rxNum)}|txb=${Math.round(txNum)}|temp=${tempStr}|wico=${wico}|wcond=${wcond}|m=${enabledList.join(',')}|theme=${theme}|na=${netActive}|pos=${pos}|size=${stripSize}|st=${stripStyle}|ddm=${diskDisplayMode}|sbg=${effectiveSideBg}|spin=${sidePinnedFlag}|say=${sideAlignY}|so=${sideOpacity}|soy=${sideOffsetY}|mon=${monIdx}`;
  if (diskModOn) {
    const selMount = (config.selectedDrive || 'C:').replace(/\\+$/, '').toUpperCase();
    const dc = diskCache.get(selMount);
    const dok = (dc && dc.ok) ? 1 : 0;
    const dtot = dc ? (dc.sizeGB || 0) : 0;
    const dused = dc ? (dc.usedGB || 0) : 0;
    const speedMatch = cachedDiskSpeed && (cachedDiskSpeed.drive || '').toUpperCase() === selMount;
    let dr = (speedMatch && cachedDiskSpeed.readBytes >= 0) ? Math.round(Number(cachedDiskSpeed.readBytes)) : -1;
    let dw = (speedMatch && cachedDiskSpeed.writeBytes >= 0) ? Math.round(Number(cachedDiskSpeed.writeBytes)) : -1;
    // [TEST-ONLY HOOK] PULSEDOCK_STRIP_TEST=1일 때만 가짜 디스크 속도(dr/dw) 주입
    if (process.env.PULSEDOCK_STRIP_TEST === '1') {
      if (process.env.PULSEDOCK_STRIP_TEST_DR !== undefined) dr = parseInt(process.env.PULSEDOCK_STRIP_TEST_DR, 10);
      if (process.env.PULSEDOCK_STRIP_TEST_DW !== undefined) dw = parseInt(process.env.PULSEDOCK_STRIP_TEST_DW, 10);
    }
    cmd += `|dk=${selMount}|dtot=${dtot}|dused=${dused}|dr=${dr}|dw=${dw}|dok=${dok}`;
  }
  sendWatcherCommand(cmd);
}

function recoverStripFromFallback() {
  stripFallbackReason = null;
  stripNoTraySince = 0;
  config.taskbarStrip = true; // In-memory restore only; do not saveConfig()
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('strip-mode-changed', true);
    if (isFlyoutOpen) {
      pendingClassicBarHideAfterFallback = true;
    } else {
      pendingClassicBarHideAfterFallback = false;
      mainWindow.hide();
      logDebug('strip recovered after fallback: classic bar hidden');
    }
  }
  if (updateTrayContextMenu) {
    try { updateTrayContextMenu(); } catch (_) {}
  }
  updateMetricsSchedule();
}

function fallbackStripToClassicBar(reason) {
  stripFallbackReason = reason;
  stripNoTraySince = 0;
  config.taskbarStrip = false;
  stripScreenBounds = null;
  logDebug(`fallbackStripToClassicBar: reason=${reason}, restoring classic bar (config not saved)`);
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('strip-mode-changed', false);
    if (!isFullscreenActive) {
      mainWindow.setBounds(getTargetBounds(isFlyoutOpen));
      if (isFlyoutOpen) {
        mainWindow.show();
        mainWindow.focus();
      } else {
        mainWindow.showInactive();
      }
      mainWindow.setAlwaysOnTop(true, 'screen-saver');
      logDebug(`classic bar restored after strip fallback (visible=${mainWindow.isVisible()})`);
    }
  }
  if (updateTrayContextMenu) {
    try { updateTrayContextMenu(); } catch (_) {}
  }
  updateMetricsSchedule();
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
  sendDockHwnd();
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
    if (Math.abs(dynamicFlyoutHeight - newHeight) >= 1) {
      dynamicFlyoutHeight = Math.round(newHeight);
      if (isFlyoutOpen && mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.setBounds(getTargetBounds(true));
      }
    }
  }
});

ipcMain.on('update-flyout-width', (event, newWidth) => {
  if (typeof newWidth === 'number' && newWidth >= PILL_WIDTH && newWidth <= MAX_FLYOUT_WIDTH) {
    const rounded = Math.round(newWidth);
    if (Math.abs(dynamicFlyoutWidth - rounded) >= 2) {
      dynamicFlyoutWidth = rounded;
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
    if (config.taskbarStrip) {
      sendStripMetrics();
    }
  }
});

let lastManualWeatherMs = 0;
ipcMain.on('refresh-weather', () => {
  const now = Date.now();
  if (now - lastManualWeatherMs < 1000) return;
  lastManualWeatherMs = now;
  try { fetchWeather({ reason: 'manual' }); } catch (_) {}
});

let lastManualPingMs = 0;
ipcMain.on('refresh-ping', () => {
  const now = Date.now();
  if (now - lastManualPingMs < 1000) return;
  lastManualPingMs = now;
  try { measureLatency(); } catch (_) {}
});

ipcMain.on('set-side-pinned', (event, pinned) => {
  config.sidePinned = !!pinned;
  saveConfig();
  if (config.taskbarStrip) {
    sendStripMetrics();
  }
});

ipcMain.on('set-keep-start-button', (event, keep) => {
  config.keepStartButton = keep === true;
  saveConfig();
});

ipcMain.on('set-side-align-y', (event, alignY) => {
  if (['top', 'middle', 'bottom'].includes(alignY)) {
    config.sideAlignY = alignY;
    saveConfig();
    if (config.taskbarStrip) {
      sendStripMetrics();
    }
  }
});

ipcMain.on('set-side-opacity', (event, opacity) => {
  const num = parseInt(opacity, 10);
  if (!isNaN(num)) {
    config.sideOpacity = Math.max(55, Math.min(100, num));
    debouncedSaveConfig();
    if (config.taskbarStrip) {
      sendStripMetrics();
    }
  }
});

ipcMain.on('set-strip-size', (event, size) => {
  if (size === 'normal' || size === 'compact' || size === 'large') {
    config.stripSize = size;
    saveConfig();
    if (config.taskbarStrip) {
      sendStripMetrics();
    }
  }
});

ipcMain.on('set-strip-style', (event, style) => {
  if (style === 'default' || style === 'text-only') {
    config.stripStyle = style;
    saveConfig();
    if (config.taskbarStrip) {
      sendStripMetrics();
    }
  }
});

ipcMain.on('set-disk-display-mode', (event, mode) => {
  if (mode === 'gb' || mode === 'percent') {
    config.diskDisplayMode = mode;
    saveConfig();
    if (config.taskbarStrip) {
      sendStripMetrics();
    }
  }
});

ipcMain.on('set-strip-position', (event, pos) => {
  if (['auto', 'left', 'right', 'desktop-left', 'desktop-right'].includes(pos)) {
    const posChanged = (config.stripPosition !== pos);
    config.stripPosition = pos;
    if (posChanged && isFlyoutOpen) {
      armExplicitStripMove(1500);
    } else if (!isFlyoutOpen) {
      disarmExplicitStripMove();
    }
    saveConfig();
    sendWatcherCommand(`STRIP_POS:${pos}`);
    if (config.taskbarStrip) {
      sendStripMetrics();
    }
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('strip-position-changed', pos);
    }
  }
});

ipcMain.handle('get-taskbar-align', () => {
  sendWatcherCommand('GET_TASKBAR_AL');
  return cachedTaskbarAlign;
});

ipcMain.on('set-taskbar-align', (event, align) => {
  if (align === 'left' || align === 'center') {
    const val = align === 'left' ? '0' : '1';
    cachedTaskbarAlign = align;
    sendWatcherCommand(`SET_TASKBAR_AL:${val}`);
  }
});

ipcMain.handle('get-app-version', () => {
  return app.getVersion();
});

ipcMain.handle('get-update-info', async () => {
  if (process.env.PULSEDOCK_TEST_LATEST_TAG) {
    return checkForUpdates({ manual: false });
  }
  return latestUpdateInfo;
});

ipcMain.handle('check-for-updates', async () => {
  return checkForUpdates({ manual: true });
});

function openLatestReleasePage(customUrl) {
  const candidate = (typeof customUrl === 'string' && customUrl.startsWith(`https://github.com/${GITHUB_REPO}/`))
    ? customUrl
    : ((latestUpdateInfo && typeof latestUpdateInfo.url === 'string' && latestUpdateInfo.url.startsWith(`https://github.com/${GITHUB_REPO}/`))
        ? latestUpdateInfo.url
        : GITHUB_RELEASES_PAGE);
  try {
    shell.openExternal(candidate);
    logDebug(`OPEN_RELEASE_PAGE:${candidate}`);
  } catch (e) {
    logDebug(`OPEN_RELEASE_PAGE_ERR:${e && e.message ? e.message : e}`);
  }
}

ipcMain.on('open-release-page', () => {
  openLatestReleasePage();
});

ipcMain.handle('search-weather-locations', async (event, query) => {
  const q = typeof query === 'string' ? query.trim() : '';
  if (!q || q.length < 1) return [];
  const [koData, enData] = await Promise.all([
    fetchJsonWithTimeout(`https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(q)}&count=8&language=ko&format=json`, 4500),
    fetchJsonWithTimeout(`https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(q)}&count=8&language=en&format=json`, 4500)
  ]);
  const primary = (config.lang === 'en' ? enData : koData) || koData || enData;
  if (!primary || !Array.isArray(primary.results)) return [];
  const koMap = new Map((koData && Array.isArray(koData.results) ? koData.results : []).map(r => [r.id, r]));
  const enMap = new Map((enData && Array.isArray(enData.results) ? enData.results : []).map(r => [r.id, r]));
  return primary.results.map((r) => {
    const rk = koMap.get(r.id) || r;
    const re = enMap.get(r.id) || r;
    const parts = [r.name];
    if (r.admin1 && r.admin1 !== r.name) parts.push(r.admin1);
    if (r.country_code) parts.push(r.country_code);
    const shortKo = rk.country_code ? `${rk.name}, ${rk.country_code}` : rk.name;
    const shortEn = re.country_code ? `${re.name}, ${re.country_code}` : re.name;
    return {
      name: parts.join(', '),
      shortName: config.lang === 'en' ? shortEn : shortKo,
      nameKo: shortKo,
      nameEn: shortEn,
      country_code: String(r.country_code || '').trim().toUpperCase(),
      lat: r.latitude,
      lon: r.longitude
    };
  });
});

ipcMain.handle('get-weather-state', () => {
  return {
    weather: cachedWeather,
    weatherLocations: buildWeatherLocationsForUI(),
    activeWeatherIndex: config.activeWeatherIndex,
    weatherHideAuto: !!config.weatherHideAuto,
    weatherHideAutoSource: config.weatherHideAutoSource || '',
    weatherAutoUnhideNotice: !!weatherAutoUnhideNotice,
    weatherHomeOverride: config.weatherHomeOverride || null
  };
});

ipcMain.handle('dismiss-weather-unhide-notice', () => {
  weatherAutoUnhideNotice = false;
  pushWeatherToUI();
  return { ok: true, weatherAutoUnhideNotice: false };
});

ipcMain.handle('set-weather-home-override', async (event, payload) => {
  let loc = payload;
  let promotedFromIndex = -1;
  if (payload && typeof payload.fromIndex === 'number') {
    const idx = payload.fromIndex;
    const list = config.weatherLocations || [];
    if (idx >= 1 && idx < list.length) {
      loc = list[idx];
      promotedFromIndex = idx;
    }
  }
  if (!loc || typeof loc.lat !== 'number' || typeof loc.lon !== 'number') {
    return { ok: false, weatherLocations: buildWeatherLocationsForUI(), activeWeatherIndex: config.activeWeatherIndex, weatherHideAuto: !!config.weatherHideAuto, weatherHomeOverride: config.weatherHomeOverride || null, weather: cachedWeather };
  }
  const manualAfter = (config.weatherLocations || []).slice(1).filter((_, i) => (i + 1) !== promotedFromIndex);
  if (manualAfter.length > 2) {
    return { ok: false, limitReached: true, weatherLocations: buildWeatherLocationsForUI(), activeWeatherIndex: config.activeWeatherIndex, weatherHideAuto: !!config.weatherHideAuto, weatherHomeOverride: config.weatherHomeOverride || null, weather: cachedWeather };
  }
  if (promotedFromIndex >= 1) {
    config.weatherLocations.splice(promotedFromIndex, 1);
    if (cachedWeatherList.length > promotedFromIndex) cachedWeatherList.splice(promotedFromIndex, 1);
  }
  config.weatherHomeOverride = {
    lat: loc.lat,
    lon: loc.lon,
    nameKo: String(loc.nameKo || loc.name || '').trim(),
    nameEn: String(loc.nameEn || loc.name || '').trim(),
    country_code: String(loc.country_code || '').trim().toUpperCase()
  };
  config.weatherHideAuto = false;
  config.weatherHideAutoSource = '';
  weatherAutoUnhideNotice = false;
  config.activeWeatherIndex = 0;
  cachedWeatherList[0] = null;
  saveConfig();
  saveWeatherCache();
  applyActiveWeatherFromCache();
  await fetchWeather({ reason: 'home_override' });
  return { ok: true, weatherLocations: buildWeatherLocationsForUI(), activeWeatherIndex: config.activeWeatherIndex, weatherHideAuto: false, weatherHideAutoSource: '', weatherAutoUnhideNotice: false, weatherHomeOverride: config.weatherHomeOverride, weather: cachedWeather };
});

ipcMain.handle('clear-weather-home-override', async () => {
  const prevHome = config.weatherHomeOverride;
  config.weatherHomeOverride = null;
  const manualLocs = (config.weatherLocations || []).slice(1);
  if (prevHome && typeof prevHome.lat === 'number' && typeof prevHome.lon === 'number' && manualLocs.length <= 2) {
    const dup = manualLocs.some((m) => Math.abs(m.lat - prevHome.lat) < 0.01 && Math.abs(m.lon - prevHome.lon) < 0.01);
    if (!dup) {
      config.weatherLocations = [
        config.weatherLocations[0] || { mode: 'auto', name: '', lat: null, lon: null },
        ...manualLocs,
        {
          mode: 'manual',
          name: prevHome.nameKo || prevHome.nameEn || '',
          nameKo: prevHome.nameKo || '',
          nameEn: prevHome.nameEn || '',
          country_code: prevHome.country_code || '',
          lat: prevHome.lat,
          lon: prevHome.lon
        }
      ];
      if (config.weatherLocations.length - 1 >= 3) {
        config.weatherHideAuto = true;
        config.weatherHideAutoSource = 'limit';
        config.activeWeatherIndex = 1;
      } else {
        config.weatherHideAuto = false;
        config.weatherHideAutoSource = '';
        config.activeWeatherIndex = 0;
      }
    } else {
      config.activeWeatherIndex = 0;
    }
  } else {
    config.activeWeatherIndex = 0;
  }
  cachedWeatherList[0] = null;
  saveConfig();
  saveWeatherCache();
  applyActiveWeatherFromCache();
  await fetchWeather({ reason: 'clear_home' });
  return { ok: true, weatherLocations: buildWeatherLocationsForUI(), activeWeatherIndex: config.activeWeatherIndex, weatherHideAuto: !!config.weatherHideAuto, weatherHideAutoSource: config.weatherHideAutoSource || '', weatherAutoUnhideNotice: !!weatherAutoUnhideNotice, weatherHomeOverride: null, weather: cachedWeather };
});

ipcMain.handle('set-weather-hide-auto', async (event, hide) => {
  if (config.weatherHomeOverride) {
    return { ok: false, weatherLocations: buildWeatherLocationsForUI(), activeWeatherIndex: config.activeWeatherIndex, weatherHideAuto: false, weatherHideAutoSource: '', weatherAutoUnhideNotice: !!weatherAutoUnhideNotice, weatherHomeOverride: config.weatherHomeOverride, weather: cachedWeather };
  }
  const manualCount = Math.max(0, (config.weatherLocations || []).length - 1);
  if (!hide && manualCount >= 3) {
    return { ok: false, limitReached: true, weatherLocations: buildWeatherLocationsForUI(), activeWeatherIndex: config.activeWeatherIndex, weatherHideAuto: true, weatherHideAutoSource: config.weatherHideAutoSource || 'limit', weatherAutoUnhideNotice: !!weatherAutoUnhideNotice, weatherHomeOverride: null, weather: cachedWeather };
  }
  const nextHide = (manualCount >= 1) ? !!hide : false;
  config.weatherHideAuto = nextHide;
  if (nextHide) {
    config.weatherHideAutoSource = (cachedAutoGeo && cachedAutoGeo.source === 'windows') ? 'windows' : 'ip';
    weatherAutoUnhideNotice = false;
  } else {
    config.weatherHideAutoSource = '';
    weatherAutoUnhideNotice = false;
  }
  if (config.weatherHideAuto && config.activeWeatherIndex === 0) {
    config.activeWeatherIndex = 1;
  } else if (!config.weatherHideAuto && config.activeWeatherIndex < 0) {
    config.activeWeatherIndex = 0;
  }
  saveConfig();
  applyActiveWeatherFromCache();
  return { ok: true, weatherLocations: buildWeatherLocationsForUI(), activeWeatherIndex: config.activeWeatherIndex, weatherHideAuto: !!config.weatherHideAuto, weatherHideAutoSource: config.weatherHideAutoSource || '', weatherAutoUnhideNotice: !!weatherAutoUnhideNotice, weatherHomeOverride: null, weather: cachedWeather };
});

ipcMain.handle('add-weather-location', async (event, loc) => {
  if (!loc || typeof loc.lat !== 'number' || typeof loc.lon !== 'number') {
    return { ok: false, weatherLocations: buildWeatherLocationsForUI(), activeWeatherIndex: config.activeWeatherIndex, weatherHideAuto: !!config.weatherHideAuto, weatherHideAutoSource: config.weatherHideAutoSource || '', weatherHomeOverride: config.weatherHomeOverride || null, weather: cachedWeather };
  }
  const manualLocs = (config.weatherLocations || []).slice(1);
  const maxManual = (!config.weatherHomeOverride && config.weatherHideAuto) ? 3 : 2;
  if (manualLocs.length >= maxManual) {
    return { ok: false, limitReached: true, weatherLocations: buildWeatherLocationsForUI(), activeWeatherIndex: config.activeWeatherIndex, weatherHideAuto: !!config.weatherHideAuto, weatherHideAutoSource: config.weatherHideAutoSource || '', weatherHomeOverride: config.weatherHomeOverride || null, weather: cachedWeather };
  }
  const newLoc = {
    mode: 'manual',
    name: (typeof loc.name === 'string' ? loc.name.trim() : '') || '',
    nameKo: (typeof loc.nameKo === 'string' ? loc.nameKo.trim() : '') || (typeof loc.name === 'string' ? loc.name.trim() : ''),
    nameEn: (typeof loc.nameEn === 'string' ? loc.nameEn.trim() : '') || (typeof loc.name === 'string' ? loc.name.trim() : ''),
    country_code: String(loc.country_code || '').trim().toUpperCase(),
    lat: loc.lat,
    lon: loc.lon
  };
  config.weatherLocations = [config.weatherLocations[0] || { mode: 'auto', name: '', lat: null, lon: null }, ...manualLocs, newLoc];
  config.activeWeatherIndex = config.weatherLocations.length - 1;
  saveConfig();
  applyActiveWeatherFromCache();
  await fetchWeather({ reason: 'add_loc' });
  return { ok: true, weatherLocations: buildWeatherLocationsForUI(), activeWeatherIndex: config.activeWeatherIndex, weatherHideAuto: !!config.weatherHideAuto, weatherHideAutoSource: config.weatherHideAutoSource || '', weatherHomeOverride: config.weatherHomeOverride || null, weather: cachedWeather };
});

ipcMain.handle('remove-weather-location', async (event, index) => {
  const idx = Number(index);
  if (!Number.isInteger(idx) || idx < 1 || idx >= (config.weatherLocations || []).length) {
    return { ok: false, weatherLocations: buildWeatherLocationsForUI(), activeWeatherIndex: config.activeWeatherIndex, weatherHideAuto: !!config.weatherHideAuto, weatherHideAutoSource: config.weatherHideAutoSource || '', weatherHomeOverride: config.weatherHomeOverride || null, weather: cachedWeather };
  }
  config.weatherLocations.splice(idx, 1);
  if (cachedWeatherList.length > idx) cachedWeatherList.splice(idx, 1);
  if (config.weatherLocations.length <= 1) {
    config.weatherHideAuto = false;
    config.weatherHideAutoSource = '';
    config.activeWeatherIndex = 0;
  } else {
    if (config.weatherHideAuto && config.weatherHideAutoSource === 'limit' && config.weatherLocations.length - 1 <= 2) {
      config.weatherHideAuto = false;
      config.weatherHideAutoSource = '';
    }
    if (config.activeWeatherIndex >= config.weatherLocations.length) {
      config.activeWeatherIndex = Math.max((!config.weatherHomeOverride && config.weatherHideAuto) ? 1 : 0, config.weatherLocations.length - 1);
    }
  }
  saveConfig();
  saveWeatherCache();
  applyActiveWeatherFromCache();
  return { ok: true, weatherLocations: buildWeatherLocationsForUI(), activeWeatherIndex: config.activeWeatherIndex, weatherHideAuto: !!config.weatherHideAuto, weatherHideAutoSource: config.weatherHideAutoSource || '', weatherHomeOverride: config.weatherHomeOverride || null, weather: cachedWeather };
});

ipcMain.handle('rotate-weather-location', async () => {
  const locs = buildWeatherLocationsForUI();
  const startIdx = (!config.weatherHomeOverride && config.weatherHideAuto && locs.length > 1) ? 1 : 0;
  const count = locs.length - startIdx;
  if (count <= 1) {
    await fetchWeather({ reason: 'manual' });
    return { rotated: false, weatherLocations: locs, activeWeatherIndex: startIdx, weatherHideAuto: !!config.weatherHideAuto, weatherHomeOverride: config.weatherHomeOverride || null, weather: cachedWeather };
  }
  const curOffset = Math.max(0, (config.activeWeatherIndex || 0) - startIdx);
  config.activeWeatherIndex = startIdx + ((curOffset + 1) % count);
  saveConfig();
  applyActiveWeatherFromCache();
  if (!cachedWeatherList[config.activeWeatherIndex]) {
    fetchWeather({ reason: 'rotate' });
  }
  return { rotated: true, weatherLocations: locs, activeWeatherIndex: config.activeWeatherIndex, weatherHideAuto: !!config.weatherHideAuto, weatherHomeOverride: config.weatherHomeOverride || null, weather: cachedWeather };
});

ipcMain.handle('select-weather-index', async (event, index) => {
  const locs = buildWeatherLocationsForUI();
  const idx = Number(index);
  if (!Number.isInteger(idx) || idx < 0 || idx >= locs.length) {
    return { ok: false, weatherLocations: locs, activeWeatherIndex: config.activeWeatherIndex, weatherHideAuto: !!config.weatherHideAuto, weatherHomeOverride: config.weatherHomeOverride || null, weather: cachedWeather };
  }
  if (idx === 0 && !config.weatherHomeOverride && config.weatherHideAuto) {
    if (locs.length - 1 >= 3) {
      return { ok: false, limitReached: true, weatherLocations: locs, activeWeatherIndex: config.activeWeatherIndex, weatherHideAuto: true, weatherHideAutoSource: config.weatherHideAutoSource || 'limit', weatherAutoUnhideNotice: !!weatherAutoUnhideNotice, weatherHomeOverride: null, weather: cachedWeather };
    }
    config.weatherHideAuto = false;
    config.weatherHideAutoSource = '';
    weatherAutoUnhideNotice = false;
  }
  config.activeWeatherIndex = idx;
  saveConfig();
  applyActiveWeatherFromCache();
  if (!cachedWeatherList[idx]) {
    fetchWeather({ reason: 'select' });
  }
  return { ok: true, weatherLocations: locs, activeWeatherIndex: config.activeWeatherIndex, weatherHideAuto: !!config.weatherHideAuto, weatherHideAutoSource: config.weatherHideAutoSource || '', weatherAutoUnhideNotice: !!weatherAutoUnhideNotice, weatherHomeOverride: config.weatherHomeOverride || null, weather: cachedWeather };
});

ipcMain.handle('set-weather-location', async (event, loc) => {
  if (loc && loc.mode === 'manual' && typeof loc.lat === 'number' && typeof loc.lon === 'number') {
    const manualLocs = (config.weatherLocations || []).slice(1);
    if (manualLocs.length < 2) {
      manualLocs.push({
        mode: 'manual',
        name: (typeof loc.name === 'string' ? loc.name.trim() : '') || `${loc.lat.toFixed(2)}, ${loc.lon.toFixed(2)}`,
        lat: loc.lat,
        lon: loc.lon
      });
    } else {
      manualLocs[1] = {
        mode: 'manual',
        name: (typeof loc.name === 'string' ? loc.name.trim() : '') || `${loc.lat.toFixed(2)}, ${loc.lon.toFixed(2)}`,
        lat: loc.lat,
        lon: loc.lon
      };
    }
    config.weatherLocations = [config.weatherLocations[0] || { mode: 'auto', name: '', lat: null, lon: null }, ...manualLocs];
    config.activeWeatherIndex = config.weatherLocations.length - 1;
  } else {
    config.activeWeatherIndex = 0;
  }
  saveConfig();
  applyActiveWeatherFromCache();
  await fetchWeather();
  return { weatherLocations: config.weatherLocations, activeWeatherIndex: config.activeWeatherIndex, weather: cachedWeather };
});

const ALLOWED_UPDATE_HOSTS = new Set([
  'github.com',
  'objects.githubusercontent.com',
  'release-assets.githubusercontent.com',
  'github-releases.githubusercontent.com'
]);

function isAllowedUpdateUrl(rawUrl) {
  try {
    const u = new URL(rawUrl);
    return u.protocol === 'https:' && ALLOWED_UPDATE_HOSTS.has(u.hostname.toLowerCase());
  } catch (_) {
    return false;
  }
}

function downloadFileHttps(url, destPath, expectedSize, onProgress, redirectCount = 0) {
  return new Promise((resolve, reject) => {
    if (redirectCount > 5) return reject(new Error('Too many redirects'));
    if (!isAllowedUpdateUrl(url)) return reject(new Error('Disallowed update host'));
    const req = https.get(url, { headers: { 'User-Agent': 'KongDak-Updater/1.2' }, timeout: 20000 }, (res) => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
        res.resume();
        const nextUrl = new URL(res.headers.location, url).toString();
        return resolve(downloadFileHttps(nextUrl, destPath, expectedSize, onProgress, redirectCount + 1));
      }
      if (res.statusCode !== 200) {
        res.resume();
        return reject(new Error(`HTTP ${res.statusCode}`));
      }
      const total = parseInt(res.headers['content-length'] || '0', 10) || expectedSize || 0;
      let received = 0;
      let lastEmit = 0;
      const ws = fs.createWriteStream(destPath);
      res.on('data', (chunk) => {
        received += chunk.length;
        const now = Date.now();
        if (onProgress && (now - lastEmit >= 120 || (total > 0 && received >= total))) {
          lastEmit = now;
          const percent = total > 0 ? Math.min(100, Math.round((received * 100) / total)) : 0;
          onProgress({ percent, received, total });
        }
      });
      res.pipe(ws);
      ws.on('finish', () => {
        ws.close(() => {
          try {
            const actualSize = fs.statSync(destPath).size;
            if (expectedSize > 0 && actualSize !== expectedSize) {
              try { fs.unlinkSync(destPath); } catch (_) {}
              return reject(new Error(`Size mismatch (${actualSize} != ${expectedSize})`));
            }
            resolve({ path: destPath, size: actualSize });
          } catch (e) {
            reject(e);
          }
        });
      });
      ws.on('error', (err) => {
        try { fs.unlinkSync(destPath); } catch (_) {}
        reject(err);
      });
      res.on('error', (err) => {
        // Windows cannot delete the partial file until its handle is closed
        ws.once('close', () => {
          try { fs.unlinkSync(destPath); } catch (_) {}
          reject(err);
        });
        ws.destroy();
      });
    });
    req.on('timeout', () => {
      req.destroy(new Error('Download timeout'));
    });
    req.on('error', (err) => reject(err));
  });
}

function sha256OfFile(filePath) {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash('sha256');
    fs.createReadStream(filePath)
      .on('error', reject)
      .on('data', (chunk) => hash.update(chunk))
      .on('end', () => resolve(hash.digest('hex')));
  });
}

// 'installed' (NSIS setup), 'portable', or 'page' (unzipped or development run: only the web page can help)
function getUpdateMode() {
  if (process.env.PORTABLE_EXECUTABLE_FILE) return 'portable';
  if (app.isPackaged && fs.existsSync(path.join(path.dirname(process.execPath), 'Uninstall KongDak.exe'))) return 'installed';
  return 'page';
}

function sendUpdateState(state) {
  if (state && state.version) {
    const version = String(state.version).replace(/^v/i, '');
    state = { ...state, version, versionTo: versionTo(version) };
  }
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('update-state', state);
  }
}

// Resolves only once Windows has really started the installer
function launchSilentInstaller(filePath) {
  return new Promise((resolve, reject) => {
    const child = spawn(filePath, ['--updated', '/S', '--force-run'], { detached: true, stdio: 'ignore' });
    child.once('error', reject);
    child.once('spawn', () => {
      child.unref();
      resolve();
    });
  });
}

function launchPortableExecutable(filePath) {
  return new Promise((resolve, reject) => {
    const child = spawn(filePath, ['--updated'], { detached: true, stdio: 'ignore' });
    child.once('error', reject);
    child.once('spawn', () => {
      child.unref();
      resolve();
    });
  });
}

let updateInProgress = false;

// Single entry point for the green badge, the gear menu button, context menu and the Windows notification
async function startUpdate() {
  if (updateInProgress) return { ok: false, busy: true };
  const info = latestUpdateInfo;
  if (!info || !info.hasUpdate) return { ok: false, error: 'No update available' };

  updateInProgress = true;
  if (tray && typeof updateTrayContextMenu === 'function') {
    try { updateTrayContextMenu(); } catch (_) {}
  }

  let launched = false;
  try {
    const res = await executeUpdateFlow({
      info,
      mode: getUpdateMode(),
      tempDir: app.getPath('temp'),
      execPath: process.execPath,
      portableFile: (process.env.PORTABLE_EXECUTABLE_FILE || '').trim(),
      fsOps: fs,
      isAllowedUpdateUrl,
      downloadFile: downloadFileHttps,
      sha256OfFile,
      canWriteDir: (dir) => canWriteDirByProbe(dir, fs),
      launchSilentInstaller,
      runElevatedSetup: runElevatedSetupViaHelper,
      getMainHwnd: () => getMainWindowHwndStr() || '0',
      showItemInFolder: (filePath) => shell.showItemInFolder(filePath),
      beforePortableSpawn: () => {
        if (saveConfigTimer) {
          clearTimeout(saveConfigTimer);
          saveConfigTimer = null;
          saveConfig();
        }
        suppressConfigSavesOnExit = true;
      },
      restoreConfigSaves: () => {
        suppressConfigSavesOnExit = false;
      },
      releaseSingleInstanceLock: () => app.releaseSingleInstanceLock(),
      requestSingleInstanceLock: () => app.requestSingleInstanceLock(),
      spawnPortable: launchPortableExecutable,
      quitForUpdate: () => {
        app.isQuitting = true; // the taskbar helper must not be restarted while quitting
        app.quit();
      },
      sendState: sendUpdateState,
      announceInstall,
      setPendingUpdate,
      notifyResult: (kind) => showUpdateNotification(kind),
      openGearUI: (opts) => openFlyoutWithGear(opts),
      log: logDebug
    });
    launched = Boolean(res && res.launched);
    return res;
  } finally {
    if (!launched) {
      updateInProgress = false;
      if (tray && typeof updateTrayContextMenu === 'function') {
        try { updateTrayContextMenu(); } catch (_) {}
      }
    }
  }
}

ipcMain.handle('download-and-install-update', () => startUpdate());
ipcMain.on('dismiss-update-notice', () => clearUpdateNotice());

ipcMain.on('set-theme', (event, theme) => {
  if (['cyber-neon', 'sapphire', 'emerald', 'stealth-dark'].includes(theme)) {
    config.theme = theme;
    saveConfig();
    if (config.taskbarStrip) {
      sendStripMetrics();
    }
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
    updateMetricsSchedule();
  }
});

ipcMain.on('set-modules', (event, modules) => {
  if (modules && typeof modules === 'object') {
    const prevDisk = !!(config.modules && config.modules.disk === true);
    config.modules = { ...config.modules, ...modules };
    config.modules.disk = (config.modules.disk === true);
    saveConfig();
    syncWatcherDiskState();
    if (!prevDisk && config.modules.disk === true && driveTypes.size > 0 && lastDiskRefresh === 0) {
      const selMount = (config.selectedDrive || 'C:').replace(/\\+$/, '').toUpperCase();
      refreshDiskAsync(selMount, { reason: 'select', allowNetwork: false });
    }
    if (config.taskbarStrip) {
      sendStripMetrics();
    }
  }
});

ipcMain.on('set-module-order', (event, order) => {
  config.moduleOrder = normalizeModuleOrder(order);
  saveConfig();
  if (config.taskbarStrip) {
    sendStripMetrics();
  }
});

ipcMain.on('set-lang', (event, lang) => {
  if (['ko', 'en', 'auto'].includes(lang)) {
    config.lang = lang;
    saveConfig();
    if (tray) {
      // updateContextMenu will re-render tray menu
      tray.setToolTip(lang === 'en' ? 'KongDak - Windows Hardware Monitor' : '콩닥 (KongDak) - 윈도우 작업표시줄 하드웨어 모니터');
    }
    if (config.taskbarStrip) {
      sendStripMetrics();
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

ipcMain.on('set-show-temperature', (event, enabled) => {
  config.showTemperature = !!enabled;
  saveConfig();
  sendStripMetrics();
  collectMetrics();
});

ipcMain.on('set-show-cpu-clock', (event, enabled) => {
  config.showCpuClock = !!enabled;
  saveConfig();
  sendStripMetrics();
  collectMetrics();
});

ipcMain.on('set-show-ram-used', (event, enabled) => {
  config.showRamUsed = !!enabled;
  saveConfig();
  sendStripMetrics();
  collectMetrics();
});

ipcMain.on('set-selected-drive', (event, drive) => {
  if (drive && typeof drive === 'string') {
    const normDrive = normalizeDriveMount(drive);
    if (!normDrive || !isDriveActive(normDrive)) return;
    config.selectedDrive = normDrive;
    hadDiskWriteSinceRefresh = false;
    saveConfig();
    sendWatcherCommand(`SET_DISK:${normDrive}`);
    refreshDiskAsync(normDrive, { reason: 'select', allowNetwork: true });
    collectMetrics();
  }
});

ipcMain.on('add-drive', (event, drive) => {
  if (!drive || typeof drive !== 'string') return;
  const normDrive = normalizeDriveMount(drive);
  if (!normDrive || normDrive === 'C:' || isDriveExcluded(normDrive)) return;
  if (!detectedDrives.includes(normDrive)) return;
  if (!Array.isArray(config.addedDrives)) config.addedDrives = [];
  if (!config.addedDrives.includes(normDrive)) {
    config.addedDrives.push(normDrive);
  }
  config.selectedDrive = normDrive;
  hadDiskWriteSinceRefresh = false;
  saveConfig();
  sendWatcherCommand(`SET_DISK:${normDrive}`);
  refreshDiskAsync(normDrive, { reason: 'add', allowNetwork: false });
  collectMetrics();
});

ipcMain.on('remove-drive', (event, drive) => {
  if (!drive || typeof drive !== 'string') return;
  const normDrive = normalizeDriveMount(drive);
  if (!normDrive || normDrive === 'C:') return;
  if (Array.isArray(config.addedDrives)) {
    config.addedDrives = config.addedDrives.filter(d => normalizeDriveMount(d) !== normDrive);
  }
  diskCache.delete(normDrive);
  if (normalizeDriveMount(config.selectedDrive) === normDrive) {
    const fallback = !isDriveExcluded('C:') ? 'C:' : (getActiveDrives()[0] || 'C:');
    config.selectedDrive = fallback;
    hadDiskWriteSinceRefresh = false;
    sendWatcherCommand(`SET_DISK:${fallback}`);
    refreshDiskAsync(fallback, { reason: 'select', allowNetwork: false });
  }
  saveConfig();
  collectMetrics();
});

ipcMain.on('refresh-drive-list', () => {
  if (driveTypes.size === 0 || (!isFlyoutOpen && !isStripDiskEnabled())) return;
  for (const m of getActiveDrives()) {
    if (detectedDrives.includes(m)) {
      refreshDiskAsync(m, { reason: 'flyout', allowNetwork: false });
    }
  }
});

ipcMain.on('request-browser-tabs', () => {
  if (!isFlyoutOpen || isFullscreenActive) return;
  if (Date.now() - lastBrowserTabsScanAt >= 30000) {
    lastBrowserTabsScanAt = Date.now();
    sendWatcherCommand('TABS_SCAN');
  }
});

ipcMain.handle('get-config', () => {
  return {
    ...config,
    isWin10,
    stripAutoSize,
    stripNoRoom,
    appVersion: app.getVersion(),
    runMode: getUpdateMode(),
    autoStartNotice,
    updateNotice: getUpdateNoticeForUI()
  };
});

ipcMain.handle('get-metrics-history', () => {
  return metricsHistory.getSnapshot();
});

ipcMain.handle('get-monitors', () => {
  const list = getOrderedDisplays();
  const activeIdx = (typeof config.targetMonitorIndex === 'number' && config.targetMonitorIndex >= 0 && config.targetMonitorIndex < list.length) ? config.targetMonitorIndex : 0;
  return {
    count: list.length,
    currentIndex: activeIdx,
    items: list.map((d, i) => ({
      index: i,
      isPrimary: i === 0,
      width: d.bounds.width,
      height: d.bounds.height
    }))
  };
});

ipcMain.on('set-target-monitor', (event, idx) => {
  setTargetMonitorIndex(parseInt(idx, 10));
});

ipcMain.handle('move-win10-taskbar-edge', async (event, edge) => {
  if (!isWin10) return { ok: false, reason: 'not_win10' };
  const targetEdge = String(edge || '').toLowerCase();
  if (!['top', 'bottom', 'left', 'right'].includes(targetEdge)) {
    return { ok: false, reason: 'invalid_edge' };
  }
  const isEn = config.lang === 'en' || (config.lang === 'auto' && !(app.getLocale() || '').toLowerCase().startsWith('ko'));
  const res = await dialog.showMessageBox(mainWindow && !mainWindow.isDestroyed() ? mainWindow : undefined, {
    type: 'warning',
    buttons: isEn ? ['OK', 'Cancel'] : ['확인', '취소'],
    defaultId: 1,
    cancelId: 1,
    noLink: true,
    title: 'KongDak',
    message: isEn
      ? 'Moving the taskbar position will briefly refresh Windows Explorer, which may close open File Explorer windows. Continue?'
      : '작업표시줄 위치를 이동하면 Windows 탐색기가 잠시 새로고침되며, 열려 있는 폴더 창이 닫힐 수 있습니다. 계속하시겠습니까?'
  });
  if (res.response === 0 && isWin10) {
    sendWatcherCommand(`MOVE_TASKBAR_WIN10:${targetEdge}`);
    return { ok: true };
  }
  return { ok: false, reason: 'cancelled' };
});

let saveConfigTimer = null;
function debouncedSaveConfig() {
  if (suppressConfigSavesOnExit) return;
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

  if (pName.includes('kongdak') || pName.includes('pulsedock')) {
    return {
      isProtected: true,
      reason: '현재 구동 중인 콩닥 (KongDak) 모니터링 본체입니다. 종료를 원하시면 트레이 아이콘 우클릭 후 [종료]를 선택하세요.'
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
let cachedTotalProcesses = 0;
let cachedTotalThreads = 0;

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
let cachedTaskbarAlign = 'center';
let cachedNonPagedPoolMB = null;

// GitHub Release Update Checker (zero-spawn via Electron net.fetch)
const GITHUB_REPO = 'scanby002-code/KongDak';
const GITHUB_RELEASES_PAGE = `https://github.com/${GITHUB_REPO}/releases`;
let latestUpdateInfo = { hasUpdate: false, currentVersion: app.getVersion(), latestTag: '', url: GITHUB_RELEASES_PAGE };
const UPDATE_CHECK_INTERVAL_MS = 24 * 60 * 60 * 1000;
const UPDATE_CHECK_TICK_MS = 60 * 60 * 1000;
let lastUpdateSuccessAt = 0;
const notifiedUpdateTags = new Set();
let updateNotification = null; // kept referenced so that its click handler is not garbage collected

function getUpdateNotificationText(tag, headline = '') {
  const isEn = config.lang === 'en';
  const title = isEn ? `KongDak ${tag} Available` : `콩닥 (KongDak) ${tag} 출시`;
  const bodies = {
    installed: isEn
      ? 'Click to update now. KongDak will close briefly and reopen.'
      : '클릭하면 바로 업데이트합니다. 콩닥이 잠시 꺼졌다가 다시 켜집니다.',
    portable: isEn
      ? 'Click to download the new file.'
      : '클릭하면 새 파일을 내려받습니다.',
    page: isEn
      ? 'Click to open GitHub Releases and download.'
      : '클릭하면 GitHub 릴리즈 다운로드 페이지가 열립니다.'
  };
  const why = headline ? `${isEn ? `${tag} is available.` : `${versionSubject(tag)} 나왔습니다.`} ${headline} ` : '';
  return { title, body: why + bodies[getUpdateMode()] };
}

async function checkForUpdates({ manual = false } = {}) {
  const currentVersion = process.env.PULSEDOCK_TEST_CURRENT_VERSION || app.getVersion();
  if (manual) clearUpdateNotice();
  const testTag = process.env.PULSEDOCK_TEST_LATEST_TAG;
  if (testTag && typeof testTag === 'string') {
    const hasUpdate = isNewerVersion(testTag, currentVersion);
    const tagUrl = `${GITHUB_RELEASES_PAGE}/tag/${encodeURIComponent(testTag)}`;
    latestUpdateInfo = { ok: true, error: false, hasUpdate, currentVersion, latestTag: testTag, url: tagUrl, updateMode: getUpdateMode() };
    if (hasUpdate) {
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('update-available', latestUpdateInfo);
      }
    }
    if (tray && typeof updateTrayContextMenu === 'function') {
      try { updateTrayContextMenu(); } catch (_) {}
    }
    return latestUpdateInfo;
  }

  const now = Date.now();
  const sinceSuccess = now - lastUpdateSuccessAt;
  // One minute of slack so that timer jitter does not push the 24th hourly tick to the 25th
  if (!manual && lastUpdateSuccessAt > 0 && sinceSuccess >= 0 && sinceSuccess < UPDATE_CHECK_INTERVAL_MS - 60000) {
    return latestUpdateInfo;
  }

  const controller = new AbortController();
  const timeoutId = setTimeout(() => {
    try { controller.abort(); } catch (_) {}
  }, 8000);

  try {
    const res = await electronNet.fetch(`https://api.github.com/repos/${GITHUB_REPO}/releases/latest`, {
      signal: controller.signal,
      headers: {
        'User-Agent': 'KongDak-Updater',
        'Accept': 'application/vnd.github+json'
      }
    });
    if (!res || !res.ok) {
      const status = res ? res.status : 0;
      logDebug(`UPDATE_CHECK_HTTP_ERR:${status}`);
      return { ok: false, error: true, status, hasUpdate: false, currentVersion, latestTag: '', url: GITHUB_RELEASES_PAGE };
    }
    const data = await res.json();
    const tag = data && data.tag_name ? String(data.tag_name).trim() : '';
    const htmlUrl = (data && typeof data.html_url === 'string' && data.html_url.startsWith(`https://github.com/${GITHUB_REPO}/`))
      ? data.html_url
      : GITHUB_RELEASES_PAGE;
    const assets = Array.isArray(data && data.assets) ? data.assets : [];
    const pickAsset = (re) => {
      const a = assets.find((item) => item && typeof item.name === 'string' && re.test(item.name) && typeof item.browser_download_url === 'string');
      if (!a) return null;
      const digest = /^sha256:([0-9a-f]{64})$/i.exec(typeof a.digest === 'string' ? a.digest.trim() : '');
      return { name: a.name, url: a.browser_download_url, size: Number(a.size) || 0, sha256: digest ? digest[1].toLowerCase() : '' };
    };
    const setupAsset = pickAsset(/^KongDak-Setup-.*\.exe$/i);
    const portableAsset = pickAsset(/^KongDak-Portable-.*\.exe$/i);
    const isPortable = Boolean(process.env.PORTABLE_EXECUTABLE_FILE);
    const hasUpdate = tag ? isNewerVersion(tag, currentVersion) : false;
    if (tag) lastUpdateSuccessAt = now;
    latestUpdateInfo = {
      ok: true,
      error: false,
      hasUpdate,
      currentVersion,
      latestTag: tag,
      headline: extractHeadline(data && data.body),
      url: htmlUrl,
      isPortable,
      updateMode: getUpdateMode(),
      setupAsset,
      portableAsset
    };
    if (tray && typeof updateTrayContextMenu === 'function') {
      try { updateTrayContextMenu(); } catch (_) {}
    }
    if (hasUpdate) {
      logDebug(`UPDATE_AVAILABLE:${tag} (current=${currentVersion})`);
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('update-available', latestUpdateInfo);
      }
      if (!manual && !notifiedUpdateTags.has(tag)) {
        notifiedUpdateTags.add(tag);
        const { title: nTitle, body: nBody } = getUpdateNotificationText(tag, latestUpdateInfo.headline);
        let shown = false;
        try {
          if (Notification && Notification.isSupported && Notification.isSupported()) {
            updateNotification = new Notification({ title: nTitle, body: nBody });
            updateNotification.on('click', () => { startUpdate(); });
            updateNotification.show();
            shown = true;
            setTimeout(() => { repairStartMenuShortcut(); }, 3000);
          }
        } catch (_) {}
        if (!shown && tray && !tray.isDestroyed()) {
          try { tray.displayBalloon({ title: nTitle, content: nBody }); } catch (_) {}
        }
      }
    }
    return latestUpdateInfo;
  } catch (err) {
    logDebug(`UPDATE_CHECK_ERR:${err && err.message ? err.message : err}`);
    return { ok: false, error: true, hasUpdate: false, currentVersion, latestTag: '', url: GITHUB_RELEASES_PAGE };
  } finally {
    clearTimeout(timeoutId);
  }
}
let metricsInterval = null;
let currentMetricsIntervalMs = 1000;

function updateMetricsSchedule() {
  const isHiddenOrFullscreen = isFullscreenActive || !mainWindow || mainWindow.isDestroyed() || (!config.taskbarStrip && !mainWindow.isVisible());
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

    const uptimeSec = os.uptime();
    const upHours = Math.floor(uptimeSec / 3600);
    const upMins = Math.floor((uptimeSec % 3600) / 60);
    const systemSummary = {
      uptime: `${upHours}시간 ${upMins}분`,
      upHours,
      upMins,
      totalProcesses: cachedTotalProcesses || 180,
      threadCount: cachedTotalThreads || 2500
    };

    const activeDiskMounts = detectedDrives.length > 0
      ? detectedDrives.filter(m => isDriveActive(m))
      : getActiveDrives();
    const candidateDrives = detectedDrives.filter(m => !isDriveActive(m) && !isDriveExcluded(m));
    const allDisks = activeDiskMounts.map(m => {
      const norm = m.toUpperCase();
      const cached = diskCache.get(norm);
      if (cached) return cached;
      const dtype = driveTypes.get(norm) || 3;
      return {
        mount: norm,
        type: dtype === 4 ? 'Network' : dtype === 2 ? 'Removable' : 'NTFS',
        driveType: dtype,
        isNetwork: dtype === 4,
        ok: false,
        sizeGB: 0,
        usedGB: 0,
        availableGB: 0,
        usePercent: 0
      };
    });
    const selectedMount = (config.selectedDrive || (allDisks[0] ? allDisks[0].mount : 'C:')).replace(/\\+$/, '').toUpperCase();
    const diskInfo = allDisks.find(d => d.mount.toLowerCase() === selectedMount.toLowerCase()) || allDisks[0] || null;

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
        percent: memPercent,
        nonPagedMB: (process.env.PULSEDOCK_TEST_NPP_MB !== undefined && !isNaN(parseInt(process.env.PULSEDOCK_TEST_NPP_MB, 10)))
          ? parseInt(process.env.PULSEDOCK_TEST_NPP_MB, 10)
          : cachedNonPagedPoolMB
      },
      net: {
        rx_sec: Math.round(rx_sec),
        tx_sec: Math.round(tx_sec),
        latency: cachedLatency
      },
      netInfo: cachedNetInfo,
      gpu: (() => {
        const outGpu = { ...cachedGpu };
        const testTempRaw = process.env.PULSEDOCK_TEST_GPU_TEMP;
        if (testTempRaw !== undefined && testTempRaw !== '') {
          const tt = parseInt(testTempRaw, 10);
          if (!isNaN(tt) && tt >= 0) outGpu.temp = tt;
        }
        const testFanRaw = process.env.PULSEDOCK_TEST_GPU_FAN;
        if (testFanRaw !== undefined && testFanRaw !== '') {
          const tf = parseInt(testFanRaw, 10);
          if (!isNaN(tf) && tf >= 0) outGpu.fan = tf;
        }
        return outGpu;
      })(),
      disk: diskInfo,
      diskSpeed: cachedDiskSpeed,
      allDisks: allDisks,
      candidateDrives: candidateDrives,
      topProcesses: cachedTopProcesses,
      openTabs: cachedBrowserTabs,
      systemSummary: systemSummary
    };

    const metricsSample = metricsHistory.recordSample({
      cpu: Math.round(load.current),
      ram: memPercent,
      down: Math.round(rx_sec),
      up: Math.round(tx_sec)
    });

    lastStripMetrics = {
      cpu: Math.round(load.current),
      gpu: (cachedGpu && typeof cachedGpu.usage === 'number') ? Math.round(cachedGpu.usage) : -1,
      ram: memPercent,
      ramUsedMB: Math.round(usedBytes / (1024 * 1024)),
      ramTotMB: Math.round(totalBytes / (1024 * 1024)),
      rx: rx_sec,
      tx: tx_sec
    };
    if (config.taskbarStrip) {
      sendStripMetrics();
    }

    if (mainWindow && !mainWindow.isDestroyed() && (!config.taskbarStrip || isFlyoutOpen)) {
      payload.sample = metricsSample;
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
  const launch = decideLaunchNotice({
    hadConfig: hadConfigAtLaunch,
    lastRunVersion: config.lastRunVersion,
    pendingUpdate: config.pendingUpdate,
    currentVersion: app.getVersion(),
    isPortable: getUpdateMode() === 'portable'
  });
  if (launch.notice || config.pendingUpdate || launch.lastRunVersion !== config.lastRunVersion) {
    config.lastRunVersion = launch.lastRunVersion;
    config.pendingUpdate = null;
    if (launch.notice) config.updateNotice = launch.notice;
    saveConfig();
  }
  createWindow();
  repairStartMenuShortcut();

  if (launch.notice) {
    setTimeout(() => showUpdateNotification(launch.notice.kind, launch.notice), 4000);
  }

  // Check GitHub releases silently 10s after startup, then hourly; checkForUpdates skips
  // the request until 24h have passed since the last successful check
  setTimeout(() => {
    checkForUpdates({ manual: false });
    setInterval(() => {
      checkForUpdates({ manual: false });
    }, UPDATE_CHECK_TICK_MS);
  }, 10000);

  // [TEST-ONLY HOOK] PULSEDOCK_STRIP_TEST=1: 시뮬레이션 전용(평소 동작 무영향)
  if (process.env.PULSEDOCK_STRIP_TEST === '1' && process.env.PULSEDOCK_STRIP_TEST_MODE === 'click3') {
    [3000, 7000, 11000].forEach((ms) => {
      setTimeout(() => { logDebug('STRIP_CLICK simulated (open)'); setFlyoutState(true); }, ms);
      setTimeout(() => { logDebug('STRIP_CLICK simulated (close)'); setFlyoutState(false); }, ms + 1500);
    });
  } else if (process.env.PULSEDOCK_STRIP_TEST === '1' && !process.env.PULSEDOCK_STRIP_TEST_FREEZE_MS && process.env.PULSEDOCK_STRIP_TEST_MODE !== 'disk_only') {
    const testMode = process.env.PULSEDOCK_STRIP_TEST_MODE || 'recover';
    if (testMode === 'flyout') {
      setTimeout(() => {
        if (mainWindow && !mainWindow.isDestroyed()) {
          setFlyoutState(true);
          logDebug(`STRIP_TEST_STATE:flyout_opened|classicVis=${mainWindow.isVisible()}|stripVis=${lastStripReadyVis}|flyout=${isFlyoutOpen}`);
        }
      }, 2500);
    }
    setTimeout(() => {
      if (config.taskbarStrip) {
        logDebug('STRIP_ERROR:hung');
        fallbackStripToClassicBar('hung');
      }
      const cVis = mainWindow && !mainWindow.isDestroyed() ? mainWindow.isVisible() : false;
      logDebug(`STRIP_TEST_STATE:after_hung|classicVis=${cVis}|stripVis=${lastStripReadyVis}|flyout=${isFlyoutOpen}|taskbarStrip=${config.taskbarStrip}`);
    }, 4000);
    setTimeout(() => {
      if (testMode !== 'no_ready') {
        const readyLine = lastStripReadyLine || 'STRIP_READY:create|vis=1';
        logDebug(readyLine);
        if (stripFallbackReason === 'hung' && !config.taskbarStrip && process.env.PULSEDOCK_STRIP_TEST_NO_RECOVER !== '1') {
          recoverStripFromFallback();
        }
      }
      const cVis = mainWindow && !mainWindow.isDestroyed() ? mainWindow.isVisible() : false;
      logDebug(`STRIP_TEST_STATE:after_ready|classicVis=${cVis}|stripVis=${lastStripReadyVis}|flyout=${isFlyoutOpen}|taskbarStrip=${config.taskbarStrip}`);
    }, 6000);
    if (testMode === 'flyout') {
      setTimeout(() => {
        setFlyoutState(false);
        const cVis = mainWindow && !mainWindow.isDestroyed() ? mainWindow.isVisible() : false;
        logDebug(`STRIP_TEST_STATE:after_flyout_close|classicVis=${cVis}|stripVis=${lastStripReadyVis}|flyout=${isFlyoutOpen}|taskbarStrip=${config.taskbarStrip}`);
      }, 8000);
    }
  }

  powerMonitor.on('lock-screen', () => {
    isScreenLocked = true;
    logDebug('powerMonitor: lock-screen (DISK_OFF)');
    syncWatcherDiskState();
    updateMetricsSchedule();
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('screen-lock-changed', true);
    }
  });
  powerMonitor.on('unlock-screen', () => {
    isScreenLocked = false;
    logDebug('powerMonitor: unlock-screen (restore disk)');
    syncWatcherDiskState();
    updateMetricsSchedule();
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('screen-lock-changed', false);
    }
  });
  powerMonitor.on('suspend', () => {
    isSystemSuspended = true;
    metricsHistory.markSuspend();
    logDebug('powerMonitor: suspend (DISK_OFF)');
    syncWatcherDiskState();
    updateMetricsSchedule();
  });
  powerMonitor.on('resume', () => {
    isSystemSuspended = false;
    metricsHistory.markResume();
    stripHungCount = 0;
    stripResumeGraceUntilMs = Date.now() + 10000;
    logDebug('powerMonitor: resume (restore disk, 10s hung grace)');
    syncWatcherDiskState();
    updateMetricsSchedule();
    syncPopupBoundsAndWorkArea('resume-immediate');
    setTimeout(() => {
      if (!isSystemSuspended) {
        syncPopupBoundsAndWorkArea('resume-1200ms');
        if (config.taskbarStrip) {
          logDebug('powerMonitor: resume delayed resync (1200ms)');
          sendWatcherCommand(`STRIP_POS:${config.stripPosition || 'auto'}`);
          sendStripMetrics();
        }
      }
    }, 1200);
    setTimeout(() => {
      if (!isSystemSuspended) {
        syncPopupBoundsAndWorkArea('resume-2600ms');
        if (config.taskbarStrip) {
          sendStripMetrics();
        }
      }
    }, 2600);
  });

  const onDisplayChanged = (reason) => {
    syncPopupBoundsAndWorkArea(reason);
    if (config.taskbarStrip) {
      sendWatcherCommand(`STRIP_POS:${config.stripPosition || 'auto'}`);
      sendStripMetrics();
    }
  };
  screen.on('display-metrics-changed', () => onDisplayChanged('display-metrics-changed'));
  screen.on('display-added', () => onDisplayChanged('display-added'));
  screen.on('display-removed', () => onDisplayChanged('display-removed'));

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
