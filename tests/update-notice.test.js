const test = require('node:test');
const assert = require('node:assert');
const { decideLaunchNotice, getUpdateMessage, extractHeadline, versionTo, versionSubject } = require('../src/updateNotice');
const { isNewerVersion, decideAutoStartAction } = require('../src/autoStartDecision');
const { executeUpdateFlow } = require('../src/updateFlow');

const kind = (o) => { const r = decideLaunchNotice({ currentVersion: '1.2.7', ...o }); return [r.notice && r.notice.kind, r.lastRunVersion]; };

test('launch notice: new install, 1.2.6 settings, same, higher and lower version', () => {
  assert.deepStrictEqual(kind({ hadConfig: false }), [null, '1.2.7']);
  assert.deepStrictEqual(kind({ hadConfig: true }), ['updated', '1.2.7']);
  assert.deepStrictEqual(kind({ hadConfig: true, lastRunVersion: '1.2.7' }), [null, '1.2.7']);
  assert.deepStrictEqual(kind({ hadConfig: true, lastRunVersion: '1.2.6' }), ['updated', '1.2.7']);
  assert.deepStrictEqual(kind({ hadConfig: true, lastRunVersion: '1.2.7-beta.1' }), ['updated', '1.2.7']);
  assert.deepStrictEqual(kind({ hadConfig: true, lastRunVersion: '1.2.8' }), [null, '1.2.8']);
});

test('launch notice: pending update that worked or failed', () => {
  assert.deepStrictEqual(kind({ hadConfig: true, lastRunVersion: '1.2.6', pendingUpdate: { version: '1.2.7' } }), ['updated', '1.2.7']);
  assert.deepStrictEqual(kind({ hadConfig: true, lastRunVersion: '1.2.7', pendingUpdate: { version: '1.2.8' } }), ['failed', '1.2.7']);
  assert.deepStrictEqual(kind({ hadConfig: true, lastRunVersion: '1.2.7', pendingUpdate: { bad: 1 } }), [null, '1.2.7']);
});

test('messages in both languages', () => {
  assert.strictEqual(getUpdateMessage('installing', { version: 'v1.2.7' }).body, '콩닥을 1.2.7로 업데이트합니다. 잠시 꺼졌다가 다시 켜집니다.');
  assert.ok(getUpdateMessage('installing', { version: '1.2.7', elevated: true }).body.endsWith('허용 창이 뜨면 "예"를 눌러 주세요.'));
  assert.strictEqual(getUpdateMessage('updated', { version: '1.2.7' }).body, '1.2.7로 업데이트했습니다.');
  assert.strictEqual(getUpdateMessage('updated', { version: '1.2.7', portable: true }).body, '1.2.7로 업데이트했습니다. 예전 파일은 지우셔도 됩니다.');
  for (const k of ['installing', 'updated', 'failed', 'cancelled']) assert.ok(!/[가-힣]/.test(JSON.stringify(getUpdateMessage(k, { version: '1.2.7', elevated: true, portable: true }, true))));
  assert.strictEqual(versionTo('1.3.0'), '1.3.0으로');
  assert.strictEqual(versionSubject('v1.2.8'), 'v1.2.8이');
  assert.strictEqual(versionSubject('v1.2.9'), 'v1.2.9가');
});

test('headline: present, missing, too long, HTML, control characters', () => {
  assert.strictEqual(extractHeadline('> 한 줄 안내: 겹침을 고쳤습니다.\r\n\r\n## v'), '겹침을 고쳤습니다.');
  assert.strictEqual(extractHeadline('## v1.2.8\n- 고침'), '');
  assert.strictEqual(extractHeadline(null), '');
  assert.strictEqual(extractHeadline('a\nb\nc\nd\ne\n> 한 줄 안내: 늦음'), '');
  assert.strictEqual(Array.from(extractHeadline('> 한 줄 안내: ' + '가'.repeat(300))).length, 100);
  assert.strictEqual(extractHeadline('> 한 줄 안내: <b>굵게</b><script>x</script>'), '<b>굵게</b><script>x</script>');
  assert.strictEqual(extractHeadline('> 한 줄 안내: 가\u0007나\u202E다\u2028라'), '가 나 다 라');
});

test('beta sits between 1.2.6 and 1.2.7 and does not take over autostart', () => {
  assert.ok(isNewerVersion('1.2.7-beta.1', '1.2.6'));
  assert.ok(isNewerVersion('v1.2.7', '1.2.7-beta.1'));
  assert.ok(!isNewerVersion('v1.2.6', '1.2.7-beta.1'));
  const r = decideAutoStartAction({ rawVal: '"C:\\Program Files\\KongDak\\KongDak.exe"', regExists: true, regVer: '1.2.6', regProd: 'KongDak', currentExe: 'D:\\KongDak-Portable-1.2.7-beta.1.exe', currentVer: '1.2.7-beta.1', currentMode: 'portable', taskManagerEnabled: true });
  assert.strictEqual(r.action, 'warn');
});

function flow({ mode = 'installed', writable = true, elevated = { status: 'ok' }, hash = 'a'.repeat(64) } = {}) {
  const calls = [];
  const files = new Set();
  const add = (n) => (...a) => { calls.push([n, ...a]); };
  const asset = { name: 'KongDak-X-1.2.8.exe', url: 'u', size: 1, sha256: 'a'.repeat(64) };
  return executeUpdateFlow({
    info: { hasUpdate: true, latestTag: 'v1.2.8', setupAsset: asset, portableAsset: asset },
    mode, tempDir: 'T', execPath: 'P\\KongDak.exe', portableFile: 'D\\old.exe',
    fsOps: { existsSync: (f) => files.has(f), unlinkSync: (f) => files.delete(f), renameSync: (a, b) => { files.delete(a); files.add(b); }, statSync: () => ({ size: 1 }) },
    isAllowedUpdateUrl: () => true, downloadFile: async (u, f) => { files.add(f); }, sha256OfFile: async () => hash,
    canWriteDir: () => writable, launchSilentInstaller: async () => add('launch')(), spawnPortable: async () => add('launch')(),
    runElevatedSetup: async () => { add('launch')(); return elevated; }, quitForUpdate: add('quit'),
    announceInstall: async (d) => { calls.push(['announce', d.elevated]); }, setPendingUpdate: add('pending'), notifyResult: add('result'),
    sendState: (s) => calls.push(['state', s.phase])
  }).then((res) => ({ res, seq: calls.filter((c) => c[0] !== 'state' || c[1] !== 'downloading').map((c) => c.join(':').replace(/^quit$/, 'quit:')) }));
}

test('flow: the announcement comes before every kind of start', async () => {
  assert.deepStrictEqual((await flow()).seq, ['state:installing', 'announce:false', 'pending:v1.2.8', 'launch', 'quit:']);
  assert.deepStrictEqual((await flow({ mode: 'portable' })).seq, ['state:installing', 'announce:false', 'pending:v1.2.8', 'launch', 'quit:']);
  assert.deepStrictEqual((await flow({ writable: false })).seq, ['state:installing', 'announce:true', 'pending:v1.2.8', 'launch', 'quit:']);
});

test('flow: cancelling or failing keeps KongDak running, clears the pending mark and says so', async () => {
  assert.deepStrictEqual((await flow({ writable: false, elevated: { status: 'cancelled' } })).seq.slice(-3), ['pending:', 'state:cancelled', 'result:cancelled']);
  assert.deepStrictEqual((await flow({ writable: false, elevated: { status: 'error', code: 5 } })).seq.slice(-3), ['pending:', 'state:failed', 'result:failed']);
  const bad = await flow({ hash: 'b'.repeat(64) });
  assert.ok(!bad.seq.includes('launch') && !bad.seq.includes('quit:'));
  assert.strictEqual(bad.seq.at(-1), 'result:failed');
});
