/**
 * Passkeys (WebAuthn) in the browser panel.
 *
 * Electron services NO platform-authenticator request until `app.configureWebAuthn` is
 * called: `isUserVerifyingPlatformAuthenticatorAvailable()` is false and
 * `navigator.credentials.create()/get()` hang until the page's timeout. Of its two
 * authenticators only Touch ID serves arbitrary sites — `platformPasskeys` (iCloud
 * Keychain, 1Password via ASAuthorizationController) works only for relying parties
 * whose apple-app-site-association lists THIS app, i.e. never for github.com & co.
 *
 * Touch ID stores credentials in the macOS keychain under a keychain access group the
 * app must be SIGNED with (`keychain-access-groups`). That entitlement is
 * provisioning-profile backed: claimed without an embedded profile, macOS kills the app
 * at launch. So the build decides (build/entitlements.mac.passkeys.plist + an embedded
 * profile, release workflow; scripts/sign-dev-electron.js for `pnpm dev`) and the app
 * follows its own signature: the group is read back from the running binary, so the two
 * can never disagree.
 *
 * Electron also cancels every discoverable-credential sign-in (`get()` without
 * allowCredentials — the passkey case) unless a session answers
 * `select-webauthn-account`, even when one credential matches. `chooseWebAuthnAccount`
 * is that answer.
 */
import { execFile } from 'node:child_process'
import type { ConfigureWebAuthnOptions, Session, WebAuthnAccount } from 'electron'

/** Rendered by macOS as `"SlayZone" is trying to use a passkey for github.com`. */
export const TOUCH_ID_PROMPT_REASON = 'use a passkey for $1'

const KEYCHAIN_GROUPS = /<key>keychain-access-groups<\/key>\s*<array>([\s\S]*?)<\/array>/

/** The `.webauthn` keychain access group in a signature's entitlements plist (XML), if any. */
export function webauthnKeychainGroup(entitlementsXml: string): string | null {
  const array = KEYCHAIN_GROUPS.exec(entitlementsXml)?.[1]
  if (!array) return null
  for (const m of array.matchAll(/<string>([^<]+)<\/string>/g)) {
    const group = m[1].trim()
    if (group.endsWith('.webauthn')) return group
  }
  return null
}

export interface TouchIdPasskeysHost {
  platform: NodeJS.Platform
  /** The running app's executable; its code signature holds the entitlements. */
  execPath: string
  /** The signature's entitlements as an XML plist (`codesign -d --entitlements - --xml`). */
  readEntitlements: (execPath: string) => Promise<string>
  configureWebAuthn: (options: ConfigureWebAuthnOptions) => void
  log: (message: string) => void
}

export type TouchIdPasskeysResult = 'enabled' | 'not-mac' | 'no-entitlement'

/** Turns on the Touch ID passkey authenticator when this build is signed for it. */
export async function enableTouchIdPasskeys(
  host: TouchIdPasskeysHost
): Promise<TouchIdPasskeysResult> {
  if (host.platform !== 'darwin') return 'not-mac'
  // Packaged or dev alike: the dev Electron is ad-hoc signed (no group) unless `pnpm dev`
  // ran with SLAYZONE_DEV_PROVISIONING_PROFILE_PATH (scripts/sign-dev-electron.js).
  const xml = await host.readEntitlements(host.execPath).catch((err: unknown) => {
    host.log(`[passkeys] cannot read own entitlements: ${String(err)}`)
    return ''
  })
  const keychainAccessGroup = webauthnKeychainGroup(xml)
  if (!keychainAccessGroup) {
    host.log('[passkeys] build has no .webauthn keychain group; passkeys unavailable')
    return 'no-entitlement'
  }
  host.configureWebAuthn({ touchID: { keychainAccessGroup, promptReason: TOUCH_ID_PROMPT_REASON } })
  host.log(`[passkeys] Touch ID authenticator on (${keychainAccessGroup})`)
  return 'enabled'
}

export function webAuthnAccountLabel(account: WebAuthnAccount, index: number): string {
  const { name, displayName } = account
  if (displayName && name && displayName !== name) return `${displayName} (${name})`
  return displayName || name || `Passkey ${index + 1}`
}

/**
 * The credential to sign in with, or null to cancel (the page gets NotAllowedError).
 * `ask` shows the choice and resolves the picked label's index, or null on cancel.
 */
export async function chooseWebAuthnAccount(
  relyingPartyId: string,
  accounts: readonly WebAuthnAccount[],
  ask: (relyingPartyId: string, labels: string[]) => Promise<number | null>
): Promise<string | null> {
  if (accounts.length === 0) return null
  // Touch ID itself is the user's consent; a one-row picker would only add a click.
  if (accounts.length === 1) return accounts[0].credentialId
  const picked = await ask(relyingPartyId, accounts.map(webAuthnAccountLabel)).catch(() => null)
  if (picked === null || !Number.isInteger(picked)) return null
  return accounts[picked]?.credentialId ?? null
}

/** `codesign -d --entitlements - --xml <exe>`: the running build's signed entitlements. */
export function readSignedEntitlements(execPath: string): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(
      '/usr/bin/codesign',
      ['-d', '--entitlements', '-', '--xml', execPath],
      { timeout: 10_000, maxBuffer: 1024 * 1024 },
      (err, stdout) => (err ? reject(err) : resolve(stdout))
    )
  })
}

/** Answers Electron's account choice for discoverable passkey sign-in in `sess`. */
export function installWebAuthnAccountPicker(
  sess: Session,
  ask: (relyingPartyId: string, labels: string[]) => Promise<number | null>
): void {
  sess.on('select-webauthn-account', (_event, details, callback) => {
    void chooseWebAuthnAccount(details.relyingPartyId, details.accounts, ask).then((id) =>
      // No argument cancels: the page gets NotAllowedError.
      id === null ? callback() : callback(id)
    )
  })
}
