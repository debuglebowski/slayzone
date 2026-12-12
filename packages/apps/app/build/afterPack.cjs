const { execSync } = require('child_process')
const path = require('path')
const { buildKeychainHandover } = require('./keychain-handover/build.cjs')

exports.default = async function (context) {
  if (context.electronPlatformName !== 'darwin') return
  const appPath = path.join(context.appOutDir, `${context.packager.appInfo.productFilename}.app`)
  // Before signing: the bundle-id move's keychain hand-over helper (mac-bundle-move.ts).
  buildKeychainHandover({ appPath, arch: context.arch, bundleId: context.packager.appInfo.id })
  if (process.env.CSC_LINK || process.env.APPLE_ID) return // proper signing handled by electron-builder

  console.log(`  • ad-hoc signing ${appPath}`)
  execSync(`codesign --force --deep --sign - "${appPath}"`, { stdio: 'inherit' })
}
