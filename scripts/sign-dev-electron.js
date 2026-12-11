#!/usr/bin/env node
/**
 * Signs the dev Electron.app bundle (node_modules/electron/dist) on macOS.
 *
 * Default: ad-hoc. Since Electron 42, macOS notifications go through
 * UNUserNotificationCenter, which refuses an app without a valid bundle signature:
 * every notification fails with "UNErrorDomain error 1". The npm download only carries
 * the linker's signature on the main binary, which fails `codesign --verify`; a deep
 * ad-hoc signature over the bundle makes dev notifications work again. Packaged builds
 * are signed for real by electron-builder and never use this bundle.
 *
 * Passkeys (opt-in): with SLAYZONE_DEV_PROVISIONING_PROFILE_PATH = a Developer ID
 * (shell env, else the repo root's gitignored .env.local, else .env)
 * provisioning profile, the bundle takes the profile's app id (zone.slay.app; releases
 * keep com.slayzone.app until the bundle-id mover ships), embeds the profile and is
 * signed with the matching Developer ID
 * identity plus packages/apps/app/build/entitlements.mac.passkeys.plist — so the dev app
 * gets the Touch ID passkey authenticator (src/main/browser-webauthn.ts reads the keychain
 * group back from this signature). No hardened runtime: library validation would refuse
 * the locally built natives (better-sqlite3, node-pty). Unset again, the next run puts
 * the original bundle id and the ad-hoc signature back.
 *
 * Idempotent (skips a bundle already signed the wanted way). Run by scripts/postinstall.js,
 * scripts/patch-electron-name.js (its Info.plist edit voids the seal) and every `pnpm dev`
 * (packages/apps/app/dev.mjs, so flipping the env var takes effect on the next start).
 */

const { execFileSync } = require('child_process')
const { createHash } = require('crypto')
const { existsSync, readFileSync, copyFileSync, rmSync } = require('fs')
const os = require('os')
const path = require('path')
const { parseEnv } = require('util')

const PROFILE_ENV = 'SLAYZONE_DEV_PROVISIONING_PROFILE_PATH'
/** Info.plist key holding the bundle id from before the passkeys signing, for the undo. */
const ORIGINAL_ID_KEY = 'SlayZoneDevOriginalBundleIdentifier'
const PASSKEYS_ENTITLEMENTS = path.join(
  __dirname,
  '..',
  'packages',
  'apps',
  'app',
  'build',
  'entitlements.mac.passkeys.plist'
)

const REPO_ROOT = path.join(__dirname, '..')

/**
 * The profile path: the shell env wins (empty = off), else the repo root's .env.local,
 * else .env (Vite's order). Only this key is read from the files — their tokens stay out
 * of every process env. `~/` and repo-relative paths resolve.
 */
function profilePathFrom({ env, envFiles, home, repo }) {
  let value = env[PROFILE_ENV]
  if (value === undefined) {
    for (const content of envFiles) {
      if (content == null) continue
      const parsed = parseEnv(content)[PROFILE_ENV]
      if (parsed !== undefined) {
        value = parsed
        break
      }
    }
  }
  if (!value) return null
  if (value === '~' || value.startsWith('~/')) return path.join(home, value.slice(1))
  return path.resolve(repo, value)
}

const readIfExists = (file) => (existsSync(file) ? readFileSync(file, 'utf8') : null)

function configuredProfilePath() {
  return profilePathFrom({
    env: process.env,
    envFiles: ['.env.local', '.env'].map((f) => readIfExists(path.join(REPO_ROOT, f))),
    home: os.homedir(),
    repo: REPO_ROOT
  })
}

function devElectronApp() {
  const electronDir = path.join(__dirname, '..', 'node_modules', 'electron')
  const pathTxt = path.join(electronDir, 'path.txt')
  if (!existsSync(pathTxt)) return null
  // path.txt = "<Name>.app/Contents/MacOS/Electron"
  const bundle = readFileSync(pathTxt, 'utf8').trim().split('/Contents/')[0]
  const app = path.join(electronDir, 'dist', bundle)
  return bundle.endsWith('.app') && existsSync(app) ? app : null
}

function isValidlySigned(app) {
  try {
    execFileSync('codesign', ['--verify', '--strict', app], { stdio: 'ignore' })
    return true
  } catch {
    return false
  }
}

/** `security find-identity -v -p codesigning` → [{ sha1, name }]. */
function parseIdentities(output) {
  return [...output.matchAll(/^\s*\d+\)\s+([0-9A-F]{40})\s+"([^"]+)"/gm)].map((m) => ({
    sha1: m[1],
    name: m[2]
  }))
}

/**
 * The bundle id + signing identity for the passkeys signing, from the decoded profile
 * (JSON of its plist), the passkeys entitlements (JSON) and the keychain's identities.
 * Throws, saying what to fix, when the profile can't sign this bundle.
 */
function planPasskeySigning({ profile, entitlements, identities }) {
  const appIdentifier = profile.Entitlements?.['com.apple.application-identifier']
  const wanted = entitlements['com.apple.application-identifier']
  if (!appIdentifier || appIdentifier !== wanted) {
    throw new Error(
      `the profile is for ${appIdentifier ?? '(no app id)'}, but entitlements.mac.passkeys.plist signs as ${wanted}: make the profile for that App ID`
    )
  }
  const certSha1s = new Set(
    (profile.DeveloperCertificates ?? []).map((der) =>
      createHash('sha1').update(Buffer.from(der, 'base64')).digest('hex').toUpperCase()
    )
  )
  const identity = identities.find((id) => certSha1s.has(id.sha1))
  if (!identity) {
    throw new Error(
      "no signing identity in your keychain matches the profile's certificate (it needs the Developer ID Application certificate + private key)"
    )
  }
  return { bundleId: appIdentifier.slice(appIdentifier.indexOf('.') + 1), identity: identity.sha1 }
}

const run = (cmd, args, opts = {}) => execFileSync(cmd, args, { encoding: 'utf8', ...opts })
const plistJson = (file) => JSON.parse(run('plutil', ['-convert', 'json', '-o', '-', file]))
/** The two fields the signing needs (the profile's dates/data have no JSON form). */
function decodeProfile(file) {
  const xml = run('security', ['cms', '-D', '-i', file], { stdio: ['ignore', 'pipe', 'ignore'] })
  const extract = (key, format) =>
    run('plutil', ['-extract', key, format, '-o', '-', '-'], { input: xml })
  return {
    Entitlements: JSON.parse(extract('Entitlements', 'json')),
    DeveloperCertificates: [
      ...extract('DeveloperCertificates', 'xml1').matchAll(/<data>([^<]+)<\/data>/g)
    ].map((m) => m[1].replace(/\s+/g, ''))
  }
}

function infoPlist(app) {
  return path.join(app, 'Contents', 'Info.plist')
}
function embeddedProfile(app) {
  return path.join(app, 'Contents', 'embedded.provisionprofile')
}

function signedEntitlements(app) {
  try {
    return run('codesign', ['-d', '--entitlements', '-', '--xml', app], {
      stdio: ['ignore', 'pipe', 'ignore']
    })
  } catch {
    return ''
  }
}

function isPasskeySigned(app, profilePath, bundleId) {
  const embedded = embeddedProfile(app)
  return (
    existsSync(embedded) &&
    readFileSync(embedded).equals(readFileSync(profilePath)) &&
    plistJson(infoPlist(app)).CFBundleIdentifier === bundleId &&
    signedEntitlements(app).includes('.webauthn</string>') &&
    isValidlySigned(app)
  )
}

function signForPasskeys(app, profilePath) {
  const plan = planPasskeySigning({
    profile: decodeProfile(profilePath),
    entitlements: plistJson(PASSKEYS_ENTITLEMENTS),
    identities: parseIdentities(run('security', ['find-identity', '-v', '-p', 'codesigning']))
  })
  if (isPasskeySigned(app, profilePath, plan.bundleId)) return
  const info = plistJson(infoPlist(app))
  if (info[ORIGINAL_ID_KEY] === undefined) {
    run('plutil', ['-insert', ORIGINAL_ID_KEY, '-string', info.CFBundleIdentifier, infoPlist(app)])
  }
  run('plutil', ['-replace', 'CFBundleIdentifier', '-string', plan.bundleId, infoPlist(app)])
  copyFileSync(profilePath, embeddedProfile(app))
  // Nested code first (frameworks, helpers, dylibs — no entitlements), then the app
  // itself with the passkeys entitlements.
  run('codesign', ['--force', '--deep', '--sign', plan.identity, app], { stdio: 'inherit' })
  run(
    'codesign',
    ['--force', '--sign', plan.identity, '--entitlements', PASSKEYS_ENTITLEMENTS, app],
    { stdio: 'inherit' }
  )
  console.log(`✓ Signed ${path.basename(app)} for passkeys as ${plan.bundleId} (${PROFILE_ENV})`)
}

function restoreAdHoc(app) {
  const info = plistJson(infoPlist(app))
  const original = info[ORIGINAL_ID_KEY]
  if (original !== undefined) {
    run('plutil', ['-replace', 'CFBundleIdentifier', '-string', original, infoPlist(app)])
    run('plutil', ['-remove', ORIGINAL_ID_KEY, infoPlist(app)])
  }
  rmSync(embeddedProfile(app), { force: true })
  run('codesign', ['--force', '--deep', '--sign', '-', app], { stdio: 'inherit' })
  console.log(`✓ Back to ad-hoc ${path.basename(app)} (${PROFILE_ENV} unset)`)
}

/**
 * Brings the dev bundle to the wanted signature. `checkAdHoc: false` skips the
 * (slow-ish) verify on the default path: `pnpm dev` only undoes a passkeys signing.
 */
function signDevElectron({ app = devElectronApp(), checkAdHoc = true } = {}) {
  if (process.platform !== 'darwin') return
  if (!app) {
    console.log('Dev Electron.app not found, skipping signing')
    return
  }
  const profilePath = configuredProfilePath()
  if (profilePath) {
    if (!existsSync(profilePath)) throw new Error(`${PROFILE_ENV}: no file at ${profilePath}`)
    signForPasskeys(app, profilePath)
    return
  }
  if (existsSync(embeddedProfile(app))) {
    restoreAdHoc(app)
    return
  }
  if (!checkAdHoc || isValidlySigned(app)) return
  execFileSync('codesign', ['--force', '--deep', '--sign', '-', app], { stdio: 'inherit' })
  console.log(`✓ Ad-hoc signed ${path.basename(app)} (macOS notifications need a signed bundle)`)
}

module.exports = {
  signDevElectron,
  parseIdentities,
  planPasskeySigning,
  profilePathFrom,
  PROFILE_ENV
}

if (require.main === module) signDevElectron({ app: process.argv[2] || devElectronApp() })
