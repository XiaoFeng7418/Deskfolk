// After npm run build: npm run test:compat [-- --isolated-runtime]
// Run the production renderer, preload, local bridge and main process together.
const {spawnSync} = require('node:child_process');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const {join} = require('node:path');
const {setTimeout: sleep} = require('node:timers/promises');

// Chromium keeps its profile locked until the process exits. Let Node own the
// temporary directory so it can remove it even on a failed or aborted run.
if (!process.versions.electron) {
  const runtime = require('./qa-runtime.cjs').prepareRuntime();
  try {
    for (const scenario of ['normal', 'damaged']) runScenario(runtime, scenario);
  } finally {
    runtime.cleanup();
  }
  return;
}

function runScenario(runtime, scenario) {
  const {dir, env} = runtime.profile();
  const child = spawnSync(runtime.exe, ['--user-data-dir=' + dir, __filename], {
    env: {...env, DESKFOLK_QA_DIR: dir, DESKFOLK_QA_CASE: scenario},
    stdio: 'inherit', timeout: 100_000, windowsHide: true,
  });
  if (child.error) throw child.error;
  if (child.status !== 0 || !fs.existsSync(join(dir, 'passed'))) {
    const exit = child.status === null ? child.signal : '0x' + (child.status >>> 0).toString(16);
    throw Error('Electron QA did not complete (' + scenario + ', exit ' + exit + ')');
  }
}

const {app, BrowserWindow, dialog, ipcMain, screen} = require('electron');
const dir = process.env.DESKFOLK_QA_DIR;
assert(dir && process.env.PET_TEST_MODE === '1' && dir === process.env.PET_USER_DATA, 'Run with npm run test:compat');
assert(!app.commandLine.hasSwitch('no-sandbox'), 'Electron QA requires the default sandbox');
const profile = dir;
app.setPath('userData', profile);
app.setPath('sessionData', profile);
const prefsPath = join(profile, 'preferences.json');
fs.writeFileSync(prefsPath, JSON.stringify({
  language: 'zh-CN', doNotDisturb: true, startWithCodex: false,
  startWithClaudeCode: false, startWithDeepSeekHarness: false,
}));
const damaged = process.env.DESKFOLK_QA_CASE === 'damaged';
const invalidPreferences = JSON.stringify({dailyRecap: 'false', language: 'en'});
if (damaged) {
  fs.writeFileSync(prefsPath, invalidPreferences);
  fs.writeFileSync(join(profile, 'recap.json'), '{"preserve":true}');
  dialog.showMessageBox = async () => ({response: 0});
}
// Native observation stays disabled. Seed only the identity of one synthetic,
// completed local thread. No deep link will be followed by this test.
const thread = '00000000-0000-4000-8000-000000000001';
fs.writeFileSync(join(profile, 'activity.json'), JSON.stringify({
  [thread]: {sessionId: thread, turnId: 'turn-a', nativeTurnId: 'turn-a', phase: 'idle',
    terminal: true, terminalOutcome: 'success', updatedAt: new Date().toISOString(), projectPath: 'D:/QA/codex'},
}));
const meter = join(process.env.DSH_HOME, 'storages', 'cost-meter');
fs.mkdirSync(meter, {recursive: true});
fs.writeFileSync(join(meter, 'ledger.json'), JSON.stringify({
  balanceRef: {date: '2026-12-01', total: 10, currency: 'USD', ledgerCost: 1},
  config: {currency: 'CNY', exchangeRate: 7},
  days: {'2026-12-01': {byProviderModel: {'deepseek:chat': {cost: 1.5}, 'deepseek-plan:chat': {cost: 3}}}},
}));

const errors = [];
app.commandLine.appendSwitch('disable-renderer-backgrounding');
app.on('browser-window-created', (_, win) => {
  win.setFocusable(false);
  win.setSkipTaskbar(true);
  win.setOpacity(0);
  win.on('show', () => win.hide());
  win.webContents.setBackgroundThrottling(false);
  win.webContents.setAudioMuted(true);
});
app.on('web-contents-created', (_, contents) => {
  contents.on('console-message', (event, level, message) => {
    if (event.level === 'error' || level === 3) errors.push(event.message ?? message);
  });
  contents.on('render-process-gone', (_, details) => errors.push(details.reason));
  contents.on('preload-error', (_, file, error) => errors.push(file + ' ' + error.message));
});

const js = (win, source) => win.webContents.executeJavaScript(source);
async function until(label, check) {
  const deadline = Date.now() + 20000;
  while (Date.now() < deadline) {
    assert.deepEqual(errors, [], label + ' renderer errors');
    const value = await check();
    if (value) return value;
    await sleep(50);
  }
  throw Error('Timed out waiting for ' + label);
}
async function view(name, ready) {
  return until(name, async () => {
    const win = BrowserWindow.getAllWindows().find(w => {
      const url = w.webContents.getURL();
      return name === 'pet' ? url.endsWith('/index.html') : url.endsWith('?' + name + '=1');
    });
    return win && !win.webContents.isLoadingMainFrame() && await js(win, ready) && win;
  });
}

async function testFileDrop(pet) {
  // Use a browser-created File first, then a real native File backed by a
  // disposable local path. Intercept the dialog so a draft is never opened.
  let confirmation;
  const original = dialog.showMessageBox;
  const driver = pet.webContents.debugger;
  dialog.showMessageBox = async (_, options) => {
    confirmation = options;
    return {response: 1};
  };
  try {
    assert.equal(await js(pet, 'window.petBridge.dropFiles([new File([], "test.txt")])'), 'invalid');
    assert.equal(confirmation, undefined);
    const file = join(profile, '示例 file.txt');
    fs.writeFileSync(file, '');
    await js(pet, `document.body.insertAdjacentHTML('beforeend', '<input hidden id="qa-file" type="file">')`);
    driver.attach();
    const {root} = await driver.sendCommand('DOM.getDocument');
    const {nodeId} = await driver.sendCommand('DOM.querySelector', {nodeId: root.nodeId, selector: '#qa-file'});
    await driver.sendCommand('DOM.setFileInputFiles', {nodeId, files: [file]});
    assert.equal(await js(pet, 'window.petBridge.dropFiles([...document.querySelector("#qa-file").files])'), 'cancelled');
    assert.equal(confirmation.detail.split('\n')[0], file);
    assert.equal(confirmation.cancelId, 1);
    assert.equal(confirmation.defaultId, 1);
  } finally {
    if (driver.isAttached()) driver.detach();
    dialog.showMessageBox = original;
  }
}

async function run() {
  await app.whenReady();
  screen.getCursorScreenPoint = () => ({x: 0, y: 0});
  await import('../out/main/index.js');
  const pet = await view('pet', 'document.querySelector("canvas")?.dataset.ready === "true"');
  const bootstrap = () => js(pet, 'window.petBridge.getBootstrap()');
  const defaults = (await bootstrap()).preferences;
  if (damaged) {
    assert.equal(defaults.dailyRecap, false);
    for (const patch of [{doNotDisturb: true}, {dailyRecap: true}]) {
      await assert.rejects(js(pet, 'window.petBridge.savePreferences(' + JSON.stringify(patch) + ')'));
    }
    assert.equal(fs.readFileSync(prefsPath, 'utf8'), invalidPreferences);
    assert.equal(fs.readFileSync(join(profile, 'recap.json'), 'utf8'), '{"preserve":true}');
    assert.deepEqual(errors, []);
    fs.writeFileSync(join(dir, 'passed'), '');
    console.log('PASS: damaged preferences preserve both files and suspend daily recap');
    return;
  }
  assert.equal(defaults.idleWanderRange, 0);
  assert.equal(defaults.edgePeek, false);
  assert.equal(defaults.dailyRecap, true);
  await testFileDrop(pet);
  await js(pet, 'window.petBridge.openSettings()');
  const settings = await view('settings', 'document.querySelector("#bridge-dot")?.classList.contains("online")');
  const click = selector => js(settings, 'document.querySelector(' + JSON.stringify(selector) + ').click()');
  const saved = (key, value) => until(key + '=' + value, () => JSON.parse(fs.readFileSync(prefsPath, 'utf8'))[key] === value);
  await js(settings, `(() => {
    const range = document.querySelector('#wander-range');
    range.value = '160';
    range.dispatchEvent(new Event('change', {bubbles: true}));
  })()`);
  await saved('idleWanderRange', 160);
  await click('#edge-peek-toggle');
  await saved('edgePeek', true);
  assert.equal((await bootstrap()).preferences.idleWanderRange, 160);

  await js(pet, 'window.petBridge.openProjects()');
  const projects = await view('projects', '!!document.querySelector(".projects-card .projects-link-button")');
  const dashboard = () => js(projects, 'window.petBridge.getProjects()');
  const initial = await dashboard();
  assert.equal(initial.projects[0].codexSessionId, thread);
  assert.deepEqual(initial.recap, {projectCount: 0, completedTurns: 0, workingMs: 0});
  await click('#recap-toggle');
  await saved('dailyRecap', false);
  await until('hidden recap', () => js(projects, 'document.querySelector(".projects-recap").hidden'));
  assert.equal((await dashboard()).recap, undefined);
  await click('#recap-toggle');
  await saved('dailyRecap', true);
  await until('visible recap', () => js(projects, '!document.querySelector(".projects-recap").hidden'));

  const {postToPet} = await import('../plugins/deskfolk-deepseek-harness/bridge-client.mjs');
  let sequence = 0;
  async function send(event, fields = {}) {
    assert.equal(await postToPet({version: 1, streamId: 'qa', sessionId: 'qa-dsh', origin: 'main',
      sequence: ++sequence, time: Date.now(), turn: 1, cwd: 'D:/QA/harness', event, ...fields}), true, event);
  }
  await send('snapshot', {turn: 0, status: 'idle', pendingInputs: []});
  await send('turn/start');
  assert.equal((await bootstrap()).activity.phase, 'working');
  assert.equal((await dashboard()).workingProjectCount, 1);
  await js(settings, 'window.petBridge.savePreferences({doNotDisturb:false,reducedMotion:true})');
  await send('input/required', {kind: 'question', callId: 'qa-question'});
  assert.equal((await bootstrap()).activity.phase, 'asking');
  assert.equal((await dashboard()).pendingRequestCount, 1);
  await send('input/required', {kind: 'approval', callId: 'qa-other'});
  await until('approval bubble', () => js(pet, '!document.querySelector("#speech-bubble").hidden && document.querySelector("#bubble-kicker").textContent === "需要你确认"'));
  await send('input/resolved', {callId: 'qa-other'});
  assert.equal((await bootstrap()).activity.phase, 'asking');
  assert.equal((await dashboard()).pendingRequestCount, 1);
  // Do not let the eight-second timer mask a stale bubble.
  assert.equal(await js(pet, 'document.querySelector("#speech-bubble").hidden'), true, 'dismiss only the resolved approval');
  await js(settings, 'window.petBridge.savePreferences({doNotDisturb:true,reducedMotion:false})');
  await send('input/resolved', {callId: 'qa-question'});
  assert.equal((await bootstrap()).activity.phase, 'working');
  // Same turn, same session, consecutive snapshots. Deduplication must not
  // collapse an approval request and its resolution into a single update.
  await send('snapshot', {status: 'asking', pendingInputs: [{id: 'qa-approval', kind: 'approval'}]});
  const waiting = await dashboard();
  assert.equal(waiting.pendingRequestCount, 1);
  assert.equal(waiting.projects[0].state, 'approval');
  assert.equal((await bootstrap()).activity.waitingFor, 'approval');
  await until('approval card', () => js(projects, '!!document.querySelector(".projects-card[data-state=approval]")'));
  // The project list filters must follow live events without hiding global stats.
  const projectJS = code => js(projects, code);
  assert(await projectJS('!!document.querySelector(".projects-search")'), 'project search control');
  await projectJS('document.dispatchEvent(new KeyboardEvent("keydown", {key:"f", ctrlKey:true}))');
  assert(await projectJS('document.activeElement.matches(".projects-search")'));
  const search = text => projectJS('document.querySelector(".projects-search").value = ' + JSON.stringify(text) +
    '; document.querySelector(".projects-search").dispatchEvent(new Event("input"))');
  await search('CODEX');
  assert.equal(await projectJS('document.querySelectorAll(".projects-card").length'), 1);
  assert(await projectJS('!!document.querySelector(".projects-card .projects-link-button")'));
  await projectJS('document.querySelector(".projects-card .projects-link-button").focus()');
  assert(await projectJS('document.activeElement.matches(".projects-card .projects-link-button")'));
  await send('input/required', {kind: 'question', callId: 'qa-focus'});
  await until('project refresh with keyboard focus', () => projectJS('document.querySelectorAll(".projects-metric-number")[1].textContent === "2"'));
  assert(await projectJS('document.activeElement.matches(".projects-card .projects-link-button")'), 'live project updates preserve session-link focus');

  // Exercise out-of-order replies without launching either installed assistant.
  let finishCodex;
  let codexOpens = 0;
  ipcMain.removeHandler('pet:open-codex');
  ipcMain.handle('pet:open-codex', () => {
    codexOpens++;
    return new Promise(resolve => { finishCodex = resolve; });
  });
  ipcMain.removeHandler('pet:open-dsh');
  ipcMain.handle('pet:open-dsh', () => ({ok: false}));
  await projectJS('document.querySelector(".projects-card .projects-link-button").click()');
  await until('delayed Codex launch', () => codexOpens === 1);
  await projectJS('document.querySelectorAll(".projects-header-actions button")[2].click()');
  const dshFailure = '没有找到 DeepSeek Harness 窗口，请先启动它。';
  await until('newer Harness launch feedback', () => projectJS('document.querySelector(".projects-operation-status").textContent === ' + JSON.stringify(dshFailure)));
  await send('input/resolved', {callId: 'qa-focus'});
  await until('project refresh during Codex launch', () => projectJS('document.querySelectorAll(".projects-metric-number")[1].textContent === "1"'));
  assert(await projectJS('document.querySelector(".projects-card .projects-link-button").disabled'), 'rebuilt session links stay disabled during launch');
  await projectJS('document.querySelector(".projects-card .projects-link-button").dispatchEvent(new MouseEvent("click"))');
  assert.equal(codexOpens, 1, 'live updates cannot allow duplicate Codex dispatch');
  finishCodex({ok: true, targeted: true});
  await until('Codex launch complete', () => projectJS('!document.querySelectorAll(".projects-header-actions button")[1].disabled'));
  assert.equal(await projectJS('document.querySelector(".projects-card .projects-link-button").disabled'), false);
  assert.equal(await projectJS('document.querySelector(".projects-operation-status").textContent'), dshFailure, 'earlier Codex success cannot clear later Harness failure');
  await projectJS('document.querySelector("[data-filter=pending]").click()');
  assert(await projectJS('!!document.querySelector(".projects-empty .projects-reset")'));
  await search('');
  assert(await projectJS('!!document.querySelector(".projects-card[data-state=approval]")'));
  assert.equal(await projectJS('document.querySelectorAll(".projects-card").length'), 1);
  assert.equal(await projectJS('document.querySelectorAll(".projects-metric-number")[2].innerText'), '2');
  await send('snapshot', {status: 'running', pendingInputs: []});
  const resumed = await dashboard();
  assert.equal(resumed.pendingRequestCount, 0);
  assert.equal(resumed.projects[0].state, 'working');
  assert.equal((await bootstrap()).activity.phase, 'working');
  await until('resolved project removed from pending', () => projectJS('!!document.querySelector(".projects-empty .projects-reset")'));
  await projectJS('document.querySelector(".projects-reset").click()');
  await until('resumed card', () => js(projects, '!!document.querySelector(".projects-card[data-state=working]")'));
  await send('turn/end', {reason: 'completed'});
  assert.equal((await bootstrap()).activity.phase, 'idle');
  const recap = (await dashboard()).recap;
  assert.equal(recap.projectCount, 1);
  assert.equal(recap.completedTurns, 1);
  assert(recap.workingMs > 0);
  await until('completed turn in recap', () => js(projects, 'document.querySelector(".projects-recap").textContent.includes("已完成 1 轮")'));

  await click('[data-follow-choice="codex"]');
  await saved('followAgent', 'codex');
  const onlyCodex = await dashboard();
  assert.deepEqual(onlyCodex.projects.map(p => p.codexSessionId), [thread]);
  assert.equal(onlyCodex.recap.completedTurns, 0);
  assert.equal(onlyCodex.recentEvents.length, 0);
  await click('[data-follow-choice="deepseek"]');
  await saved('followAgent', 'deepseek');
  const onlyDsh = await dashboard();
  assert.deepEqual(onlyDsh.projects.map(p => p.state), ['completed']);
  assert.equal(onlyDsh.recap.completedTurns, 1);
  await until('Codex monitor hidden', () => js(projects, 'document.querySelector(".projects-monitor").hidden'));
  const quota = await js(pet, 'window.petBridge.refreshQuota()');
  assert.equal(quota.source, 'deepseek-harness');
  assert(quota.label.endsWith('$9.50'), quota.label);
  await until('DSH card without a Codex action', () => js(projects,
    'document.querySelectorAll(".projects-card").length === 1 && !document.querySelector(".projects-card button")'));
  // Simulate a failed replacement without changing machine permissions.
  // Persisting the opt-out must succeed before any existing recap is removed.
  const recapPath = join(profile, 'recap.json');
  const previousRecap = fs.readFileSync(recapPath, 'utf8');
  fs.renameSync(prefsPath, prefsPath + '.saved');
  fs.mkdirSync(prefsPath);
  try {
    await assert.rejects(js(settings, 'window.petBridge.savePreferences({dailyRecap:false})'));
    assert.equal((await bootstrap()).preferences.dailyRecap, true);
    assert.equal(fs.readFileSync(recapPath, 'utf8'), previousRecap);
    assert(!fs.readdirSync(profile).some(name => name.startsWith('preferences.json.') && name.endsWith('.tmp')));
  } finally {
    fs.rmdirSync(prefsPath);
    fs.renameSync(prefsPath + '.saved', prefsPath);
  }
  await js(settings, 'window.petBridge.savePreferences({dailyRecap:false})');
  assert.equal(fs.existsSync(recapPath), false);
  assert.equal((await dashboard()).recap, undefined);
  await js(settings, 'window.petBridge.savePreferences({dailyRecap:true})');
  assert.equal((await dashboard()).recap.completedTurns, 0);
  assert.deepEqual(errors, []);
  fs.writeFileSync(join(dir, 'passed'), '');
  console.log('PASS: native preferences, file validation, thread link, daily recap, DSH bridge and balance, follow filters and renderer health');
}

setTimeout(() => {console.error('Electron QA timeout', errors); app.exit(1);}, 90000).unref();
run().then(() => app.exit(0), error => {
  console.error(error, errors);
  app.exit(1);
});
