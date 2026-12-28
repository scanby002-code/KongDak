const path = require('path');

/**
 * Checks whether a directory is truly writable by creating and removing a unique temp file.
 * Intentionally avoids fs.access(), which does not reliably reflect Windows ACLs.
 */
function canWriteDirByProbe(dir, fsImpl) {
  if (!dir) return false;
  const f = fsImpl;
  const probeName = `.kongdak-write-probe-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.tmp`;
  const probePath = path.join(dir, probeName);
  let fd = null;
  let created = false;
  try {
    fd = f.openSync(probePath, 'wx');
    created = true;
    f.closeSync(fd);
    fd = null;
    return true;
  } catch (_) {
    return false;
  } finally {
    if (fd !== null) {
      try { f.closeSync(fd); } catch (_) {}
    }
    if (created) {
      try { f.unlinkSync(probePath); } catch (_) {}
    }
  }
}

/**
 * Builds the context-menu label for an available update tag (e.g. "v1.2.6으로 업데이트").
 */
function formatUpdateMenuLabel(tag, isEn) {
  const cleanTag = String(tag || '').trim();
  if (isEn) return `Update to ${cleanTag}`;
  const m = /(\d)\s*$/.exec(cleanTag);
  // In Korean pronunciation: 0(영), 3(삼), 6(육) take 으로; 1(일), 2(이), 4(사), 5(오), 7(칠), 8(팔), 9(구) take 로.
  const particle = (m && ['0', '3', '6'].includes(m[1])) ? '으로' : '로';
  return `${cleanTag}${particle} 업데이트`;
}

function defaultSanitizeAssetName(name) {
  return path.basename(String(name || '')).replace(/[^a-zA-Z0-9._-]/g, '_');
}

function safeUnlink(fsOps, filePath) {
  if (!filePath) return;
  try {
    if (fsOps.existsSync(filePath)) fsOps.unlinkSync(filePath);
  } catch (_) {}
}

/**
 * Executes the in-place update flow for installed, portable, or page (zip/dev) runs.
 * All side effects are injected so every branch can be tested without touching the host OS.
 * Never opens GitHub automatically on failure or page mode.
 */
async function executeUpdateFlow(deps) {
  const {
    info,
    mode,
    tempDir,
    execPath,
    portableFile = '',
    fsOps,
    isAllowedUpdateUrl,
    downloadFile,
    sha256OfFile,
    canWriteDir,
    launchSilentInstaller,
    runElevatedSetup,
    getMainHwnd = () => '0',
    showItemInFolder = () => {},
    beforePortableSpawn = () => {},
    restoreConfigSaves = () => {},
    releaseSingleInstanceLock = () => {},
    requestSingleInstanceLock = () => {},
    spawnPortable,
    quitForUpdate,
    announceInstall = async () => {},
    setPendingUpdate = () => {},
    notifyResult = () => {},
    sendState = () => {},
    openGearUI = () => {},
    log = () => {},
    sanitizeName = defaultSanitizeAssetName
  } = deps;

  if (!info || !info.hasUpdate) {
    return { ok: false, error: 'No update available' };
  }

  if (mode === 'page') {
    sendState({ phase: 'page-manual' });
    openGearUI({ runCheck: false });
    return { ok: true, mode: 'page', manual: true };
  }

  let tmpDownloadPath = '';
  try {
    const asset = mode === 'portable' ? info.portableAsset : info.setupAsset;
    if (!asset || !asset.url || !isAllowedUpdateUrl(asset.url)) {
      throw new Error('No matching release asset');
    }
    if (!asset.sha256) {
      throw new Error('Missing SHA256 digest');
    }

    const expectedSha = String(asset.sha256).trim().toLowerCase();
    const expectedSize = Number(asset.size) || 0;
    const safeName = sanitizeName(asset.name);
    if (!safeName) throw new Error('Invalid asset file name');

    if (mode === 'portable') {
      const pFile = String(portableFile || '').trim();
      if (!pFile) throw new Error('Missing PORTABLE_EXECUTABLE_FILE');
      const portableDir = path.dirname(pFile);
      const dirWritable = Boolean(canWriteDir(portableDir));

      if (!dirWritable) {
        const destPath = path.join(tempDir, safeName);
        tmpDownloadPath = destPath + '.download';
        let needDownload = true;
        if (fsOps.existsSync(destPath)) {
          const existingHash = await sha256OfFile(destPath);
          if (existingHash === expectedSha) {
            needDownload = false;
          } else {
            safeUnlink(fsOps, destPath);
          }
        }
        if (needDownload) {
          sendState({ phase: 'downloading', percent: 0 });
          await downloadFile(asset.url, tmpDownloadPath, expectedSize, (prog) => {
            sendState({ phase: 'downloading', percent: prog.percent || 0 });
          });
          const actualHash = await sha256OfFile(tmpDownloadPath);
          if (actualHash !== expectedSha) {
            safeUnlink(fsOps, tmpDownloadPath);
            throw new Error(`SHA256 mismatch (${actualHash})`);
          }
          safeUnlink(fsOps, destPath);
          fsOps.renameSync(tmpDownloadPath, destPath);
          tmpDownloadPath = '';
        }
        log(`UPDATE_DOWNLOADED:${destPath}|mode=portable-temp|reused=${!needDownload}`);
        try { showItemInFolder(destPath); } catch (_) {}
        sendState({ phase: 'portable-ready' });
        openGearUI({ runCheck: false });
        return { ok: true, mode: 'portable', fallbackTemp: true, path: destPath, launched: false };
      }

      const targetPath = path.join(portableDir, safeName);
      tmpDownloadPath = targetPath + '.download';

      if (fsOps.existsSync(targetPath)) {
        const existingHash = await sha256OfFile(targetPath);
        if (existingHash !== expectedSha) {
          throw new Error(`Existing portable file SHA256 mismatch (${existingHash})`);
        }
        log(`UPDATE_PORTABLE_REUSED:${targetPath}`);
      } else {
        sendState({ phase: 'downloading', percent: 0 });
        await downloadFile(asset.url, tmpDownloadPath, expectedSize, (prog) => {
          sendState({ phase: 'downloading', percent: prog.percent || 0 });
        });
        const actualHash = await sha256OfFile(tmpDownloadPath);
        if (actualHash !== expectedSha) {
          safeUnlink(fsOps, tmpDownloadPath);
          throw new Error(`SHA256 mismatch (${actualHash})`);
        }
        // Do not overwrite if a file appeared at targetPath while downloading
        if (fsOps.existsSync(targetPath)) {
          const raceHash = await sha256OfFile(targetPath);
          safeUnlink(fsOps, tmpDownloadPath);
          tmpDownloadPath = '';
          if (raceHash !== expectedSha) {
            throw new Error(`Existing portable file SHA256 mismatch (${raceHash})`);
          }
        } else {
          fsOps.renameSync(tmpDownloadPath, targetPath);
          tmpDownloadPath = '';
        }
      }

      openGearUI({ runCheck: false });
      sendState({ phase: 'installing', version: info.latestTag, elevated: false });
      await announceInstall({ version: info.latestTag, elevated: false });

      const finalHash = await sha256OfFile(targetPath);
      if (finalHash !== expectedSha) {
        throw new Error(`SHA256 mismatch before launch (${finalHash})`);
      }

      log(`UPDATE_PORTABLE_LAUNCH:${targetPath}`);
      setPendingUpdate(info.latestTag);
      beforePortableSpawn();
      releaseSingleInstanceLock();
      try {
        await spawnPortable(targetPath);
      } catch (spawnErr) {
        restoreConfigSaves();
        requestSingleInstanceLock();
        throw spawnErr;
      }
      quitForUpdate();
      return { ok: true, mode: 'portable', launched: true, path: targetPath };
    }

    // Installed mode
    const destPath = path.join(tempDir, safeName);
    tmpDownloadPath = destPath + '.download';
    let needDownload = true;

    if (fsOps.existsSync(destPath)) {
      let sizeOk = true;
      if (expectedSize > 0) {
        try {
          sizeOk = fsOps.statSync(destPath).size === expectedSize;
        } catch (_) {
          sizeOk = false;
        }
      }
      if (sizeOk) {
        const existingHash = await sha256OfFile(destPath);
        if (existingHash === expectedSha) {
          needDownload = false;
        } else {
          safeUnlink(fsOps, destPath);
        }
      } else {
        safeUnlink(fsOps, destPath);
      }
    }

    if (needDownload) {
      sendState({ phase: 'downloading', percent: 0 });
      await downloadFile(asset.url, tmpDownloadPath, expectedSize, (prog) => {
        sendState({ phase: 'downloading', percent: prog.percent || 0 });
      });
      const dlHash = await sha256OfFile(tmpDownloadPath);
      if (dlHash !== expectedSha) {
        safeUnlink(fsOps, tmpDownloadPath);
        throw new Error(`SHA256 mismatch (${dlHash})`);
      }
      safeUnlink(fsOps, destPath);
      fsOps.renameSync(tmpDownloadPath, destPath);
      tmpDownloadPath = '';
    }

    log(`UPDATE_DOWNLOADED:${destPath}|mode=installed|reused=${!needDownload}`);

    const installWritable = Boolean(canWriteDir(path.dirname(execPath)));
    openGearUI({ runCheck: false });
    sendState({ phase: 'installing', version: info.latestTag, elevated: !installWritable });
    await announceInstall({ version: info.latestTag, elevated: !installWritable });

    // Re-verify SHA256 immediately before executing installer
    const execHash = await sha256OfFile(destPath);
    if (execHash !== expectedSha) {
      safeUnlink(fsOps, destPath);
      throw new Error(`SHA256 mismatch before install (${execHash})`);
    }

    // Remembered on disk: if the installer fails after KongDak has closed, the next launch can say so
    setPendingUpdate(info.latestTag);

    if (installWritable) {
      await launchSilentInstaller(destPath);
      log('UPDATE_INSTALLER_STARTED:direct');
      quitForUpdate();
      return { ok: true, mode: 'installed', elevated: false, launched: true, path: destPath, reused: !needDownload };
    }

    // Elevated path via fullscreen_watcher.exe (no timeout while UAC prompt is open)
    const hwndStr = getMainHwnd() || '0';
    const elevRes = await runElevatedSetup(hwndStr, destPath);
    if (elevRes && elevRes.status === 'ok') {
      log('UPDATE_INSTALLER_STARTED:elevated');
      quitForUpdate();
      return { ok: true, mode: 'installed', elevated: true, launched: true, path: destPath, reused: !needDownload };
    }
    if (elevRes && elevRes.status === 'cancelled') {
      log('UPDATE_INSTALLER_CANCELLED:1223');
      // Keep verified destPath so retrying only re-verifies SHA256 and installs immediately
      setPendingUpdate('');
      sendState({ phase: 'cancelled' });
      openGearUI({ runCheck: false });
      notifyResult('cancelled');
      return { ok: false, mode: 'installed', elevated: true, cancelled: true, code: 1223, launched: false, path: destPath };
    }

    const reason = elevRes ? `${elevRes.status}|${elevRes.code}` : 'unknown';
    log(`UPDATE_INSTALLER_ELEVATED_ERR:${reason}`);
    setPendingUpdate('');
    sendState({ phase: 'failed' });
    openGearUI({ runCheck: false });
    notifyResult('failed');
    return { ok: false, mode: 'installed', elevated: true, error: reason, launched: false };
  } catch (err) {
    safeUnlink(fsOps, tmpDownloadPath);
    const message = err && err.message ? err.message : String(err);
    log(`UPDATE_ERR:${message}`);
    setPendingUpdate('');
    sendState({ phase: 'failed' });
    openGearUI({ runCheck: false });
    notifyResult('failed');
    return { ok: false, error: message, launched: false };
  }
}

module.exports = {
  canWriteDirByProbe,
  formatUpdateMenuLabel,
  defaultSanitizeAssetName,
  executeUpdateFlow
};
