#!/usr/bin/env node
// Exercise the installer payload with the official dsh plugin manager. This is
// opt-in because dsh invokes a package manager and takes a system-wide lock.
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const source = fileURLToPath(new URL('.', import.meta.url))
const readJson = file => JSON.parse(readFileSync(file, 'utf8'))
const pkg = readJson(path.join(source, 'package.json'))
const build = readJson(path.join(source, '../../package.json')).build
const payload = build.extraResources.find(entry => entry.to === 'plugins/' + pkg.name)
const [command, profile = 'web'] = process.argv.slice(2)
if (!command || !['web', 'desktop'].includes(profile)) throw new Error('Usage: node setup-smoke.mjs <dsh-command> [web|desktop]')
const cache = path.resolve(source, '../../.cache')
mkdirSync(cache, { recursive: true })
const root = mkdtempSync(path.join(cache, 'dsh-setup-'))
const home = path.join(root, 'home')
const bundle = path.join(root, 'Deskfolk 桌宠', 'resources', payload.to)
const directory = path.join(home, 'profiles', profile)
const manifest = path.join(directory, 'package.json')
const patch = path.join(directory, 'cordis.patch.yml')
const installed = path.join(directory, 'node_modules', pkg.name)
const base = ['@deepseek-ai/dsh-base']
const existingPatch = '# user patch\r\n[]\r\n'

function setup(uninstall = false) {
  const result = spawnSync(process.execPath, [path.join(bundle, 'setup.mjs'), '--profile', profile,
    '--dsh-home', home, '--dsh-command', command, ...(uninstall ? ['--uninstall'] : [])], {
    cwd: root, stdio: 'inherit', timeout: 180000, windowsHide: true,
    env: { ...process.env, DSH_HOME: home, PET_USER_DATA: path.join(root, 'pet') },
  })
  if (result.error) throw result.error
  assert.equal(result.status, 0)
  const current = readJson(manifest)
  assert.equal(current.custom, true)
  assert.equal(readFileSync(patch, 'utf8'), existingPatch)
  assert.deepEqual(current.dsh.profile.bundles, uninstall ? base : [...base, pkg.name])
  if (uninstall) {
    assert(!existsSync(installed))
  } else {
    for (const file of ['package.json', 'plugin.mjs', 'bridge-client.mjs', 'launch-pet.mjs', 'cordis.patch.yml']) {
      assert.deepEqual(readFileSync(path.join(installed, file)), readFileSync(path.join(bundle, file)), file)
    }
  }
}

try {
  mkdirSync(directory, { recursive: true })
  mkdirSync(bundle, { recursive: true })
  writeFileSync(manifest, JSON.stringify({ name: 'dsh-profile-' + profile, version: '0.0.0', private: true,
    dsh: { profile: { bundles: base } }, custom: true }))
  writeFileSync(patch, existingPatch)
  for (const file of payload.filter) copyFileSync(path.join(source, file), path.join(bundle, file))
  setup()
  setup()
  const loaded = await import(pathToFileURL(path.join(installed, pkg.main)).href)
  assert.equal(loaded.name, pkg.name)
  assert.equal(typeof loaded.apply, 'function')
  setup(true)
  console.log('Deskfolk packaged plugin install, reinstall, import and removal passed.')
} finally {
  assert.equal(path.dirname(root), cache)
  assert(path.basename(root).startsWith('dsh-setup-'))
  rmSync(root, { recursive: true, force: true, maxRetries: 3 })
}
