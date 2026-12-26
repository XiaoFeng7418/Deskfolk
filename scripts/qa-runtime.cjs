// The Node parent owns the runtime copy and profiles until Electron exits.
const {cpSync, mkdirSync, mkdtempSync, realpathSync, rmSync, statSync} = require('node:fs');
const {tmpdir} = require('node:os');
const {basename, dirname, join, resolve} = require('node:path');
const {parseArgs} = require('node:util');

function prepareRuntime({packaged = false} = {}) {
  // Never forward arbitrary arguments (especially --no-sandbox) to Electron.
  const options = {'isolated-runtime': {type: 'boolean'}};
  if (packaged) options['app-dir'] = {type: 'string'};
  const {values} = parseArgs({options, strict: true, allowPositionals: false});
  if (process.env.ELECTRON_DISABLE_SANDBOX) throw Error('Unset ELECTRON_DISABLE_SANDBOX to run QA');
  const isolated = values['isolated-runtime'];
  const packed = resolve(values['app-dir'] ?? join(__dirname, '..', 'release', 'win-unpacked'));
  const source = packaged ? join(packed, 'Deskfolk.exe') : require('electron');
  if (!statSync(source, {throwIfNoEntry: false})?.isFile() ||
      (packaged && !statSync(join(packed, 'resources', 'app.asar'), {throwIfNoEntry: false})?.isFile())) {
    throw Error('Missing QA runtime or packaged resources at ' + source);
  }
  const base = isolated ? tmpdir() : join(__dirname, '..', '.cache');
  mkdirSync(base, {recursive: true});
  const parent = realpathSync(base);
  const work = mkdtempSync(join(parent, 'deskfolk-qa-'));
  function cleanup() {
    if (dirname(work) !== parent || !basename(work).startsWith('deskfolk-qa-')) throw Error('Invalid QA path');
    rmSync(work, {recursive: true, force: true, maxRetries: 10});
  }
  try {
    const runtime = isolated ? join(work, 'runtime') : dirname(source);
    if (isolated) cpSync(dirname(source), runtime, {recursive: true, force: false, errorOnExist: true});
    return {exe: join(runtime, basename(source)), cleanup, profile: () => createProfile(work)};
  } catch (error) {
    cleanup();
    throw error;
  }
}

function createProfile(work) {
  const dir = mkdtempSync(join(work, 'profile-'));
  const env = {
    PET_TEST_MODE: '1', PET_QUOTA_LOG_ONLY: '1', PET_USER_DATA: dir,
    CODEX_HOME: join(dir, 'codex'), DSH_HOME: join(dir, 'dsh'), CLAUDE_CONFIG_DIR: join(dir, 'claude'),
    DESKFOLK_MORNING_BRIEF_DIR: join(dir, 'brief'), MORNINGPAPER_DATA_DIR: join(dir, 'brief-data'),
    APPDATA: dir, LOCALAPPDATA: dir, HOME: dir, USERPROFILE: dir, TEMP: dir, TMP: dir, TMPDIR: dir,
  };
  // Windows environment keys are case-insensitive. Avoid inheriting a second
  // spelling of a real profile path or a switch that changes startup behavior.
  const omit = ['ELECTRON_RENDERER_URL', 'ELECTRON_RUN_AS_NODE', 'ELECTRON_DISABLE_SANDBOX', 'NODE_OPTIONS'];
  for (const [key, value] of Object.entries(process.env)) {
    const name = key.toUpperCase();
    if (!Object.hasOwn(env, name) && !omit.includes(name)) env[key] = value;
  }
  return {dir, env};
}

module.exports = {prepareRuntime};
