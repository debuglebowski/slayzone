#!/usr/bin/env node

// Re-packs the Mac update zip so macOS never deletes files out of a waiting update.
//
// An unpacked update waits in $TMPDIR until the app quits (Squirrel's staged update, and
// v0.47.0's move to the new bundle id, mac-bundle-move.ts). macOS's own cleaner
// (dirhelper) deletes a file there once it was BOTH created and last read over 3 days ago.
// `ditto -x`, which unpacks the update, dates every file from the zip: with
// electron-builder's zip both dates are the build's, so 3 days after a release every
// waiting update can lose all its files. v0.47.0 then installs the empty app: "You can't
// open the application “SlayZone” because it may be damaged or incomplete" (2026-12-21,
// reproduced with the published v0.47.0 and v0.48.0). That code has shipped, so the zip
// is the only place left to fix it.
//
// ditto takes the last-read date only from the zip's old Unix extra field (0x5855), which
// ditto writes and electron-builder's 7-Zip does not. So: unpack, date the last read far
// ahead, pack with ditto, and give latest-mac.yml the new hash and size. File contents,
// modes, links and modified dates stay, so the signature and notarization do too.
//
// Usage: keep-mac-update-files.mjs --dist <electron-builder output dir>   (macOS only)

import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import {
  existsSync,
  lstatSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  renameSync,
  rmSync,
  writeFileSync
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { parseManifest, serializeManifest } from './merge-update-manifest.mjs'

/** `touch -t` form. The zip field is a signed 32-bit time: it ends in January 2038. */
const LAST_READ = '203712310000'
const LAST_READ_AT_LEAST = Date.UTC(2037, 11, 30)

/** The manifest with `url`'s hash and size replaced. */
export function updateManifestFile(manifestText, url, { sha512, size }) {
  const { top, files } = parseManifest(manifestText)
  const file = files.find((f) => f.url === url)
  if (!file) throw new Error(`latest-mac.yml does not list ${url}`)
  file.sha512 = sha512
  file.size = String(size)
  return serializeManifest(top, files)
}

/** Every path under `root` with its mode and content (or link target). */
function snapshot(root) {
  const out = new Map()
  for (const rel of readdirSync(root, { recursive: true }).sort()) {
    const file = join(root, rel)
    const st = lstatSync(file)
    let content = ''
    if (st.isSymbolicLink()) content = readlinkSync(file)
    else if (st.isFile()) content = createHash('sha256').update(readFileSync(file)).digest('hex')
    out.set(rel, { mode: st.mode, content, isFile: st.isFile(), atimeMs: st.atimeMs })
  }
  return out
}

/** Throws unless `after` has exactly `before`'s files, all of them safe from the cleaner. */
function checkRepacked(before, after) {
  if (before.size !== after.size) {
    throw new Error(`re-packed zip has ${after.size} entries, expected ${before.size}`)
  }
  for (const [rel, b] of before) {
    const a = after.get(rel)
    if (a?.mode !== b.mode || a.content !== b.content) {
      throw new Error(`re-packed zip changed ${rel}`)
    }
    if (a.isFile && a.atimeMs < LAST_READ_AT_LEAST) {
      throw new Error(`re-packed zip lost the last-read date of ${rel}`)
    }
  }
}

function repack(zip) {
  const work = mkdtempSync(join(tmpdir(), 'keep-mac-update-'))
  const ditto = (...args) => execFileSync('/usr/bin/ditto', args, { stdio: 'inherit' })
  try {
    const src = join(work, 'src')
    ditto('-x', '-k', zip, src)
    const [app, ...others] = readdirSync(src)
    if (!app?.endsWith('.app') || others.length > 0) {
      throw new Error(`${zip} holds ${[app, ...others].join(', ')}, expected one .app`)
    }
    const before = snapshot(src)
    // After the snapshot: reading a file can move its last-read date.
    execFileSync('/usr/bin/find', [
      src,
      '-type',
      'f',
      '-exec',
      '/usr/bin/touch',
      '-a',
      '-t',
      LAST_READ,
      '{}',
      '+'
    ])
    const packed = join(work, 'packed.zip')
    // No resource forks/xattrs: they would add a __MACOSX tree the original doesn't have.
    ditto('-c', '-k', '--norsrc', '--noextattr', '--noacl', '--keepParent', join(src, app), packed)
    const check = join(work, 'check')
    ditto('-x', '-k', packed, check)
    checkRepacked(before, snapshot(check))
    // Same directory as the target, so the replace is one rename.
    execFileSync('/bin/cp', [packed, `${zip}.tmp`])
    renameSync(`${zip}.tmp`, zip)
  } finally {
    rmSync(work, { recursive: true, force: true })
  }
}

/** Re-packs every update zip in `distDir`; returns their names. */
export function keepMacUpdateFiles(distDir) {
  const manifest = join(distDir, 'latest-mac.yml')
  if (!existsSync(manifest)) throw new Error(`No ${manifest}`)
  const zips = readdirSync(distDir).filter((name) => name.endsWith('.zip'))
  if (zips.length === 0) throw new Error(`No .zip in ${distDir}`)
  for (const name of zips) {
    const zip = join(distDir, name)
    repack(zip)
    // Describes the old zip's blocks. Not published (collect-release-assets.mjs).
    rmSync(`${zip}.blockmap`, { force: true })
    const bytes = readFileSync(zip)
    writeFileSync(
      manifest,
      updateManifestFile(readFileSync(manifest, 'utf8'), name, {
        sha512: createHash('sha512').update(bytes).digest('base64'),
        size: bytes.length
      })
    )
  }
  return zips
}

function main() {
  const i = process.argv.indexOf('--dist')
  const distDir = i === -1 ? null : process.argv[i + 1]
  if (!distDir) throw new Error('Usage: keep-mac-update-files.mjs --dist <dir>')
  console.log(`re-packed for macOS's temp cleaner: ${keepMacUpdateFiles(distDir).join(', ')}`)
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) main()
