/**
 * The Mac update feeds around the bundle-id move (mac-update-feeds.mjs).
 * Run with: vitest, packages/shared/test-utils/vitest.harness.config.ts (see run-all.sh).
 */
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, expect, test } from 'vitest'
import { bridgeManifest, macBundleId, macUpdateFeeds } from './mac-update-feeds.mjs'
import { parseManifest } from './merge-update-manifest.mjs'

const CONFIG = {
  from: 'com.slayzone.app',
  to: 'zone.slay.app',
  team: 'DRAYKWYC94',
  bridgeTag: null
}
const OLD_YML = 'appId: com.slayzone.app\nmac:\n  artifactName: x\n  icon: y\n'
const NEW_YML = 'appId: com.slayzone.app\nmac:\n  appId: zone.slay.app\n  icon: y\n'

const manifest = (v) => `version: ${v}
files:
  - url: SlayZone-arm64.zip
    sha512: a${v}
    size: 100
  - url: SlayZone-arm64.dmg
    sha512: ad${v}
    size: 200
  - url: SlayZone-x64.zip
    sha512: x${v}
    size: 300
path: SlayZone-arm64.zip
sha512: a${v}
minimumSystemVersion: 22.0.0
releaseDate: '2026-12-11T00:00:00.000Z'
`

let dirs = []
afterEach(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true })
  dirs = []
})
const tmp = () => {
  const d = mkdtempSync(path.join(tmpdir(), 'mac-feeds-test-'))
  dirs.push(d)
  return d
}
function assets(version) {
  const d = tmp()
  writeFileSync(path.join(d, 'latest-mac.yml'), manifest(version))
  writeFileSync(path.join(d, 'SlayZone-arm64.zip'), `new-arm-${version}`)
  return d
}
function moverRelease() {
  const d = tmp()
  writeFileSync(path.join(d, 'latest-mac.yml'), manifest('0.47.0'))
  writeFileSync(path.join(d, 'SlayZone-arm64.zip'), 'mover-arm')
  writeFileSync(path.join(d, 'SlayZone-x64.zip'), 'mover-x64')
  return d
}

test('bundle id from electron-builder.yml: mac.appId wins over the top level', () => {
  expect(macBundleId(OLD_YML)).toBe('com.slayzone.app')
  expect(macBundleId(NEW_YML)).toBe('zone.slay.app')
})

test('the real electron-builder.yml builds the new id, bridged to the mover release v0.47.0', () => {
  const yml = readFileSync(
    new URL('../../packages/apps/app/electron-builder.yml', import.meta.url),
    'utf8'
  )
  const config = JSON.parse(
    readFileSync(
      new URL('../../packages/apps/app/src/main/mac-bundle-move.json', import.meta.url),
      'utf8'
    )
  )
  expect(macBundleId(yml)).toBe(config.to)
  // Without it the release refuses to build its feeds (old clients could not update).
  expect(config.bridgeTag).toBe('v0.47.0')
})

test('old-id release: zone-latest-mac.yml = its own feed, latest-mac.yml untouched', () => {
  const d = assets('0.47.0')
  const r = macUpdateFeeds({
    assetsDir: d,
    config: CONFIG,
    builderYml: OLD_YML,
    downloadMover: () => {
      throw new Error('no bridge for an old-id release')
    }
  })
  expect(r).toEqual({ zone: true, bridge: false })
  expect(readFileSync(path.join(d, 'zone-latest-mac.yml'), 'utf8')).toBe(manifest('0.47.0'))
  expect(readFileSync(path.join(d, 'latest-mac.yml'), 'utf8')).toBe(manifest('0.47.0'))
})

test('new-id release without bridgeTag is refused', () => {
  expect(() =>
    macUpdateFeeds({
      assetsDir: assets('0.48.0'),
      config: CONFIG,
      builderYml: NEW_YML,
      downloadMover: () => ''
    })
  ).toThrow(/bridgeTag/)
})

test('new-id release: latest-mac.yml bridges to the mover release, its zips copied in', () => {
  const d = assets('0.48.0')
  const mover = moverRelease()
  const asked = []
  const r = macUpdateFeeds({
    assetsDir: d,
    config: { ...CONFIG, bridgeTag: 'v0.47.0' },
    builderYml: NEW_YML,
    downloadMover: (tag) => {
      asked.push(tag)
      return mover
    }
  })
  expect(r).toEqual({ zone: true, bridge: true })
  expect(asked).toEqual(['v0.47.0'])
  // New clients: this release.
  expect(parseManifest(readFileSync(path.join(d, 'zone-latest-mac.yml'), 'utf8')).top.version).toBe(
    '0.48.0'
  )
  // Old clients: the mover release, zips only, renamed, same hashes, arch still in the name.
  const bridge = parseManifest(readFileSync(path.join(d, 'latest-mac.yml'), 'utf8'))
  expect(bridge.top.version).toBe('0.47.0')
  expect(bridge.top.minimumSystemVersion).toBe('22.0.0')
  expect(bridge.files.map((f) => [f.url, f.sha512])).toEqual([
    ['bridge-SlayZone-arm64.zip', 'a0.47.0'],
    ['bridge-SlayZone-x64.zip', 'x0.47.0']
  ])
  expect(bridge.top.path).toBe('bridge-SlayZone-arm64.zip')
  expect(readFileSync(path.join(d, 'bridge-SlayZone-arm64.zip'), 'utf8')).toBe('mover-arm')
  expect(readFileSync(path.join(d, 'SlayZone-arm64.zip'), 'utf8')).toBe('new-arm-0.48.0')
  expect(readdirSync(d).sort()).toEqual([
    'SlayZone-arm64.zip',
    'bridge-SlayZone-arm64.zip',
    'bridge-SlayZone-x64.zip',
    'latest-mac.yml',
    'zone-latest-mac.yml'
  ])
})

test('an unexpected bundle id is refused', () => {
  expect(() =>
    macUpdateFeeds({
      assetsDir: assets('0.48.0'),
      config: CONFIG,
      builderYml: 'appId: com.other\nmac:\n  icon: y\n',
      downloadMover: () => ''
    })
  ).toThrow(/neither/)
})

test('no Mac feed in the release: nothing written', () => {
  const d = tmp()
  mkdirSync(path.join(d, 'x'))
  expect(
    macUpdateFeeds({ assetsDir: d, config: CONFIG, builderYml: NEW_YML, downloadMover: () => '' })
  ).toEqual({
    zone: false,
    bridge: false
  })
})

test('bridgeManifest drops dmgs (updates use zips)', () => {
  expect(bridgeManifest(manifest('0.47.0')).renames).toEqual([
    { from: 'SlayZone-arm64.zip', to: 'bridge-SlayZone-arm64.zip' },
    { from: 'SlayZone-x64.zip', to: 'bridge-SlayZone-x64.zip' }
  ])
})
