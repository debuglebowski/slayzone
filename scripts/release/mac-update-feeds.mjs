#!/usr/bin/env node

// The Mac update feeds of a release, around the bundle-id move
// (packages/apps/app/src/main/mac-bundle-move.ts).
//
// - Every release: zone-latest-mac.yml = this release's latest-mac.yml. Apps from the
//   mover release on read zone-*-mac.yml (zone-github-provider.ts).
// - A release whose Mac bundle id is no longer `from` (the new id): latest-mac.yml is
//   replaced by a bridge to the mover release (`bridgeTag`), whose zips are copied into
//   this release as bridge-<name>.zip. Old clients read only latest-mac.yml and can't
//   install a new-id build (Squirrel refuses it), so they go to the mover release, which
//   then moves them. Without a bridgeTag such a release is refused.
//
// Usage: mac-update-feeds.mjs --assets-dir <dir> [--repo owner/name]
//   (bridge download uses `gh release download`, needs GH_TOKEN)

import { execFileSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { parseManifest, serializeManifest } from './merge-update-manifest.mjs'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const APP = path.join(ROOT, 'packages/apps/app')

/** The Mac bundle id electron-builder signs with (mac.appId, else the top-level appId). */
export function macBundleId(builderYml) {
  const mac = /^mac:\n((?:[ ].*\n|\n)*)/m.exec(builderYml)?.[1] ?? ''
  return (/^\s+appId:\s*(\S+)/m.exec(mac) ?? /^appId:\s*(\S+)/m.exec(builderYml))?.[1]
}

/** latest-mac.yml of the mover release → bridge manifest + zip renames. */
export function bridgeManifest(moverManifestText) {
  const { top, files } = parseManifest(moverManifestText)
  const zips = files.filter((f) => f.url.endsWith('.zip'))
  if (zips.length === 0) throw new Error('mover release latest-mac.yml lists no zip')
  const renames = zips.map((f) => ({ from: f.url, to: `bridge-${f.url}` }))
  const bridged = zips.map((f) => ({ ...f, url: `bridge-${f.url}` }))
  return { text: serializeManifest(top, bridged), renames }
}

export function macUpdateFeeds({ assetsDir, config, builderYml, downloadMover }) {
  const latest = path.join(assetsDir, 'latest-mac.yml')
  if (!existsSync(latest)) return { zone: false, bridge: false }
  copyFileSync(latest, path.join(assetsDir, 'zone-latest-mac.yml'))
  const id = macBundleId(builderYml)
  if (id === config.from) return { zone: true, bridge: false }
  if (id !== config.to)
    throw new Error(`Mac bundle id ${id} is neither ${config.from} nor ${config.to}`)
  if (!config.bridgeTag) {
    throw new Error(
      `Mac bundle id is ${id}: set bridgeTag in mac-bundle-move.json to the mover release, or old clients can't update`
    )
  }
  const dir = downloadMover(config.bridgeTag)
  const { text, renames } = bridgeManifest(readFileSync(path.join(dir, 'latest-mac.yml'), 'utf8'))
  for (const r of renames) copyFileSync(path.join(dir, r.from), path.join(assetsDir, r.to))
  writeFileSync(latest, text)
  return { zone: true, bridge: true }
}

function main() {
  const args = {}
  const argv = process.argv.slice(2)
  for (let i = 0; i < argv.length; i += 2) args[argv[i].replace(/^--/, '')] = argv[i + 1]
  if (!args['assets-dir'])
    throw new Error('Usage: mac-update-feeds.mjs --assets-dir <dir> [--repo owner/name]')
  const config = JSON.parse(readFileSync(path.join(APP, 'src/main/mac-bundle-move.json'), 'utf8'))
  const result = macUpdateFeeds({
    assetsDir: args['assets-dir'],
    config,
    builderYml: readFileSync(path.join(APP, 'electron-builder.yml'), 'utf8'),
    downloadMover: (tag) => {
      const dir = mkdtempSync(path.join(tmpdir(), 'mac-bridge-'))
      const repo = args.repo ? ['--repo', args.repo] : []
      execFileSync(
        'gh',
        ['release', 'download', tag, '-p', 'latest-mac.yml', '-p', '*.zip', '-D', dir, ...repo],
        {
          stdio: 'inherit'
        }
      )
      return dir
    }
  })
  console.log(`mac update feeds: zone=${result.zone} bridge=${result.bridge}`)
}
if (import.meta.url === pathToFileURL(process.argv[1]).href) main()
