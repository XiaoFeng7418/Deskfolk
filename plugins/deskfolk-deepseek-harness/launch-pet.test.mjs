import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { existsSync } from 'node:fs';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

import { LAUNCH_COOLDOWN_MS, dataDir, ensurePetRunning, findExecutable } from './launch-pet.mjs';

const EXE = 'C:\\Apps\\Deskfolk\\Deskfolk.exe';

/** 独立的临时 AppData，测试不会碰真实偏好。 */
async function sandbox({ preferences, bridge, launch } = {}) {
  const appdata = await mkdtemp(join(tmpdir(), 'deskfolk-launch-'));
  const dir = join(appdata, 'liquid-glass-pet');
  await mkdir(dir, { recursive: true });
  if (preferences) await writeFile(join(dir, 'preferences.json'), JSON.stringify(preferences));
  if (bridge) await writeFile(join(dir, 'bridge.json'), JSON.stringify(bridge));
  if (launch) await writeFile(join(dir, 'launch.json'), JSON.stringify(launch));
  return { appdata, dir, env: { APPDATA: appdata, LOCALAPPDATA: 'C:\\Users\\tester\\AppData\\Local' } };
}

function explorerChild() {
  return Object.assign(new EventEmitter(), { unref() {} });
}

test('dataDir 优先用 PET_USER_DATA', () => {
  assert.equal(dataDir({ PET_USER_DATA: 'D:\\pet' }), 'D:\\pet');
  assert.equal(dataDir({ APPDATA: 'C:\\Roaming' }), join('C:\\Roaming', 'liquid-glass-pet'));
});

test('launch.json 里记录的 exe 优先', async () => {
  const box = await sandbox({ launch: { exe: EXE } });
  try {
    assert.equal(await findExecutable({ env: box.env, exists: () => true }), EXE);
  } finally { await rm(box.appdata, { recursive: true, force: true }); }
});

test('首次启动时使用当前 Deskfolk 默认目录，即使旧目录也存在', async () => {
  const box = await sandbox();
  const spawned = [];
  try {
    const expected = join(box.env.LOCALAPPDATA, 'Programs', 'Deskfolk', 'Deskfolk.exe');
    const result = await ensurePetRunning({
      env: box.env, exists: () => true, probe: async () => false,
      run: (...args) => {
        spawned.push(args);
        const child = explorerChild();
        queueMicrotask(() => child.emit('spawn'));
        return child;
      },
    });
    assert.equal(result, 'launched');
    assert.deepEqual(spawned[0].slice(0, 2), ['explorer.exe', [expected]]);
  } finally { await rm(box.appdata, { recursive: true, force: true }); }
});

test('原路径失效后依次查找自定义路径、当前默认目录和旧版目录', async () => {
  const box = await sandbox({ launch: { exe: EXE } });
  try {
    const custom = join(box.appdata, '桌宠', 'Deskfolk.exe');
    const current = join(box.env.LOCALAPPDATA, 'Programs', 'Deskfolk', 'Deskfolk.exe');
    const legacy = join(box.env.LOCALAPPDATA, 'Programs', 'Liquid Glass Pet', 'Deskfolk.exe');
    const env = { ...box.env, DESKFOLK_EXE: custom };
    const installed = new Set([custom, current, legacy]);
    const find = () => findExecutable({ env, exists: path => installed.has(path) });
    assert.equal(await find(), custom);
    installed.delete(custom);
    assert.equal(await find(), current);
    installed.delete(current);
    assert.equal(await find(), legacy);
  } finally { await rm(box.appdata, { recursive: true, force: true }); }
});

test('没有安装时返回 missing，不启动任何进程', async () => {
  const box = await sandbox();
  const spawned = [];
  try {
    const result = await ensurePetRunning({
      env: box.env, exists: () => false, probe: async () => false,
      run: (...args) => spawned.push(args),
    });
    assert.equal(result, 'missing');
    assert.equal(spawned.length, 0);
  } finally { await rm(box.appdata, { recursive: true, force: true }); }
});

test('开关关掉时不拉起', async () => {
  const box = await sandbox({ preferences: { startWithDeepSeekHarness: false }, launch: { exe: EXE } });
  const spawned = [];
  try {
    const result = await ensurePetRunning({
      env: box.env, exists: () => true, probe: async () => false,
      run: (...args) => spawned.push(args),
    });
    assert.equal(result, 'disabled');
    assert.equal(spawned.length, 0);
  } finally { await rm(box.appdata, { recursive: true, force: true }); }
});

for (const followAgent of ['codex', 'claude']) {
  test(`跟随 ${followAgent} 时不替 Harness 拉起`, async () => {
    const box = await sandbox({ preferences: { followAgent }, launch: { exe: EXE } });
    const spawned = [];
    try {
      const result = await ensurePetRunning({
        env: box.env, exists: () => true, probe: async () => false,
        run: (...args) => spawned.push(args),
      });
      assert.equal(result, 'disabled');
      assert.equal(spawned.length, 0);
    } finally { await rm(box.appdata, { recursive: true, force: true }); }
  });
}

test('桥接端口通着就认为已经在跑', async () => {
  const box = await sandbox({ bridge: { port: 61234 }, launch: { exe: EXE } });
  const spawned = [];
  try {
    const result = await ensurePetRunning({
      env: box.env, exists: () => true, probe: async port => port === 61234,
      run: (...args) => spawned.push(args),
    });
    assert.equal(result, 'running');
    assert.equal(spawned.length, 0);
  } finally { await rm(box.appdata, { recursive: true, force: true }); }
});

test('没在跑时通过 explorer.exe 启动，并写冷却锁', async () => {
  const box = await sandbox({ bridge: { port: 61234 }, launch: { exe: EXE } });
  const spawned = [];
  const child = explorerChild();
  let confirmed = false;
  try {
    const result = await ensurePetRunning({
      env: box.env, exists: () => true, probe: async () => false, now: 1_700_000_000_000,
      run: (...args) => {
        spawned.push(args);
        setImmediate(() => { confirmed = true; child.emit('spawn'); });
        return child;
      },
    });
    assert.equal(confirmed, true, '必须等到 explorer.exe 的 spawn 事件再报告启动');
    assert.equal(result, 'launched');
    assert.deepEqual(spawned[0].slice(0, 2), ['explorer.exe', [EXE]]);
    assert.equal(await readFile(join(box.dir, 'dsh-launch.lock'), 'utf8'), '1700000000000');
  } finally { await rm(box.appdata, { recursive: true, force: true }); }
});

test('启动 explorer.exe 同步抛错时返回 failed', async () => {
  const box = await sandbox();
  try {
    const result = await ensurePetRunning({
      env: box.env, exists: () => true,
      run: () => { throw new Error('EACCES'); },
    });
    assert.equal(result, 'failed');
  } finally { await rm(box.appdata, { recursive: true, force: true }); }
});

test('explorer.exe 异步启动失败时接住 error 并返回 failed', async () => {
  const box = await sandbox();
  try {
    const child = explorerChild();
    const started = Promise.withResolvers();
    const result = ensurePetRunning({
      env: box.env, exists: () => true,
      run: () => { started.resolve(); return child; },
    });
    await started.promise;
    assert.doesNotThrow(() => child.emit('error', new Error('ENOENT')));
    assert.equal(await result, 'failed');
  } finally { await rm(box.appdata, { recursive: true, force: true }); }
});

test('冷却窗口内不重复拉起', async () => {
  const box = await sandbox({ launch: { exe: EXE } });
  const now = 1_700_000_000_000;
  const spawned = [];
  try {
    await writeFile(join(box.dir, 'dsh-launch.lock'), String(now - 1_000));
    const result = await ensurePetRunning({
      env: box.env, exists: () => true, probe: async () => false, now,
      run: (...args) => spawned.push(args),
    });
    assert.equal(result, 'recent');
    assert.equal(spawned.length, 0);
  } finally { await rm(box.appdata, { recursive: true, force: true }); }
});

test('冷却是 30 秒', () => {
  assert.equal(LAUNCH_COOLDOWN_MS, 30_000);
});

test('仓库里有 launch-pet.mjs 才能被 files 收录', () => {
  assert.equal(existsSync(new URL('./launch-pet.mjs', import.meta.url)), true);
});
