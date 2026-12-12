// Builds build/keychain-handover/handover.swift into the packed Mac app (afterPack.cjs),
// at Contents/Resources/bin/keychain-handover, for the arch being packed.
//
// The binary carries an embedded Info.plist whose CFBundleIdentifier is the app's bundle
// id: codesign takes a tool's identifier from it, so whoever signs the app (electron-
// builder, or the ad-hoc fallback) signs the helper as the app itself. That is what
// makes the keychain item trust it (see handover.swift).
const { execFileSync } = require('child_process')
const fs = require('fs')
const os = require('os')
const path = require('path')

// electron-builder's Arch enum
const TARGETS = { 1: ['x86_64'], 3: ['arm64'], 4: ['arm64', 'x86_64'] }
// Electron 45 runs on macOS 12+.
const MIN_MACOS = '12.0'

function infoPlist(bundleId) {
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>CFBundleIdentifier</key><string>${bundleId}</string>
<key>CFBundleName</key><string>keychain-handover</string>
</dict></plist>
`
}

exports.buildKeychainHandover = function buildKeychainHandover({ appPath, arch, bundleId }) {
  const targets = TARGETS[arch]
  if (!targets) throw new Error(`keychain-handover: unsupported arch ${arch}`)
  const out = path.join(appPath, 'Contents', 'Resources', 'bin', 'keychain-handover')
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'keychain-handover-'))
  try {
    const plist = path.join(work, 'Info.plist')
    fs.writeFileSync(plist, infoPlist(bundleId))
    const slices = targets.map((cpu) => {
      const slice = path.join(work, `handover-${cpu}`)
      execFileSync(
        'xcrun',
        [
          'swiftc', '-O', '-suppress-warnings',
          '-target', `${cpu}-apple-macos${MIN_MACOS}`,
          '-Xlinker', '-sectcreate', '-Xlinker', '__TEXT', '-Xlinker', '__info_plist', '-Xlinker', plist,
          path.join(__dirname, 'handover.swift'),
          '-o', slice
        ],
        { stdio: 'inherit' }
      )
      return slice
    })
    fs.mkdirSync(path.dirname(out), { recursive: true })
    if (slices.length === 1) fs.copyFileSync(slices[0], out)
    else execFileSync('lipo', ['-create', ...slices, '-output', out], { stdio: 'inherit' })
    fs.chmodSync(out, 0o755)
  } finally {
    fs.rmSync(work, { recursive: true, force: true })
  }
  console.log(`  • keychain-handover built for ${targets.join('+')} as ${bundleId}`)
  return out
}
