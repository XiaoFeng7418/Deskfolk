// Verify the actual NSIS payload against the build before uploading a release.
// Run from the source checkout after electron-builder --win nsis.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {mkdirSync, mkdtempSync, readFileSync, readdirSync, statSync, writeFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import {join, relative, resolve} from 'node:path';

const root = resolve('.');
// The release workflow can run this verifier from its own sparse checkout.
const {extractAll, extractFile, listPackage} = createRequire(join(root, 'package.json'))('@electron/asar');
const readJson = file => JSON.parse(readFileSync(file, 'utf8'));
const hash = file => createHash('sha256').update(readFileSync(file)).digest('hex');
function files(dir) {
  return readdirSync(dir, {withFileTypes: true}).flatMap(entry => {
    assert(!entry.isSymbolicLink(), 'Unexpected symlink ' + entry.name);
    const path = join(dir, entry.name);
    return entry.isDirectory() ? files(path) : [path];
  });
}
const names = dir => files(dir).map(file => relative(dir, file).replaceAll('\\', '/')).sort();

assert.equal(process.platform, 'win32', 'Installer verification requires Windows');
const pkg = readJson('package.json');
assert.match(pkg.version, /^\d+\.\d+\.\d+$/, 'Expected a stable application version');
const lock = readJson('package-lock.json');
assert.equal(lock.version, pkg.version);
assert.equal(lock.packages[''].version, pkg.version);
const installerName = `Deskfolk-Setup-${pkg.version}-x64.exe`;
const installer = join(root, 'release', installerName);
const expected = join(root, 'release/win-unpacked');
const sevenZip = process.env.ELECTRON_BUILDER_7ZIP_PATH || join(root, 'node_modules/electron-winstaller/vendor/7z-x64.exe');
assert(statSync(installer).isFile(), 'NSIS installer is missing');
mkdirSync('.cache', {recursive: true});
const work = mkdtempSync(join(root, '.cache/installer-verification-'));
function extract(archive, destination) {
  mkdirSync(destination, {recursive: true});
  execFileSync(sevenZip, ['x', archive, '-o' + destination, '-y'], {stdio: 'pipe'});
}
extract(installer, join(work, 'installer'));
const payloads = files(join(work, 'installer')).filter(file => /app-64\.7z$/.test(file));
assert.equal(payloads.length, 1, 'Expected one Windows x64 payload');
const appDirectory = join(work, 'app');
extract(payloads[0], appDirectory);
const expectedNames = names(expected);
assert.deepEqual(names(appDirectory), expectedNames, 'Installer payload file list differs from the build');
for (const file of expectedNames) {
  assert.equal(hash(join(appDirectory, file)), hash(join(expected, file)), 'Installer payload hash mismatch ' + file);
}
const asar = join(appDirectory, 'resources/app.asar');
assert.equal(JSON.parse(extractFile(asar, 'package.json')).version, pkg.version);
assert(!listPackage(asar).some(file => /(?:^|[/\\])(?:\.cache|\.env|history\.json|activity\.json|bridge\.json|.*\.test\.[mc]?[jt]s)$/.test(file)), 'Private or test file in application archive');
extractAll(asar, join(work, 'asar'));
for (const file of files(join(root, 'out'))) {
  const path = relative(root, file);
  assert.equal(hash(join(work, 'asar', path)), hash(file), 'Production output mismatch ' + path);
}
for (const entry of pkg.build.extraResources) {
  const destination = join(appDirectory, 'resources', entry.to);
  if (entry.filter) {
    assert.deepEqual(names(destination), entry.filter.slice().sort(), 'Bundled resource file list differs');
    for (const file of entry.filter) {
      assert.equal(hash(join(destination, file)), hash(join(entry.from, file)), 'Bundled resource hash mismatch ' + file);
    }
  } else {
    assert.equal(hash(destination), hash(entry.from), 'Bundled resource hash mismatch ' + entry.to);
  }
}
const plugin = readJson(join(appDirectory, 'resources/plugins/deskfolk-deepseek-harness/package.json'));
assert.equal(plugin.version, readJson('plugins/deskfolk-deepseek-harness/package.json').version);
const installerSha256 = hash(installer);
writeFileSync('release/SHA256SUMS.txt', installerSha256 + '  ' + installerName + '\n');
const report = {
  verifiedAt: new Date().toISOString(), version: pkg.version,
  pluginVersion: plugin.version, harnessRange: plugin.engines.dsh,
  installerName, installerBytes: statSync(installer).size, installerSha256,
  verifiedFiles: expectedNames.length, appDirectory,
};
writeFileSync('release/installer-verification.json', JSON.stringify(report, null, 2) + '\n');
console.log('INSTALLER_VERIFICATION ' + JSON.stringify(report));
