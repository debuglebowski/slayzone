/**
 * `hubAllows` — may THIS connection call a procedure on a hub? (#164)
 *
 * A web session (scopes `read`, `tasks`, `agent`) mounts the whole renderer, which
 * pushed `pty.warmSetProjectTabCounts` on every tab change and was refused each time,
 * one `authz.denied` line per push. The hub reports the caller's scopes in
 * `hub.describe`; the client asks once and skips what the scope gate would refuse.
 */
import { describe, expect, it, vi } from 'vitest'
import {
  hubAllows,
  hubPermitsPush,
  hubPermitsTelemetry,
  hubReadsCompactBytes,
  knownToHaveFeature,
  rememberDescribe
} from './hubCapabilities'
import type { RuntimeClient } from './runtime'

function fakeClient(
  describe: () => Promise<{
    scopes?: string[] | null
    switches?: { enableTelemetry?: boolean; enablePush?: boolean }
    wire?: { compactBytes?: boolean }
  }>
) {
  const query = vi.fn(describe)
  return { client: { hub: { describe: { query } } } as unknown as RuntimeClient, query }
}

describe('hubAllows', () => {
  it('a web session may not push warm-pool counts, but may read settings', async () => {
    const { client } = fakeClient(async () => ({ scopes: ['read', 'tasks', 'agent'] }))
    expect(await hubAllows(client, 'pty.warmSetProjectTabCounts')).toBe(false)
    expect(await hubAllows(client, 'settings.get')).toBe(true)
  })

  it('a full principal may call anything', async () => {
    const { client } = fakeClient(async () => ({ scopes: ['full'] }))
    expect(await hubAllows(client, 'pty.warmSetProjectTabCounts')).toBe(true)
  })

  it('no principal (a hub without login) is unrestricted', async () => {
    const { client } = fakeClient(async () => ({ scopes: null }))
    expect(await hubAllows(client, 'pty.warmSetProjectTabCounts')).toBe(true)
  })

  it('a hub older than the field is unrestricted, as before', async () => {
    const { client } = fakeClient(async () => ({}))
    expect(await hubAllows(client, 'pty.warmSetProjectTabCounts')).toBe(true)
  })

  it('a client that cannot ask at all (no hub router) is unrestricted, never throws', async () => {
    const client = {} as unknown as RuntimeClient
    expect(await hubAllows(client, 'pty.warmSetProjectTabCounts')).toBe(true)
  })

  it('asks the hub once per client', async () => {
    const { client, query } = fakeClient(async () => ({ scopes: ['read'] }))
    await hubAllows(client, 'pty.warmSetProjectTabCounts')
    await hubAllows(client, 'settings.get')
    expect(query).toHaveBeenCalledTimes(1)
  })

  it('a failed describe is not remembered: allowed now, asked again next time', async () => {
    let calls = 0
    const { client, query } = fakeClient(async () => {
      calls += 1
      if (calls === 1) throw new Error('hub down')
      return { scopes: ['read'] }
    })
    expect(await hubAllows(client, 'pty.warmSetProjectTabCounts')).toBe(true)
    expect(await hubAllows(client, 'pty.warmSetProjectTabCounts')).toBe(false)
    expect(query).toHaveBeenCalledTimes(2)
  })
})

/**
 * `hubPermitsTelemetry` — `SLAYZONE_HUB_ENABLE_TELEMETRY` as the hub reports it in
 * `hub.describe`. Fails closed: no answer, no telemetry.
 */
describe('hubPermitsTelemetry', () => {
  it('a hub with telemetry off forbids it', async () => {
    const { client } = fakeClient(async () => ({ switches: { enableTelemetry: false } }))
    expect(await hubPermitsTelemetry(client)).toBe(false)
  })

  it('a hub with telemetry on permits it', async () => {
    const { client } = fakeClient(async () => ({ switches: { enableTelemetry: true } }))
    expect(await hubPermitsTelemetry(client)).toBe(true)
  })

  it('a hub older than the switch permits it (it cannot turn it off)', async () => {
    const { client } = fakeClient(async () => ({ scopes: null }))
    expect(await hubPermitsTelemetry(client)).toBe(true)
  })

  it('a hub that cannot be asked forbids it, and is asked again next time', async () => {
    let calls = 0
    const { client, query } = fakeClient(async () => {
      calls += 1
      if (calls === 1) throw new Error('hub down')
      return { switches: { enableTelemetry: true } }
    })
    expect(await hubPermitsTelemetry(client)).toBe(false)
    expect(await hubPermitsTelemetry(client)).toBe(true)
    expect(query).toHaveBeenCalledTimes(2)
  })

  it('shares the one describe answer with hubAllows', async () => {
    const { client, query } = fakeClient(async () => ({
      scopes: ['read'],
      switches: { enableTelemetry: false }
    }))
    expect(await hubAllows(client, 'settings.get')).toBe(true)
    expect(await hubPermitsTelemetry(client)).toBe(false)
    expect(query).toHaveBeenCalledTimes(1)
  })
})

/**
 * `hubPermitsPush` — `SLAYZONE_HUB_ENABLE_PUSH` as the hub reports it in `hub.describe`,
 * so the phone does not ask a hub that will refuse. Fails open: `push.register` itself
 * then answers.
 */
describe('hubPermitsPush', () => {
  it('a hub with push off forbids it; on, or older than the switch, permits it', async () => {
    expect(
      await hubPermitsPush(fakeClient(async () => ({ switches: { enablePush: false } })).client)
    ).toBe(false)
    expect(
      await hubPermitsPush(fakeClient(async () => ({ switches: { enablePush: true } })).client)
    ).toBe(true)
    expect(await hubPermitsPush(fakeClient(async () => ({ scopes: null })).client)).toBe(true)
  })

  it('a hub that cannot be asked permits it (registering decides), and is asked again', async () => {
    let calls = 0
    const { client, query } = fakeClient(async () => {
      calls += 1
      if (calls === 1) throw new Error('hub down')
      return { switches: { enablePush: false } }
    })
    expect(await hubPermitsPush(client)).toBe(true)
    expect(await hubPermitsPush(client)).toBe(false)
    expect(query).toHaveBeenCalledTimes(2)
  })

  it('reads the fresher answer a reopened socket brought', async () => {
    const { client, query } = fakeClient(async () => ({ switches: { enablePush: false } }))
    expect(await hubPermitsPush(client)).toBe(false)
    rememberDescribe(client, { switches: { enablePush: true } })
    expect(await hubPermitsPush(client)).toBe(true)
    expect(query).toHaveBeenCalledTimes(1)
  })
})

/** `hubReadsCompactBytes` — may an input's bytes go as base64 (`compactBytesLink`)? Fails to plain superjson. */
describe('hubReadsCompactBytes', () => {
  it('a hub that says so reads them', async () => {
    const { client } = fakeClient(async () => ({ wire: { compactBytes: true } }))
    expect(await hubReadsCompactBytes(client)).toBe(true)
  })

  it('a hub older than the field does not', async () => {
    const { client } = fakeClient(async () => ({ scopes: null }))
    expect(await hubReadsCompactBytes(client)).toBe(false)
  })

  it('a hub that cannot be asked gets plain superjson, and is asked again next time', async () => {
    let calls = 0
    const { client, query } = fakeClient(async () => {
      calls += 1
      if (calls === 1) throw new Error('hub down')
      return { wire: { compactBytes: true } }
    })
    expect(await hubReadsCompactBytes(client)).toBe(false)
    expect(await hubReadsCompactBytes(client)).toBe(true)
    expect(query).toHaveBeenCalledTimes(2)
  })
})

describe('knownToHaveFeature', () => {
  it('true only once the last answer names the feature; false before any answer and on an older hub', () => {
    const client = {}
    expect(knownToHaveFeature(client, 'pty-write-order')).toBe(false)
    rememberDescribe(client, { features: ['compact-bytes'] })
    expect(knownToHaveFeature(client, 'pty-write-order')).toBe(false)
    rememberDescribe(client, { features: ['compact-bytes', 'pty-write-order'] })
    expect(knownToHaveFeature(client, 'pty-write-order')).toBe(true)
    rememberDescribe(client, {})
    expect(knownToHaveFeature(client, 'pty-write-order')).toBe(false)
  })
})
