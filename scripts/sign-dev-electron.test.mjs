/**
 * Tests for scripts/sign-dev-electron.js — the pure half of the dev passkeys signing
 * (SLAYZONE_DEV_PROVISIONING_PROFILE_PATH): which identity signs, which bundle id the
 * dev Electron takes, and refusing a profile that can't sign it. The codesign calls
 * themselves were verified by hand on a real bundle (no SIGKILL, Touch ID available).
 *
 * Run with: vitest, packages/shared/test-utils/vitest.harness.config.ts (see run-all.sh).
 */
import { createHash } from 'node:crypto'
import { expect, test } from 'vitest'
import signing from './sign-dev-electron.js'

const { parseIdentities, planPasskeySigning } = signing

const CERT = Buffer.from('fake-der-certificate')
const CERT_SHA1 = createHash('sha1').update(CERT).digest('hex').toUpperCase()

const FIND_IDENTITY = `
  1) ${CERT_SHA1} "Developer ID Application: Kahan Tech AB (DRAYKWYC94)"
  2) 0123456789ABCDEF0123456789ABCDEF01234567 "Apple Development: Someone (XD7XVX995M)"
     2 valid identities found
`

const profile = {
  Entitlements: {
    'com.apple.application-identifier': 'DRAYKWYC94.zone.slay.app',
    'keychain-access-groups': ['DRAYKWYC94.*']
  },
  DeveloperCertificates: [CERT.toString('base64')]
}
const entitlements = { 'com.apple.application-identifier': 'DRAYKWYC94.zone.slay.app' }

test('parseIdentities reads security find-identity output', () => {
  expect(parseIdentities(FIND_IDENTITY)).toEqual([
    { sha1: CERT_SHA1, name: 'Developer ID Application: Kahan Tech AB (DRAYKWYC94)' },
    {
      sha1: '0123456789ABCDEF0123456789ABCDEF01234567',
      name: 'Apple Development: Someone (XD7XVX995M)'
    }
  ])
})

test('signs with the identity the profile names, as the profile app id', () => {
  expect(
    planPasskeySigning({ profile, entitlements, identities: parseIdentities(FIND_IDENTITY) })
  ).toEqual({ bundleId: 'zone.slay.app', identity: CERT_SHA1 })
})

test('refuses a profile for another app id than the passkeys entitlements', () => {
  expect(() =>
    planPasskeySigning({
      profile: {
        ...profile,
        Entitlements: { 'com.apple.application-identifier': 'DRAYKWYC94.other.app' }
      },
      entitlements,
      identities: parseIdentities(FIND_IDENTITY)
    })
  ).toThrow(/DRAYKWYC94\.other\.app.*DRAYKWYC94\.zone\.slay\.app/)
})

test('refuses when no keychain identity matches the profile certificates', () => {
  expect(() =>
    planPasskeySigning({
      profile,
      entitlements,
      identities: [{ sha1: 'FFFF', name: 'Apple Development: Someone' }]
    })
  ).toThrow(/no signing identity/i)
})
