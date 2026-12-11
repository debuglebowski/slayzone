/**
 * Which update each Mac client gets across the bundle-id move, through electron-updater's
 * real GitHubProvider code with a fake GitHub (releases feed, latest tag, assets).
 *
 * Releases (newest first): a beta after N+1, N+1 (new id), N (the mover release, old
 * id), 0.46. From N on every release carries zone-latest-mac.yml (its own build); from
 * N+1 on latest-mac.yml is the bridge to N for old clients.
 */
import { createRequire } from 'node:module'
import githubProviderModule from 'electron-updater/out/providers/GitHubProvider.js'
import { describe, expect, test } from 'vitest'
import { parseAppUpdateYml, ZoneGitHubProvider } from './zone-github-provider'

const { GitHubProvider } = githubProviderModule
const require = createRequire(import.meta.url)
const { HttpError } = createRequire(require.resolve('electron-updater'))('builder-util-runtime')

const yml = (v: string, zip: string): string =>
  `version: ${v}\nfiles:\n  - url: ${zip}\n    sha512: x\n    size: 1\npath: ${zip}\nsha512: x\nreleaseDate: '2026-12-11T00:00:00.000Z'\n`

type Release = { tag: string; pre: boolean; files: Record<string, string> }
const N = yml('0.47.0', 'SlayZone-arm64.zip')
const BRIDGE = yml('0.47.0', 'SlayZone-bridge-arm64.zip')
const ONLY_N: Release[] = [
  { tag: 'v0.47.0', pre: false, files: { 'latest-mac.yml': N, 'zone-latest-mac.yml': N } },
  { tag: 'v0.46.0', pre: false, files: { 'latest-mac.yml': yml('0.46.0', 'SlayZone-arm64.zip') } }
]
const AFTER_N1: Release[] = [
  {
    tag: 'v0.48.1-beta.1',
    pre: true,
    files: {
      'latest-mac.yml': BRIDGE,
      'zone-latest-mac.yml': yml('0.48.1-beta.1', 'SlayZone-arm64.zip')
    }
  },
  {
    tag: 'v0.48.0',
    pre: false,
    files: { 'latest-mac.yml': BRIDGE, 'zone-latest-mac.yml': yml('0.48.0', 'SlayZone-arm64.zip') }
  },
  ...ONLY_N
]

async function resolve(releases: Release[], version: string, zone: boolean) {
  const read: string[] = []
  const executor = {
    request: async (opts: { path: string }) => {
      const p = opts.path
      if (p === '/o/r/releases.atom') {
        return `<?xml version="1.0"?><feed xmlns="http://www.w3.org/2005/Atom">${releases
          .map(
            (r) =>
              `<entry><title>${r.tag}</title><link rel="alternate" type="text/html" href="https://github.com/o/r/releases/tag/${r.tag}"/><content>n</content></entry>`
          )
          .join('')}</feed>`
      }
      if (p === '/o/r/releases/latest') {
        return JSON.stringify({ tag_name: releases.find((r) => !r.pre)?.tag })
      }
      const m = /^\/o\/r\/releases\/download\/([^/]+)\/(.+)$/.exec(p)
      if (m) read.push(`${m[1]}/${m[2]}`)
      const body = m && releases.find((r) => r.tag === m[1])?.files[m[2]]
      if (body) return body
      throw new HttpError(404, 'Not Found')
    }
  }
  const updater = {
    allowPrerelease: version.includes('-'),
    channel: null,
    currentVersion: version,
    fullChangelog: false
  }
  const runtime = { executor, isUseMultipleRangeRequest: false, platform: 'darwin' }
  const options = { provider: 'github' as const, owner: 'o', repo: 'r' }
  // Test doubles for the parts of AppUpdater / ProviderRuntimeOptions the provider reads.
  type Args = ConstructorParameters<typeof GitHubProvider>
  const u = updater as unknown as Args[1]
  const rt = runtime as unknown as Args[2]
  const provider = zone
    ? new ZoneGitHubProvider(options, u, rt)
    : new GitHubProvider(options, u, rt)
  const info = await provider.getLatestVersion()
  return { version: info.version, zip: info.path, read }
}

describe('Mac update routing across the bundle-id move', () => {
  test('old 0.46 before N+1: gets N', async () => {
    expect(await resolve(ONLY_N, '0.46.0', false)).toEqual({
      version: '0.47.0',
      zip: 'SlayZone-arm64.zip',
      read: ['v0.47.0/latest-mac.yml']
    })
  })

  test('N before N+1: reads its own zone file, finds itself (no update)', async () => {
    expect((await resolve(ONLY_N, '0.47.0', true)).version).toBe('0.47.0')
  })

  test('old 0.46 that skipped N: bridged to N', async () => {
    expect(await resolve(AFTER_N1, '0.46.0', false)).toEqual({
      version: '0.47.0',
      zip: 'SlayZone-bridge-arm64.zip',
      read: ['v0.48.0/latest-mac.yml']
    })
  })

  test('old beta that skipped N: bridged to N', async () => {
    const r = await resolve(AFTER_N1, '0.47.0-beta.2', false)
    expect(r.version).toBe('0.47.0')
    expect(r.read).toEqual(['v0.48.1-beta.1/beta-mac.yml', 'v0.48.1-beta.1/latest-mac.yml'])
  })

  test('N after N+1: gets N+1 (which the mover installs)', async () => {
    expect(await resolve(AFTER_N1, '0.47.0', true)).toEqual({
      version: '0.48.0',
      zip: 'SlayZone-arm64.zip',
      read: ['v0.48.0/zone-latest-mac.yml']
    })
  })

  test('new stable: next new build', async () => {
    expect((await resolve(AFTER_N1, '0.48.0', true)).read).toEqual(['v0.48.0/zone-latest-mac.yml'])
  })

  test('new beta: next new beta, never the bridge', async () => {
    const r = await resolve(AFTER_N1, '0.48.1-beta.0', true)
    expect(r.version).toBe('0.48.1-beta.1')
    expect(r.read).toEqual([
      'v0.48.1-beta.1/zone-beta-mac.yml',
      'v0.48.1-beta.1/zone-latest-mac.yml'
    ])
  })

  test('why the prefix: a stock provider sends a new beta to the bridge', async () => {
    expect((await resolve(AFTER_N1, '0.48.1-beta.0', false)).version).toBe('0.47.0')
  })
})

test('parseAppUpdateYml reads the shipped app-update.yml (v0.46.0, verbatim)', () => {
  expect(
    parseAppUpdateYml(
      "owner: debuglebowski\nrepo: slayzone\nprovider: github\nupdaterCacheDirName: '@slayzoneapp-updater'\n"
    )
  ).toEqual({
    owner: 'debuglebowski',
    repo: 'slayzone',
    provider: 'github',
    updaterCacheDirName: '@slayzoneapp-updater'
  })
})
