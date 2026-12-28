const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('api', {
  // Listen for real-time metrics
  onMetricsUpdate: (callback) => {
    ipcRenderer.on('metrics-update', (event, data) => callback(data));
  },
  onMetricsHistorySnapshot: (callback) => {
    ipcRenderer.on('metrics-history-snapshot', (event, snap) => callback(snap));
  },
  getMetricsHistory: () => ipcRenderer.invoke('get-metrics-history'),
  onScreenLockChanged: (callback) => {
    ipcRenderer.on('screen-lock-changed', (event, locked) => callback(!!locked));
  },
  
  // Window control & modes
  toggleFlyout: (isExpanded) => ipcRenderer.send('toggle-flyout', isExpanded),
  setMode: (mode) => ipcRenderer.send('set-mode', mode), // 'floating' | 'taskbar'
  setAlwaysOnTop: (enabled) => ipcRenderer.send('set-always-on-top', enabled),
  minimizeWindow: () => ipcRenderer.send('minimize-window'),
  closeWindow: () => ipcRenderer.send('close-window'),
  
  // Process action
  killProcess: (pid) => ipcRenderer.invoke('kill-process', pid),
  
  // Dragging & Positioning support
  nudgeTaskbarX: (deltaX) => ipcRenderer.send('nudge-taskbar-x', deltaX),
  updateTaskbarX: (newX) => ipcRenderer.send('update-taskbar-x', newX),
  updateFlyoutHeight: (height) => ipcRenderer.send('update-flyout-height', height),
  updateFlyoutWidth: (width) => ipcRenderer.send('update-flyout-width', width),
  setBgMode: (mode) => ipcRenderer.send('set-bg-mode', mode),
  setStripPosition: (pos) => ipcRenderer.send('set-strip-position', pos),
  setStripSize: (size) => ipcRenderer.send('set-strip-size', size),
  onStripNoRoomChanged: (callback) => {
    ipcRenderer.on('strip-no-room-changed', (event, noRoom) => callback(noRoom));
  },
  onStripAutoSizeChanged: (callback) => {
    ipcRenderer.on('strip-auto-size-changed', (event, size) => callback(size));
  },
  setStripStyle: (style) => ipcRenderer.send('set-strip-style', style),
  setDiskDisplayMode: (mode) => ipcRenderer.send('set-disk-display-mode', mode),
  getMonitors: () => ipcRenderer.invoke('get-monitors'),
  setTargetMonitor: (index) => ipcRenderer.send('set-target-monitor', index),
  onTargetMonitorChanged: (callback) => {
    ipcRenderer.on('target-monitor-changed', (event, index) => callback(index));
  },
  setKeepStartButton: (keep) => ipcRenderer.send('set-keep-start-button', !!keep),
  setSidePinned: (pinned) => ipcRenderer.send('set-side-pinned', !!pinned),
  setSideOpacity: (opacity) => ipcRenderer.send('set-side-opacity', opacity),
  moveWin10TaskbarEdge: (edge) => ipcRenderer.invoke('move-win10-taskbar-edge', edge),
  getTaskbarAlign: () => ipcRenderer.invoke('get-taskbar-align'),
  setTaskbarAlign: (align) => ipcRenderer.send('set-taskbar-align', align),
  onStripPositionChanged: (callback) => {
    ipcRenderer.on('strip-position-changed', (event, pos) => callback(pos));
  },
  onSidePinnedChanged: (callback) => {
    ipcRenderer.on('side-pinned-changed', (event, pinned) => callback(!!pinned));
  },
  onSideOpacityChanged: (callback) => {
    ipcRenderer.on('side-opacity-changed', (event, opacity) => callback(opacity));
  },
  onTaskbarAlignChanged: (callback) => {
    ipcRenderer.on('taskbar-align-changed', (event, align) => callback(align));
  },
  getAppVersion: () => ipcRenderer.invoke('get-app-version'),
  getUpdateInfo: () => ipcRenderer.invoke('get-update-info'),
  checkForUpdates: () => ipcRenderer.invoke('check-for-updates'),
  downloadAndInstallUpdate: () => ipcRenderer.invoke('download-and-install-update'),
  onUpdateState: (callback) => {
    ipcRenderer.on('update-state', (event, state) => callback(state));
  },
  openReleasePage: () => ipcRenderer.send('open-release-page'),
  onOpenGearPanel: (callback) => {
    ipcRenderer.on('open-gear-panel', (event, opts) => callback(opts || {}));
  },
  dismissUpdateNotice: () => ipcRenderer.send('dismiss-update-notice'),
  onUpdateNoticeCleared: (callback) => {
    ipcRenderer.on('update-notice-cleared', () => callback());
  },
  onUpdateAvailable: (callback) => {
    ipcRenderer.on('update-available', (event, info) => callback(info));
  },
  searchWeatherLocations: (query) => ipcRenderer.invoke('search-weather-locations', query),
  setWeatherLocation: (loc) => ipcRenderer.invoke('set-weather-location', loc),
  getWeatherState: () => ipcRenderer.invoke('get-weather-state'),
  addWeatherLocation: (loc) => ipcRenderer.invoke('add-weather-location', loc),
  removeWeatherLocation: (index) => ipcRenderer.invoke('remove-weather-location', index),
  rotateWeatherLocation: () => ipcRenderer.invoke('rotate-weather-location'),
  selectWeatherIndex: (index) => ipcRenderer.invoke('select-weather-index', index),
  setWeatherHideAuto: (hide) => ipcRenderer.invoke('set-weather-hide-auto', !!hide),
  dismissWeatherUnhideNotice: () => ipcRenderer.invoke('dismiss-weather-unhide-notice'),
  setWeatherHomeOverride: (payload) => ipcRenderer.invoke('set-weather-home-override', payload),
  clearWeatherHomeOverride: () => ipcRenderer.invoke('clear-weather-home-override'),
  onWeatherUpdated: (callback) => {
    ipcRenderer.on('weather-updated', (event, payload) => callback(payload));
  },
  setTheme: (theme) => ipcRenderer.send('set-theme', theme),
  setSelectedDrive: (drive) => ipcRenderer.send('set-selected-drive', drive),
  addDrive: (drive) => ipcRenderer.send('add-drive', drive),
  removeDrive: (drive) => ipcRenderer.send('remove-drive', drive),
  refreshDriveList: () => ipcRenderer.send('refresh-drive-list'),
  refreshWeather: () => ipcRenderer.send('refresh-weather'),
  refreshPing: () => ipcRenderer.send('refresh-ping'),
  requestBrowserTabs: () => ipcRenderer.send('request-browser-tabs'),
  setLang: (lang) => ipcRenderer.send('set-lang', lang),
  setModalOpen: (isOpen) => ipcRenderer.send('set-modal-open', isOpen),
  setAutoStart: (enable) => ipcRenderer.send('set-auto-start', enable),
  getAutoStart: () => ipcRenderer.invoke('get-auto-start'),
  onAutoStartChanged: (callback) => {
    ipcRenderer.on('auto-start-changed', (event, state) => callback(state));
  },
  onAutoStartNoticeChanged: (callback) => {
    ipcRenderer.on('auto-start-notice-changed', (event, notice) => callback(notice));
  },
  onSetLangFromMain: (callback) => {
    ipcRenderer.on('set-lang-from-main', (event, lang) => callback(lang));
  },
  onToggleFlyoutState: (callback) => {
    ipcRenderer.on('toggle-flyout-state', (event, state) => callback(state));
  },
  onSyncWorkArea: (callback) => {
    ipcRenderer.on('sync-workarea', (event, payload) => callback(payload));
  },
  
  // Stats-inspired modular controls
  copyToClipboard: (text) => ipcRenderer.send('copy-to-clipboard', text),
  setRefreshRate: (rate) => ipcRenderer.send('set-refresh-rate', rate),
  setModules: (modules) => ipcRenderer.send('set-modules', modules),
  setModuleOrder: (order) => ipcRenderer.send('set-module-order', order),
  setShowTemperature: (enabled) => ipcRenderer.send('set-show-temperature', enabled),
  setShowCpuClock: (enabled) => ipcRenderer.send('set-show-cpu-clock', enabled),
  setShowRamUsed: (enabled) => ipcRenderer.send('set-show-ram-used', enabled),
  onStripModeChanged: (callback) => {
    ipcRenderer.on('strip-mode-changed', (event, enabled) => callback(!!enabled));
  },

  // Request initial config
  getConfig: () => ipcRenderer.invoke('get-config')
});
