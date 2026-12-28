const { isNewerVersion, cleanVersionText } = require('./autoStartDecision');

const INSTALL_DELAY_MS = 3000;
const HEADLINE_MAX = 100;

// Last digit as read aloud in Korean: 0 1 3 6 7 8 end in a consonant, 1 7 8 in ㄹ
function lastDigit(ver) {
  const m = /(\d)\s*$/.exec(String(ver || ''));
  return m ? m[1] : '';
}

function versionTo(ver) {
  return `${ver}${['0', '3', '6'].includes(lastDigit(ver)) ? '으로' : '로'}`;
}

function versionSubject(ver) {
  return `${ver}${['0', '1', '3', '6', '7', '8'].includes(lastDigit(ver)) ? '이' : '가'}`;
}

/**
 * Decides what to tell the user after a launch. lastRunVersion never goes down, so running an older
 * copy in between does not announce the same version twice.
 */
function decideLaunchNotice({ hadConfig = false, lastRunVersion = '', pendingUpdate = null, currentVersion = '', isPortable = false } = {}) {
  const cur = cleanVersionText(currentVersion);
  const last = cleanVersionText(lastRunVersion);
  const target = cleanVersionText(pendingUpdate && pendingUpdate.version);
  const nextLast = (last && isNewerVersion(last, cur)) ? last : cur;

  if (hadConfig && target && isNewerVersion(target, cur)) {
    return { notice: { kind: 'failed', version: target }, lastRunVersion: nextLast };
  }
  if (hadConfig && (!last || isNewerVersion(cur, last))) {
    return { notice: { kind: 'updated', version: cur, portable: Boolean(isPortable) }, lastRunVersion: nextLast };
  }
  return { notice: null, lastRunVersion: nextLast };
}

/** Text for the notification and the gear menu. kind: installing | updated | failed | cancelled */
function getUpdateMessage(kind, { version = '', elevated = false, portable = false } = {}, isEn = false) {
  const v = cleanVersionText(version);
  if (kind === 'installing') {
    const body = isEn
      ? `Updating KongDak to ${v}. It will close briefly and reopen.`
      : `콩닥을 ${versionTo(v)} 업데이트합니다. 잠시 꺼졌다가 다시 켜집니다.`;
    const uac = isEn ? ' If Windows asks for permission, choose "Yes".' : ' 허용 창이 뜨면 "예"를 눌러 주세요.';
    return { title: isEn ? 'KongDak Update' : '콩닥 업데이트', body: elevated ? body + uac : body };
  }
  if (kind === 'updated') {
    const body = isEn ? `Updated to ${v}.` : `${versionTo(v)} 업데이트했습니다.`;
    const old = isEn ? ' You can delete the old file.' : ' 예전 파일은 지우셔도 됩니다.';
    return { title: isEn ? 'KongDak Updated' : '콩닥 업데이트 완료', body: portable ? body + old : body };
  }
  if (kind === 'cancelled') {
    return {
      title: isEn ? 'KongDak Update' : '콩닥 업데이트',
      body: isEn ? 'Update cancelled. You are still on the current version.' : '업데이트를 취소했습니다. 지금 버전을 그대로 씁니다.'
    };
  }
  return {
    title: isEn ? 'KongDak Update' : '콩닥 업데이트',
    body: isEn ? 'Could not update. You are still on the current version.' : '업데이트하지 못했습니다. 지금 버전을 그대로 씁니다.'
  };
}

/** Reads "> 한 줄 안내: ..." from the first lines of a Release body as plain text ('' when absent). */
function extractHeadline(body) {
  const lines = String(body || '').split(/\r\n|\r|\n/)
    .map((l) => l.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]+/gu, ' ').replace(/\s+/g, ' ').trim())
    .filter(Boolean).slice(0, 5);
  for (const line of lines) {
    const m = /^>\s*한 줄 안내\s*:\s*(.+)$/.exec(line);
    if (!m) continue;
    const text = m[1];
    const chars = Array.from(text);
    return chars.length > HEADLINE_MAX ? `${chars.slice(0, HEADLINE_MAX - 1).join('').trimEnd()}…` : text;
  }
  return '';
}

module.exports = { INSTALL_DELAY_MS, versionTo, versionSubject, decideLaunchNotice, getUpdateMessage, extractHeadline };
