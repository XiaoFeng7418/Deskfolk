import test from 'node:test';
import assert from 'node:assert/strict';
import {appendFile, mkdir, mkdtemp, rm, writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {CodexQuotaMonitor, resolveCodexQuotaExecutable} from './codex-quota.ts';
import type {CodexQuotaSnapshot} from '../shared/quota.ts';

const line = (timestamp: string, used: number, window = 300, reset = Math.floor(Date.now() / 1000) + 3600) =>
  JSON.stringify({type: 'event_msg', timestamp, payload: {type: 'token_count',
    info: {total_token_usage: {total_tokens: 12345}}, rate_limits: {
      limit_id: 'codex', primary: {used_percent: used, window_minutes: window, resets_at: reset},
    }}}) + '\n';

test('Windows quota refresh finds desktop and npm native binaries without executing a shim', {
  skip: process.platform !== 'win32',
}, async () => {
  const home = await mkdtemp(join(tmpdir(), 'deskfolk-cli-'));
  try {
    const desktop = join(home, 'OpenAI', 'Codex', 'bin', 'build-1');
    await mkdir(desktop, {recursive: true});
    await writeFile(join(desktop, 'codex.exe'), '');
    await mkdir(join(home, 'codex.exe'));
    assert.equal(await resolveCodexQuotaExecutable({PATH: home, LOCALAPPDATA: home}), join(desktop, 'codex.exe'));
    const npm = join(home, 'npm dir');
    const arch = process.arch === 'arm64' ? 'aarch64' : 'x86_64';
    const vendor = join(npm, 'node_modules', '@openai', 'codex', 'node_modules', '@openai',
      'codex-win32-' + process.arch, 'vendor', arch + '-pc-windows-msvc', 'bin');
    await mkdir(vendor, {recursive: true});
    await writeFile(join(npm, 'codex.cmd'), '');
    const env = {PATH: '"' + npm + '"'};
    assert.equal(await resolveCodexQuotaExecutable(env), undefined);
    await writeFile(join(vendor, 'codex.exe'), '');
    assert.equal(await resolveCodexQuotaExecutable(env), join(vendor, 'codex.exe'));
    await rm(join(vendor, 'codex.exe'));
    const bundled = join(npm, 'node_modules', '@openai', 'codex', 'vendor', arch + '-pc-windows-msvc', 'codex');
    await mkdir(bundled, {recursive: true});
    await writeFile(join(bundled, 'codex.exe'), '');
    assert.equal(await resolveCodexQuotaExecutable(env), join(bundled, 'codex.exe'));
    await writeFile(join(npm, 'codex.exe'), '');
    assert.equal(await resolveCodexQuotaExecutable(env), join(npm, 'codex.exe'));
  } finally {await rm(home, {recursive: true, force: true});}
});

test('poll retries a split JSONL line, ignores non-events and recovers after truncation', async () => {
  const home = await mkdtemp(join(tmpdir(), 'deskfolk-quota-tail-'));
  const directory = join(home, 'sessions');
  const monitor = new CodexQuotaMonitor(home);
  try {
    await mkdir(directory);
    const file = join(directory, 'fixture.jsonl');
    const now = Date.now();
    const part = line(new Date(now).toISOString(), 21);
    await writeFile(file, 'x'.repeat(2 * 1024 * 1024) + '\n' + part.slice(0, -10));
    await monitor.poll();
    assert.equal(monitor.snapshot().status, 'unavailable');
    await appendFile(file, part.slice(-10));
    await monitor.poll();
    assert.equal(monitor.snapshot().remainingPercent, 79);
    const fake = JSON.stringify({type: 'token_count', timestamp: new Date(now + 500).toISOString(),
      rate_limits: JSON.parse(part).payload.rate_limits});
    await appendFile(file, fake + '\n');
    await monitor.poll();
    assert.equal(monitor.snapshot().observedAt, new Date(now).toISOString());
    await writeFile(file, line(new Date(now + 1000).toISOString(), 44));
    await monitor.poll();
    assert.equal(monitor.snapshot().remainingPercent, 56);
  } finally {monitor.stop(); await rm(home, {recursive: true, force: true});}
});

test('monitor restores the newest native quota and follows genuine appended changes', async () => {
  const home = await mkdtemp(join(tmpdir(), 'deskfolk-quota-'));
  const directory = join(home, 'sessions', '2026', '10', '14');
  await mkdir(directory, {recursive: true});
  const file = join(directory, 'fixture.jsonl');
  const now = Date.now();
  await writeFile(file, line(new Date(now - 1000).toISOString(), 20) + line(new Date(now).toISOString(), 47));
  const updates: CodexQuotaSnapshot[] = [];
  const monitor = new CodexQuotaMonitor(home, value => updates.push(value));
  try {
    await monitor.poll();
    assert.equal(monitor.snapshot().remainingPercent, 53);
    assert.equal(updates.length, 1);
    await monitor.poll();
    assert.equal(updates.length, 1, 'unchanged files and values emit no redundant updates');
    await appendFile(file, line(new Date(now + 1000).toISOString(), 49));
    await monitor.poll();
    assert.equal(monitor.snapshot().remainingPercent, 51);
    await appendFile(file, line(new Date(now - 5000).toISOString(), 1));
    await monitor.poll();
    assert.equal(monitor.snapshot().remainingPercent, 51, 'late old records cannot replace newer account evidence');
    await appendFile(file, '{"type":"event_msg","payload":');
    await monitor.poll();
    assert.equal(monitor.snapshot().remainingPercent, 51, 'partially written JSONL preserves verified data');
  } finally {monitor.stop(); await rm(home, {recursive: true, force: true});}
});

test('isolated right-click refresh reads fixture logs without contacting the real account', async () => {
  const previous = process.env.PET_TEST_MODE;
  process.env.PET_TEST_MODE = '1';
  const home = await mkdtemp(join(tmpdir(), 'deskfolk-quota-test-mode-'));
  const directory = join(home, 'sessions');
  await mkdir(directory);
  await writeFile(join(directory, 'fixture.jsonl'), line(new Date().toISOString(), 88));
  const monitor = new CodexQuotaMonitor(home);
  try {
    const refreshed = await monitor.refresh();
    assert.equal(refreshed.remainingPercent, 12);
    assert.equal(refreshed.source, 'codex-log');
  } finally {
    monitor.stop(); await rm(home, {recursive: true, force: true});
    if (previous === undefined) delete process.env.PET_TEST_MODE;
    else process.env.PET_TEST_MODE = previous;
  }
});

test('no five-hour source stays unknown and a passed reset stays expired', async () => {
  const home = await mkdtemp(join(tmpdir(), 'deskfolk-quota-unknown-'));
  await mkdir(join(home, 'sessions'));
  const file = join(home, 'sessions', 'fixture.jsonl');
  await writeFile(file, line(new Date().toISOString(), 3, 10080));
  const monitor = new CodexQuotaMonitor(home);
  try {
    await monitor.poll();
    assert.equal(monitor.snapshot().status, 'unavailable');
    assert.equal(monitor.snapshot().remainingPercent, null);
    await appendFile(file, line(new Date().toISOString(), 100, 300, Math.floor(Date.now() / 1000) - 1));
    await monitor.poll();
    assert.equal(monitor.snapshot().status, 'expired');
    assert.equal(monitor.snapshot().remainingPercent, null);
  } finally {monitor.stop(); await rm(home, {recursive: true, force: true});}
});
