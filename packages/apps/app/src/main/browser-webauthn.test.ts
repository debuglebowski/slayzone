import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import {
  chooseWebAuthnAccount,
  enableTouchIdPasskeys,
  installWebAuthnAccountPicker,
  TOUCH_ID_PROMPT_REASON,
  webAuthnAccountLabel,
  webauthnKeychainGroup,
  type TouchIdPasskeysHost
} from './browser-webauthn'

// `codesign -d --entitlements - --xml` of a build signed with the passkeys entitlements
// (captured from a real signed Electron bundle).
const SIGNED_XML =
  '<?xml version="1.0" encoding="UTF-8"?><!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "https://www.apple.com/DTDs/PropertyList-1.0.dtd"><plist version="1.0"><dict><key>com.apple.security.cs.allow-jit</key><true/><key>com.apple.security.network.client</key><true/><key>keychain-access-groups</key><array><string>DRAYKWYC94.zone.slay.app.webauthn</string></array></dict></plist>'
// Today's shipped build: no keychain group.
const PLAIN_XML =
  '<?xml version="1.0" encoding="UTF-8"?><plist version="1.0"><dict><key>com.apple.security.cs.allow-jit</key><true/><key>com.apple.security.network.client</key><true/></dict></plist>'

describe('webauthnKeychainGroup', () => {
  it('finds the .webauthn keychain group', () => {
    expect(webauthnKeychainGroup(SIGNED_XML)).toBe('DRAYKWYC94.zone.slay.app.webauthn')
  })

  it('skips other groups and handles pretty-printed plists', () => {
    const xml = `<plist><dict>
      <key>keychain-access-groups</key>
      <array>
        <string>DRAYKWYC94.zone.slay.app.shared</string>
        <string>DRAYKWYC94.zone.slay.app.webauthn</string>
      </array>
    </dict></plist>`
    expect(webauthnKeychainGroup(xml)).toBe('DRAYKWYC94.zone.slay.app.webauthn')
  })

  it('is null without the entitlement', () => {
    expect(webauthnKeychainGroup(PLAIN_XML)).toBeNull()
    expect(webauthnKeychainGroup('')).toBeNull()
    // A .webauthn string under some other key is not a keychain group.
    expect(
      webauthnKeychainGroup('<dict><key>x</key><array><string>A.b.webauthn</string></array></dict>')
    ).toBeNull()
  })
})

function host(over: Partial<TouchIdPasskeysHost> = {}) {
  return {
    platform: 'darwin' as NodeJS.Platform,
    execPath: '/Applications/SlayZone.app/Contents/MacOS/SlayZone',
    readEntitlements: vi.fn<TouchIdPasskeysHost['readEntitlements']>(async () => SIGNED_XML),
    configureWebAuthn: vi.fn<TouchIdPasskeysHost['configureWebAuthn']>(),
    log: vi.fn<TouchIdPasskeysHost['log']>(),
    ...over
  } satisfies TouchIdPasskeysHost
}

describe('enableTouchIdPasskeys', () => {
  it('turns on the Touch ID authenticator with the signed keychain group', async () => {
    const h = host()
    await expect(enableTouchIdPasskeys(h)).resolves.toBe('enabled')
    expect(h.readEntitlements).toHaveBeenCalledWith(h.execPath)
    expect(h.configureWebAuthn).toHaveBeenCalledExactlyOnceWith({
      touchID: {
        keychainAccessGroup: 'DRAYKWYC94.zone.slay.app.webauthn',
        promptReason: TOUCH_ID_PROMPT_REASON
      }
    })
  })

  it('leaves WebAuthn alone off macOS', async () => {
    const h = host({ platform: 'win32' })
    await expect(enableTouchIdPasskeys(h)).resolves.toBe('not-mac')
    expect(h.readEntitlements).not.toHaveBeenCalled()
    expect(h.configureWebAuthn).not.toHaveBeenCalled()
  })

  // The signature decides, not app.isPackaged: `pnpm dev` with
  // SLAYZONE_DEV_PROVISIONING_PROFILE_PATH signs the dev Electron for passkeys.
  it('turns on in the dev app when its Electron is signed for passkeys', async () => {
    const h = host({
      execPath: '/repo/node_modules/electron/dist/Electron.app/Contents/MacOS/Electron'
    })
    await expect(enableTouchIdPasskeys(h)).resolves.toBe('enabled')
    expect(h.readEntitlements).toHaveBeenCalledWith(h.execPath)
    expect(h.configureWebAuthn).toHaveBeenCalledOnce()
  })

  it('leaves WebAuthn alone when the build carries no keychain group', async () => {
    const h = host({ readEntitlements: vi.fn(async () => PLAIN_XML) })
    await expect(enableTouchIdPasskeys(h)).resolves.toBe('no-entitlement')
    expect(h.configureWebAuthn).not.toHaveBeenCalled()
    expect(h.log).toHaveBeenCalled()
  })

  it('survives an unreadable signature', async () => {
    const h = host({
      readEntitlements: vi.fn(async () => {
        throw new Error('codesign: not signed')
      })
    })
    await expect(enableTouchIdPasskeys(h)).resolves.toBe('no-entitlement')
    expect(h.configureWebAuthn).not.toHaveBeenCalled()
  })
})

describe('chooseWebAuthnAccount', () => {
  const a = { credentialId: 'cred-a', name: 'kalle@example.com', displayName: 'Kalle' }
  const b = { credentialId: 'cred-b', name: 'work@example.com' }

  it('cancels when there is nothing to choose', async () => {
    const ask = vi.fn(async () => 0)
    await expect(chooseWebAuthnAccount('example.com', [], ask)).resolves.toBeNull()
    expect(ask).not.toHaveBeenCalled()
  })

  // Electron cancels a discoverable Touch ID sign-in when nobody answers this event,
  // even for one credential: the single account must be picked, not refused.
  it('picks the only account without asking', async () => {
    const ask = vi.fn(async () => 0)
    await expect(chooseWebAuthnAccount('example.com', [a], ask)).resolves.toBe('cred-a')
    expect(ask).not.toHaveBeenCalled()
  })

  it('asks between several accounts and returns the chosen one', async () => {
    const ask = vi.fn(async () => 1)
    await expect(chooseWebAuthnAccount('example.com', [a, b], ask)).resolves.toBe('cred-b')
    expect(ask).toHaveBeenCalledExactlyOnceWith('example.com', [
      'Kalle (kalle@example.com)',
      'work@example.com'
    ])
  })

  it('cancels when the user cancels or the answer is out of range', async () => {
    await expect(chooseWebAuthnAccount('example.com', [a, b], async () => null)).resolves.toBeNull()
    await expect(chooseWebAuthnAccount('example.com', [a, b], async () => 5)).resolves.toBeNull()
  })

  it('cancels when asking fails', async () => {
    const ask = vi.fn(async (): Promise<number | null> => {
      throw new Error('window gone')
    })
    await expect(chooseWebAuthnAccount('example.com', [a, b], ask)).resolves.toBeNull()
  })
})

describe('installWebAuthnAccountPicker', () => {
  type Listener = (e: unknown, d: unknown, cb: (id?: string | null) => void) => void
  function fakeSession() {
    const listeners: Record<string, Listener> = {}
    const sess = { on: (name: string, fn: Listener) => void (listeners[name] = fn) }
    return { sess: sess as unknown as Electron.Session, listeners }
  }

  it('answers the session event with the picked credential', async () => {
    const { sess, listeners } = fakeSession()
    installWebAuthnAccountPicker(sess, async () => 1)
    const callback = vi.fn()
    listeners['select-webauthn-account'](
      {},
      {
        relyingPartyId: 'example.com',
        frame: null,
        accounts: [{ credentialId: 'a' }, { credentialId: 'b' }]
      },
      callback
    )
    await vi.waitFor(() => expect(callback).toHaveBeenCalledExactlyOnceWith('b'))
  })

  it('cancels with no argument', async () => {
    const { sess, listeners } = fakeSession()
    installWebAuthnAccountPicker(sess, async () => null)
    const callback = vi.fn()
    listeners['select-webauthn-account'](
      {},
      {
        relyingPartyId: 'example.com',
        frame: null,
        accounts: [{ credentialId: 'a' }, { credentialId: 'b' }]
      },
      callback
    )
    await vi.waitFor(() => expect(callback).toHaveBeenCalledExactlyOnceWith())
  })
})

describe('webAuthnAccountLabel', () => {
  it('names an account by what the site gave', () => {
    expect(webAuthnAccountLabel({ credentialId: 'x', name: 'n', displayName: 'd' }, 0)).toBe(
      'd (n)'
    )
    expect(webAuthnAccountLabel({ credentialId: 'x', name: 'n', displayName: 'n' }, 0)).toBe('n')
    expect(webAuthnAccountLabel({ credentialId: 'x', displayName: 'd' }, 0)).toBe('d')
    expect(webAuthnAccountLabel({ credentialId: 'x' }, 2)).toBe('Passkey 3')
  })
})

// The signing side. A keychain group is a provisioning-profile-backed entitlement: a
// bundle that claims it without an embedded profile is SIGKILLed by macOS at launch
// (f616e4091 removed the web-browser entitlements for exactly that). So the shipped
// default plist, which every helper app inherits, must never claim one; only the
// passkeys plist, used together with a provisioning profile, does.
describe('mac entitlements', () => {
  const build = resolve(__dirname, '../../build')
  const base = readFileSync(resolve(build, 'entitlements.mac.plist'), 'utf8')
  const passkeys = readFileSync(resolve(build, 'entitlements.mac.passkeys.plist'), 'utf8')
  // The App ID the committed passkeys profile is made for. Releases don't use it yet:
  // a bundle-id change breaks auto-update (Squirrel.Mac refuses an update with another
  // id), so releases keep com.slayzone.app until the in-app mover ships. Dev uses it.
  const appId = 'zone.slay.app'
  const builderYml = readFileSync(resolve(__dirname, '../../electron-builder.yml'), 'utf8')
  const mac = /^mac:\n((?:[ ].*\n|\n)*)/m.exec(builderYml)?.[1] ?? ''
  const PROFILE_BACKED = [
    'keychain-access-groups',
    'com.apple.application-identifier',
    'com.apple.developer.team-identifier',
    'com.apple.developer.web-browser',
    'com.apple.developer.associated-domains'
  ]
  const keys = (xml: string) => [...xml.matchAll(/<key>([^<]+)<\/key>/g)].map((m) => m[1])

  it('the default (and inherited) plist claims nothing profile-backed', () => {
    for (const key of PROFILE_BACKED) expect(keys(base)).not.toContain(key)
  })

  // Releases ship the old bundle id with no profile and the plain plist. Switching any
  // of these alone breaks the app: a new id breaks every Mac auto-update, a profile for
  // another App ID or the passkeys plist without its profile = SIGKILL at launch.
  it('release Mac builds keep com.slayzone.app, no profile, plain entitlements', () => {
    expect(/^appId:\s*(\S+)/m.exec(builderYml)?.[1]).toBe('com.slayzone.app')
    expect(/^\s+appId:/m.test(mac)).toBe(false)
    expect(/^\s+provisioningProfile:/m.test(mac)).toBe(false)
    expect(/^\s+entitlements:\s*(\S+)/m.exec(mac)?.[1]).toBe('build/entitlements.mac.plist')
    expect(/^\s+entitlementsInherit:\s*(\S+)/m.exec(mac)?.[1]).toBe('build/entitlements.mac.plist')
  })

  // The dev app's profile (it holds no key: the Developer ID private key stays in the
  // signer's keychain). Its XML plist sits unencrypted inside the CMS.
  it('the committed profile is for the passkeys App ID', () => {
    const profile = readFileSync(resolve(build, 'embedded.provisionprofile')).toString('latin1')
    expect(profile).toContain(`<string>DRAYKWYC94.${appId}</string>`)
    expect(profile).toContain('<string>DRAYKWYC94.*</string>')
  })

  it('the passkeys plist is the default plus the keychain group for this app id', () => {
    const team =
      /<key>com\.apple\.developer\.team-identifier<\/key>\s*<string>([A-Z0-9]{10})<\/string>/.exec(
        passkeys
      )?.[1]
    expect(team).toBeTruthy()
    expect(keys(passkeys).sort()).toEqual(
      [
        ...keys(base),
        'keychain-access-groups',
        'com.apple.application-identifier',
        'com.apple.developer.team-identifier'
      ].sort()
    )
    expect(passkeys).toContain(`<string>${team}.${appId}</string>`)
    expect(webauthnKeychainGroup(passkeys)).toBe(`${team}.${appId}.webauthn`)
  })
})
