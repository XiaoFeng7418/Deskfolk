// Run after a Windows build. The app under test gets a private profile and
// keeps its normal sandbox settings. No installation or account is required.
// node scripts/qa-packaged.mjs [--app-dir <unpacked directory>] [--isolated-runtime]
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {existsSync, readFileSync, writeFileSync} from 'node:fs';
import {dirname, join} from 'node:path';
import {setTimeout as sleep} from 'node:timers/promises';
import {prepareRuntime} from './qa-runtime.cjs';

assert.equal(process.platform, 'win32', 'Packaged QA requires Windows');
const runtime = prepareRuntime({packaged: true});
let app;
try {
  const {dir: profile, env} = runtime.profile();
  const file = name => join(profile, name + '.json');
  const exists = name => existsSync(file(name));
  const put = (name, value) => writeFileSync(file(name), JSON.stringify(value));
  const read = name => JSON.parse(readFileSync(file(name), 'utf8'));
  put('preferences', {startWithCodex: false, startWithDeepSeekHarness: false, startWithClaudeCode: false,
    doNotDisturb: true, dailyRecap: false, reducedMotion: true});
  // The renderer's first layout should replace this placeholder with the actual foot anchor.
  put('position', {x: 0, y: 0, footX: 480, footY: 480, probe: true});
  app = spawn(runtime.exe, ['--user-data-dir=' + profile], {
    cwd: dirname(runtime.exe), env, windowsHide: true, stdio: 'ignore',
  });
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
  try {
    if (app?.pid && app.exitCode === null && app.signalCode === null) {
      const stopped = once(app, 'exit');
      app.kill();
      await stopped;
    }
  } finally {
    runtime.cleanup();
  }
}
