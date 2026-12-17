import http from 'node:http'
import type { AddressInfo } from 'node:net'
import { describe, expect, it } from 'vitest'
import { discoverHubRelease } from './upgrade-runtime'
import { loadComputerConfig, renamedConfigNotices } from './config'

describe('upgrade recovery discovery', () => {
  it('discovers exact release without opening a computer connection or sending credentials', async () => {
    const server = http.createServer((req, res) => {
      expect(req.url).toBe('/health')
      expect(req.headers.authorization).toBeUndefined()
      res.end(JSON.stringify({ ok: true, version: '0.37.0-beta.2' }))
    })
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    try {
      const { port } = server.address() as AddressInfo
      await expect(discoverHubRelease([`ws://127.0.0.1:${port}/computers`])).resolves.toBe(
        '0.37.0-beta.2'
      )
    } finally {
      server.close()
    }
  })

  it('refuses a registry selector or command disguised as a release', async () => {
    const server = http.createServer((_req, res) =>
      res.end(JSON.stringify({ ok: true, version: 'latest --ignore-scripts' }))
    )
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    try {
      const { port } = server.address() as AddressInfo
      await expect(discoverHubRelease([`ws://127.0.0.1:${port}/computers`])).rejects.toThrow(
        'release'
      )
    } finally {
      server.close()
    }
  })

  it('defaults standalone on, desktop off; respects config and env overrides', () => {
    const env = { SLAYZONE_HUB_ADDRESS: 'localhost:9999' }
    expect(loadComputerConfig(env).followHubVersion).toBe(true)
    expect(loadComputerConfig({ ...env, SLAYZONE_SUPERVISED: '1' }).followHubVersion).toBe(false)
    expect(loadComputerConfig(env, { followHubVersion: false }).followHubVersion).toBe(false)
    expect(
      loadComputerConfig(
        { ...env, SLAYZONE_COMPUTER_FOLLOW_HUB_VERSION: '1' },
        { followHubVersion: false }
      ).followHubVersion
    ).toBe(true)
    expect(() =>
      loadComputerConfig({ ...env, SLAYZONE_COMPUTER_FOLLOW_HUB_VERSION: 'yes' })
    ).toThrow()
  })

  // Renamed from autoUpgrade / SLAYZONE_COMPUTER_AUTO_UPGRADE. Existing files and
  // service units keep working; the new name wins when both are set.
  it('still reads the pre-rename autoUpgrade key and env var', () => {
    const env = { SLAYZONE_HUB_ADDRESS: 'localhost:9999' }
    expect(loadComputerConfig(env, { autoUpgrade: false }).followHubVersion).toBe(false)
    expect(
      loadComputerConfig(env, { autoUpgrade: false, followHubVersion: true }).followHubVersion
    ).toBe(true)
    expect(
      loadComputerConfig({ ...env, SLAYZONE_COMPUTER_AUTO_UPGRADE: '0' }).followHubVersion
    ).toBe(false)
    expect(
      loadComputerConfig({
        ...env,
        SLAYZONE_COMPUTER_AUTO_UPGRADE: '0',
        SLAYZONE_COMPUTER_FOLLOW_HUB_VERSION: '1'
      }).followHubVersion
    ).toBe(true)
    expect(() => loadComputerConfig({ ...env, SLAYZONE_COMPUTER_AUTO_UPGRADE: 'yes' })).toThrow()
  })

  it('says once at boot that the old name was renamed', () => {
    expect(renamedConfigNotices({ SLAYZONE_COMPUTER_AUTO_UPGRADE: '0' }, {})).toEqual([
      "'SLAYZONE_COMPUTER_AUTO_UPGRADE' was renamed to 'SLAYZONE_COMPUTER_FOLLOW_HUB_VERSION'; the old name still works"
    ])
    expect(renamedConfigNotices({}, { autoUpgrade: false })).toEqual([
      "'autoUpgrade' in computer.config.json was renamed to 'followHubVersion'; the old key still works"
    ])
    expect(renamedConfigNotices({}, { followHubVersion: false })).toEqual([])
  })
})

it('keeps slow status reports ordered and coalesces newer progress', async () => {
  const { createStatusReporter } = await import('./upgrade-runtime')
  let release!: () => void
  const gate = new Promise<void>((resolve) => {
    release = resolve
  })
  const delivered: string[] = []
  const report = createStatusReporter(
    async (status) => {
      if (status.phase === 'checking') await gate
      delivered.push(String(status.phase))
    },
    () => {}
  )
  report({ phase: 'checking' })
  report({ phase: 'installing' })
  report({ phase: 'failed' })
  expect(delivered).toEqual([])
  release()
  const { vi } = await import('vitest')
  await vi.waitFor(() => expect(delivered).toEqual(['checking', 'failed']))
})

// The upgrade loop restates its status every 30 s; the hub hears only a change, a
// report the hub never got, and a slow freshness report.
it('reports only a changed status, a failed one again, and a stale one after the freshness window', async () => {
  const { createStatusReporter } = await import('./upgrade-runtime')
  const { vi } = await import('vitest')
  let t = 0
  let fail = false
  const sent: string[] = []
  const report = createStatusReporter(
    async (status) => {
      if (fail) throw new Error('hub down')
      sent.push(`${status.phase}@${status.updatedAt}`)
    },
    () => {},
    { freshnessMs: 1_000, now: () => t }
  )
  const flush = () => new Promise((r) => setTimeout(r, 0))
  report({ phase: 'connected', currentVersion: '1.0.0', updatedAt: 'a' })
  await vi.waitFor(() => expect(sent).toEqual(['connected@a']))
  // Same status, new timestamp: nothing to say.
  t = 500
  report({ phase: 'connected', currentVersion: '1.0.0', updatedAt: 'b' })
  await flush()
  expect(sent).toEqual(['connected@a'])
  // A change goes out at once.
  report({ phase: 'installing', currentVersion: '1.0.0', target: '2.0.0', updatedAt: 'c' })
  await vi.waitFor(() => expect(sent).toEqual(['connected@a', 'installing@c']))
  // A report that failed is sent again by the next tick, though unchanged.
  fail = true
  report({ phase: 'connected', currentVersion: '2.0.0', updatedAt: 'd' })
  await flush()
  fail = false
  report({ phase: 'connected', currentVersion: '2.0.0', updatedAt: 'e' })
  await vi.waitFor(() => expect(sent).toEqual(['connected@a', 'installing@c', 'connected@e']))
  // Unchanged past the freshness window: one refresh.
  t = 2_000
  report({ phase: 'connected', currentVersion: '2.0.0', updatedAt: 'f' })
  await vi.waitFor(() => expect(sent.at(-1)).toBe('connected@f'))
  report({ phase: 'connected', currentVersion: '2.0.0', updatedAt: 'g' })
  await flush()
  expect(sent).toHaveLength(4)
})
