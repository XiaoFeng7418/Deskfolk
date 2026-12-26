// Run after a Windows build. The app under test gets a private profile and
// keeps its normal sandbox settings. No installation or account is required.
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {join, resolve} from 'node:path';
import {setTimeout as sleep} from 'node:timers/promises';
import {fileURLToPath} from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const packed = resolve(root, 'release/win-unpacked');
const exe = join(packed, 'Deskfolk.exe');
assert(process.platform === 'win32' && existsSync(exe), 'Build the Windows app first');
const cache = join(root, '.cache');
mkdirSync(cache, {recursive: true});
const profile = mkdtempSync(join(cache, 'packaged-qa-'));
const file = name => join(profile, name + '.json');
const exists = name => existsSync(file(name));
const put = (name, value) => writeFileSync(file(name), JSON.stringify(value));
const read = name => JSON.parse(readFileSync(file(name), 'utf8'));
const env = {
  ...process.env, PET_TEST_MODE: '1', PET_USER_DATA: profile, PET_QUOTA_LOG_ONLY: '1',
  CODEX_HOME: join(profile, 'codex'), DSH_HOME: join(profile, 'dsh'),
  CLAUDE_CONFIG_DIR: join(profile, 'claude'), DESKFOLK_MORNING_BRIEF_DIR: join(profile, 'brief'),
  TEMP: profile, TMP: profile, TMPDIR: profile,
};
for (const key of ['ELECTRON_RENDERER_URL', 'ELECTRON_RUN_AS_NODE', 'NODE_OPTIONS', 'ELECTRON_DISABLE_SANDBOX']) {
  delete env[key];
}

let app;
try {
  put('preferences', {startWithCodex: false, startWithDeepSeekHarness: false, startWithClaudeCode: false,
    doNotDisturb: true, dailyRecap: false, reducedMotion: true});
  // The renderer's first layout should replace this placeholder with the actual foot anchor.
  put('position', {x: 0, y: 0, footX: 480, footY: 480, probe: true});
  app = spawn(exe, ['--user-data-dir=' + profile], {cwd: packed, env, windowsHide: true, stdio: 'ignore'});
  await once(app, 'spawn');
  const deadline = Date.now() + 45000;
  let healthy = false;
  let rendered = false;
  while (Date.now() < deadline) {
    await sleep(300);
    if (app.exitCode !== null) throw new Error('Deskfolk exited with 0x' + (app.exitCode >>> 0).toString(16));
    if (!exists('bridge')) continue;
    if (!healthy) {
      const {port} = read('bridge');
      assert(Number.isInteger(port) && port > 0 && port <= 65535);
      const res = await fetch('http://127.0.0.1:' + port + '/health', {signal: AbortSignal.timeout(5000)});
      assert.equal(res.status, 200);
      assert.deepEqual(await res.json(), {ok: true, app: 'liquid-glass-pet'});
      healthy = true;
    }
    const pos = read('position');
    rendered = !pos.probe && Number.isFinite(pos.footX) && Number.isFinite(pos.footY);
    if (rendered) break;
  }
  assert(healthy && exists('history') && exists('activity'), 'The local bridge did not start');
  assert(rendered, 'The renderer did not report a layout');
  assert(!exists('launch'), 'The test profile must not create an autostart record');
  await sleep(1500);
  assert.equal(app.exitCode, null);
  console.log('PASS: packaged Deskfolk with default sandbox, renderer layout and local bridge');
} finally {
  if (app?.pid && app.exitCode === null && app.signalCode === null) {
    const stopped = once(app, 'exit');
    app.kill();
    await stopped;
  }
  rmSync(profile, {recursive: true, force: true, maxRetries: 6});
}
