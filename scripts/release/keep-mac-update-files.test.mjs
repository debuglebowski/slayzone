/**
 * The Mac update zip must unpack to files macOS's $TMPDIR cleaner leaves alone
 * (keep-mac-update-files.mjs).
 *
 * Run with: vitest, packages/shared/test-utils/vitest.harness.config.ts (see run-all.sh).
 */
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import {
  chmodSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readlinkSync,
  rmSync,
  symlinkSync,
  utimesSync,
  writeFileSync
} from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, expect, test } from 'vitest'
import { keepMacUpdateFiles, updateManifestFile } from './keep-mac-update-files.mjs'
import { parseManifest } from './merge-update-manifest.mjs'

const MANIFEST = `version: 0.49.0
files:
  - url: SlayZone-arm64.zip
    sha512: oldzip
    size: 1
  - url: SlayZone-arm64.dmg
    sha512: dmg
    size: 2
path: SlayZone-arm64.zip
sha512: oldzip
releaseDate: '2026-12-22T12:00:00.000Z'
`

const dirs = []
const tempDir = () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'keep-mac-update-test-'))
  dirs.push(dir)
  return dir
}
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

test('manifest: the zip gets its new hash and size, everything else stays', () => {
  const { top, files } = parseManifest(
    updateManifestFile(MANIFEST, 'SlayZone-arm64.zip', { sha512: 'newzip', size: 42 })
  )
  expect(files).toEqual([
    { url: 'SlayZone-arm64.zip', sha512: 'newzip', size: '42' },
    { url: 'SlayZone-arm64.dmg', sha512: 'dmg', size: '2' }
  ])
  expect(top.sha512, 'the top-level hash is the zip’s too').toBe('newzip')
  expect(top.releaseDate).toBe("'2026-12-22T12:00:00.000Z'")
})

test('manifest: a zip it does not list is refused', () => {
  expect(() => updateManifestFile(MANIFEST, 'Other.zip', { sha512: 'x', size: 1 })).toThrow(
    /does not list Other\.zip/
  )
})

test('no zip in the build output is refused', () => {
  const dist = tempDir()
  writeFileSync(path.join(dist, 'latest-mac.yml'), MANIFEST)
  expect(() => keepMacUpdateFiles(dist)).toThrow(/No \.zip/)
})

// ditto is macOS's own; the step runs on the Mac builders only.
test.skipIf(process.platform !== 'darwin')(
  'a build older than 3 days unpacks (with ditto, as the app does) to files the cleaner keeps',
  () => {
    const dist = tempDir()
    const src = tempDir()
    const app = path.join(src, 'SlayZone.app')
    const exe = path.join(app, 'Contents/MacOS/SlayZone')
    const plist = path.join(app, 'Contents/Info.plist')
    mkdirSync(path.dirname(exe), { recursive: true })
    writeFileSync(exe, '#!/bin/sh\n')
    chmodSync(exe, 0o755)
    writeFileSync(plist, '<plist/>')
    symlinkSync('MacOS/SlayZone', path.join(app, 'Contents/link'))
    const built = new Date(Date.now() - 10 * 86_400_000)
    for (const f of [exe, plist]) utimesSync(f, built, built)
    const zip = path.join(dist, 'SlayZone-arm64.zip')
    execFileSync('zip', ['-qry', zip, 'SlayZone.app'], { cwd: src })
    writeFileSync(path.join(dist, 'latest-mac.yml'), MANIFEST)

    expect(keepMacUpdateFiles(dist)).toEqual(['SlayZone-arm64.zip'])

    const out = tempDir()
    execFileSync('ditto', ['-x', '-k', zip, out])
    const unpacked = (rel) => path.join(out, 'SlayZone.app/Contents', rel)
    // dirhelper deletes a file only when it was BOTH created and last read > 3 days ago.
    const farAhead = Date.UTC(2037, 0, 1)
    for (const rel of ['MacOS/SlayZone', 'Info.plist']) {
      const st = lstatSync(unpacked(rel))
      expect(st.atimeMs, `${rel}: last read`).toBeGreaterThan(farAhead)
      expect(Math.abs(st.mtimeMs - built.getTime()), `${rel}: modified`).toBeLessThan(2000)
    }
    expect(lstatSync(unpacked('MacOS/SlayZone')).mode & 0o777).toBe(0o755)
    expect(readlinkSync(unpacked('link'))).toBe('MacOS/SlayZone')
    expect(execFileSync('unzip', ['-Z1', zip], { encoding: 'utf8' })).not.toContain('__MACOSX')

    const bytes = readFileSync(zip)
    const entry = parseManifest(readFileSync(path.join(dist, 'latest-mac.yml'), 'utf8')).files[0]
    expect(entry.sha512).toBe(createHash('sha512').update(bytes).digest('base64'))
    expect(entry.size).toBe(String(bytes.length))
  }
)
