// ==========================================================================
// wStatus - Renderer Application Logic
// ==========================================================================

// State
let isFlyoutOpen = false;
let currentMode = 'taskbar';
let isAlwaysOnTop = true;
let currentRange = 'realtime'; // 'realtime' | '1m' | '10m' | '30m' | '1h'

// Time-based history store fed by main.js monotonic recorder (starts empty, zero fake data)
const RANGE_META = {
  realtime: { key: 'raw', windowMs: 30 * 1000, bucketMs: 0, gapMs: 12 * 1000 },
  '1m': { key: 'raw', windowMs: 60 * 1000, bucketMs: 0, gapMs: 12 * 1000 },
  '10m': { key: 'm10', windowMs: 10 * 60 * 1000, bucketMs: 10 * 1000, gapMs: 15 * 1000 },
  '30m': { key: 'm30', windowMs: 30 * 60 * 1000, bucketMs: 30 * 1000, gapMs: 45 * 1000 },
  '1h': { key: 'h1', windowMs: 60 * 60 * 1000, bucketMs: 60 * 1000, gapMs: 90 * 1000 }
};

let metricsHistoryStore = {
  now: 0,
  raw: [],
  m10: [],
  m30: [],
  h1: []
};
const lastChartEndpoints = {
  cpu: null,
  ram: null,
  netDown: null,
  netUp: null
};

let tickCount = 0;

// DOM Elements - Pill Bar
const appContainer = document.getElementById('app');
const weatherDesc = document.getElementById('weather-desc');
const weatherTemp = document.getElementById('weather-temp');
const weatherIconBox = document.getElementById('weather-icon-box');

const pillCpuVal = document.getElementById('pill-cpu-val');
const pillCpuRing = document.getElementById('pill-cpu-ring');
const pillRamVal = document.getElementById('pill-ram-val');
const pillRamRing = document.getElementById('pill-ram-ring');
const pillGpuVal = document.getElementById('pill-gpu-val');
const pillGpuRing = document.getElementById('pill-gpu-ring');
const pillNetDown = document.getElementById('pill-net-down');
const pillNetUp = document.getElementById('pill-net-up');
const netPulse = document.getElementById('net-pulse');

// DOM Elements - Flyout Header & Controls
const btnClose = document.getElementById('btn-close');
const themeDots = document.querySelectorAll('.theme-dot');
const rangePills = document.querySelectorAll('.time-range-bar .range-pill');

// DOM Elements - Cards & Badges
const chartCpuVal = document.getElementById('chart-cpu-val');
const chartCpuSpec = document.getElementById('chart-cpu-spec');
const chartRamVal = document.getElementById('chart-ram-val');
const chartRamSpec = document.getElementById('chart-ram-spec');
const chartNetVal = document.getElementById('chart-net-val');

const cardWeatherVal = document.getElementById('card-weather-val');
const cardWeatherSub = document.getElementById('card-weather-sub');
const cardWeatherIconBox = document.getElementById('card-weather-icon-box');

const cardGpuName = document.getElementById('card-gpu-name');
const cardGpuPercent = document.getElementById('card-gpu-percent');
const cardGpuTempBadge = document.getElementById('gpu-temp-badge');
const barGpu = document.getElementById('bar-gpu');
const cardGpuSub = document.getElementById('card-gpu-sub');

const cardRamUsage = document.getElementById('card-ram-usage');
const barRam = document.getElementById('bar-ram');
const cardRamSub = document.getElementById('card-ram-sub');

const cardDiskVal = document.getElementById('card-disk-val');
const barDisk = document.getElementById('bar-disk');
const cardDiskSub = document.getElementById('card-disk-sub');
const cardStorage = document.getElementById('card-storage');
const cardStorageName = document.getElementById('card-storage-name');
const drivePicker = document.getElementById('drive-picker');
const drivePickerList = document.getElementById('drive-picker-list');
let availableDisks = [];
let candidateDrivesList = [];
let currentSelectedDrive = 'C:';
let latestOpenTabs = [];

window.__knownStorageMount = '';

function updateStorageCardTitle() {
  if (!cardStorageName) return;
  const mount = window.__knownStorageMount || '';
  if (mount) {
    cardStorageName.textContent = typeof window.t === 'function'
      ? window.t('storageCardName', { drive: mount })
      : `저장공간 (${mount})`;
  } else {
    cardStorageName.textContent = typeof window.t === 'function'
      ? window.t('storageCardPrefix')
      : '저장공간';
  }
}

function renderDrivePicker() {
  if (!drivePickerList || availableDisks.length === 0) return;
  drivePickerList.innerHTML = '';
  availableDisks.forEach(d => {
    const item = document.createElement('div');
    const isAct = d.mount.toLowerCase() === currentSelectedDrive.toLowerCase();
    item.className = `drive-item ${isAct ? 'active' : ''}`;
    let detailHtml;
    if (d.ok === false) {
      const hint = d.isNetwork
        ? (typeof window.t === 'function' ? window.t('diskNetworkHint') : '네트워크 (선택 시 조회)')
        : (typeof window.t === 'function' ? window.t('diskDisconnectedHint') : '연결 안 됨 (-- GB)');
      detailHtml = `<span style="opacity:0.7;">${hint}</span>`;
    } else {
      const freePct = Math.max(0, 100 - d.usePercent);
      const isEn = typeof window.getCurrentLang === 'function' && window.getCurrentLang() === 'en';
      detailHtml = `<span>${d.usedGB} / ${d.sizeGB} GB <span style="font-size:var(--fs-sm); opacity:0.8;">(${freePct}% ${isEn ? 'free' : '여유'})</span></span>`;
    }
    const removeTitle = typeof window.t === 'function' ? window.t('driveRemoveTitle') : '모니터링에서 제거';
    const removeBtnHtml = d.mount.toUpperCase() !== 'C:'
      ? `<button type="button" class="drive-remove-btn" data-remove-drive="${d.mount}" title="${removeTitle}">×</button>`
      : '';
    item.innerHTML = `
      <span><strong>${d.mount}</strong> (${d.type || 'NTFS'})</span>
      <span style="display:flex; align-items:center;">${detailHtml}${removeBtnHtml}</span>
    `;
    const rmBtn = item.querySelector('.drive-remove-btn');
    if (rmBtn) {
      rmBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        if (window.api && window.api.removeDrive) {
          window.api.removeDrive(d.mount);
        }
      });
    }
    item.addEventListener('click', (e) => {
      e.stopPropagation();
      currentSelectedDrive = d.mount;
      window.__knownStorageMount = d.mount || '';
      localStorage.setItem('wstat_drive', d.mount);
      updateStorageCardTitle();
      if (drivePicker) drivePicker.classList.remove('open');
      if (window.api && window.api.setSelectedDrive) {
        window.api.setSelectedDrive(d.mount);
      }
    });
    drivePickerList.appendChild(item);
  });

  const divider = document.createElement('div');
  divider.className = 'drive-picker-divider';
  divider.textContent = typeof window.t === 'function' ? window.t('driveAddSection') : '추가 가능한 로컬 드라이브';
  drivePickerList.appendChild(divider);

  if (candidateDrivesList.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'drive-empty-hint';
    empty.textContent = typeof window.t === 'function' ? window.t('driveNoCandidates') : '추가 가능한 로컬 드라이브 없음';
    drivePickerList.appendChild(empty);
  } else {
    const addLabel = typeof window.t === 'function' ? window.t('driveAddBtn') : '+ 추가';
    candidateDrivesList.forEach(mount => {
      const row = document.createElement('div');
      row.className = 'drive-candidate-item';
      row.innerHTML = `
        <span><strong>${mount}</strong></span>
        <button type="button" class="drive-add-btn">${addLabel}</button>
      `;
      const btn = row.querySelector('.drive-add-btn');
      if (btn) {
        btn.addEventListener('click', (e) => {
          e.stopPropagation();
          if (window.api && window.api.addDrive) {
            window.api.addDrive(mount);
          }
        });
      }
      drivePickerList.appendChild(row);
    });
  }
}

let latestDiskData = null;

function triggerDiskSwapAnim() {
  [cardDiskVal, cardDiskSub].forEach(el => {
    if (!el) return;
    el.classList.remove('disk-swap-anim');
    void el.offsetWidth;
    el.classList.add('disk-swap-anim');
  });
}

function renderDiskCardText(disk, animate = false) {
  if (!disk || !cardDiskVal || !cardDiskSub) return;
  if (disk.ok === false) {
    cardDiskVal.textContent = '-- / -- GB';
    if (barDisk) {
      barDisk.style.width = '0%';
      barDisk.style.removeProperty('background');
    }
    cardDiskSub.textContent = disk.isNetwork
      ? (typeof window.t === 'function' ? window.t('diskNetworkHint') : '네트워크 (선택 시 조회)')
      : (typeof window.t === 'function' ? window.t('diskStatusDisconnected') : '연결 상태: --');
    return;
  }
  const sizeGB = Number(disk.sizeGB);
  const usedGB = Number(disk.usedGB);
  const hasNums = Number.isFinite(sizeGB) && sizeGB > 0 && Number.isFinite(usedGB);
  const diskExactPct = hasNums
    ? Math.max(0, Math.min(100, (usedGB / sizeGB) * 100))
    : (Number.isFinite(Number(disk.usePercent)) ? Math.max(0, Math.min(100, Number(disk.usePercent))) : 0);
  const usedPct = Math.round(diskExactPct);
  const freePct = Math.max(0, 100 - usedPct);
  const freeGB = hasNums ? Math.max(0, Math.round(sizeGB - usedGB)) : 0;
  const diskColor = getDiskUsageColor(diskExactPct);
  if (barDisk) {
    barDisk.style.width = `${diskExactPct}%`;
    barDisk.style.background = diskColor;
  }
  if (currentDiskMode === 'percent') {
    cardDiskVal.textContent = typeof window.t === 'function'
      ? window.t('storageUsedPctFormat', { pct: usedPct })
      : `${usedPct}% 사용 중`;
    cardDiskSub.textContent = typeof window.t === 'function'
      ? window.t('storageFreeOfTotalFormat', { free: freeGB, total: disk.sizeGB })
      : `${freeGB} GB 여유 / ${disk.sizeGB} GB`;
  } else {
    cardDiskVal.textContent = `${disk.usedGB} GB / ${disk.sizeGB} GB`;
    cardDiskSub.textContent = typeof window.t === 'function'
      ? window.t('storageFreeFormat', { pct: freePct })
      : `${freePct}% 여유 공간`;
  }
  if (animate) triggerDiskSwapAnim();
}

if (cardStorage && drivePicker) {
  cardStorage.addEventListener('click', (e) => {
    if (e.target.closest('.drive-picker-popover')) return;
    if (e.target.closest('#drive-trigger')) {
      e.stopPropagation();
      const willOpen = !drivePicker.classList.contains('open');
      drivePicker.classList.toggle('open');
      if (willOpen && window.api && window.api.refreshDriveList) {
        window.api.refreshDriveList();
      }
      return;
    }
    if (drivePicker.classList.contains('open')) {
      drivePicker.classList.remove('open');
      return;
    }
    const nextMode = (currentDiskMode === 'percent') ? 'gb' : 'percent';
    currentDiskMode = nextMode;
    if (latestDiskData) renderDiskCardText(latestDiskData, true);
    if (window.api && window.api.setDiskDisplayMode) {
      window.api.setDiskDisplayMode(nextMode);
    }
  });

  window.addEventListener('click', (e) => {
    if (!e.target.closest('#card-storage')) {
      drivePicker.classList.remove('open');
    }
  });
}

const cardGpu = document.getElementById('card-gpu');
if (cardGpu) {
  cardGpu.addEventListener('click', () => {
    showTemperatureEnabled = !showTemperatureEnabled;
    if (chkShowTemp) chkShowTemp.checked = showTemperatureEnabled;
    if (window.api && window.api.setShowTemperature) {
      window.api.setShowTemperature(showTemperatureEnabled);
    }
  });
}

function sortAndFlashTopProcesses(col) {
  currentSortCol = col;
  currentSortDir = 'desc';
  updateSortHeaders();
  if (displayedProcesses.length > 0) {
    sortProcessArray(displayedProcesses, currentSortCol, currentSortDir);
    renderProcessListTable();
  }
  const procCard = document.querySelector('.process-card') || document.querySelector('.table-container');
  if (procCard) {
    procCard.classList.remove('proc-table-flash');
    void procCard.offsetWidth;
    procCard.classList.add('proc-table-flash');
  }
}

const cardCpu = document.getElementById('card-cpu');
if (cardCpu) {
  cardCpu.addEventListener('click', () => sortAndFlashTopProcesses('cpu'));
}

const cardMemory = document.getElementById('card-memory');
if (cardMemory) {
  cardMemory.addEventListener('click', () => sortAndFlashTopProcesses('mem'));
}

let lastWeatherClickMs = 0;
const cardWeather = document.getElementById('card-weather');
const btnWeatherRefresh = document.getElementById('btn-weather-refresh');
if (btnWeatherRefresh) {
  btnWeatherRefresh.addEventListener('click', (e) => {
    e.stopPropagation();
    const now = Date.now();
    if (now - lastWeatherClickMs < 500) return;
    lastWeatherClickMs = now;
    if (window.api && window.api.refreshWeather) {
      window.api.refreshWeather();
    }
  });
}
if (cardWeather) {
  cardWeather.addEventListener('click', async () => {
    const now = Date.now();
    if (now - lastWeatherClickMs < 250) return;
    lastWeatherClickMs = now;
    if (window.api && window.api.rotateWeatherLocation) {
      const res = await window.api.rotateWeatherLocation();
      if (res && res.weather) {
        renderWeatherUI(res.weather);
        renderSavedWeatherList(res.weatherLocations, res.activeWeatherIndex);
      }
    } else if (window.api && window.api.refreshWeather) {
      window.api.refreshWeather();
    }
  });
}

let lastPingClickMs = 0;
const cardPing = document.getElementById('card-ping');
if (cardPing) {
  cardPing.addEventListener('click', (e) => {
    if (e.target.closest('#card-net-ip')) return;
    const now = Date.now();
    if (now - lastPingClickMs < 1000) return;
    lastPingClickMs = now;
    if (window.api && window.api.refreshPing) {
      window.api.refreshPing();
    }
  });
}

const cardPingVal = document.getElementById('card-ping-val');
const cardPingDesc = document.getElementById('card-ping-desc');
const pingDot = document.getElementById('ping-dot');

const procListTbody = document.getElementById('proc-list');

// System summary footer elements
const sumProcCount = document.getElementById('sum-proc-count');
const sumThreadCount = document.getElementById('sum-thread-count');
const sumUptime = document.getElementById('sum-uptime');

// Canvases
const canvasCpu = document.getElementById('canvas-cpu');
const ctxCpu = canvasCpu.getContext('2d');
const canvasRam = document.getElementById('canvas-ram');
const ctxRam = canvasRam.getContext('2d');
const canvasNet = document.getElementById('canvas-net');
const ctxNet = canvasNet.getContext('2d');

// Helper: Format bytes to human readable string
function formatBytes(bytes) {
  if (!bytes || bytes <= 0) return '0 B/s';
  const units = ['B/s', 'KB/s', 'MB/s', 'GB/s'];
  const i = Math.floor(Math.log(bytes) / Math.log(1024));
  const val = (bytes / Math.pow(1024, i)).toFixed(i > 0 ? 1 : 0);
  return `${val} ${units[i] || 'B/s'}`;
}

// Separate compact formatter for Storage card I/O rates (<10: 1 decimal, >=10: integer, >=1000 promotes unit; <= 3 digits)
function formatDiskIoRate(bytes) {
  const n = Number(bytes);
  if (!Number.isFinite(n) || n < 0) return '--';
  if (n === 0) return '0 B/s';
  const units = ['B/s', 'KB/s', 'MB/s', 'GB/s', 'TB/s'];
  let idx = 0;
  let val = n;
  while (idx < units.length - 1 && val >= 1024) {
    val /= 1024;
    idx++;
  }
  while (idx < units.length - 1) {
    if (idx === 0) {
      if (Math.round(val) >= 1000) {
        val /= 1024;
        idx++;
        continue;
      }
      return `${Math.round(val)} ${units[idx]}`;
    }
    if (val < 10) {
      const rounded1 = Math.round(val * 10) / 10;
      if (rounded1 >= 10) {
        return `${Math.round(val)} ${units[idx]}`;
      }
      return `${rounded1.toFixed(1)} ${units[idx]}`;
    }
    const rounded0 = Math.round(val);
    if (rounded0 >= 1000) {
      val /= 1024;
      idx++;
      continue;
    }
    return `${rounded0} ${units[idx]}`;
  }
  return idx === 0
    ? `${Math.round(val)} ${units[idx]}`
    : (val < 10 ? `${val.toFixed(1)} ${units[idx]}` : `${Math.round(val)} ${units[idx]}`);
}

function measureDiskIoValWidth() {
  const container = document.getElementById('card-disk-speed-detail');
  if (!container) return;
  const valEl = document.getElementById('disk-r-val') || container;
  const cs = window.getComputedStyle(valEl);
  const probe = document.createElement('span');
  probe.style.position = 'absolute';
  probe.style.visibility = 'hidden';
  probe.style.pointerEvents = 'none';
  probe.style.whiteSpace = 'nowrap';
  probe.style.fontFamily = cs.fontFamily;
  probe.style.fontSize = cs.fontSize;
  probe.style.fontWeight = cs.fontWeight;
  probe.style.fontVariantNumeric = cs.fontVariantNumeric || 'tabular-nums';
  probe.style.letterSpacing = cs.letterSpacing;
  container.appendChild(probe);
  let maxW = 0;
  try {
    const samples = ['999 MB/s', '999 KB/s', '999 GB/s', '999 B/s', '9.8 MB/s', '0 B/s'];
    for (const s of samples) {
      probe.textContent = s;
      const w = probe.getBoundingClientRect().width;
      if (w > maxW) maxW = w;
    }
  } finally {
    probe.remove();
  }
  if (maxW > 0) {
    container.style.setProperty('--disk-io-val-w', `${Math.ceil(maxW) + 1}px`);
  }
}

// Helper: Set SVG ring progress (0 to 100) for r=8 circle
const RING_CIRCUMFERENCE = 2 * Math.PI * 8; // 50.2655
function setRingProgress(element, percent) {
  if (!element) return;
  const num = Number(percent);
  const clamped = Number.isFinite(num) ? Math.max(0, Math.min(100, num)) : 0;
  let offset;
  if (clamped <= 0) {
    offset = RING_CIRCUMFERENCE;
  } else if (clamped >= 100) {
    offset = 0;
  } else {
    const arcLen = Math.max((clamped / 100) * RING_CIRCUMFERENCE, 0.25);
    offset = Math.max(0, RING_CIRCUMFERENCE - arcLen);
  }
  element.style.strokeDashoffset = offset.toFixed(4);
}

// ==========================================================================
// Time-Based Sparkline Chart Rendering & Incremental Bucket Sync
// ==========================================================================
const CHART_RIGHT_PAD_PX = 10;

function applyHistorySnapshot(snap) {
  if (!snap || typeof snap !== 'object') return;
  metricsHistoryStore = {
    now: Number(snap.now) || 0,
    raw: Array.isArray(snap.raw) ? snap.raw.slice() : [],
    m10: Array.isArray(snap.m10) ? snap.m10.slice() : [],
    m30: Array.isArray(snap.m30) ? snap.m30.slice() : [],
    h1: Array.isArray(snap.h1) ? snap.h1.slice() : []
  };
  if (isFlyoutOpen) updateCharts();
}

function upsertRendererBucket(arr, bucketMs, maxWindowMs, sample) {
  const bStart = Math.floor(sample.t / bucketMs) * bucketMs;
  const last = arr.length > 0 ? arr[arr.length - 1] : null;
  if (last && last.bStart === bStart && !sample.breakBefore) {
    const prevCnt = Math.max(1, Number(last.count) || 1);
    const cnt = prevCnt + 1;
    last.count = cnt;
    last.cpuSum = (last.cpuSum !== undefined ? last.cpuSum : last.cpu * prevCnt) + sample.cpu;
    last.ramSum = (last.ramSum !== undefined ? last.ramSum : last.ram * prevCnt) + sample.ram;
    last.downSum = (last.downSum !== undefined ? last.downSum : last.down * prevCnt) + sample.down;
    last.upSum = (last.upSum !== undefined ? last.upSum : last.up * prevCnt) + sample.up;
    last.t = sample.t;
    last.cpu = Math.round(last.cpuSum / cnt);
    last.ram = Math.round(last.ramSum / cnt);
    last.down = Math.round(last.downSum / cnt);
    last.up = Math.round(last.upSum / cnt);
  } else {
    arr.push({
      bStart,
      t: sample.t,
      count: 1,
      cpuSum: sample.cpu,
      ramSum: sample.ram,
      downSum: sample.down,
      upSum: sample.up,
      cpu: sample.cpu,
      ram: sample.ram,
      down: sample.down,
      up: sample.up,
      breakBefore: !!sample.breakBefore
    });
  }
  const cutoff = sample.t - maxWindowMs - bucketMs;
  while (arr.length > 0 && arr[0].t < cutoff) {
    arr.shift();
  }
}

function pushHistorySample(sample) {
  if (!sample || typeof sample.t !== 'number') return;
  const lastRaw = metricsHistoryStore.raw.length > 0
    ? metricsHistoryStore.raw[metricsHistoryStore.raw.length - 1]
    : null;
  if (lastRaw && sample.t <= lastRaw.t) return;

  metricsHistoryStore.now = sample.t;
  metricsHistoryStore.raw.push(sample);
  const rawCutoff = sample.t - 72000;
  while (metricsHistoryStore.raw.length > 0 && metricsHistoryStore.raw[0].t < rawCutoff) {
    metricsHistoryStore.raw.shift();
  }
  upsertRendererBucket(metricsHistoryStore.m10, 10000, 600000, sample);
  upsertRendererBucket(metricsHistoryStore.m30, 30000, 1800000, sample);
  upsertRendererBucket(metricsHistoryStore.h1, 60000, 3600000, sample);
}

function buildTimeSegments(points, now, windowMs, gapMs) {
  if (!Array.isArray(points) || points.length === 0 || now <= 0 || windowMs <= 0) return [];
  const tStart = now - windowMs;
  const segments = [];
  let curSeg = null;

  for (let i = 0; i < points.length; i++) {
    const pt = points[i];
    const prev = i > 0 ? points[i - 1] : null;
    const isGap = !prev || !!pt.breakBefore || (pt.t - prev.t) > gapMs;
    if (isGap) {
      if (curSeg && curSeg.length > 0) segments.push(curSeg);
      curSeg = [pt];
    } else {
      curSeg.push(pt);
    }
  }
  if (curSeg && curSeg.length > 0) segments.push(curSeg);

  const visibleSegs = [];
  for (const seg of segments) {
    const out = [];
    for (let i = 0; i < seg.length; i++) {
      const p = seg[i];
      if (p.t < tStart) continue;
      if (out.length === 0 && i > 0 && seg[i - 1].t < tStart) {
        const a = seg[i - 1];
        const frac = (tStart - a.t) / Math.max(1, p.t - a.t);
        out.push({
          t: tStart,
          cpu: a.cpu + (p.cpu - a.cpu) * frac,
          ram: a.ram + (p.ram - a.ram) * frac,
          down: a.down + (p.down - a.down) * frac,
          up: a.up + (p.up - a.up) * frac
        });
      }
      out.push(p);
    }
    if (out.length > 0) visibleSegs.push(out);
  }
  return visibleSegs;
}

function drawTimeSeries(ctx, width, height, { segs, now, windowMs, valueKey, maxVal, strokeColor, fillColor, lineWidth = 2, lineDash = [], drawFill = true }) {
  const plotW = Math.max(10, width - CHART_RIGHT_PAD_PX);
  const padTop = height >= 24 ? 4 : 3; // keeps the enlarged heartbeat dot off the value text above
  const padBot = 2;
  const usableH = Math.max(4, height - padTop - padBot);
  const baseY = height - padBot;
  const tStart = now - windowMs;
  const effectiveMax = Math.max(maxVal, 1);

  const toX = (t) => Math.max(0, Math.min(plotW, ((t - tStart) / windowMs) * plotW));
  const toY = (v) => padTop + (1 - Math.max(0, Math.min(1, (Number(v) || 0) / effectiveMax))) * usableH;

  let endpoint = null;

  for (const seg of segs) {
    const pts = seg.map(p => ({ x: toX(p.t), y: toY(p[valueKey]) }));
    endpoint = pts[pts.length - 1];

    ctx.save();
    ctx.lineWidth = lineWidth;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.setLineDash(lineDash);
    ctx.strokeStyle = strokeColor;

    if (pts.length === 1) {
      ctx.setLineDash([]);
      ctx.beginPath();
      ctx.arc(pts[0].x, pts[0].y, Math.max(1.5, lineWidth * 0.8), 0, Math.PI * 2);
      ctx.fillStyle = strokeColor;
      ctx.fill();
      ctx.restore();
      continue;
    }

    ctx.beginPath();
    ctx.moveTo(pts[0].x, pts[0].y);
    for (let i = 0; i < pts.length - 1; i++) {
      const xc = (pts[i].x + pts[i + 1].x) / 2;
      const yc = (pts[i].y + pts[i + 1].y) / 2;
      ctx.quadraticCurveTo(pts[i].x, pts[i].y, xc, yc);
    }
    ctx.lineTo(pts[pts.length - 1].x, pts[pts.length - 1].y);
    ctx.stroke();

    if (drawFill && fillColor) {
      ctx.setLineDash([]);
      ctx.lineTo(pts[pts.length - 1].x, baseY);
      ctx.lineTo(pts[0].x, baseY);
      ctx.closePath();
      const gradient = ctx.createLinearGradient(0, 0, 0, height);
      gradient.addColorStop(0, fillColor);
      gradient.addColorStop(1, 'rgba(0, 0, 0, 0)');
      ctx.fillStyle = gradient;
      ctx.fill();
    }
    ctx.restore();
  }

  return endpoint;
}

function hexToRgba(hex, alpha) {
  if (!hex || typeof hex !== 'string') return `rgba(2, 132, 199, ${alpha})`;
  let h = hex.trim();
  if (h.startsWith('rgb')) return h;
  if (!h.startsWith('#')) return `rgba(2, 132, 199, ${alpha})`;
  let c = h.substring(1);
  if (c.length === 3) c = c.split('').map(x => x + x).join('');
  if (c.length !== 6) return `rgba(2, 132, 199, ${alpha})`;
  const num = parseInt(c, 16);
  return `rgba(${(num >> 16) & 255}, ${(num >> 8) & 255}, ${num & 255}, ${alpha})`;
}

function prepareChartCanvas(canvas, ctx) {
  const cssW = Math.max(10, Math.round(canvas.clientWidth || 460));
  const cssH = Math.max(10, Math.round(canvas.clientHeight || 26));
  const dpr = Math.max(1, window.devicePixelRatio || 1);
  const bw = Math.max(1, Math.round(cssW * dpr));
  const bh = Math.max(1, Math.round(cssH * dpr));
  if (canvas.width !== bw) canvas.width = bw;
  if (canvas.height !== bh) canvas.height = bh;
  ctx.setTransform(bw / cssW, 0, 0, bh / cssH, 0, 0);
  ctx.clearRect(0, 0, cssW, cssH);
  return { cssW, cssH };
}

function updateCharts() {
  if (!isFlyoutOpen) return;

  const meta = RANGE_META[currentRange] || RANGE_META.realtime;
  const pts = metricsHistoryStore[meta.key] || [];
  const now = metricsHistoryStore.now || (pts.length > 0 ? pts[pts.length - 1].t : 0);
  const segs = buildTimeSegments(pts, now, meta.windowMs, meta.gapMs);

  const isLight = document.body.classList.contains('bg-light');
  const compStyle = getComputedStyle(document.body);

  const cpuColor = compStyle.getPropertyValue('--gauge-cpu').trim() || (isLight ? '#0284c7' : '#00f2fe');
  const ramColor = compStyle.getPropertyValue('--gauge-ram').trim() || (isLight ? '#db2777' : '#f857a6');
  const netColor = compStyle.getPropertyValue('--gauge-net').trim() || (isLight ? '#059669' : '#34d399');
  const netDownColor = compStyle.getPropertyValue('--net-down').trim() || netColor;
  const netUpColor = compStyle.getPropertyValue('--net-up').trim() || netDownColor;

  const cpuFill = hexToRgba(cpuColor, isLight ? 0.22 : 0.25);
  const ramFill = hexToRgba(ramColor, isLight ? 0.22 : 0.25);
  const netFill = hexToRgba(netDownColor, isLight ? 0.2 : 0.22);

  // 1. CPU Chart
  const cpuDim = prepareChartCanvas(canvasCpu, ctxCpu);
  hbChannels.cpu.cssW = cpuDim.cssW;
  hbChannels.cpu.cssH = cpuDim.cssH;
  lastChartEndpoints.cpu = drawTimeSeries(ctxCpu, cpuDim.cssW, cpuDim.cssH, {
    segs, now, windowMs: meta.windowMs, valueKey: 'cpu', maxVal: 100,
    strokeColor: cpuColor, fillColor: cpuFill, lineWidth: 2, drawFill: true
  });

  // 2. RAM Chart
  const ramDim = prepareChartCanvas(canvasRam, ctxRam);
  hbChannels.ram.cssW = ramDim.cssW;
  hbChannels.ram.cssH = ramDim.cssH;
  lastChartEndpoints.ram = drawTimeSeries(ctxRam, ramDim.cssW, ramDim.cssH, {
    segs, now, windowMs: meta.windowMs, valueKey: 'ram', maxVal: 100,
    strokeColor: ramColor, fillColor: ramFill, lineWidth: 2, drawFill: true
  });

  // 3. Network Chart (Shared vertical scale; Download solid first, Upload dashed drawn on top)
  const netDim = prepareChartCanvas(canvasNet, ctxNet);
  hbChannels.net.cssW = netDim.cssW;
  hbChannels.net.cssH = netDim.cssH;
  let maxNet = 1024 * 100;
  for (const seg of segs) {
    for (const p of seg) {
      if (p.down > maxNet) maxNet = p.down;
      if (p.up > maxNet) maxNet = p.up;
    }
  }
  lastChartEndpoints.netDown = drawTimeSeries(ctxNet, netDim.cssW, netDim.cssH, {
    segs, now, windowMs: meta.windowMs, valueKey: 'down', maxVal: maxNet,
    strokeColor: netDownColor, fillColor: netFill, lineWidth: 2, drawFill: true
  });
  lastChartEndpoints.netUp = drawTimeSeries(ctxNet, netDim.cssW, netDim.cssH, {
    segs, now, windowMs: meta.windowMs, valueKey: 'up', maxVal: maxNet,
    strokeColor: netUpColor, fillColor: null, lineWidth: 1.35, lineDash: [3, 3], drawFill: false
  });

  if (typeof updateHeartbeatDotPositions === 'function') {
    updateHeartbeatDotPositions();
  }
}

// ==========================================================================
// KongDak Endpoint Lub-Dub Heartbeat Controller (F4 / F5)
// ==========================================================================
const HB_BASE_BPM = 55;
const HB_BASE_PERIOD_MS = 60000 / HB_BASE_BPM;
const HB_DOT_FRAMES = [
  { transform: 'translate(-50%, -50%) scale(1)', offset: 0.00, easing: 'ease-out' },
  { transform: 'translate(-50%, -50%) scale(1.8333)', offset: 0.06, easing: 'ease-in' },
  { transform: 'translate(-50%, -50%) scale(1)', offset: 0.12 },
  { transform: 'translate(-50%, -50%) scale(1)', offset: 0.20, easing: 'ease-out' },
  { transform: 'translate(-50%, -50%) scale(1.4583)', offset: 0.27, easing: 'ease-in' },
  { transform: 'translate(-50%, -50%) scale(1)', offset: 0.34 },
  { transform: 'translate(-50%, -50%) scale(1)', offset: 1.00 }
];

const mqlReducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
let isScreenLockedForHb = false;

const hbChannels = {
  cpu: {
    anchor: document.getElementById('hb-anchor-cpu'),
    dot: document.getElementById('hb-dot-cpu'),
    canvas: canvasCpu,
    cssW: 460,
    cssH: 26,
    hasData: false,
    busy: 0,
    bpm: HB_BASE_BPM,
    rate: 1,
    dotAnim: null
  },
  ram: {
    anchor: document.getElementById('hb-anchor-ram'),
    dot: document.getElementById('hb-dot-ram'),
    canvas: canvasRam,
    cssW: 460,
    cssH: 26,
    hasData: false,
    busy: 0,
    bpm: HB_BASE_BPM,
    rate: 1,
    dotAnim: null
  },
  net: {
    anchor: document.getElementById('hb-anchor-net'),
    dot: document.getElementById('hb-dot-net'),
    canvas: canvasNet,
    cssW: 460,
    cssH: 26,
    hasData: false,
    busy: 0,
    bpm: HB_BASE_BPM,
    rate: 1,
    dotAnim: null
  }
};

function calcHeartbeatBpm(busy) {
  const b = Math.max(0, Math.min(100, Number(busy) || 0));
  return HB_BASE_BPM + b * 0.95;
}

function calcNetworkBusy(downBps, upBps) {
  const kbps = Math.max(0, ((Number(downBps) || 0) + (Number(upBps) || 0)) / 1024);
  return Math.min(100, (Math.log10(kbps + 1) / 5) * 100);
}

function canHeartbeatAnimate(ch) {
  return !!(ch && ch.hasData && isFlyoutOpen && !document.hidden && !isScreenLockedForHb && !mqlReducedMotion.matches);
}

function ensureChannelAnimations(ch) {
  if (!ch.dotAnim && ch.dot && typeof ch.dot.animate === 'function') {
    ch.dotAnim = ch.dot.animate(HB_DOT_FRAMES, { duration: HB_BASE_PERIOD_MS, iterations: Infinity });
    ch.dotAnim.pause();
  }
}

function setAnimRateSmooth(anim, rate) {
  if (!anim) return;
  if (Math.abs((anim.playbackRate || 1) - rate) <= 0.002) return;
  if (typeof anim.updatePlaybackRate === 'function') {
    anim.updatePlaybackRate(rate);
  } else {
    anim.playbackRate = rate;
  }
}

function syncChannelHeartbeat(ch) {
  const active = canHeartbeatAnimate(ch);
  ensureChannelAnimations(ch);
  if (active) {
    setAnimRateSmooth(ch.dotAnim, ch.rate);
    if (ch.dotAnim && ch.dotAnim.playState !== 'running') ch.dotAnim.play();
  } else {
    if (ch.dotAnim && ch.dotAnim.playState !== 'paused') ch.dotAnim.pause();
    if ((!ch.hasData || mqlReducedMotion.matches) && ch.dotAnim) {
      try { ch.dotAnim.currentTime = 0; } catch (_) {}
    }
  }
}

function syncAllHeartbeatPlayback() {
  syncChannelHeartbeat(hbChannels.cpu);
  syncChannelHeartbeat(hbChannels.ram);
  syncChannelHeartbeat(hbChannels.net);
  updateHeartbeatDotPositions();
}

function updateHeartbeatDotPositions() {
  const map = [
    ['cpu', lastChartEndpoints.cpu],
    ['ram', lastChartEndpoints.ram],
    ['net', lastChartEndpoints.netDown]
  ];
  for (const [key, pt] of map) {
    const ch = hbChannels[key];
    if (!ch || !ch.dot || !ch.canvas) continue;
    if (pt && ch.hasData && isFlyoutOpen) {
      if (ch.anchor) {
        ch.anchor.style.transform = `translate(${pt.x.toFixed(3)}px, ${pt.y.toFixed(3)}px)`;
      } else {
        const w = Math.max(1, ch.cssW || ch.canvas.clientWidth || 460);
        const h = Math.max(1, ch.cssH || ch.canvas.clientHeight || 26);
        const pctX = (pt.x / w) * 100;
        const pctY = (pt.y / h) * 100;
        ch.dot.style.left = `${pctX.toFixed(4)}%`;
        ch.dot.style.top = `${pctY.toFixed(4)}%`;
      }
      ch.dot.style.opacity = '1';
    } else {
      ch.dot.style.opacity = '0';
    }
  }
}

function updateHeartbeatMetrics(cpuBusy, ramBusy, downBps, upBps) {
  const entries = [
    ['cpu', Number.isFinite(cpuBusy) ? cpuBusy : null],
    ['ram', Number.isFinite(ramBusy) ? ramBusy : null],
    ['net', (Number.isFinite(downBps) && Number.isFinite(upBps)) ? calcNetworkBusy(downBps, upBps) : null]
  ];
  for (const [key, busyVal] of entries) {
    const ch = hbChannels[key];
    if (!ch) continue;
    if (busyVal === null) {
      ch.hasData = false;
    } else {
      ch.hasData = true;
      ch.busy = Math.max(0, Math.min(100, busyVal));
      ch.bpm = calcHeartbeatBpm(ch.busy);
      ch.rate = ch.bpm / HB_BASE_BPM;
    }
    syncChannelHeartbeat(ch);
  }
}

if (typeof mqlReducedMotion.addEventListener === 'function') {
  mqlReducedMotion.addEventListener('change', syncAllHeartbeatPlayback);
}
document.addEventListener('visibilitychange', syncAllHeartbeatPlayback);
if (window.api && window.api.onScreenLockChanged) {
  window.api.onScreenLockChanged((locked) => {
    isScreenLockedForHb = !!locked;
    syncAllHeartbeatPlayback();
  });
}

window.__getHeartbeatState = () => {
  const res = {
    isFlyoutOpen,
    hidden: document.hidden,
    isScreenLockedForHb,
    reducedMotion: mqlReducedMotion.matches,
    channels: {}
  };
  for (const key of ['cpu', 'ram', 'net']) {
    const ch = hbChannels[key];
    res.channels[key] = {
      hasData: ch.hasData,
      busy: Number(ch.busy.toFixed(2)),
      bpm: Number(ch.bpm.toFixed(2)),
      rate: Number(ch.rate.toFixed(4)),
      dotPlayState: ch.dotAnim ? ch.dotAnim.playState : 'none',
      dotTime: ch.dotAnim && ch.dotAnim.currentTime !== null ? Number(ch.dotAnim.currentTime.toFixed(1)) : null,
      dotTransform: ch.dot ? getComputedStyle(ch.dot).transform : null,
      dotOpacity: ch.dot ? getComputedStyle(ch.dot).opacity : null
    };
  }
  return res;
};

// Time Range Switching Handler
rangePills.forEach(pill => {
  pill.addEventListener('click', () => {
    rangePills.forEach(p => p.classList.remove('active'));
    pill.classList.add('active');
    currentRange = pill.getAttribute('data-range') || 'realtime';
    updateCharts();
  });
});

// ==========================================================================
// Process Table: Sorting & Non-Jumping Live Updates
// ==========================================================================
let currentSortCol = 'cpu';
let currentSortDir = 'desc'; // 'desc' | 'asc'
let displayedProcesses = [];
let isTableInitialized = false;

function sortProcessArray(arr, col, dir) {
  return arr.sort((a, b) => {
    let diff = 0;
    if (col === 'name') {
      diff = a.name.localeCompare(b.name);
    } else if (col === 'pid') {
      diff = a.pid - b.pid;
    } else if (col === 'cpu') {
      diff = a.cpu - b.cpu;
    } else if (col === 'mem') {
      diff = a.mem - b.mem;
    }
    return dir === 'desc' ? -diff : diff;
  });
}

function updateSortHeaders() {
  document.querySelectorAll('.th-sortable').forEach(th => {
    const col = th.getAttribute('data-sort');
    const indicator = th.querySelector('.sort-indicator');
    if (col === currentSortCol) {
      th.classList.add('active-sort');
      if (indicator) indicator.textContent = currentSortDir === 'desc' ? '▼' : '▲';
    } else {
      th.classList.remove('active-sort');
      if (indicator) indicator.textContent = '';
    }
  });
}

// Header click-to-sort setup
document.querySelectorAll('.th-sortable').forEach(th => {
  th.addEventListener('click', () => {
    const col = th.getAttribute('data-sort');
    if (col === currentSortCol) {
      currentSortDir = currentSortDir === 'desc' ? 'asc' : 'desc';
    } else {
      currentSortCol = col;
      currentSortDir = 'desc';
    }
    updateSortHeaders();
    if (displayedProcesses.length > 0) {
      sortProcessArray(displayedProcesses, currentSortCol, currentSortDir);
      renderProcessListTable();
    }
  });
});

// Rich Process Tooltip Popover & System Process Protection Helpers
const procTooltipPopover = document.getElementById('proc-tooltip-popover');
let currentHoveredPid = null;

function escapeHtml(str) {
  if (!str) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

const ROLE_FULL_EN = {
  '확장 프로그램 (Extension)': 'Browser Extension',
  '브라우저 내부 UI': 'Browser Internal UI',
  '웹 페이지 탭 (Web Tab)': 'Web Page Tab',
  'GPU 그래픽 가속': 'GPU Graphics Acceleration',
  '네트워크 서비스': 'Network Service',
  '스토리지 캐시': 'Storage Cache',
  '오디오 엔진': 'Audio Engine',
  '유틸리티 보조 프로세스': 'Utility Sub-Process',
  '오류 보고 핸들러': 'Crashpad Handler',
  '메인 브라우저 창 (Main Window)': 'Main Browser Window',
  '에디터 작업창 (Editor UI)': 'Editor Renderer UI',
  '확장 플러그인 호스트': 'Extension Host',
  '파일 감시 서비스': 'File Watcher Service',
  '통합 터미널 호스트': 'Integrated Terminal Host',
  '메인 개발 에디터': 'Main Code Editor',
  '클로드 대화창 (UI)': 'Claude Chat UI',
  'Claude 메인 앱': 'Claude Main App',
  '윈도우 탐색기 / 작업표시줄 (Shell)': 'Windows Explorer / Taskbar (Shell)',
  'Microsoft Defender 백신': 'Microsoft Defender Antivirus',
  'Windows 검색 인덱서': 'Windows Search Indexer',
  '윈도우 시작 메뉴 호스트': 'Windows Start Menu Host',
  '작업 관리자': 'Task Manager',
  '응용 프로그램': 'Application'
};

const PROTECT_REASON_EN = {
  '윈도우 OS 커널 및 시스템 하드웨어 인터럽트 관리 프로세스입니다. 강제 종료 시 즉시 블루스크린이 발생하므로 종료할 수 없습니다.':
    'Windows OS kernel and system hardware interrupt manager. Terminating this causes an immediate BSOD.',
  '윈도우 탐색기 및 작업표시줄 핵심 셸(Shell)입니다. 강제 종료 시 바탕화면과 작업표시줄이 사라지고 컴퓨터가 먹통이 되므로 안전을 위해 강제 종료가 차단되었습니다.':
    'Core Windows Explorer & Taskbar Shell. Termination is blocked to prevent losing the desktop and taskbar.',
  '바탕 화면 창 관리자(Desktop Window Manager)입니다. 모든 그래픽 합성 및 화면 렌더링을 총괄하므로 종료 시 화면 블랙아웃이 발생하여 보호됩니다.':
    'Desktop Window Manager (DWM). Manages all desktop compositing and rendering; protected against screen blackout.',
  '클라이언트-서버 런타임 하위 시스템(CSRSS)입니다. 윈도우 필수 서브시스템으로 종료 시 즉시 블루스크린(BSOD)이 발생합니다.':
    'Client/Server Runtime Subsystem (CSRSS). Essential Windows subsystem; terminating causes an immediate BSOD.',
  '윈도우 세션 관리자(SMSS) 시스템 프로세스입니다. 종료 시 즉각적인 시스템 정지(BSOD)가 발생합니다.':
    'Windows Session Manager Subsystem (SMSS). Terminating causes an immediate system crash (BSOD).',
  '윈도우 서비스 제어 관리자(Services)입니다. 백그라운드 필수 시스템 서비스 전체를 총괄하므로 종료할 수 없습니다.':
    'Windows Service Control Manager (SCM). Manages all essential background system services and cannot be terminated.',
  '로컬 보안 인증 하위 시스템(LSASS)입니다. 종료 시 윈도우 보안 정책에 의해 강제 자동 재부팅이 실행됩니다.':
    'Local Security Authority Subsystem Service (LSASS). Terminating triggers a forced system reboot.',
  '윈도우 시작 초기화 프로세스(WinInit)입니다. 윈도우 핵심 서비스의 상위 프로세스로 강제 종료가 차단되었습니다.':
    'Windows Start-Up Application (WinInit). Parent process of core Windows services; termination is blocked.',
  '윈도우 사용자 로그온 프로세스(WinLogon)입니다. 종료 시 사용자 세션이 강제 종료되거나 블루스크린이 발생합니다.':
    'Windows Logon Application (WinLogon). Terminating ends the user session or causes a BSOD.',
  '윈도우 서비스 호스트(svchost)입니다. RPC, DCOM, 오디오, 네트워크 등 OS 필수 서비스가 상주하여 보호됩니다.':
    'Windows Service Host (svchost). Hosts critical OS services such as RPC, DCOM, Audio, and Networking.',
  '셸 인프라 호스트(Shell Infrastructure Host)입니다. 작업표시줄 UI와 시작 메뉴 작동에 필수적입니다.':
    'Shell Infrastructure Host. Essential for taskbar UI and Start menu operation.',
  '윈도우 작업 호스트(Task Host)입니다. OS 주요 이벤트와 백그라운드 태스크를 총괄합니다.':
    'Windows Task Host. Manages core OS events and background tasks.',
  '유저 모드 폰트 드라이버 호스트입니다. 종료 시 글꼴 렌더링 락이 걸립니다.':
    'User-Mode Font Driver Host. Terminating locks system font rendering.',
  '현재 구동 중인 콩닥 (KongDak) 모니터링 본체입니다. 종료를 원하시면 트레이 아이콘 우클릭 후 [종료]를 선택하세요.':
    'Active KongDak monitoring process. To exit, right-click the tray icon and choose Exit.',
  '시스템 필수 프로세스는 안전을 위해 강제 종료할 수 없습니다.':
    'Critical OS process. Termination is blocked for system safety.'
};

function translateRole(role, isEn) {
  if (!role || !isEn) return role || '';
  return ROLE_FULL_EN[role] || role;
}

function translateProtectReason(reason, isEn) {
  if (!reason || !isEn) return reason || '';
  return PROTECT_REASON_EN[reason] || reason;
}

function buildProcTooltipHtml(proc) {
  if (!proc) return '';
  const isEn = typeof window.getCurrentLang === 'function' && window.getCurrentLang() === 'en';

  // Role tag
  let roleTagHtml = '';
  if (proc.role) {
    roleTagHtml = `<span class="ptip-role-tag">${escapeHtml(translateRole(proc.role, isEn))}</span>`;
  }

  // Safety / Protection Banner
  let bannerHtml = '';
  if (proc.isProtected) {
    const bannerTitle = isEn ? 'Protected System Core' : '보호된 시스템 핵심 프로세스';
    const rawReason = proc.protectReason || (isEn ? 'Critical OS process. Termination blocked.' : '윈도우 구동에 필수적인 프로세스로 안전을 위해 강제 종료가 차단되었습니다.');
    const reasonText = translateProtectReason(rawReason, isEn);
    bannerHtml = `
      <div class="ptip-banner ptip-banner-protected">
        <span class="ptip-banner-icon">🛡️</span>
        <div class="ptip-banner-text">
          <strong>${bannerTitle}</strong>
          ${escapeHtml(reasonText)}
        </div>
      </div>
    `;
  } else if (proc.isSub) {
    const subTitle = isEn ? 'Sub-Process (Tab / Service)' : '서브 프로세스 (단독 탭 / 서비스)';
    const subDesc = isEn ? 'Terminating this closes only this web tab or worker service; the main application remains open.' : '종료 시 해당 서브 탭/서비스만 닫히며 전체 앱은 정상 유지됩니다.';
    bannerHtml = `
      <div class="ptip-banner ptip-banner-sub">
        <span class="ptip-banner-icon">💡</span>
        <div class="ptip-banner-text">
          <strong>${subTitle}</strong>
          ${subDesc}
        </div>
      </div>
    `;
  } else {
    const mainTitle = isEn ? 'Main Application' : '메인 애플리케이션';
    const mainDesc = isEn ? 'Terminating this closes all associated windows and background services.' : '메인 프로세스입니다. 종료 시 프로그램 창과 연결된 모든 서비스가 닫힙니다.';
    bannerHtml = `
      <div class="ptip-banner ptip-banner-main">
        <span class="ptip-banner-icon">⚠️</span>
        <div class="ptip-banner-text">
          <strong>${mainTitle}</strong>
          ${mainDesc}
        </div>
      </div>
    `;
  }

  // Open Browser Tabs
  let tabsSectionHtml = '';
  const isBrowserProc = proc.name && (proc.name.toLowerCase().includes('chrome') || proc.name.toLowerCase().includes('edge') || proc.name.toLowerCase().includes('whale') || proc.name.toLowerCase().includes('brave'));
  const resolvedOpenTabs = (proc.openTabs && proc.openTabs.length > 0) ? proc.openTabs : latestOpenTabs;
  if (isBrowserProc && resolvedOpenTabs && resolvedOpenTabs.length > 0) {
    const sectionTitle = isEn ? `📑 Detected Browser Tabs (${resolvedOpenTabs.length}):` : `📑 감지된 브라우저 탭 (${resolvedOpenTabs.length}개):`;
    const maxTabsToShow = 6;
    const tabItems = resolvedOpenTabs.slice(0, maxTabsToShow).map((tabTitle, idx) => {
      const displayTab = translateTabTitle(tabTitle);
      let icon = '📄';
      const lowTitle = (displayTab || '').toLowerCase();
      if (lowTitle.includes('youtube')) icon = '📺';
      else if (lowTitle.includes('google')) icon = '🔍';
      else if (lowTitle.includes('naver')) icon = '🟢';
      else if (lowTitle.includes('github')) icon = '🐙';

      return `
        <div class="ptip-tab-item">
          <span class="ptip-tab-num">${idx + 1}.</span>
          <span style="font-size:var(--fs-sm); margin-right:3px;">${icon}</span>
          <span class="ptip-tab-text" title="${escapeHtml(displayTab)}">${escapeHtml(displayTab)}</span>
        </div>
      `;
    }).join('');

    const extraCount = resolvedOpenTabs.length - maxTabsToShow;
    const extraNote = extraCount > 0
      ? `<div style="font-size:var(--fs-sm); color:#64748b; margin-top:2px;">${isEn ? `+ ${extraCount} more ${extraCount === 1 ? 'tab' : 'tabs'} running` : `+ ${extraCount}개 탭 추가 실행 중`}</div>`
      : '';

    tabsSectionHtml = `
      <div class="ptip-tabs-section">
        <div class="ptip-tabs-title">${sectionTitle}</div>
        ${tabItems}
        ${extraNote}
      </div>
    `;
  } else if (proc.tabTitle) {
    const sectionTitle = isEn ? '📑 Active Tab Title:' : '📑 활성 탭 제목:';
    const displayTab = translateTabTitle(proc.tabTitle);
    tabsSectionHtml = `
      <div class="ptip-tabs-section">
        <div class="ptip-tabs-title">${sectionTitle}</div>
        <div class="ptip-tab-item">
          <span style="font-size:var(--fs-sm); margin-right:3px;">📄</span>
          <span class="ptip-tab-text" title="${escapeHtml(displayTab)}">${escapeHtml(displayTab)}</span>
        </div>
      </div>
    `;
  }

  // Stats & Path
  const statsLabel = isEn ? 'Usage:' : '점유율:';
  const pathLabel = isEn ? 'Path:' : '실행 경로:';
  const pathVal = proc.path ? escapeHtml(proc.path) : (isEn ? 'System Default' : '시스템 기본');

  return `
    <div class="ptip-header">
      <span class="ptip-name">[${escapeHtml(proc.name)}]</span>
      <span class="ptip-pid">PID: ${proc.pid}</span>
      ${roleTagHtml}
    </div>
    ${bannerHtml}
    ${tabsSectionHtml}
    <div class="ptip-stats">
      <span>${statsLabel} CPU <strong>${proc.cpu}%</strong> · RAM <strong>${proc.mem} MB</strong></span>
    </div>
    <div class="ptip-path">${pathLabel} ${pathVal}</div>
  `;
}

function showProcTooltip(proc, targetRow) {
  if (!procTooltipPopover || !proc || !targetRow) return;
  currentHoveredPid = proc.pid;
  procTooltipPopover.innerHTML = buildProcTooltipHtml(proc);
  procTooltipPopover.style.display = 'block';

  // Position calculation relative to viewport
  const rowRect = targetRow.getBoundingClientRect();
  const popoverHeight = procTooltipPopover.offsetHeight || 150;

  // Horizontal position: center within 480px flyout drawer
  procTooltipPopover.style.left = '20px';
  procTooltipPopover.style.width = '440px';

  // Position above the hovered row, clamped to stay fully inside viewport
  let topPos = rowRect.top - popoverHeight - 8;
  if (topPos < 10) {
    // If overflowing above, place below row if room permits
    if (rowRect.bottom + popoverHeight + 8 < window.innerHeight) {
      topPos = rowRect.bottom + 8;
    } else {
      topPos = Math.max(10, rowRect.top - popoverHeight - 8);
    }
  }

  procTooltipPopover.style.top = `${topPos}px`;
  procTooltipPopover.style.opacity = '1';
}

function updateProcTooltipIfHovered(proc) {
  if (!procTooltipPopover || currentHoveredPid !== proc.pid) return;
  procTooltipPopover.innerHTML = buildProcTooltipHtml(proc);
}

function hideProcTooltip() {
  currentHoveredPid = null;
  if (!procTooltipPopover) return;
  procTooltipPopover.style.opacity = '0';
  setTimeout(() => {
    if (currentHoveredPid === null) {
      procTooltipPopover.style.display = 'none';
    }
  }, 120);
}

const ROLE_SHORT_EN = {
  '확장': 'Ext',
  '내부UI': 'UI',
  '탭': 'Tab',
  'GPU': 'GPU',
  '네트워크': 'Network',
  '스토리지': 'Storage',
  '오디오': 'Audio',
  '보조': 'Helper',
  '오류': 'Crash',
  '메인': 'Main',
  '화면': 'UI',
  '플러그인': 'Plugin',
  '감시': 'Watch',
  '터미널': 'Term',
  '대화창': 'Chat',
  '탐색기': 'Explorer',
  '보안': 'Security',
  '검색': 'Search',
  '시작': 'Start',
  '관리': 'TaskMgr'
};

function translateRoleShort(roleShort) {
  if (!roleShort) return '';
  const lang = typeof window.getCurrentLang === 'function' ? window.getCurrentLang() : 'ko';
  if (lang !== 'en') return roleShort;
  return ROLE_SHORT_EN[roleShort] || roleShort;
}

const SERVICE_NAME_EN = {
  '넷플릭스': 'Netflix',
  '유튜브': 'YouTube',
  '네이버': 'Naver',
  '구글': 'Google',
  '카카오톡': 'KakaoTalk',
  '쿠팡': 'Coupang',
  '티빙': 'TVING',
  '웨이브': 'Wavve',
  '디즈니+': 'Disney+'
};

function translateTabTitle(title) {
  if (!title) return '';
  const lang = typeof window.getCurrentLang === 'function' ? window.getCurrentLang() : 'ko';
  if (lang !== 'en') return title;
  let result = typeof window.translateBrowserTabStatus === 'function'
    ? window.translateBrowserTabStatus(title)
    : title;
  for (const [koName, enName] of Object.entries(SERVICE_NAME_EN)) {
    if (result === koName) return enName;
    if (result.startsWith(koName + ' ') || result.startsWith(koName + ' -') || result.startsWith(koName + ':')) {
      return enName + result.slice(koName.length);
    }
  }
  return result;
}

// Render the 10 rows with in-place stability & protection badges
function renderProcessListTable() {
  procListTbody.innerHTML = '';
  const top10 = displayedProcesses.slice(0, 10);

  top10.forEach(proc => {
    const tr = document.createElement('tr');
    tr.id = `proc-row-${proc.pid}`;
    tr.setAttribute('data-pid', proc.pid);

    let badgeHtml = '';
    if (proc.roleShort) {
      const badgeClass = proc.roleShort === '탭' ? 'badge-tab' : (proc.roleShort === 'GPU' ? 'badge-gpu' : '');
      const roleDisplay = translateRoleShort(proc.roleShort);
      badgeHtml = `<span class="proc-role-badge ${badgeClass}">${escapeHtml(roleDisplay)}</span>`;
    }

    let tabPreviewHtml = '';
    if (proc.tabTitle) {
      const tabDisplay = translateTabTitle(proc.tabTitle);
      tabPreviewHtml = `<span class="proc-tab-preview">${escapeHtml(tabDisplay)}</span>`;
    }

    const isProtected = !!proc.isProtected;
    const killText = typeof window.t === 'function' ? window.t('killBtn') : '종료';
    const protectedText = typeof window.t === 'function' ? window.t('protectedBtn') : '보호됨';

    let actionBtnHtml = '';
    if (isProtected) {
      actionBtnHtml = `<button class="kill-btn btn-protected" data-pid="${proc.pid}" disabled>🔒 ${protectedText}</button>`;
    } else {
      actionBtnHtml = `<button class="kill-btn" data-pid="${proc.pid}">${killText}</button>`;
    }

    tr.innerHTML = `
      <td class="proc-name">
        <span style="overflow:hidden; text-overflow:ellipsis; white-space:nowrap;">${escapeHtml(proc.name)}</span>${badgeHtml}${tabPreviewHtml}
      </td>
      <td class="proc-pid-cell">${proc.pid}</td>
      <td class="proc-cpu">${proc.cpu}%</td>
      <td class="proc-mem">${proc.mem} MB</td>
      <td style="text-align: right; padding-right: 6px;">
        ${actionBtnHtml}
      </td>
    `;

    // Row hover for flicker-free custom rich tooltip (on-demand browser tab scan only for browser rows)
    tr.addEventListener('mouseenter', () => {
      const lowName = (proc.name || '').toLowerCase();
      if (
        (lowName.includes('chrome') || lowName.includes('msedge') || lowName.includes('whale')) &&
        window.api &&
        window.api.requestBrowserTabs
      ) {
        window.api.requestBrowserTabs();
      }
      showProcTooltip(proc, tr);
    });
    tr.addEventListener('mouseleave', (e) => {
      if (!e.relatedTarget || !e.relatedTarget.closest || !e.relatedTarget.closest('#proc-list tr')) {
        hideProcTooltip();
      }
    });

    // Row selection on click
    tr.addEventListener('click', (e) => {
      if (e.target.closest('.kill-btn')) return;
      const wasSelected = tr.classList.contains('selected');
      procListTbody.querySelectorAll('tr').forEach(r => r.classList.remove('selected'));
      if (!wasSelected) {
        tr.classList.add('selected');
      }
    });

    procListTbody.appendChild(tr);
  });

  // Attach kill click handlers (only for non-protected buttons)
  procListTbody.querySelectorAll('.kill-btn:not(.btn-protected)').forEach(btn => {
    btn.addEventListener('click', async (e) => {
      e.stopPropagation();
      const pid = parseInt(btn.getAttribute('data-pid'), 10);
      const confirmMsg = typeof window.t === 'function' 
        ? window.t('killConfirm', { pid }) 
        : `PID [${pid}] 프로세스를 강제 종료하시겠습니까?`;
      if (window.api && window.api.setModalOpen) window.api.setModalOpen(true);
      const confirmed = confirm(confirmMsg);
      if (window.api && window.api.setModalOpen) window.api.setModalOpen(false);
      if (confirmed && window.api) {
        const res = await window.api.killProcess(pid);
        if (res.success) {
          btn.parentElement.parentElement.style.opacity = '0.3';
          btn.textContent = typeof window.t === 'function' ? window.t('killKilled') : '종료됨';
        } else {
          const failMsg = typeof window.t === 'function'
            ? window.t('killFailed', { err: res.error })
            : `종료 실패: ${res.error}`;
          if (window.api && window.api.setModalOpen) window.api.setModalOpen(true);
          alert(failMsg);
          if (window.api && window.api.setModalOpen) window.api.setModalOpen(false);
        }
      }
    });
  });

  if (typeof scheduleFitFlyoutHeight === 'function') {
    scheduleFitFlyoutHeight();
  } else if (typeof fitFlyoutHeight === 'function') {
    fitFlyoutHeight();
  }
}

// Table mouseleave listener to cleanly dismiss tooltip
if (procListTbody) {
  procListTbody.addEventListener('mouseleave', () => {
    hideProcTooltip();
  });
}

// Update process values in place WITHOUT re-sorting rows or flickering!
function handleIncomingProcesses(newList) {
  if (!isTableInitialized || displayedProcesses.length === 0) {
    // Initial sort
    displayedProcesses = newList.slice(0, 15);
    sortProcessArray(displayedProcesses, currentSortCol, currentSortDir);
    renderProcessListTable();
    isTableInitialized = true;
    return;
  }

  // Update existing row values in-place so rows NEVER jump under cursor!
  const newMap = new Map();
  newList.forEach(p => newMap.set(p.pid, p));

  let needsRerender = false;
  displayedProcesses.forEach((p, idx) => {
    if (newMap.has(p.pid)) {
      const updated = newMap.get(p.pid);
      p.cpu = updated.cpu;
      p.mem = updated.mem;
      if (updated.role) p.role = updated.role;
      if (updated.roleShort) p.roleShort = updated.roleShort;
      if (updated.path) p.path = updated.path;
      if (updated.isSub !== undefined) p.isSub = updated.isSub;
      if (updated.isProtected !== undefined) p.isProtected = updated.isProtected;
      if (updated.protectReason !== undefined) p.protectReason = updated.protectReason;

      if (updated.tabTitle !== undefined) p.tabTitle = updated.tabTitle;
      if (updated.openTabs !== undefined) p.openTabs = updated.openTabs;

      // Update DOM cells directly
      const row = document.getElementById(`proc-row-${p.pid}`);
      if (row) {
        const cpuCell = row.querySelector('.proc-cpu');
        const memCell = row.querySelector('.proc-mem');
        if (cpuCell) cpuCell.textContent = `${p.cpu}%`;
        if (memCell) memCell.textContent = `${p.mem} MB`;

        const nameCell = row.querySelector('.proc-name');
        if (nameCell) {
          const roleBadge = nameCell.querySelector('.proc-role-badge');
          if (roleBadge && p.roleShort) {
            roleBadge.textContent = translateRoleShort(p.roleShort);
          }
          let prev = nameCell.querySelector('.proc-tab-preview');
          if (p.tabTitle) {
            const tabDisplay = translateTabTitle(p.tabTitle);
            if (prev) {
              prev.textContent = tabDisplay;
            } else {
              const span = document.createElement('span');
              span.className = 'proc-tab-preview';
              span.textContent = tabDisplay;
              nameCell.appendChild(span);
            }
          } else if (prev) {
            prev.remove();
          }
        }
      }

      // If this row is currently hovered by user, update custom tooltip smoothly in place!
      if (currentHoveredPid === p.pid) {
        updateProcTooltipIfHovered(p);
      }
    } else {
      // Process exited, replace with next available from newList
      const nextAvailable = newList.find(np => !displayedProcesses.some(dp => dp.pid === np.pid));
      if (nextAvailable) {
        displayedProcesses[idx] = nextAvailable;
        needsRerender = true;
      }
    }
  });

  if (needsRerender) {
    renderProcessListTable();
  }
}

function getDiskUsageColor(pct) {
  const p = Math.max(0, Math.min(100, Number(pct) || 0));
  let r, g, b;
  if (p <= 60) {
    r = 139; g = 212; b = 80; // #8BD450
  } else if (p <= 80) {
    const t = (p - 60) / 20.0;
    r = Math.round(139 + (255 - 139) * t);
    g = Math.round(212 + (159 - 212) * t);
    b = Math.round(80 + (26 - 80) * t);
  } else if (p <= 95) {
    const t = (p - 80) / 15.0;
    r = 255;
    g = Math.round(159 + (59 - 159) * t);
    b = Math.round(26 + (48 - 26) * t);
  } else {
    r = 255; g = 59; b = 48; // #FF3B30
  }
  const toHex = (n) => n.toString(16).padStart(2, '0').toUpperCase();
  return `#${toHex(r)}${toHex(g)}${toHex(b)}`;
}

// ==========================================================================
// Metrics Update Handler (Real Hardware Data from Electron Core)
// ==========================================================================
if (window.api) {
  window.api.onMetricsUpdate((data) => {
    tickCount++;

    // 0. Weather
    if (data.weather) {
      renderWeatherUI(data.weather);
    }

    // 1. CPU
    const cpuLoad = data.cpu.current;
    pillCpuVal.textContent = `${cpuLoad}%`;
    setRingProgress(pillCpuRing, cpuLoad);
    chartCpuVal.textContent = data.cpu.speed ? `${data.cpu.speed} · ${cpuLoad}%` : `${cpuLoad}%`;
    if (chartCpuSpec && data.cpu.brand) {
      const isEn = typeof window.getCurrentLang === 'function' && window.getCurrentLang() === 'en';
      let coresInfo = data.cpu.cores || '6 코어 / 12 스레드';
      if (isEn) {
        coresInfo = coresInfo.replace('코어', 'Cores').replace('스레드', 'Threads');
      }
      chartCpuSpec.textContent = `${data.cpu.brand} (${coresInfo})`;
    }

    // 2. RAM
    const ramPercent = data.mem.percent;
    pillRamVal.textContent = `${ramPercent}%`;
    setRingProgress(pillRamRing, ramPercent);
    if (chartRamVal) chartRamVal.textContent = `${ramPercent}%`;
    if (chartRamSpec) chartRamSpec.textContent = `${data.mem.usedGB} / ${data.mem.totalGB} GB`;
    cardRamUsage.textContent = `${data.mem.usedGB} GB / ${data.mem.totalGB} GB`;
    barRam.style.width = `${ramPercent}%`;
    const freeRAM = data.mem.freeGB || (parseFloat(data.mem.totalGB) - parseFloat(data.mem.usedGB)).toFixed(1);
    if (typeof window.t === 'function') {
      const cardRamNameEl = document.getElementById('card-ram-name');
      if (cardRamNameEl) cardRamNameEl.textContent = window.t('ramCardName', { total: data.mem.totalGB });
      cardRamSub.textContent = window.t('ramSubFormat', { pct: ramPercent, free: freeRAM, total: data.mem.totalGB });
    } else {
      cardRamSub.textContent = `${ramPercent}% 점유 중 (${freeRAM} GB 여유 / ${data.mem.totalGB} GB 사용 가능)`;
    }

    const ramCardEl = cardRamUsage ? cardRamUsage.closest('.info-card') : null;
    const nppValEl = document.getElementById('card-npp-val');
    const nppBadgeEl = document.getElementById('card-npp-badge');
    if (nppValEl && nppBadgeEl) {
      const nppMB = data.mem && typeof data.mem.nonPagedMB === 'number' ? data.mem.nonPagedMB : null;
      if (nppMB !== null && nppMB >= 0) {
        const valText = nppMB >= 1024 ? `${(nppMB / 1024).toFixed(2)} GB` : `${nppMB} MB`;
        nppValEl.textContent = typeof window.t === 'function'
          ? window.t('nppLabel', { val: valText })
          : `비페이지 풀: ${valText}`;
        nppValEl.style.display = 'inline';
        if (nppMB >= 2560) {
          nppBadgeEl.textContent = typeof window.t === 'function' ? window.t('nppLeak') : '누수 의심';
          nppBadgeEl.className = 'npp-badge danger';
          nppBadgeEl.style.display = 'inline-flex';
          if (ramCardEl) ramCardEl.title = typeof window.t === 'function' ? window.t('nppLeakTip') : '작업 관리자 → 성능 → 메모리 → 비페이지 풀 확인 권장';
        } else if (nppMB >= 1536) {
          nppBadgeEl.textContent = typeof window.t === 'function' ? window.t('nppHigh') : '높음';
          nppBadgeEl.className = 'npp-badge warn';
          nppBadgeEl.style.display = 'inline-flex';
          if (ramCardEl) ramCardEl.title = '';
        } else {
          nppBadgeEl.style.display = 'none';
          if (ramCardEl) ramCardEl.title = '';
        }
      } else {
        nppValEl.style.display = 'none';
        nppBadgeEl.style.display = 'none';
      }
    }

    // 3. Network
    const downFormatted = formatBytes(data.net.rx_sec);
    const upFormatted = formatBytes(data.net.tx_sec);
    pillNetDown.textContent = downFormatted;
    pillNetUp.textContent = upFormatted;
    chartNetVal.innerHTML = `<span class="net-val-down">↓ ${downFormatted}</span> <span class="net-val-sep">/</span> <span class="net-val-up">↑ ${upFormatted}</span>`;

    // 3-1. Network IP & Active Adapter (Stats-inspired)
    if (data.netInfo) {
      const cardNetIp = document.getElementById('card-net-ip');
      const cardNetIface = document.getElementById('card-net-iface');
      if (cardNetIp && !cardNetIp.hasAttribute('data-copied')) {
        cardNetIp.textContent = `IP: ${data.netInfo.ip4 || '127.0.0.1'} 📋`;
        cardNetIp.setAttribute('data-ip', data.netInfo.ip4 || '127.0.0.1');
      }
      if (cardNetIface) {
        const ifaceName = data.netInfo.iface || 'Ethernet';
        cardNetIface.textContent = typeof window.t === 'function'
          ? window.t('netIfaceFormat', { iface: ifaceName })
          : `어댑터: ${data.netInfo.iface || '이더넷'} · DNS (1.1.1.1) 기준`;
      }
    }

    // Pulse animation if there's significant activity (> 50 KB/s)
    if (data.net.rx_sec > 50 * 1024 || data.net.tx_sec > 20 * 1024) {
      netPulse.classList.add('active');
    } else {
      netPulse.classList.remove('active');
    }

    // Incremental history append (uses main.js monotonic sample when provided)
    const sample = (data.sample && typeof data.sample.t === 'number')
      ? data.sample
      : {
          t: Math.round(performance.now()),
          cpu: cpuLoad,
          ram: ramPercent,
          down: Number(data.net.rx_sec) || 0,
          up: Number(data.net.tx_sec) || 0,
          breakBefore: false
        };
    pushHistorySample(sample);

    // Ping / Latency
    const latency = data.net.latency || 24;
    cardPingVal.textContent = `${latency} ms`;
    const isLightMode = document.body.classList.contains('bg-light');
    if (latency < 40) {
      cardPingDesc.textContent = typeof window.t === 'function' ? window.t('pingExcellent') : '초고속 (쾌적)';
      cardPingDesc.style.color = isLightMode ? '#047857' : '#34d399';
      pingDot.style.background = isLightMode ? '#059669' : '#34d399';
      pingDot.style.boxShadow = isLightMode ? '0 0 6px rgba(5, 150, 105, 0.4)' : '0 0 6px #34d399';
    } else if (latency < 100) {
      cardPingDesc.textContent = typeof window.t === 'function' ? window.t('pingGood') : '양호';
      cardPingDesc.style.color = isLightMode ? '#b45309' : '#fbbf24';
      pingDot.style.background = isLightMode ? '#d97706' : '#fbbf24';
      pingDot.style.boxShadow = isLightMode ? '0 0 6px rgba(217, 119, 6, 0.4)' : '0 0 6px #fbbf24';
    } else {
      cardPingDesc.textContent = typeof window.t === 'function' ? window.t('pingSlow') : '지연 발생';
      cardPingDesc.style.color = isLightMode ? '#b91c1c' : '#f87171';
      pingDot.style.background = isLightMode ? '#dc2626' : '#f87171';
      pingDot.style.boxShadow = isLightMode ? '0 0 6px rgba(220, 38, 38, 0.4)' : '0 0 6px #f87171';
    }

    // 4. GPU
    const gpuPercent = data.gpu.usage || 0;
    pillGpuVal.textContent = `${gpuPercent}%`;
    setRingProgress(pillGpuRing, gpuPercent);
    cardGpuPercent.textContent = `${gpuPercent}%`;
    barGpu.style.width = `${gpuPercent}%`;
    if (cardGpuName) cardGpuName.textContent = data.gpu.model || 'NVIDIA GeForce RTX 2060 (12 GB)';
    if (cardGpuSub) {
      const vramInfo = `VRAM ${data.gpu.memUsedGB || '2.7'} / ${data.gpu.memTotalGB || '12.0'} GB`;
      cardGpuSub.textContent = vramInfo;
    }
    if (cardGpuTempBadge) {
      if (typeof data.gpu.temp === 'number' && data.gpu.temp >= 0) {
        const gt = Math.round(data.gpu.temp);
        const hasFan = (typeof data.gpu.fan === 'number' && data.gpu.fan >= 0);
        const gf = hasFan ? Math.round(data.gpu.fan) : -1;
        const isEn = typeof window.getCurrentLang === 'function' && window.getCurrentLang() === 'en';
        cardGpuTempBadge.textContent = hasFan
          ? (isEn ? `${gt}°C · Fan ${gf}%` : `${gt}°C · 팬 ${gf}%`)
          : `${gt}°C`;
        cardGpuTempBadge.className = 'gpu-temp-badge' + (gt >= 85 ? ' danger' : (gt >= 75 ? ' warn' : ''));
        cardGpuTempBadge.style.display = 'inline-flex';
      } else {
        cardGpuTempBadge.style.display = 'none';
      }
    }

    // 5. Disk
    if (data.disk) {
      latestDiskData = data.disk;
      currentSelectedDrive = data.disk.mount;
      window.__knownStorageMount = data.disk.mount || '';
      updateStorageCardTitle();
      renderDiskCardText(data.disk, false);

      const pillDiskRing = document.getElementById('pill-disk-ring');
      const pillDiskBadge = document.getElementById('pill-disk-badge');
      const pillDiskVal = document.getElementById('pill-disk-val');
      const drvLetter = (data.disk.mount || 'C:').charAt(0).toUpperCase();
      if (pillDiskBadge) pillDiskBadge.textContent = drvLetter;
      const pillDiskPct = data.disk.ok === false ? 0 : (
        (Number(data.disk.sizeGB) > 0 && Number.isFinite(Number(data.disk.usedGB)))
          ? Math.max(0, Math.min(100, (Number(data.disk.usedGB) / Number(data.disk.sizeGB)) * 100))
          : (data.disk.usePercent || 0)
      );
      if (pillDiskRing) {
        setRingProgress(pillDiskRing, pillDiskPct);
        if (data.disk.ok === false) {
          pillDiskRing.style.removeProperty('stroke');
        } else {
          pillDiskRing.style.setProperty('stroke', getDiskUsageColor(pillDiskPct), 'important');
        }
      }
      if (pillDiskVal) pillDiskVal.textContent = data.disk.ok === false ? `${drvLetter}: --` : `${data.disk.usedGB}/${data.disk.sizeGB}G`;
    }

    if (Array.isArray(data.openTabs)) {
      latestOpenTabs = data.openTabs;
    }

    if (data.diskSpeed) {
      const hasSpeed = Number(data.diskSpeed.readBytes) >= 0 && Number(data.diskSpeed.writeBytes) >= 0;
      const fmtCompact = (b) => {
        const n = Number(b);
        if (isNaN(n) || n < 0) return '--';
        if (n < 50) return '0B';
        const u = ['B', 'K', 'M', 'G', 'T'];
        const i = Math.min(u.length - 1, Math.floor(Math.log(n) / Math.log(1024)));
        return `${i === 0 ? Math.round(n) : (n / Math.pow(1024, i)).toFixed(1)}${u[i]}`;
      };
      const pillDiskSpeed = document.getElementById('pill-disk-speed');
      if (pillDiskSpeed) {
        pillDiskSpeed.textContent = hasSpeed
          ? `R ${fmtCompact(data.diskSpeed.readBytes)} · W ${fmtCompact(data.diskSpeed.writeBytes)}`
          : 'R -- · W --';
      }
      const readFmt = hasSpeed ? formatDiskIoRate(data.diskSpeed.readBytes) : '--';
      const writeFmt = hasSpeed ? formatDiskIoRate(data.diskSpeed.writeBytes) : '--';
      const diskRVal = document.getElementById('disk-r-val');
      const diskWVal = document.getElementById('disk-w-val');
      if (diskRVal) diskRVal.textContent = readFmt;
      if (diskWVal) diskWVal.textContent = writeFmt;
    }

    if (Array.isArray(data.candidateDrives)) {
      candidateDrivesList = data.candidateDrives;
    }
    if (data.allDisks && Array.isArray(data.allDisks)) {
      availableDisks = data.allDisks;
      renderDrivePicker();
    }

    // 6. Top 10 Processes (In-place live values, no jumping sort)
    if (data.topProcesses && data.topProcesses.length > 0) {
      handleIncomingProcesses(data.topProcesses);
    }

    // 7. System Summary Footer
    if (data.systemSummary) {
      const isEn = typeof window.getCurrentLang === 'function' && window.getCurrentLang() === 'en';
      if (sumProcCount) sumProcCount.textContent = isEn ? `${data.systemSummary.totalProcesses || 260}` : `${data.systemSummary.totalProcesses || 260}개`;
      if (sumThreadCount) sumThreadCount.textContent = isEn ? `${data.systemSummary.threadCount || 3420}` : `${data.systemSummary.threadCount || 3420}개`;
      const upH = data.systemSummary.upHours !== undefined ? data.systemSummary.upHours : 1;
      const upM = data.systemSummary.upMins !== undefined ? data.systemSummary.upMins : 0;
      if (sumUptime) {
        sumUptime.textContent = typeof window.t === 'function' ? window.t('uptimeFormat', { h: upH, m: upM }) : `${upH}시간 ${upM}분`;
      }
    }

    // Redraw sparkline charts & update heartbeat rates smoothly without resetting phase
    updateCharts();
    if (typeof updateHeartbeatMetrics === 'function') {
      updateHeartbeatMetrics(cpuLoad, ramPercent, data.net.rx_sec, data.net.tx_sec);
    }
  });
}

// ==========================================================================
// Interaction & UI Controls
// ==========================================================================

// Background Appearance (Dark / Light / System), Font Size & Accent Theme Management
let currentTheme = 'cyber-neon';
let currentBgMode = 'dark'; // 'dark' | 'light' | 'system'
const mqlSystemDark = window.matchMedia('(prefers-color-scheme: dark)');
const bgModeBtns = document.querySelectorAll('#bg-mode-switcher .bg-mode-btn');

const FONT_SIZE_WIDTHS = {
  normal: 480,
  large: 540,
  xlarge: 600
};
// Taskbar strip size that goes with each popup text size (applied only when the user clicks a size)
const STRIP_SIZE_FOR_FONT_SIZE = {
  normal: 'compact',
  large: 'normal',
  xlarge: 'large'
};
let currentFontSize = 'normal';
let lastKnownWorkAreaWidth = window.screen.availWidth || 1920;
const fontSizeBtns = document.querySelectorAll('#font-size-switcher .font-size-btn');

const isDebugFlyout = (() => {
  try {
    return new URLSearchParams(window.location.search).get('debugFlyout') === '1' || window.__DEBUG_FLYOUT__ === true;
  } catch {
    return false;
  }
})();

let flyoutFitRafId = 0;
let flyoutChartsNeedRedraw = false;
let flyoutFitConsecutiveCount = 0;
let flyoutFitLastBurstTs = 0;
const FLYOUT_FIT_MAX_BURST = 8;

function scheduleFitFlyoutHeight(withCharts = false) {
  if (withCharts) flyoutChartsNeedRedraw = true;
  if (flyoutFitRafId) return;
  flyoutFitRafId = requestAnimationFrame(() => {
    flyoutFitRafId = 0;
    const redrawCharts = flyoutChartsNeedRedraw;
    flyoutChartsNeedRedraw = false;
    updateModuleStripFit();
    fitFlyoutHeight();
    if (redrawCharts) updateCharts();
  });
}

function updateModuleStripFit() {
  const strip = document.querySelector('.module-control-strip');
  if (!strip || !isFlyoutOpen) return;

  const hadTight = strip.classList.contains('tight');
  const hadWrap = strip.classList.contains('allow-wrap');
  strip.classList.remove('tight', 'allow-wrap');

  let needTight = false;
  let needWrap = false;
  if (strip.scrollWidth > strip.clientWidth + 1) {
    needTight = true;
    strip.classList.add('tight');
    if (strip.scrollWidth > strip.clientWidth + 1) {
      needWrap = true;
      strip.classList.add('allow-wrap');
    }
  }

  // Avoid extra style invalidation cycles unless final classes actually changed
  if (needTight === hadTight && needWrap === hadWrap) return;
}

function applyFontSizeUI(size, notifyMain = false) {
  flyoutFitConsecutiveCount = 0;
  let normalized = size;
  if (normalized === 'small') normalized = 'large';
  const validSize = Object.prototype.hasOwnProperty.call(FONT_SIZE_WIDTHS, normalized) ? normalized : 'normal';
  currentFontSize = validSize;
  localStorage.setItem('wstat_font_size', validSize);

  if (validSize === 'normal') {
    document.documentElement.removeAttribute('data-fontsize');
  } else {
    document.documentElement.setAttribute('data-fontsize', validSize);
  }

  fontSizeBtns.forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.size === validSize);
  });

  if (notifyMain && window.api && window.api.updateFlyoutWidth) {
    const availW = lastKnownWorkAreaWidth || window.screen.availWidth || 1920;
    const targetWidth = Math.min(FONT_SIZE_WIDTHS[validSize], Math.max(440, availW - 16));
    window.api.updateFlyoutWidth(targetWidth);
  }

  measureDiskIoValWidth();
  scheduleFitFlyoutHeight(true);
}

fontSizeBtns.forEach((btn) => {
  btn.addEventListener('click', (e) => {
    e.stopPropagation();
    applyFontSizeUI(btn.dataset.size, true);
    // Kept out of applyFontSizeUI(): that also runs on launch and on every popup open
    chooseStripSize(STRIP_SIZE_FOR_FONT_SIZE[currentFontSize]);
  });
});

// Initialize font size cleanly before initial flyout measurement
applyFontSizeUI(localStorage.getItem('wstat_font_size') || 'normal', true);

function updateBodyClasses() {
  let effectiveBg = currentBgMode;
  if (currentBgMode === 'system') {
    effectiveBg = mqlSystemDark.matches ? 'dark' : 'light';
  }

  Array.from(document.body.classList).forEach((cls) => {
    if (cls.startsWith('theme-') || cls.startsWith('mode-') || cls.startsWith('bg-')) {
      document.body.classList.remove(cls);
    }
  });
  document.body.classList.add(`theme-${currentTheme}`, 'mode-taskbar', `bg-${effectiveBg}`);

  bgModeBtns.forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.bg === currentBgMode);
  });

  measureDiskIoValWidth();
  if (isFlyoutOpen) updateCharts();
  scheduleFitFlyoutHeight(true);
}

function setBgMode(mode) {
  if (!['dark', 'light', 'system'].includes(mode)) return;
  flyoutFitConsecutiveCount = 0;
  currentBgMode = mode;
  localStorage.setItem('wstat_bg_mode', mode);
  updateBodyClasses();
  if (window.api && window.api.setBgMode) {
    window.api.setBgMode(mode);
  }
}

// System appearance listener for real-time automatic dark/light toggling
mqlSystemDark.addEventListener('change', () => {
  if (currentBgMode === 'system') {
    updateBodyClasses();
  }
});

bgModeBtns.forEach((btn) => {
  btn.addEventListener('click', (e) => {
    e.stopPropagation();
    setBgMode(btn.dataset.bg);
  });
});

// Auto-Start with Windows Toggle
const chkAutoStart = document.getElementById('chk-autostart');
const autoStartNoticeEl = document.getElementById('autostart-notice');
const gearAppMetaEl = document.getElementById('gear-app-meta');
let currentAutoStartNotice = null;
let currentAppVersion = '';
let currentRunMode = '';

function updateAutoStartUI(active) {
  if (chkAutoStart) chkAutoStart.checked = !!active;
}

function renderAutoStartNotice() {
  if (!autoStartNoticeEl) return;
  const notice = currentAutoStartNotice;
  if (!notice || !notice.kind) {
    autoStartNoticeEl.hidden = true;
    autoStartNoticeEl.classList.remove('is-info');
    autoStartNoticeEl.replaceChildren();
    return;
  }
  autoStartNoticeEl.hidden = false;
  if (notice.kind === 'took-over') {
    autoStartNoticeEl.classList.add('is-info');
    autoStartNoticeEl.textContent = typeof window.t === 'function'
      ? window.t('gearAutoStartTookOver')
      : '자동 실행을 이 버전으로 바꿨습니다.';
    return;
  }
  autoStartNoticeEl.classList.remove('is-info');
  const cleanVer = String(notice.version || '').trim().replace(/^v/i, '');
  const msgSpan = document.createElement('span');
  msgSpan.textContent = typeof window.t === 'function'
    ? (cleanVer ? window.t('gearAutoStartOtherVer', { ver: cleanVer }) : window.t('gearAutoStartOther'))
    : (cleanVer ? `다른 콩닥(v${cleanVer})이 자동 실행됩니다.` : '다른 콩닥이 자동 실행됩니다.');
  const switchBtn = document.createElement('button');
  switchBtn.type = 'button';
  switchBtn.className = 'gear-autostart-switch-btn';
  switchBtn.textContent = typeof window.t === 'function'
    ? window.t('gearAutoStartSwitchBtn')
    : '이 버전으로 바꾸기';
  switchBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    currentAutoStartNotice = null;
    renderAutoStartNotice();
    updateAutoStartUI(true);
    if (window.api && window.api.setAutoStart) {
      window.api.setAutoStart(true);
    }
  });
  autoStartNoticeEl.replaceChildren(msgSpan, switchBtn);
}

function renderGearAppMeta() {
  if (!gearAppMetaEl || !currentAppVersion) return;
  const modeKey = currentRunMode === 'installed'
    ? 'runModeInstalled'
    : (currentRunMode === 'portable' ? 'runModePortable' : 'runModePage');
  const modeFallback = currentRunMode === 'installed'
    ? '설치 버전'
    : (currentRunMode === 'portable' ? '포터블' : '압축 버전');
  const modeLabel = typeof window.t === 'function' ? window.t(modeKey) : modeFallback;
  const cleanVer = String(currentAppVersion).trim().replace(/^v/i, '');
  gearAppMetaEl.textContent = `v${cleanVer} · ${modeLabel}`;
}

if (chkAutoStart) {
  chkAutoStart.addEventListener('change', () => {
    if (window.api && window.api.setAutoStart) {
      window.api.setAutoStart(chkAutoStart.checked);
    }
  });
}

if (window.api && window.api.onAutoStartChanged) {
  window.api.onAutoStartChanged((state) => {
    updateAutoStartUI(state);
  });
}

if (window.api && window.api.onAutoStartNoticeChanged) {
  window.api.onAutoStartNoticeChanged((notice) => {
    currentAutoStartNotice = notice || null;
    renderAutoStartNotice();
  });
}

// Language Switcher (KO / EN)
const langBtns = document.querySelectorAll('.lang-btn');
langBtns.forEach((btn) => {
  btn.addEventListener('click', (e) => {
    e.stopPropagation();
    const lang = btn.dataset.lang;
    if (typeof applyLanguage === 'function') {
      applyLanguage(lang);
      renderUpdateUI();
      renderAutoStartNotice();
      renderGearAppMeta();
      if (typeof renderProcessListTable === 'function' && displayedProcesses.length > 0) renderProcessListTable();
      if (typeof redrawWeatherDisplay === 'function') redrawWeatherDisplay();
      if (latestDiskData) renderDiskCardText(latestDiskData, false);
      scheduleFitFlyoutHeight(true);
    }
  });
});

if (window.api && window.api.onSetLangFromMain) {
  window.api.onSetLangFromMain((lang) => {
    if (typeof applyLanguage === 'function') {
      applyLanguage(lang);
      renderUpdateUI();
      renderAutoStartNotice();
      renderGearAppMeta();
      if (typeof renderProcessListTable === 'function' && displayedProcesses.length > 0) renderProcessListTable();
      if (typeof redrawWeatherDisplay === 'function') redrawWeatherDisplay();
      if (latestDiskData) renderDiskCardText(latestDiskData, false);
      scheduleFitFlyoutHeight(true);
    }
  });
}

// Initial language detection: If system is not Korean, default to English; otherwise Korean
const initialSavedLang = localStorage.getItem('wstat_lang');
if (initialSavedLang && typeof applyLanguage === 'function') {
  applyLanguage(initialSavedLang);
} else if (typeof detectDefaultLanguage === 'function') {
  applyLanguage(detectDefaultLanguage());
}

// Auto-fit flyout height to exact drawer content with zero dead space and zero scroll
let lastReportedHeight = 0;
let lastKnownWorkAreaHeight = 0;
let lastKnownScaleFactor = 1;

const CHART_TALL_MIN_WORK_AREA = 800; // CSS px

function applyCompactMode(workAreaHeight, scaleFactor, workAreaWidth) {
  if (workAreaHeight !== undefined && workAreaHeight !== null) {
    lastKnownWorkAreaHeight = workAreaHeight;
  }
  if (scaleFactor !== undefined && scaleFactor !== null) {
    lastKnownScaleFactor = scaleFactor;
  }
  if (workAreaWidth !== undefined && workAreaWidth !== null) {
    lastKnownWorkAreaWidth = workAreaWidth;
  }

  const dpr = lastKnownScaleFactor || window.devicePixelRatio || 1;
  const h = lastKnownWorkAreaHeight || window.screen.availHeight || window.innerHeight;

  document.body.classList.remove('compact-125', 'compact-150');
  if (dpr >= 1.45 || h <= 720) {
    document.body.classList.add('compact-150');
  } else if (dpr >= 1.2 || h <= 850) {
    document.body.classList.add('compact-125');
  }
  const chartTall = h >= CHART_TALL_MIN_WORK_AREA;
  if (document.body.classList.contains('chart-tall') !== chartTall) {
    document.body.classList.toggle('chart-tall', chartTall);
    updateCharts();
  }
  measureDiskIoValWidth();
}

function measureNaturalDrawerHeight(drawer) {
  const style = window.getComputedStyle(drawer);
  const padTop = parseFloat(style.paddingTop) || 0;
  const padBottom = parseFloat(style.paddingBottom) || 0;
  const borderTop = parseFloat(style.borderTopWidth) || 0;
  const borderBottom = parseFloat(style.borderBottomWidth) || 0;
  const gap = parseFloat(style.rowGap) || parseFloat(style.gap) || 0;

  let total = padTop + padBottom + borderTop + borderBottom;
  let visibleCount = 0;

  for (const child of Array.from(drawer.children)) {
    const cs = window.getComputedStyle(child);
    if (cs.display === 'none') continue;

    const mt = parseFloat(cs.marginTop) || 0;
    const mb = parseFloat(cs.marginBottom) || 0;
    let ch = 0;

    if (child.classList.contains('processes-section')) {
      const ps = window.getComputedStyle(child);
      const pTop = parseFloat(ps.paddingTop) || 0;
      const pBot = parseFloat(ps.paddingBottom) || 0;
      const bTop = parseFloat(ps.borderTopWidth) || 0;
      const bBot = parseFloat(ps.borderBottomWidth) || 0;
      const pGap = parseFloat(ps.rowGap) || parseFloat(ps.gap) || 0;
      let innerSum = 0;
      let innerCount = 0;
      for (const sub of Array.from(child.children)) {
        const scs = window.getComputedStyle(sub);
        if (scs.display === 'none') continue;
        if (sub.classList.contains('process-table-container')) {
          const table = sub.querySelector('.proc-table');
          innerSum += table ? Math.ceil(table.getBoundingClientRect().height) : sub.scrollHeight;
        } else {
          innerSum += Math.ceil(sub.getBoundingClientRect().height);
        }
        innerCount++;
      }
      ch = pTop + pBot + bTop + bBot + innerSum + Math.max(0, innerCount - 1) * pGap;
    } else {
      ch = child.getBoundingClientRect().height;
    }

    total += mt + ch + mb;
    visibleCount++;
  }

  if (visibleCount > 1) {
    total += (visibleCount - 1) * gap;
  }
  return Math.ceil(total);
}

function fitFlyoutHeight() {
  const drawer = document.getElementById('flyout-drawer');
  if (!drawer || !appContainer.classList.contains('flyout-open')) return;

  const now = Date.now();
  if (now - flyoutFitLastBurstTs > 120) {
    flyoutFitConsecutiveCount = 0;
  }
  flyoutFitLastBurstTs = now;
  if (flyoutFitConsecutiveCount >= FLYOUT_FIT_MAX_BURST) {
    return;
  }

  const style = window.getComputedStyle(drawer);
  const isStrip = document.body.classList.contains('strip-mode');
  const mb = isStrip ? 0 : (parseFloat(style.marginBottom) || 10);
  const barOffset = isStrip ? 0 : 40; // 40px is PILL_HEIGHT

  // Measure natural content height independent of current stretched viewport height
  const neededDrawerHeight = measureNaturalDrawerHeight(drawer);

  const workAvailH = lastKnownWorkAreaHeight || window.screen.availHeight || 900;
  const maxAllowedHeight = Math.max(350, Math.min(1300, workAvailH - 20));
  const rawTotalHeight = neededDrawerHeight + Math.round(mb) + barOffset;
  const totalWindowHeight = Math.max(350, Math.min(rawTotalHeight, maxAllowedHeight));

  if (isDebugFlyout) {
    const procContainer = drawer.querySelector('.process-table-container');
    const entry = {
      ts: now,
      fontSize: currentFontSize,
      bgMode: currentBgMode,
      bodyCls: document.body.className,
      winW: window.innerWidth,
      winH: window.innerHeight,
      drawerScrollH: drawer.scrollHeight,
      drawerClientH: drawer.clientHeight,
      procScrollH: procContainer ? procContainer.scrollHeight : 0,
      procClientH: procContainer ? procContainer.clientHeight : 0,
      neededDrawerHeight,
      maxAllowedHeight,
      totalWindowHeight
    };
    window.__flyoutDebugLogs = window.__flyoutDebugLogs || [];
    window.__flyoutDebugLogs.push(entry);
    if (window.__flyoutDebugLogs.length > 200) window.__flyoutDebugLogs.shift();
    console.log('[FLYOUT_DEBUG]', JSON.stringify(entry));
  }

  if (totalWindowHeight >= 350 && totalWindowHeight <= 1300) {
    if (Math.abs(lastReportedHeight - totalWindowHeight) >= 1) {
      flyoutFitConsecutiveCount++;
      lastReportedHeight = totalWindowHeight;
      if (window.api && window.api.updateFlyoutHeight) {
        window.api.updateFlyoutHeight(totalWindowHeight);
      }
    } else {
      flyoutFitConsecutiveCount = 0;
    }
  }
}

// Observe layout resizes on drawer & process table and coalesce fit updates via rAF
if (typeof ResizeObserver !== 'undefined') {
  const flyoutResizeObserver = new ResizeObserver(() => {
    if (isFlyoutOpen) {
      scheduleFitFlyoutHeight();
    }
  });
  const drawerEl = document.getElementById('flyout-drawer');
  if (drawerEl) flyoutResizeObserver.observe(drawerEl);
  const stripEl = document.querySelector('.module-control-strip');
  if (stripEl) flyoutResizeObserver.observe(stripEl);
  if (procListTbody && procListTbody.parentElement) {
    flyoutResizeObserver.observe(procListTbody.parentElement);
  }
}

window.addEventListener('resize', () => {
  measureDiskIoValWidth();
  if (isFlyoutOpen) {
    scheduleFitFlyoutHeight(true);
  }
});

if (document.fonts && document.fonts.ready) {
  document.fonts.ready.then(() => {
    measureDiskIoValWidth();
    if (isFlyoutOpen) {
      scheduleFitFlyoutHeight(true);
    }
  });
}

// Toggle Flyout
function toggleFlyout(forcedState) {
  if (forcedState !== undefined) {
    isFlyoutOpen = forcedState;
  } else {
    isFlyoutOpen = !isFlyoutOpen;
  }
  if (isFlyoutOpen) {
    lastReportedHeight = 0;
    applyCompactMode();
    appContainer.classList.add('flyout-open');
    applyFontSizeUI(currentFontSize, true);
    measureDiskIoValWidth();
    scheduleFitFlyoutHeight(true);
    if (typeof syncAllHeartbeatPlayback === 'function') syncAllHeartbeatPlayback();
  } else {
    appContainer.classList.remove('flyout-open');
    hideProcTooltip();
    hideOpacityTip();
    if (typeof syncAllHeartbeatPlayback === 'function') syncAllHeartbeatPlayback();
  }

  if (window.api && forcedState === undefined) {
    window.api.toggleFlyout(isFlyoutOpen);
  }
}

if (window.api && window.api.onMetricsHistorySnapshot) {
  window.api.onMetricsHistorySnapshot((snap) => {
    applyHistorySnapshot(snap);
  });
}

if (window.api && window.api.onToggleFlyoutState) {
  window.api.onToggleFlyoutState((payload) => {
    let openState = payload;
    if (payload && typeof payload === 'object') {
      openState = payload.isOpen;
      if (payload.stripMode !== undefined) {
        applyStripModeUI(!!payload.stripMode);
      }
      applyCompactMode(payload.workAreaHeight, payload.scaleFactor, payload.workAreaWidth);
    }
    toggleFlyout(openState);
  });
}

if (window.api && window.api.onSyncWorkArea) {
  window.api.onSyncWorkArea((payload) => {
    if (payload && typeof payload === 'object') {
      applyCompactMode(payload.workAreaHeight, payload.scaleFactor, payload.workAreaWidth);
      if (isFlyoutOpen) {
        lastReportedHeight = 0;
        scheduleFitFlyoutHeight(true);
      }
    }
  });
}

// Clicking anywhere on the pill bar opens/closes the flyout
const pillBar = document.getElementById('pill-bar');
if (pillBar) {
  pillBar.addEventListener('click', (e) => {
    if (isDraggingChip) return;
    if (!e.defaultPrevented) {
      toggleFlyout();
    }
  });
}

// Close Window (Toggles Flyout)
if (btnClose) {
  btnClose.addEventListener('click', () => {
    toggleFlyout();
  });
}

// Press Escape to close flyout
window.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && isFlyoutOpen) {
    toggleFlyout(false);
  }
});

// Theme Switching
themeDots.forEach((dot) => {
  dot.addEventListener('click', () => {
    themeDots.forEach((d) => d.classList.remove('active'));
    dot.classList.add('active');
    currentTheme = dot.getAttribute('data-theme');
    updateBodyClasses();
    if (window.api && window.api.setTheme) {
      window.api.setTheme(currentTheme);
    }
    setTimeout(updateCharts, 50);
  });
});

// Initial config sync
if (window.api) {
  window.api.getConfig().then((cfg) => {
    if (cfg) {
      if (cfg.theme) {
        currentTheme = cfg.theme;
        themeDots.forEach((d) => {
          if (d.getAttribute('data-theme') === cfg.theme) d.classList.add('active');
          else d.classList.remove('active');
        });
      }
      if (cfg.bgMode) {
        currentBgMode = cfg.bgMode;
      } else {
        const savedBg = localStorage.getItem('wstat_bg_mode');
        if (savedBg) currentBgMode = savedBg;
      }
      if (cfg.lang && cfg.lang !== 'auto' && !initialSavedLang) {
        if (typeof applyLanguage === 'function') applyLanguage(cfg.lang);
        renderUpdateUI();
        renderAutoStartNotice();
        renderGearAppMeta();
      }
      updateBodyClasses();
      if (cfg.alwaysOnTop !== undefined) {
        isAlwaysOnTop = cfg.alwaysOnTop;
      }
      if (cfg.autoStart !== undefined) {
        updateAutoStartUI(cfg.autoStart);
      }
      if (cfg.modules) {
        Object.keys(chipMap).forEach(mod => {
          const isVis = mod === 'disk' ? (cfg.modules[mod] === true) : (cfg.modules[mod] !== false);
          applyModuleVisibility(mod, isVis);
          const pill = document.querySelector(`#module-toggles .mod-pill[data-mod="${mod}"]`);
          if (pill) {
            pill.classList.toggle('active', isVis);
          }
        });
      }
      applyModuleOrder(cfg.moduleOrder, false);
      if (cfg.refreshRate) {
        const refreshPills = document.querySelectorAll('#refresh-rate-toggles .range-pill');
        refreshPills.forEach(p => {
          p.classList.toggle('active', parseInt(p.getAttribute('data-rate'), 10) === cfg.refreshRate);
        });
      }
      applyStripModeUI(cfg.taskbarStrip !== false);
    }
  });
}

function applyStripModeUI(enabled) {
  document.body.classList.toggle('strip-mode', !!enabled);
  if (typeof scheduleFitFlyoutHeight === 'function') {
    scheduleFitFlyoutHeight(true);
  }
}

if (window.api && window.api.onStripModeChanged) {
  window.api.onStripModeChanged((enabled) => {
    applyStripModeUI(enabled);
  });
}

// ==========================================================================
// Stats-Inspired Modular Manager & Network IP Copy
// ==========================================================================
const cardNetIp = document.getElementById('card-net-ip');
if (cardNetIp) {
  cardNetIp.addEventListener('click', (e) => {
    e.stopPropagation();
    const ip = cardNetIp.getAttribute('data-ip') || '192.168.0.210';
    if (window.api && window.api.copyToClipboard) {
      window.api.copyToClipboard(ip);
    }
    cardNetIp.setAttribute('data-copied', 'true');
    cardNetIp.textContent = typeof window.t === 'function' ? window.t('netIpCopied') : '✓ 복사 완료!';
    cardNetIp.style.borderColor = '#10b981';
    cardNetIp.style.color = '#10b981';
    setTimeout(() => {
      cardNetIp.removeAttribute('data-copied');
      cardNetIp.textContent = `IP: ${ip} 📋`;
      cardNetIp.style.borderColor = '';
      cardNetIp.style.color = '';
    }, 1500);
  });
}

const DEFAULT_MODULE_ORDER = ['cpu', 'gpu', 'ram', 'net', 'weather', 'disk'];
const moduleTogglesEl = document.getElementById('module-toggles');
const modulePills = document.querySelectorAll('#module-toggles .mod-pill');
const chipMap = {
  cpu: document.getElementById('chip-cpu'),
  gpu: document.getElementById('chip-gpu'),
  ram: document.getElementById('chip-ram'),
  net: document.getElementById('chip-net'),
  weather: document.getElementById('chip-weather'),
  disk: document.getElementById('chip-disk')
};

function normalizeModuleOrderList(order) {
  const valid = new Set(DEFAULT_MODULE_ORDER);
  const out = [];
  if (Array.isArray(order)) {
    for (const raw of order) {
      const k = typeof raw === 'string' ? raw.trim().toLowerCase() : '';
      if (valid.has(k) && !out.includes(k)) out.push(k);
    }
  }
  for (const k of DEFAULT_MODULE_ORDER) {
    if (!out.includes(k)) out.push(k);
  }
  return out;
}

function getCurrentModuleOrder() {
  if (!moduleTogglesEl) return [...DEFAULT_MODULE_ORDER];
  return Array.from(moduleTogglesEl.querySelectorAll('.mod-item'))
    .map(el => el.getAttribute('data-mod'))
    .filter(Boolean);
}

function updateModuleMoveButtons() {
  if (!moduleTogglesEl) return;
  const items = Array.from(moduleTogglesEl.querySelectorAll('.mod-item'));
  items.forEach((item, idx) => {
    const prevBtn = item.querySelector('.mod-move-btn[data-dir="-1"]');
    const nextBtn = item.querySelector('.mod-move-btn[data-dir="1"]');
    if (prevBtn) prevBtn.disabled = (idx === 0);
    if (nextBtn) nextBtn.disabled = (idx === items.length - 1);
  });
}

function applyModuleOrder(order, notifyMain = false) {
  const norm = normalizeModuleOrderList(order);
  if (moduleTogglesEl) {
    norm.forEach(mod => {
      const item = moduleTogglesEl.querySelector(`.mod-item[data-mod="${mod}"]`);
      if (item) moduleTogglesEl.appendChild(item);
    });
    updateModuleMoveButtons();
  }
  const barChipsEl = document.getElementById('chips-container');
  if (barChipsEl) {
    norm.forEach(mod => {
      const chip = chipMap[mod];
      if (chip) barChipsEl.appendChild(chip);
    });
  }
  if (notifyMain && window.api && window.api.setModuleOrder) {
    window.api.setModuleOrder(norm);
  }
}

function applyModuleVisibility(mod, isVisible) {
  const chip = chipMap[mod];
  if (chip) {
    chip.style.display = isVisible ? 'flex' : 'none';
  }
}

let suppressModulePillClickUntil = 0;

if (moduleTogglesEl) {
  moduleTogglesEl.querySelectorAll('.mod-move-btn').forEach(btn => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const item = btn.closest('.mod-item');
      if (!item) return;
      const dir = parseInt(btn.getAttribute('data-dir'), 10);
      if (dir === -1 && item.previousElementSibling) {
        moduleTogglesEl.insertBefore(item, item.previousElementSibling);
        applyModuleOrder(getCurrentModuleOrder(), true);
      } else if (dir === 1 && item.nextElementSibling) {
        moduleTogglesEl.insertBefore(item.nextElementSibling, item);
        applyModuleOrder(getCurrentModuleOrder(), true);
      }
    });
  });

  modulePills.forEach(pill => {
    pill.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      const item = pill.closest('.mod-item');
      if (!item) return;
      const startX = e.clientX;
      const startY = e.clientY;
      let dragging = false;

      const onMove = (ev) => {
        const dx = ev.clientX - startX;
        const dy = ev.clientY - startY;
        if (!dragging && Math.hypot(dx, dy) >= 4) {
          dragging = true;
          item.classList.add('mod-dragging');
        }
        if (!dragging) return;
        const siblings = Array.from(moduleTogglesEl.querySelectorAll('.mod-item'));
        for (const sib of siblings) {
          if (sib === item) continue;
          const r = sib.getBoundingClientRect();
          const midX = r.left + r.width / 2;
          const itemIdx = siblings.indexOf(item);
          const sibIdx = siblings.indexOf(sib);
          if (itemIdx < sibIdx && ev.clientX > midX) {
            moduleTogglesEl.insertBefore(sib, item);
            break;
          } else if (itemIdx > sibIdx && ev.clientX < midX) {
            moduleTogglesEl.insertBefore(item, sib);
            break;
          }
        }
      };

      const onEnd = () => {
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onEnd);
        window.removeEventListener('pointercancel', onEnd);
        if (dragging) {
          item.classList.remove('mod-dragging');
          suppressModulePillClickUntil = Date.now() + 120;
          applyModuleOrder(getCurrentModuleOrder(), true);
        }
      };

      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onEnd);
      window.addEventListener('pointercancel', onEnd);
    });

    pill.addEventListener('click', (e) => {
      e.stopPropagation();
      if (Date.now() < suppressModulePillClickUntil) return;
      pill.classList.toggle('active');
      const mod = pill.getAttribute('data-mod');
      const isVisible = pill.classList.contains('active');
      applyModuleVisibility(mod, isVisible);

      const currentModules = {};
      modulePills.forEach(p => {
        currentModules[p.getAttribute('data-mod')] = p.classList.contains('active');
      });
      if (window.api && window.api.setModules) {
        window.api.setModules(currentModules);
      }
    });
  });

  updateModuleMoveButtons();
}

const refreshPills = document.querySelectorAll('#refresh-rate-toggles .range-pill');
refreshPills.forEach(pill => {
  pill.addEventListener('click', (e) => {
    e.stopPropagation();
    refreshPills.forEach(p => p.classList.remove('active'));
    pill.classList.add('active');
    const rate = parseInt(pill.getAttribute('data-rate'), 10) || 1000;
    if (window.api && window.api.setRefreshRate) {
      window.api.setRefreshRate(rate);
    }
  });
});

// ==========================================================================
// Reorder Chips & Drag Handle Position Adjustment
// ==========================================================================
const chipsContainer = document.getElementById('chips-container');
let draggedChip = null;
let isDraggingChip = false;

// Load saved chip order
const savedOrder = localStorage.getItem('wstatus_chips_order');
if (savedOrder) {
  try {
    const ids = JSON.parse(savedOrder);
    ids.forEach(id => {
      const el = document.getElementById(id);
      if (el && chipsContainer) chipsContainer.appendChild(el);
    });
  } catch (e) {}
}

function saveChipOrder() {
  if (!chipsContainer) return;
  const currentIds = Array.from(chipsContainer.children).map(c => c.id);
  localStorage.setItem('wstatus_chips_order', JSON.stringify(currentIds));
}

// Visual indicator on Ctrl key & Keyboard Micro-nudging
window.addEventListener('keydown', (e) => {
  if (e.ctrlKey) {
    document.querySelectorAll('.metric-chip').forEach(c => {
      c.classList.add('ctrl-draggable');
    });

  }
});

window.addEventListener('keyup', (e) => {
  if (!e.ctrlKey) {
    document.querySelectorAll('.metric-chip').forEach(c => {
      c.classList.remove('ctrl-draggable');
    });
  }
});

// Drag and drop events for chips
document.querySelectorAll('.metric-chip').forEach(chip => {
  chip.addEventListener('dragstart', (e) => {
    isDraggingChip = true;
    draggedChip = chip;
    chip.style.opacity = '0.4';
    e.dataTransfer.effectAllowed = 'move';
  });

  chip.addEventListener('dragend', () => {
    if (draggedChip) draggedChip.style.opacity = '1';
    draggedChip = null;
    saveChipOrder();
    setTimeout(() => { isDraggingChip = false; }, 120);
  });

  chip.addEventListener('dragover', (e) => {
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
  });

  chip.addEventListener('drop', (e) => {
    e.preventDefault();
    if (draggedChip && draggedChip !== chip && chipsContainer) {
      const allChips = Array.from(chipsContainer.children);
      const draggedIdx = allChips.indexOf(draggedChip);
      const targetIdx = allChips.indexOf(chip);
      if (draggedIdx < targetIdx) {
        chipsContainer.insertBefore(draggedChip, chip.nextSibling);
      } else {
        chipsContainer.insertBefore(draggedChip, chip);
      }
      saveChipOrder();
    }
  });
});

// Header Quick Settings Gear Menu (Unified 2x2 Position Grid & Optional Start Keep)
const btnGear = document.getElementById('btn-gear');
const gearPopover = document.getElementById('gear-popover');
const posGridBtns = document.querySelectorAll('#kongdak-pos-grid .gear-preset-btn');
const chkKeepStart = document.getElementById('chk-keep-start');
const chkSidePin = document.getElementById('chk-side-pin');
const rngSideOpacity = document.getElementById('rng-side-opacity');
const sideOpacityValEl = document.getElementById('side-opacity-val');
let showCpuClockEnabled = false;
const chkShowCpuClock = document.getElementById('chk-show-cpu-clock');
let showRamUsedEnabled = false;
const chkShowRamUsed = document.getElementById('chk-show-ram-used');
const chkShowTemp = document.getElementById('chk-show-temp');
const stripSizeBtns = document.querySelectorAll('#strip-size-switcher .gear-preset-btn');
const stripStyleBtns = document.querySelectorAll('#strip-style-switcher .gear-preset-btn');
const miniPosBtns = document.querySelectorAll('#mini-pos-switcher .mini-pos-btn');
const win10TraySection = document.getElementById('win10-tray-section');
const win10TrayEdgeBtns = document.querySelectorAll('#win10-tray-edge-switcher .gear-preset-btn');
const gearMonitorSection = document.getElementById('gear-monitor-section');
const monitorSwitcher = document.getElementById('monitor-switcher');
let currentTargetMonitor = 0;

function renderMonitorSwitcher(monInfo) {
  if (!gearMonitorSection || !monitorSwitcher) return;
  if (!monInfo || !Array.isArray(monInfo.items) || monInfo.items.length < 2) {
    gearMonitorSection.style.display = 'none';
    monitorSwitcher.innerHTML = '';
    return;
  }
  currentTargetMonitor = monInfo.currentIndex || 0;
  gearMonitorSection.style.display = '';
  monitorSwitcher.innerHTML = '';
  monInfo.items.forEach(item => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'gear-preset-btn' + (item.index === currentTargetMonitor ? ' active' : '');
    btn.dataset.monitorIdx = String(item.index);
    btn.textContent = item.isPrimary
      ? (typeof window.t === 'function' ? window.t('gearMonitorPrimary') : '주 모니터 (1)')
      : (typeof window.t === 'function' ? window.t('gearMonitorSecondary', { n: item.index + 1 }) : `모니터 ${item.index + 1}`);
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      currentTargetMonitor = item.index;
      monitorSwitcher.querySelectorAll('.gear-preset-btn').forEach(b => {
        b.classList.toggle('active', b.dataset.monitorIdx === String(currentTargetMonitor));
      });
      if (window.api && window.api.setTargetMonitor) {
        window.api.setTargetMonitor(currentTargetMonitor);
      }
    });
    monitorSwitcher.appendChild(btn);
  });
}

if (window.api && window.api.getMonitors) {
  window.api.getMonitors().then(renderMonitorSwitcher).catch(() => {});
  if (window.api.onTargetMonitorChanged) {
    window.api.onTargetMonitorChanged((idx) => {
      currentTargetMonitor = idx || 0;
      if (monitorSwitcher) {
        monitorSwitcher.querySelectorAll('.gear-preset-btn').forEach(b => {
          b.classList.toggle('active', b.dataset.monitorIdx === String(currentTargetMonitor));
        });
      }
    });
  }
}

let currentStripPos = 'auto';
let currentTaskbarAlign = 'center';
let showTemperatureEnabled = false;
let currentStripSize = 'normal';
let currentStripStyle = 'default';
let currentDiskMode = 'gb';
let currentSidePinned = false;
let currentSideOpacity = 95;

// Size the taskbar strip was shrunk to because of missing room (null = shown at the chosen size)
let currentStripAutoSize = null;
let currentStripNoRoom = false;
const stripSizeNotice = document.getElementById('strip-size-notice');

function getStripSizeNoticeKey() {
  if (currentStripPos === 'desktop-left' || currentStripPos === 'desktop-right') return null;
  if (currentStripNoRoom) return 'stripHiddenNoRoom';
  if (currentStripSize === 'compact') return null;
  if (currentStripAutoSize === 'compact') return 'stripSizeShownSmall';
  if (currentStripSize === 'large' && (currentStripAutoSize === 'normal' || currentStripAutoSize === 'tight')) return 'stripSizeShownNormal';
  return null;
}

function updateStripSizeNotice() {
  if (!stripSizeNotice) return;
  const key = getStripSizeNoticeKey();
  stripSizeNotice.hidden = !key;
  if (key) {
    stripSizeNotice.dataset.i18n = key; // lets a language switch retranslate it
    stripSizeNotice.textContent = window.t(key);
  } else {
    delete stripSizeNotice.dataset.i18n;
    stripSizeNotice.textContent = '';
  }
}

function updateStripSizeUI() {
  stripSizeBtns.forEach(b => b.classList.toggle('active', b.dataset.stripSize === currentStripSize));
  updateStripSizeNotice();
}

function chooseStripSize(size) {
  currentStripSize = ['compact', 'large'].includes(size) ? size : 'normal';
  updateStripSizeUI();
  if (window.api && window.api.setStripSize) {
    window.api.setStripSize(currentStripSize);
  }
}

function updateStripStyleUI() {
  stripStyleBtns.forEach(b => b.classList.toggle('active', b.dataset.stripStyle === currentStripStyle));
}

function updateSideOpacityUI() {
  if (rngSideOpacity) rngSideOpacity.value = String(currentSideOpacity);
  if (sideOpacityValEl) sideOpacityValEl.textContent = `${currentSideOpacity}%`;
}

function updatePresetUI() {
  const activeChoice = (currentStripPos === 'desktop-left' || currentStripPos === 'desktop-right')
    ? currentStripPos
    : ((currentStripPos === 'auto')
        ? (currentTaskbarAlign === 'left' ? 'right' : 'left')
        : currentStripPos);
  posGridBtns.forEach(b => b.classList.toggle('active', b.dataset.posChoice === activeChoice));
  miniPosBtns.forEach(b => b.classList.toggle('active', b.dataset.posChoice === activeChoice));
  updateStripSizeNotice();
}

if (btnGear && gearPopover) {
  btnGear.addEventListener('click', async (e) => {
    e.stopPropagation();
    const willOpen = !gearPopover.classList.contains('open');
    gearPopover.classList.toggle('open', willOpen);
    btnGear.classList.toggle('active', willOpen);
    if (!willOpen) hideOpacityTip();
    if (willOpen && window.api && window.api.getTaskbarAlign) {
      try {
        currentTaskbarAlign = await window.api.getTaskbarAlign();
        updatePresetUI();
      } catch (_) {}
    }
  });

  document.addEventListener('click', (e) => {
    if (gearPopover.classList.contains('open') && !e.target.closest('#gear-menu-wrapper')) {
      gearPopover.classList.remove('open');
      btnGear.classList.remove('active');
      hideOpacityTip();
    }
  });
}

// Card opacity help: appears after a short hover (or keyboard focus) on the row
const OPACITY_TIP_DELAY_MS = 500;
const opacityRow = document.getElementById('gear-opacity-row');
const opacityTip = document.getElementById('opacity-tip');
let opacityTipTimer = null;
let opacityTipHover = false;
let opacityTipFocus = false;
let opacityTipDragging = false;

function placeOpacityTip() {
  const gap = 8;
  const row = opacityRow.getBoundingClientRect();
  const w = opacityTip.offsetWidth;
  const left = Math.min(row.left + (row.width - w) / 2, window.innerWidth - w - gap);
  opacityTip.style.left = `${Math.max(gap, left)}px`;
  // Anchored by the edge nearest the row, so the slider is never covered
  const above = row.top - gap - opacityTip.offsetHeight >= gap;
  opacityTip.style.top = above ? 'auto' : `${row.bottom + gap}px`;
  opacityTip.style.bottom = above ? `${window.innerHeight - row.top + gap}px` : 'auto';
}

function scheduleOpacityTip() {
  if (opacityTip.classList.contains('open')) return;
  clearTimeout(opacityTipTimer);
  opacityTipTimer = setTimeout(() => {
    opacityTipTimer = null;
    opacityTip.classList.add('open');
    placeOpacityTip();
  }, OPACITY_TIP_DELAY_MS);
}

function hideOpacityTip() {
  clearTimeout(opacityTipTimer);
  opacityTipTimer = null;
  opacityTipHover = false;
  opacityTipFocus = false;
  opacityTipDragging = false;
  if (opacityTip) opacityTip.classList.remove('open');
}

function hideOpacityTipIfLeft() {
  if (!opacityTipHover && !opacityTipFocus && !opacityTipDragging) hideOpacityTip();
}

if (opacityRow && opacityTip && rngSideOpacity && gearPopover) {
  opacityRow.addEventListener('mouseenter', () => {
    opacityTipHover = true;
    scheduleOpacityTip();
  });
  opacityRow.addEventListener('mouseleave', () => {
    opacityTipHover = false;
    hideOpacityTipIfLeft();
  });
  rngSideOpacity.addEventListener('pointerdown', () => {
    opacityTipDragging = true;
    opacityTipFocus = false; // focus left behind by a click must not keep the help open
  });
  const endDrag = () => {
    if (!opacityTipDragging) return;
    opacityTipDragging = false;
    opacityTipHover = opacityRow.matches(':hover');
    hideOpacityTipIfLeft();
  };
  window.addEventListener('pointerup', endDrag);
  window.addEventListener('pointercancel', endDrag);
  rngSideOpacity.addEventListener('focus', () => {
    if (opacityTipDragging || !rngSideOpacity.matches(':focus-visible')) return;
    opacityTipFocus = true;
    scheduleOpacityTip();
  });
  rngSideOpacity.addEventListener('blur', () => {
    opacityTipFocus = false;
    hideOpacityTipIfLeft();
  });
  gearPopover.addEventListener('scroll', () => {
    // Tabbing to the slider can itself scroll the menu: a pending help restarts, a visible one closes
    if (opacityTipTimer) scheduleOpacityTip();
    else hideOpacityTip();
  });
  window.addEventListener('resize', () => {
    if (opacityTip.classList.contains('open')) placeOpacityTip();
  });
}

// Saved settings arrive asynchronously; a position click before that waits so it follows the saved "keep Start" value
let stripConfigLoaded = !(window.api && window.api.getConfig);
let pendingStripPosChoice = null;
let keepStartTouched = false;

function markStripConfigLoaded() {
  stripConfigLoaded = true;
  const choice = pendingStripPosChoice;
  pendingStripPosChoice = null;
  if (choice) applyStripPosChoice(choice);
}

function applyStripPosChoice(choice) {
  if (!['left', 'right', 'desktop-left', 'desktop-right'].includes(choice)) return;
  if (!stripConfigLoaded) {
    pendingStripPosChoice = choice;
    return;
  }
  currentStripPos = choice;
  const isTaskbarSide = (choice === 'left' || choice === 'right');
  const keepStart = chkKeepStart && chkKeepStart.checked;
  const nextAlign = (choice === 'right') ? 'left' : 'center';
  if (isTaskbarSide && !keepStart) {
    currentTaskbarAlign = nextAlign;
  }
  updatePresetUI();
  if (window.api) {
    if (window.api.setStripPosition) window.api.setStripPosition(choice);
    if (isTaskbarSide && !keepStart && window.api.setTaskbarAlign) window.api.setTaskbarAlign(nextAlign);
  }
}

posGridBtns.forEach(btn => {
  btn.addEventListener('click', (e) => {
    e.stopPropagation();
    applyStripPosChoice(btn.dataset.posChoice);
  });
});

miniPosBtns.forEach(btn => {
  btn.addEventListener('click', (e) => {
    e.stopPropagation();
    applyStripPosChoice(btn.dataset.posChoice);
  });
});

if (window.api) {
  if (window.api.getConfig) {
    window.api.getConfig().then(cfg => {
      if (cfg && cfg.stripPosition) {
        currentStripPos = cfg.stripPosition;
        updatePresetUI();
      }
      showTemperatureEnabled = !!(cfg && cfg.showTemperature);
      if (chkShowTemp) chkShowTemp.checked = showTemperatureEnabled;
      showCpuClockEnabled = !!(cfg && cfg.showCpuClock);
      if (chkShowCpuClock) chkShowCpuClock.checked = showCpuClockEnabled;
      showRamUsedEnabled = !!(cfg && cfg.showRamUsed);
      if (chkShowRamUsed) chkShowRamUsed.checked = showRamUsedEnabled;
      currentStripSize = (cfg && ['compact', 'large'].includes(cfg.stripSize)) ? cfg.stripSize : 'normal';
      currentStripAutoSize = (cfg && cfg.stripAutoSize) || null;
      currentStripNoRoom = !!(cfg && cfg.stripNoRoom);
      updateStripSizeUI();
      currentStripStyle = (cfg && cfg.stripStyle === 'text-only') ? 'text-only' : 'default';
      updateStripStyleUI();
      currentDiskMode = (cfg && cfg.diskDisplayMode === 'percent') ? 'percent' : 'gb';
      if (latestDiskData) renderDiskCardText(latestDiskData, false);
      if (chkKeepStart && !keepStartTouched) chkKeepStart.checked = !!(cfg && cfg.keepStartButton === true);
      currentSidePinned = !!(cfg && cfg.sidePinned);
      if (chkSidePin) chkSidePin.checked = currentSidePinned;
      currentSideOpacity = (cfg && typeof cfg.sideOpacity === 'number') ? Math.max(55, Math.min(100, Math.round(cfg.sideOpacity))) : 95;
      updateSideOpacityUI();
      if (cfg && cfg.isWin10 === true) {
        if (win10TraySection) win10TraySection.style.display = '';
      }
      if (cfg && cfg.appVersion) currentAppVersion = cfg.appVersion;
      if (cfg && cfg.runMode) currentRunMode = cfg.runMode;
      if (cfg && cfg.updateNotice) {
        updateNotice = cfg.updateNotice;
        renderUpdateUI();
      }
      renderGearAppMeta();
      currentAutoStartNotice = (cfg && cfg.autoStartNotice) ? cfg.autoStartNotice : null;
      renderAutoStartNotice();
    }).catch(() => {}).then(markStripConfigLoaded);
  }
  win10TrayEdgeBtns.forEach(btn => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const targetEdge = btn.dataset.trayEdge;
      if (window.api && window.api.moveWin10TaskbarEdge && targetEdge) {
        window.api.moveWin10TaskbarEdge(targetEdge).catch(() => {});
      }
    });
  });
  if (window.api.onStripNoRoomChanged) {
    window.api.onStripNoRoomChanged((noRoom) => {
      currentStripNoRoom = !!noRoom;
      updateStripSizeNotice();
    });
  }
  if (window.api.onStripAutoSizeChanged) {
    window.api.onStripAutoSizeChanged((size) => {
      currentStripAutoSize = size || null;
      updateStripSizeNotice();
    });
  }
  stripSizeBtns.forEach(btn => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      chooseStripSize(btn.dataset.stripSize);
    });
  });
  function applyStripStyleChoice(styleChoice) {
    const nextStyle = styleChoice === 'text-only' ? 'text-only' : 'default';
    currentStripStyle = nextStyle;
    updateStripStyleUI();
    if (window.api && window.api.setStripStyle) {
      window.api.setStripStyle(nextStyle);
    }
  }
  stripStyleBtns.forEach(btn => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      applyStripStyleChoice(btn.dataset.stripStyle);
    });
  });
  if (chkShowTemp) {
    chkShowTemp.addEventListener('change', () => {
      showTemperatureEnabled = !!chkShowTemp.checked;
      if (window.api && window.api.setShowTemperature) {
        window.api.setShowTemperature(showTemperatureEnabled);
      }
    });
  }
  if (chkShowCpuClock) {
    chkShowCpuClock.addEventListener('change', () => {
      showCpuClockEnabled = !!chkShowCpuClock.checked;
      if (window.api && window.api.setShowCpuClock) {
        window.api.setShowCpuClock(showCpuClockEnabled);
      }
    });
  }
  if (chkShowRamUsed) {
    chkShowRamUsed.addEventListener('change', () => {
      showRamUsedEnabled = !!chkShowRamUsed.checked;
      if (window.api && window.api.setShowRamUsed) {
        window.api.setShowRamUsed(showRamUsedEnabled);
      }
    });
  }
  if (chkKeepStart) {
    chkKeepStart.addEventListener('change', () => {
      keepStartTouched = true;
      if (window.api && window.api.setKeepStartButton) {
        window.api.setKeepStartButton(chkKeepStart.checked);
      }
    });
  }
  if (chkSidePin) {
    chkSidePin.addEventListener('change', () => {
      currentSidePinned = !!chkSidePin.checked;
      if (window.api && window.api.setSidePinned) {
        window.api.setSidePinned(currentSidePinned);
      }
    });
  }
  if (rngSideOpacity) {
    rngSideOpacity.addEventListener('input', () => {
      const val = Math.max(55, Math.min(100, parseInt(rngSideOpacity.value, 10) || 95));
      currentSideOpacity = val;
      updateSideOpacityUI();
      if (window.api && window.api.setSideOpacity) {
        window.api.setSideOpacity(val);
      }
    });
  }
  if (window.api.onSidePinnedChanged) {
    window.api.onSidePinnedChanged((pinned) => {
      currentSidePinned = !!pinned;
      if (chkSidePin) chkSidePin.checked = currentSidePinned;
    });
  }
  if (window.api.onSideOpacityChanged) {
    window.api.onSideOpacityChanged((op) => {
      const val = parseInt(op, 10);
      if (!isNaN(val)) {
        currentSideOpacity = Math.max(55, Math.min(100, val));
        updateSideOpacityUI();
      }
    });
  }
  if (window.api.onStripPositionChanged) {
    window.api.onStripPositionChanged((pos) => {
      currentStripPos = pos;
      updatePresetUI();
    });
  }
  if (window.api.onTaskbarAlignChanged) {
    window.api.onTaskbarAlignChanged((align) => {
      currentTaskbarAlign = align;
      updatePresetUI();
    });
  }
}

// Weather Location Search & Selection in Gear Menu (Auto + Max 2 Extra Cities)
const weatherLocInput = document.getElementById('weather-loc-input');
const btnWeatherSearch = document.getElementById('btn-weather-search');
const btnWeatherAuto = document.getElementById('btn-weather-auto');
const weatherLocResults = document.getElementById('weather-loc-results');
const weatherSavedList = document.getElementById('weather-saved-list');

function buildWeatherSvg(condition, size, isCard) {
  const sw = isCard ? '2.2' : '2';
  const fillAlpha = isCard ? '0.25' : '0.2';
  if (condition === 'sunny') {
    const fill = isCard ? ' fill="rgba(245, 158, 11, 0.2)"' : '';
    return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="#f59e0b" stroke-width="${sw}"><circle cx="12" cy="12" r="4"${fill}/><path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41"/></svg>`;
  }
  if (condition === 'clear-night') {
    return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="#a5b4fc" stroke-width="${sw}" stroke-linecap="round" stroke-linejoin="round"><path d="M20.5 14.5A8.5 8.5 0 0 1 9.5 3.5a7 7 0 0 0 11 11z" fill="rgba(165, 180, 252, ${fillAlpha})"/><circle cx="17.5" cy="5.7" r="1" fill="#a5b4fc" stroke="none"/></svg>`;
  }
  if (condition === 'partly') {
    return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke-width="${sw}" stroke-linecap="round" stroke-linejoin="round"><path d="M8 2v1.5M2.2 8.5h1.3M3.8 4.2l1 1" stroke="#f59e0b"/><path d="M4.6 10.6a3.4 3.4 0 1 1 5.8-3.4" stroke="#f59e0b"/><path d="M18 20H10a5.8 5.8 0 1 1 5.6-7.6h2.1a3.8 3.8 0 1 1 .3 7.6Z" stroke="#93c5fd" fill="rgba(147, 197, 253, ${fillAlpha})"/></svg>`;
  }
  if (condition === 'partly-night') {
    return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke-width="${sw}" stroke-linecap="round" stroke-linejoin="round"><path d="M11 3.4a4.4 4.4 0 1 0 3.7 7.1 3.8 3.8 0 0 1-3.7-7.1Z" stroke="#a5b4fc"/><path d="M18 20H10a5.8 5.8 0 1 1 5.6-7.6h2.1a3.8 3.8 0 1 1 .3 7.6Z" stroke="#93c5fd" fill="rgba(147, 197, 253, ${fillAlpha})"/></svg>`;
  }
  if (condition === 'rain') {
    const fill = isCard ? ' fill="rgba(56, 189, 248, 0.2)"' : '';
    return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="#38bdf8" stroke-width="${sw}" stroke-linecap="round"><path d="M4 14.899A7 7 0 1 1 15.71 8h1.79a4.5 4.5 0 0 1 2.5 8.242M8 19v2M12 17v2M16 19v2"${fill}/></svg>`;
  }
  if (condition === 'thunder') {
    return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke-width="${sw}" stroke-linecap="round" stroke-linejoin="round"><path d="M4 14.899A7 7 0 1 1 15.71 8h1.79a4.5 4.5 0 0 1 2.5 8.242" stroke="#93c5fd"/><path d="M13 11.5 9.3 16.8h4l-2.5 5.2" stroke="#facc15"/></svg>`;
  }
  if (condition === 'fog') {
    return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="#94a3b8" stroke-width="${sw}" stroke-linecap="round"><path d="M4 13.5A7 7 0 1 1 15.71 8h1.79a4.5 4.5 0 0 1 2.2 5.5M4 16.5h16M6 20h12"/></svg>`;
  }
  if (condition === 'snow') {
    return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="#bae6fd" stroke-width="${sw}" stroke-linecap="round"><path d="M4 14.899A7 7 0 1 1 15.71 8h1.79a4.5 4.5 0 0 1 2.5 8.242"/><circle cx="8" cy="19.5" r="1" fill="#bae6fd" stroke="none"/><circle cx="12" cy="17.8" r="1" fill="#bae6fd" stroke="none"/><circle cx="16" cy="19.5" r="1" fill="#bae6fd" stroke="none"/></svg>`;
  }
  return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="#93c5fd" stroke-width="${sw}"><path d="M17.5 19H9a7 7 0 1 1 6.71-9h1.79a4.5 4.5 0 1 1 0 9Z" fill="rgba(147, 197, 253, ${fillAlpha})"/></svg>`;
}

let latestWeatherData = null;
let latestWeatherListState = null;

function redrawWeatherDisplay() {
  if (latestWeatherData) renderWeatherUI(latestWeatherData);
  if (latestWeatherListState) {
    renderSavedWeatherList(
      latestWeatherListState.locs,
      latestWeatherListState.activeIdx,
      latestWeatherListState.hideAuto,
      latestWeatherListState.autoUnhideNotice
    );
  }
}

function renderWeatherUI(w) {
  if (!w) return;
  latestWeatherData = w;
  const isEn = typeof window.getCurrentLang === 'function' && window.getCurrentLang() === 'en';
  const rawCond = w.condition || '흐림';
  let condText = (rawCond === '구름 조금') ? '구름조금' : rawCond;
  if (isEn) {
    const condMap = { '맑음': 'Clear', '구름조금': 'Fair', '구름 조금': 'Fair', '흐림': 'Cloudy', '비': 'Rain', '눈': 'Snow', '안개': 'Fog', '뇌우': 'Storm' };
    condText = condMap[condText] || condText;
  }
  if (weatherDesc) weatherDesc.textContent = condText;
  if (weatherTemp) weatherTemp.textContent = `${w.temp}°C`;
  if (cardWeatherVal) cardWeatherVal.textContent = `${w.temp}°C ${condText}`;
  if (cardWeatherSub) {
    const rawLoc = (isEn
      ? (w.nameEn || w.nameKo || w.locationName || '')
      : (w.nameKo || w.nameEn || w.locationName || '')).trim();
    const total = Number(w.totalLocations) || 1;
    const activeIdxNum = Number(w.activeIndex) || 0;
    const dispIdx = (typeof w.displayIndex === 'number') ? w.displayIndex : activeIdxNum;
    let srcSuffix = '';
    if (activeIdxNum === 0) {
      if (w.isHomeOverride || w.source === 'manual_home') {
        srcSuffix = typeof window.t === 'function' ? window.t('weatherHomeSuffix') : (isEn ? ' · set manually' : ' · 직접 지정');
      } else if (w.source === 'windows') {
        const accKm = (typeof w.accMeters === 'number' && w.accMeters > 1000) ? Math.max(1, Math.round(w.accMeters / 1000)) : 0;
        srcSuffix = accKm > 0
          ? (typeof window.t === 'function' ? window.t('weatherWinAccSuffix', { km: accKm }) : (isEn ? ` · Windows location · ~${accKm}km accuracy` : ` · Windows 위치 · 약 ${accKm}km 오차`))
          : (typeof window.t === 'function' ? window.t('weatherWinSuffix') : (isEn ? ' · Windows location' : ' · Windows 위치'));
      } else if (w.source === 'ip') {
        srcSuffix = typeof window.t === 'function' ? window.t('weatherIpSuffix') : (isEn ? ' · by IP · may be inaccurate' : ' · IP 기준 · 부정확할 수 있음');
      }
    }
    const fallbackName = typeof window.t === 'function' ? window.t('weatherFallbackName') : '현재 위치';
    const baseLoc = rawLoc || fallbackName;
    const countSuffix = total > 1 ? ` (${dispIdx + 1}/${total})` : '';
    const locLabel = `${baseLoc}${srcSuffix}${countSuffix}`;
    cardWeatherSub.textContent = typeof window.t === 'function'
      ? window.t('weatherHumidity', { hum: w.humidity, loc: locLabel })
      : `습도: ${w.humidity}% · ${locLabel}`;
  }
  const condition = w.icon || 'cloudy';
  const iconSvgPill = buildWeatherSvg(condition, 18, false);
  const iconSvgCard = buildWeatherSvg(condition, 22, true);
  if (weatherIconBox) weatherIconBox.innerHTML = iconSvgPill;
  if (cardWeatherIconBox) cardWeatherIconBox.innerHTML = iconSvgCard;
  const rotateBadge = document.getElementById('weather-rotate-badge');
  if (rotateBadge) {
    const total = Number(w.totalLocations) || 1;
    const dispIdx = (typeof w.displayIndex === 'number') ? w.displayIndex : (Number(w.activeIndex) || 0);
    if (total >= 2) {
      rotateBadge.textContent = `⇄ ${dispIdx + 1}/${total}`;
      rotateBadge.style.display = 'inline-block';
    } else {
      rotateBadge.style.display = 'none';
    }
  }
}

let currentWeatherHideAuto = false;
let currentWeatherAutoUnhideNotice = false;
let weatherAddDisabled = false;
function renderSavedWeatherList(locs, activeIdx, hideAuto, autoUnhideNotice) {
  if (typeof hideAuto === 'boolean') currentWeatherHideAuto = hideAuto;
  if (typeof autoUnhideNotice === 'boolean') currentWeatherAutoUnhideNotice = autoUnhideNotice;
  latestWeatherListState = { locs, activeIdx, hideAuto: currentWeatherHideAuto, autoUnhideNotice: currentWeatherAutoUnhideNotice };
  if (!weatherSavedList) return;
  const list = Array.isArray(locs) && locs.length > 0 ? locs : [{ mode: 'auto', name: '' }];
  const manualCount = Math.max(0, list.length - 1);
  const autoItem = list[0] || {};
  const isHomeOverride = !!autoItem.isHomeOverride || autoItem.source === 'manual_home';
  const autoHidden = !isHomeOverride && manualCount >= 1 && (currentWeatherHideAuto || manualCount >= 3);
  const maxManual = autoHidden ? 3 : 2;
  const isHomeAndFull = isHomeOverride && manualCount >= 2;
  weatherAddDisabled = isHomeAndFull;
  const searchDisabled = !isHomeAndFull && manualCount >= maxManual;
  const visibleCount = autoHidden ? manualCount : (1 + manualCount);
  if (btnWeatherSearch) btnWeatherSearch.disabled = searchDisabled;
  if (weatherLocInput) weatherLocInput.disabled = searchDisabled;
  weatherSavedList.innerHTML = '';

  const autoRow = document.createElement('div');
  autoRow.className = 'gear-weather-saved-item' + (!autoHidden && (activeIdx || 0) === 0 ? ' active' : '');
  if (autoHidden) autoRow.style.opacity = '0.55';
  const autoLbl = document.createElement('span');
  const isEn = typeof window.getCurrentLang === 'function' && window.getCurrentLang() === 'en';
  const autoName = (isEn ? (autoItem.nameEn || autoItem.nameKo || autoItem.name || '') : (autoItem.nameKo || autoItem.nameEn || autoItem.name || '')).trim();
  const isIpSrc = !isHomeOverride && autoItem.source === 'ip';
  const accKm = (!isHomeOverride && autoItem.source === 'windows' && typeof autoItem.accMeters === 'number' && autoItem.accMeters > 1000)
    ? Math.max(1, Math.round(autoItem.accMeters / 1000))
    : 0;
  const fallbackName = typeof window.t === 'function' ? window.t('weatherFallbackName') : (isEn ? 'Current location' : '현재 위치');
  const autoDisplayName = autoName || fallbackName;
  if (isHomeOverride) {
    autoLbl.textContent = typeof window.t === 'function'
      ? window.t('weatherCurrentLocHome', { loc: autoDisplayName })
      : `📍 현재 위치 (${autoDisplayName} · 직접 지정)`;
  } else if (isIpSrc) {
    autoLbl.textContent = typeof window.t === 'function'
      ? window.t('weatherCurrentLocIp', { loc: autoDisplayName })
      : `📍 현재 위치 (${autoDisplayName} · IP 기준 · 부정확할 수 있음)`;
  } else if (autoItem.source === 'windows') {
    autoLbl.textContent = typeof window.t === 'function'
      ? (accKm > 0
        ? window.t('weatherCurrentLocWinAcc', { loc: autoDisplayName, km: accKm })
        : window.t('weatherCurrentLoc', { loc: autoDisplayName }))
      : `📍 현재 위치 (${autoDisplayName} · Windows 위치)`;
  } else {
    autoLbl.textContent = typeof window.t === 'function'
      ? window.t('weatherCurrentLocSimple')
      : '📍 현재 위치';
  }
  autoRow.appendChild(autoLbl);
  if (isHomeOverride) {
    const clearBtn = document.createElement('button');
    clearBtn.type = 'button';
    clearBtn.className = 'gear-weather-del-btn';
    clearBtn.style.fontSize = 'calc(var(--fs-gear) - 1px)';
    clearBtn.textContent = typeof window.t === 'function' ? window.t('weatherPinHomeClear') : '해제';
    clearBtn.addEventListener('click', async (e) => {
      e.stopPropagation();
      if (window.api && window.api.clearWeatherHomeOverride) {
        const res = await window.api.clearWeatherHomeOverride();
        if (res && res.weather) renderWeatherUI(res.weather);
        renderSavedWeatherList(res && res.weatherLocations, res && res.activeWeatherIndex, res && res.weatherHideAuto, res && res.weatherAutoUnhideNotice);
      }
    });
    autoRow.appendChild(clearBtn);
  } else if (manualCount >= 1) {
    const toggleBtn = document.createElement('button');
    toggleBtn.type = 'button';
    toggleBtn.className = 'gear-weather-del-btn';
    toggleBtn.style.fontSize = 'calc(var(--fs-gear) - 1px)';
    toggleBtn.disabled = autoHidden && manualCount >= 3;
    toggleBtn.textContent = typeof window.t === 'function'
      ? window.t(autoHidden ? 'weatherAutoShowBtn' : 'weatherAutoHideBtn')
      : (autoHidden ? '표시' : '숨김');
    toggleBtn.addEventListener('click', async (e) => {
      e.stopPropagation();
      if (window.api && window.api.setWeatherHideAuto) {
        const res = await window.api.setWeatherHideAuto(!autoHidden);
        if (res && res.weather) renderWeatherUI(res.weather);
        renderSavedWeatherList(res && res.weatherLocations, res && res.activeWeatherIndex, res && res.weatherHideAuto, res && res.weatherAutoUnhideNotice);
      }
    });
    autoRow.appendChild(toggleBtn);
  }
  autoRow.addEventListener('click', async (e) => {
    e.stopPropagation();
    if (window.api && window.api.selectWeatherIndex) {
      const res = await window.api.selectWeatherIndex(0);
      if (res && res.weather) renderWeatherUI(res.weather);
      renderSavedWeatherList(res && res.weatherLocations, res && res.activeWeatherIndex, res && res.weatherHideAuto);
    }
  });
  weatherSavedList.appendChild(autoRow);

  // S1: 1-time notice when legacy/IP-hidden auto location was restored by Windows Location
  if (!isHomeOverride && !autoHidden && currentWeatherAutoUnhideNotice) {
    const noticeEl = document.createElement('div');
    noticeEl.className = 'gear-weather-hint gear-weather-item-row';
    const noticeText = document.createElement('span');
    noticeText.textContent = typeof window.t === 'function'
      ? window.t('weatherAutoUnhideNotice')
      : 'Windows 위치로 현재 위치를 다시 찾아 표시했습니다. 원하지 않으면 숨김을 누르세요.';
    const dismissBtn = document.createElement('button');
    dismissBtn.type = 'button';
    dismissBtn.className = 'gear-weather-del-btn';
    dismissBtn.textContent = '×';
    dismissBtn.addEventListener('click', async (e) => {
      e.stopPropagation();
      currentWeatherAutoUnhideNotice = false;
      if (window.api && window.api.dismissWeatherUnhideNotice) {
        await window.api.dismissWeatherUnhideNotice();
      }
      noticeEl.remove();
    });
    noticeEl.appendChild(noticeText);
    noticeEl.appendChild(dismissBtn);
    weatherSavedList.appendChild(noticeEl);
  }

  // F7: Situational 1-line guidance when IP fallback or accuracy > 10km (hidden when home override is active)
  const needsAccuracyHint = !isHomeOverride && !autoHidden && (isIpSrc || (typeof autoItem.accMeters === 'number' && autoItem.accMeters > 10000));
  if (needsAccuracyHint) {
    const hintEl = document.createElement('div');
    hintEl.className = 'gear-weather-hint';
    if (autoItem.winGeoDisabled) {
      hintEl.textContent = typeof window.t === 'function'
        ? window.t('weatherHintWinDisabled')
        : 'Windows 설정 › 개인 정보 › 위치를 켜면 더 정확해집니다';
    } else {
      hintEl.textContent = typeof window.t === 'function'
        ? window.t('weatherHintLowAcc')
        : '📌 내 위치로 고정하거나, Wi-Fi가 있는 PC는 Wi-Fi를 켜 두면(연결하지 않아도 됨) 더 정확해집니다';
    }
    weatherSavedList.appendChild(hintEl);
  }

  for (let i = 1; i < list.length; i++) {
    const item = list[i];
    const row = document.createElement('div');
    row.className = 'gear-weather-saved-item' + (activeIdx === i ? ' active' : '');
    const lbl = document.createElement('span');
    lbl.textContent = (isEn ? (item.nameEn || item.nameKo || item.name) : (item.nameKo || item.nameEn || item.name)) || fallbackName;
    const actions = document.createElement('div');
    actions.className = 'gear-weather-saved-actions';
    const pinBtn = document.createElement('button');
    pinBtn.type = 'button';
    pinBtn.className = 'gear-weather-pin-btn';
    pinBtn.textContent = typeof window.t === 'function' ? window.t('weatherPinHomeBtn') : '📌 내 위치로';
    pinBtn.addEventListener('click', async (e) => {
      e.stopPropagation();
      if (window.api && window.api.setWeatherHomeOverride) {
        const res = await window.api.setWeatherHomeOverride({ fromIndex: i });
        if (res && res.weather) renderWeatherUI(res.weather);
        renderSavedWeatherList(res && res.weatherLocations, res && res.activeWeatherIndex, res && res.weatherHideAuto);
      }
    });
    const del = document.createElement('button');
    del.type = 'button';
    del.className = 'gear-weather-del-btn';
    del.textContent = '×';
    del.addEventListener('click', async (e) => {
      e.stopPropagation();
      if (window.api && window.api.removeWeatherLocation) {
        const res = await window.api.removeWeatherLocation(i);
        if (res && res.weather) renderWeatherUI(res.weather);
        renderSavedWeatherList(res && res.weatherLocations, res && res.activeWeatherIndex, res && res.weatherHideAuto);
      }
    });
    actions.appendChild(pinBtn);
    actions.appendChild(del);
    row.appendChild(lbl);
    row.appendChild(actions);
    row.addEventListener('click', async (e) => {
      e.stopPropagation();
      if (window.api && window.api.selectWeatherIndex) {
        const res = await window.api.selectWeatherIndex(i);
        if (res && res.weather) renderWeatherUI(res.weather);
        renderSavedWeatherList(res && res.weatherLocations, res && res.activeWeatherIndex, res && res.weatherHideAuto);
      }
    });
    weatherSavedList.appendChild(row);
  }
  if (visibleCount >= 3) {
    const hint = document.createElement('div');
    hint.className = 'gear-weather-limit';
    hint.textContent = typeof window.t === 'function'
      ? window.t(isHomeAndFull ? 'gearWeatherPinOnlyHint' : 'gearWeatherLimitHint')
      : (isHomeAndFull ? '최대 3곳 등록됨 (3/3) · 검색 후 📌 내 위치로 변경 가능' : '최대 3곳 등록됨 (3/3)');
    weatherSavedList.appendChild(hint);
  }
}

if (window.api && window.api.onWeatherUpdated) {
  window.api.onWeatherUpdated((payload) => {
    if (payload && payload.weather) renderWeatherUI(payload.weather);
    if (payload && payload.weatherLocations) renderSavedWeatherList(payload.weatherLocations, payload.activeWeatherIndex, payload.weatherHideAuto, payload.weatherAutoUnhideNotice);
  });
}

if (window.api && window.api.getWeatherState) {
  window.api.getWeatherState().then((st) => {
    if (st && st.weather) renderWeatherUI(st.weather);
    if (st && st.weatherLocations) renderSavedWeatherList(st.weatherLocations, st.activeWeatherIndex, st.weatherHideAuto, st.weatherAutoUnhideNotice);
  }).catch(() => {});
}

async function runWeatherLocationSearch() {
  if (!weatherLocInput || !weatherLocResults || !window.api || !window.api.searchWeatherLocations) return;
  const q = weatherLocInput.value.trim();
  if (!q) return;
  weatherLocResults.style.display = 'block';
  weatherLocResults.innerHTML = `<div class="gear-weather-item">${typeof window.t === 'function' ? window.t('gearWeatherSearching') : '검색 중...'}</div>`;
  try {
    const items = await window.api.searchWeatherLocations(q);
    if (!items || items.length === 0) {
      weatherLocResults.innerHTML = `<div class="gear-weather-item">${typeof window.t === 'function' ? window.t('gearWeatherNoResult') : '검색 결과 없음'}</div>`;
      return;
    }
    weatherLocResults.innerHTML = '';
    items.forEach((item) => {
      const div = document.createElement('div');
      div.className = 'gear-weather-item gear-weather-item-row' + (weatherAddDisabled ? ' add-disabled' : '');
      const nameSpan = document.createElement('span');
      nameSpan.textContent = item.name;
      const pinBtn = document.createElement('button');
      pinBtn.type = 'button';
      pinBtn.className = 'gear-weather-pin-btn';
      pinBtn.textContent = typeof window.t === 'function' ? window.t('weatherPinHomeBtn') : '📌 내 위치로';
      pinBtn.addEventListener('click', async (e) => {
        e.stopPropagation();
        weatherLocResults.style.display = 'none';
        weatherLocResults.innerHTML = '';
        weatherLocInput.value = '';
        if (window.api.setWeatherHomeOverride) {
          const res = await window.api.setWeatherHomeOverride({
            nameKo: item.nameKo || item.shortName || item.name,
            nameEn: item.nameEn || item.shortName || item.name,
            country_code: item.country_code || '',
            lat: item.lat,
            lon: item.lon
          });
          if (res && res.weather) renderWeatherUI(res.weather);
          if (res && res.weatherLocations) renderSavedWeatherList(res.weatherLocations, res.activeWeatherIndex, res.weatherHideAuto);
        }
      });
      div.appendChild(nameSpan);
      div.appendChild(pinBtn);
      div.addEventListener('click', async (e) => {
        e.stopPropagation();
        if (weatherAddDisabled) return;
        weatherLocResults.style.display = 'none';
        weatherLocResults.innerHTML = '';
        weatherLocInput.value = '';
        if (window.api.addWeatherLocation) {
          const res = await window.api.addWeatherLocation({
            name: item.shortName || item.name,
            nameKo: item.nameKo || item.shortName || item.name,
            nameEn: item.nameEn || item.shortName || item.name,
            country_code: item.country_code || '',
            lat: item.lat,
            lon: item.lon
          });
          if (res && res.weather) renderWeatherUI(res.weather);
          if (res && res.weatherLocations) renderSavedWeatherList(res.weatherLocations, res.activeWeatherIndex, res.weatherHideAuto);
        }
      });
      weatherLocResults.appendChild(div);
    });
  } catch (_) {
    weatherLocResults.innerHTML = `<div class="gear-weather-item">${typeof window.t === 'function' ? window.t('gearWeatherNoResult') : '검색 결과 없음'}</div>`;
  }
}

if (btnWeatherSearch) {
  btnWeatherSearch.addEventListener('click', (e) => {
    e.stopPropagation();
    runWeatherLocationSearch();
  });
}
if (weatherLocInput) {
  weatherLocInput.addEventListener('click', (e) => e.stopPropagation());
  weatherLocInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      e.stopPropagation();
      runWeatherLocationSearch();
    }
  });
}
if (btnWeatherAuto) {
  btnWeatherAuto.addEventListener('click', async (e) => {
    e.stopPropagation();
    if (weatherLocResults) {
      weatherLocResults.style.display = 'none';
      weatherLocResults.innerHTML = '';
    }
    if (weatherLocInput) weatherLocInput.value = '';
    if (window.api && window.api.setWeatherLocation) {
      const res = await window.api.setWeatherLocation({ mode: 'auto' });
      if (res && res.weather) renderWeatherUI(res.weather);
      if (res && res.weatherLocations) renderSavedWeatherList(res.weatherLocations, res.activeWeatherIndex);
    }
  });
}

// GitHub Release Update Badge & Manual Check + In-App Updater
const btnUpdate = document.getElementById('btn-update');
const brandTagEl = document.querySelector('.brand-tag');
const btnCheckUpdate = document.getElementById('btn-check-update');
const btnDownloadUpdate = document.getElementById('btn-download-update');
const updateStatusText = document.getElementById('update-status-text');
const updateActionRow = document.getElementById('update-action-row');
const btnUpdateRetry = document.getElementById('btn-update-retry');
const btnUpdateManual = document.getElementById('btn-update-manual');
let latestUpdateInfo = null;
let updatePhase = 'idle'; // 'idle' | 'downloading' | 'installing' | 'portable-ready' | 'cancelled' | 'page-manual' | 'failed'
let updatePercent = 0;
let updateNotice = null; // result of the last update: { kind: 'updated' | 'failed', version, versionTo, portable }
let updateTarget = { version: '', elevated: false };
let isManualCheckingUpdate = false;

function isUpdateBusy() {
  return updatePhase === 'downloading' || updatePhase === 'installing';
}

function renderUpdateBadge() {
  const idleText = `↑ ${latestUpdateInfo.latestTag}`;
  btnUpdate.classList.toggle('busy', isUpdateBusy());
  if (!isUpdateBusy()) {
    btnUpdate.textContent = idleText;
    return;
  }
  const installingText = window.t('updateBadgeInstalling');
  const shown = updatePhase === 'installing' ? installingText : `${updatePercent}%`;
  btnUpdate.replaceChildren(...[shown, idleText, '100%', installingText].map((text, i) => {
    const span = document.createElement('span');
    span.textContent = text;
    if (i > 0) span.setAttribute('aria-hidden', 'true');
    return span;
  }));
}

function renderUpdateActionButtons() {
  if (!updateActionRow || !btnUpdateRetry || !btnUpdateManual) return;
  const showRetry = updatePhase === 'failed';
  const showManual = updatePhase === 'failed' || updatePhase === 'page-manual';
  btnUpdateRetry.style.display = showRetry ? '' : 'none';
  btnUpdateRetry.disabled = isUpdateBusy();
  btnUpdateManual.style.display = showManual ? '' : 'none';
  updateActionRow.style.display = (showRetry || showManual) ? 'flex' : 'none';
}

function renderUpdateStatusText() {
  if (!updateStatusText) return;
  const info = latestUpdateInfo;
  if (info && info.hasUpdate && info.latestTag && updatePhase === 'idle') {
    const before = document.createTextNode(window.t('gearUpdateFoundBefore', { tag: info.latestTag }));
    const linkBtn = document.createElement('button');
    linkBtn.type = 'button';
    linkBtn.className = 'update-changelog-link';
    linkBtn.textContent = window.t('gearUpdateChangelogLink');
    linkBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      if (window.api && window.api.openReleasePage) {
        window.api.openReleasePage();
      }
    });
    const after = document.createTextNode(window.t('gearUpdateFoundAfter'));
    updateStatusText.replaceChildren(before, linkBtn, after);
    if (info.headline) {
      const why = document.createElement('div');
      why.className = 'update-headline';
      why.textContent = info.headline;
      updateStatusText.appendChild(why);
    }
    return;
  }

  const texts = {
    downloading: () => window.t('gearUpdateDownloading', { pct: updatePercent }),
    installing: () => window.t('gearUpdateInstalling', { ver: updateTarget.version, verTo: updateTarget.versionTo }) +
      (updateTarget.elevated ? ` ${window.t('gearUpdateAllowHint')}` : ''),
    'portable-ready': () => window.t('gearUpdatePortableReady'),
    cancelled: () => window.t('gearUpdateCancelled'),
    'page-manual': () => window.t('gearUpdatePageManual'),
    failed: () => window.t('gearUpdateDownloadFail')
  };
  if (texts[updatePhase]) {
    updateStatusText.textContent = texts[updatePhase]();
    return;
  }
  if (updateNotice && updateNotice.kind === 'failed') {
    updateStatusText.textContent = window.t('gearUpdateDownloadFail');
  } else if (updateNotice) {
    updateStatusText.textContent = window.t('gearUpdateDone', { ver: updateNotice.version, verTo: updateNotice.versionTo }) +
      (updateNotice.portable ? ` ${window.t('gearUpdateOldFileHint')}` : '');
  } else {
    updateStatusText.textContent = '';
  }
}

function renderUpdateUI() {
  const info = latestUpdateInfo;
  if (brandTagEl && info && info.currentVersion) {
    brandTagEl.textContent = `v${info.currentVersion}`;
  }
  if (info && info.hasUpdate && info.latestTag && btnUpdate) {
    renderUpdateBadge();
    btnUpdate.style.display = '';
    if (brandTagEl) brandTagEl.style.display = 'none';
    renderUpdateStatusText();
    if (btnDownloadUpdate) {
      const hasAsset = info.isPortable ? Boolean(info.portableAsset) : Boolean(info.setupAsset);
      const showDl = (hasAsset || currentRunMode === 'page') && updatePhase !== 'page-manual';
      btnDownloadUpdate.style.display = showDl ? 'block' : 'none';
      btnDownloadUpdate.disabled = isUpdateBusy();
    }
  } else {
    if (btnUpdate) btnUpdate.style.display = 'none';
    if (brandTagEl) brandTagEl.style.display = '';
    if (btnDownloadUpdate) btnDownloadUpdate.style.display = 'none';
    if (updateNotice || updatePhase !== 'idle') {
      renderUpdateStatusText();
    }
  }
  renderUpdateActionButtons();
}

function applyUpdateInfoUI(info) {
  // A check that finishes during a download must not replace the progress display
  if (!info || isUpdateBusy()) return;
  if (!latestUpdateInfo || info.latestTag !== latestUpdateInfo.latestTag) updatePhase = 'idle';
  latestUpdateInfo = info;
  renderUpdateUI();
}

function requestUpdate(e) {
  if (e && e.stopPropagation) e.stopPropagation();
  if (isUpdateBusy() || !window.api || !window.api.downloadAndInstallUpdate) return;
  window.api.downloadAndInstallUpdate().catch(() => {});
}

function openGearPopoverAndScrollBottom() {
  if (!btnGear || !gearPopover) return;
  gearPopover.classList.add('open');
  btnGear.classList.add('active');
  gearPopover.scrollTop = gearPopover.scrollHeight;
}

async function triggerManualUpdateCheck() {
  if (isUpdateBusy() || isManualCheckingUpdate) return;
  isManualCheckingUpdate = true;
  updateNotice = null;
  if (window.api && window.api.dismissUpdateNotice) {
    window.api.dismissUpdateNotice();
  }
  if (updateStatusText && typeof window.t === 'function') {
    updateStatusText.textContent = window.t('gearUpdateChecking');
  }
  if (btnCheckUpdate) btnCheckUpdate.disabled = true;
  try {
    if (window.api && window.api.checkForUpdates) {
      const info = await window.api.checkForUpdates();
      if (isUpdateBusy()) return;
      updatePhase = 'idle';
      if (!info || info.error) {
        if (updateStatusText && typeof window.t === 'function') {
          updateStatusText.textContent = window.t('gearUpdateFailed');
        }
        renderUpdateActionButtons();
      } else {
        applyUpdateInfoUI(info);
        if (!info.hasUpdate && updateStatusText && typeof window.t === 'function') {
          updateStatusText.textContent = window.t('gearUpdateLatest', { ver: info.currentVersion || currentAppVersion || '' });
        }
      }
    }
  } catch (_) {
    if (updateStatusText && typeof window.t === 'function') {
      updateStatusText.textContent = window.t('gearUpdateFailed');
    }
    renderUpdateActionButtons();
  } finally {
    isManualCheckingUpdate = false;
    if (btnCheckUpdate) btnCheckUpdate.disabled = false;
  }
}

if (window.api && window.api.onUpdateState) {
  window.api.onUpdateState((state) => {
    if (!state) return;
    if (state.phase === 'page-manual' || state.phase === 'failed' || state.phase === 'cancelled' || state.phase === 'portable-ready' || latestUpdateInfo) {
      updatePhase = state.phase;
      updatePercent = state.percent || 0;
      if (state.version) updateTarget = { version: state.version, versionTo: state.versionTo || state.version, elevated: !!state.elevated };
      renderUpdateUI();
    }
  });
}

if (window.api && window.api.onUpdateNoticeCleared) {
  window.api.onUpdateNoticeCleared(() => {
    if (!updateNotice) return;
    updateNotice = null;
    if (updatePhase === 'idle' && !(latestUpdateInfo && latestUpdateInfo.hasUpdate)) renderUpdateStatusText();
  });
}

if (window.api && window.api.onOpenGearPanel) {
  window.api.onOpenGearPanel((opts) => {
    openGearPopoverAndScrollBottom();
    if (opts && opts.runCheck) {
      triggerManualUpdateCheck();
    }
  });
}

if (btnDownloadUpdate) btnDownloadUpdate.addEventListener('click', requestUpdate);
if (btnUpdateRetry) btnUpdateRetry.addEventListener('click', requestUpdate);
if (btnUpdateManual) {
  btnUpdateManual.addEventListener('click', (e) => {
    e.stopPropagation();
    if (window.api && window.api.openReleasePage) {
      window.api.openReleasePage();
    }
  });
}

if (brandTagEl && window.api && window.api.getAppVersion) {
  window.api.getAppVersion().then((ver) => {
    if (ver && !brandTagEl.textContent) {
      brandTagEl.textContent = `v${ver}`;
    }
  }).catch(() => {});
}

if (brandTagEl) {
  brandTagEl.style.cursor = 'pointer';
  brandTagEl.addEventListener('click', (e) => {
    e.stopPropagation();
    openGearPopoverAndScrollBottom();
    triggerManualUpdateCheck();
  });
}

if (btnUpdate) {
  btnUpdate.addEventListener('click', requestUpdate);
}

if (btnCheckUpdate) {
  btnCheckUpdate.addEventListener('click', (e) => {
    e.stopPropagation();
    triggerManualUpdateCheck();
  });
}

if (window.api) {
  if (window.api.getUpdateInfo) {
    window.api.getUpdateInfo().then(applyUpdateInfoUI).catch(() => {});
  }
  if (window.api.onUpdateAvailable) {
    window.api.onUpdateAvailable(applyUpdateInfoUI);
  }
}
