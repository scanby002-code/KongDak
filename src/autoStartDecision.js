const path = require('path');

function normalizeWinExePath(filePath) {
  const raw = String(filePath || '').trim().replace(/^"+|"+$/g, '');
  if (!raw) return '';
  return path.win32.normalize(raw.replace(/\//g, '\\')).toLowerCase();
}

function parseRunKeyExePath(rawVal) {
  const s = String(rawVal || '').trim();
  if (!s) return '';
  if (s.startsWith('"')) {
    const endQuote = s.indexOf('"', 1);
    return endQuote > 1 ? s.slice(1, endQuote).trim() : s.slice(1).trim();
  }
  const exeIdx = s.toLowerCase().indexOf('.exe');
  if (exeIdx !== -1) {
    return s.slice(0, exeIdx + 4).trim();
  }
  return s.split(/\s+/)[0].trim();
}

function compareSemver(a, b) {
  const pa = String(a || '').replace(/^v/i, '').split('.').map(n => parseInt(n, 10) || 0);
  const pb = String(b || '').replace(/^v/i, '').split('.').map(n => parseInt(n, 10) || 0);
  for (let i = 0; i < 3; i++) {
    const va = pa[i] || 0;
    const vb = pb[i] || 0;
    if (va > vb) return 1;
    if (va < vb) return -1;
  }
  return 0;
}

function isNewerVersion(tag, currentVersion) {
  const diff = compareSemver(tag, currentVersion);
  if (diff !== 0) return diff > 0;
  // Same numbers: a final release is newer than its own beta
  return String(currentVersion).includes('-') && !String(tag).includes('-');
}

function cleanVersionText(ver) {
  return String(ver || '').trim().replace(/^v/i, '');
}

/**
 * Reads Task Manager's StartupApproved enabled flag for the given Run key name
 * from Electron's app.getLoginItemSettings().launchItems.
 * Returns true | false, or null when launchItems cannot be read or has no matching entry.
 */
function getLaunchItemEnabled(loginItemSettings, itemName = 'com.pulsedock.app') {
  try {
    const items = loginItemSettings && Array.isArray(loginItemSettings.launchItems)
      ? loginItemSettings.launchItems
      : null;
    if (!items) return null;
    const targetName = String(itemName || '').trim().toLowerCase();
    const matches = items.filter((item) => item && String(item.name || '').trim().toLowerCase() === targetName);
    if (matches.length === 0) return null;
    const hit = matches.find((item) => item.scope === 'user') || matches[0];
    return typeof hit.enabled === 'boolean' ? hit.enabled : null;
  } catch (_) {
    return null;
  }
}

/**
 * Pure decision function for Windows Run key (com.pulsedock.app) reconciliation.
 * Never reads disk or mutates the registry itself.
 */
function decideAutoStartAction({
  rawVal = '',
  regExe = '',
  regExists = false,
  regInTemp = false,
  regVer = '',
  regProd = '',
  regIsPortable = false,
  currentExe = '',
  currentVer = '',
  currentMode = 'page',
  isUpdatedLaunch = false,
  taskManagerEnabled = null
} = {}) {
  const trimmed = String(rawVal || '').trim();
  if (!trimmed) {
    return { action: 'empty' };
  }

  // Respect Task Manager "Startup apps" disabled state: never takeover, warn, or repair.
  if (taskManagerEnabled === false) {
    return { action: 'disabled-in-task-manager' };
  }

  const resolvedRegExe = regExe || parseRunKeyExePath(trimmed);
  if (!regExists || regInTemp) {
    return { action: 'repair', reason: !regExists ? 'missing' : 'temp' };
  }

  const normReg = normalizeWinExePath(resolvedRegExe);
  const normCur = normalizeWinExePath(currentExe);
  if (normReg && normCur && normReg === normCur) {
    return { action: 'same' };
  }

  if (currentMode === 'page') {
    return { action: 'none' };
  }

  const cleanRegVer = cleanVersionText(regVer);
  const cleanCurVer = cleanVersionText(currentVer);
  const isKongDakProduct = String(regProd || '').trim().toLowerCase() === 'kongdak';
  const hasValidRegVer = /^\d+\.\d+/.test(cleanRegVer);
  const isLowerVer = hasValidRegVer && isNewerVersion(cleanCurVer, cleanRegVer);
  const otherVer = (isKongDakProduct && hasValidRegVer) ? cleanRegVer : '';

  if (currentMode === 'installed') {
    if (isKongDakProduct && isLowerVer) {
      return { action: 'takeover', fromVer: cleanRegVer, toVer: cleanCurVer };
    }
    return { action: 'warn', otherVer };
  }

  if (currentMode === 'portable') {
    if (isKongDakProduct && regIsPortable && isUpdatedLaunch && isLowerVer) {
      return { action: 'takeover', fromVer: cleanRegVer, toVer: cleanCurVer };
    }
    return { action: 'warn', otherVer };
  }

  return { action: 'none' };
}

module.exports = {
  normalizeWinExePath,
  parseRunKeyExePath,
  compareSemver,
  isNewerVersion,
  cleanVersionText,
  getLaunchItemEnabled,
  decideAutoStartAction
};
