/**
 * The hub's direct-link issuer (docs/direct-link.md): gate once, register only the
 * token's hash on the computer, answer the client, audit without the token.
 */
import { createHash } from 'node:crypto'
import { afterEach, describe, expect, it } from 'vitest'
import {
  currentSecurityContext,
  runWithSecurityContext,
  setSecurityLogSink
} from '@slayzone/platform/security-log'
import {
  DIRECT_GRANT_TTL_MS,
  DIRECT_LINK_PROTOCOL,
  type DirectGrantParams,
  type DirectRevokeParams,
  HubToComputerMethods
} from '@slayzone/computer-transport/shared'
import { createDirectGrantStore } from '../../computer/src/direct/grants'
import { createComputerRequestAuthorizer } from './computer-request-authorizer'
import { createDirectLinkIssuer, type DirectLinkIssuerDeps } from './direct-link'

let lines: Record<string, unknown>[] = []
afterEach(() => {
  setSecurityLogSink()
  lines = []
})

interface Computer {
  computerId: string
  directAddress: string | null
  peerLoopback: boolean
  directRtc?: boolean
}

function setup(over: Partial<DirectLinkIssuerDeps> = {}, computers?: Computer[]) {
  setSecurityLogSink((line) => lines.push(JSON.parse(line)))
  const requests: Array<{ computerId: string; method: string; params: Record<string, unknown> }> =
    []
  const gated: Array<{ computerId: string; work: unknown }> = []
  const list = computers ?? [
    { computerId: 'c-local', directAddress: '127.0.0.1:5001', peerLoopback: true },
    { computerId: 'c-remote', directAddress: 'box.example:7443', peerLoopback: false },
    { computerId: 'c-none', directAddress: null, peerLoopback: false }
  ]
  const deps: DirectLinkIssuerDeps = {
    gateway: {
      listUsableComputers: () => list,
      request: async (computerId, method, params) => {
        requests.push({ computerId, method, params: params as Record<string, unknown> })
        return method === HubToComputerMethods.directGrant ? { ok: true } : { revoked: 0 }
      }
    },
    resolvePty: async (sessionId) =>
      sessionId === 'gone'
        ? null
        : sessionId === 'hub-owned'
          ? { computerId: 'c-local', direct: false, taskId: 'task-1' }
          : {
              computerId: sessionId.startsWith('r') ? 'c-remote' : 'c-local',
              direct: true,
              taskId: sessionId.startsWith('other') ? 'task-2' : 'task-1'
            },
    resolveChat: async (tabId) =>
      tabId === 'gone' ? null : { computerId: 'c-local', epoch: 4, taskId: 'task-1' },
    gate: async (computerId, work) => {
      gated.push({ computerId, work })
    },
    ...over
  }
  return { issuer: createDirectLinkIssuer(deps), requests, gated }
}

const local = { userId: 'u1', ip: '127.0.0.1' }
const remoteClient = { userId: 'u1', ip: '198.51.100.7' }

describe('direct-link issuer', () => {
  it('registers the hash on the computer first, then hands the client the raw token', async () => {
    const { issuer, requests, gated } = setup()
    const out = await issuer.issue({ kind: 'pty', sessionId: 't:t', taskId: 'task-1' }, local)
    expect(out).toMatchObject({
      available: true,
      computerId: 'c-local',
      address: '127.0.0.1:5001',
      expiresInMs: DIRECT_GRANT_TTL_MS,
      protocol: DIRECT_LINK_PROTOCOL
    })
    if (!out.available) throw new Error('unreachable')
    expect(out.token).toMatch(/^[A-Za-z0-9_-]{43}$/)
    expect(requests).toEqual([
      {
        computerId: 'c-local',
        method: HubToComputerMethods.directGrant,
        params: {
          grantId: out.grantId,
          tokenHash: createHash('sha256').update(out.token).digest('hex'),
          userId: 'u1',
          resource: { kind: 'pty', sessionId: 't:t' },
          ttlMs: DIRECT_GRANT_TTL_MS
        }
      }
    ])
    expect(JSON.stringify(requests)).not.toContain(out.token)
    expect(gated).toEqual([{ computerId: 'c-local', work: { kind: 'session', id: 't:t' } }])
  })

  it('pins a chat grant to the epoch the hub holds, gated as the tab’s task', async () => {
    const { issuer, requests, gated } = setup()
    const out = await issuer.issue({ kind: 'chat', tabId: 'tab-1', taskId: 'task-1' }, local)
    expect(out.available).toBe(true)
    expect(requests[0]?.params.resource).toEqual({ kind: 'chat', tabId: 'tab-1', epoch: 4 })
    expect(gated[0]).toEqual({ computerId: 'c-local', work: { kind: 'task', id: 'task-1' } })
  })

  it('grants one task’s data on the computer holding it, gated as that task; revocable by target', async () => {
    const resolved: string[] = []
    const { issuer, requests, gated } = setup({
      resolveTask: async (taskId) => {
        resolved.push(taskId)
        return taskId === 'task-gone' ? null : { computerId: 'c-local' }
      }
    })
    const out = await issuer.issue({ kind: 'task', taskId: 'task-1' }, local)
    expect(out.available).toBe(true)
    expect(resolved).toEqual(['task-1'])
    expect(requests[0]?.params.resource).toEqual({ kind: 'task', taskId: 'task-1' })
    expect(gated[0]).toEqual({ computerId: 'c-local', work: { kind: 'task', id: 'task-1' } })
    expect(await issuer.issue({ kind: 'task', taskId: 'task-gone' }, local)).toEqual({
      available: false,
      reason: 'no-computer'
    })
    await issuer.revoke({ by: 'target', target: { kind: 'task', taskId: 'task-1' } }, 'test')
    expect(issuer.heldGrantIds('c-local')).toEqual([])
    // A hub that resolves no task data issues no task grant.
    expect(await setup().issuer.issue({ kind: 'task', taskId: 'task-1' }, local)).toEqual({
      available: false,
      reason: 'no-computer'
    })
  })

  it('audits each issue with grant id, computer and resource — never the token', async () => {
    const { issuer } = setup()
    const out = await issuer.issue({ kind: 'pty', sessionId: 't:t', taskId: 'task-1' }, local)
    if (!out.available) throw new Error('unreachable')
    const line = lines.find((l) => l.event === 'computer.direct_grant')
    expect(line).toMatchObject({
      outcome: 'success',
      targetKind: 'computer',
      targetId: 'c-local',
      detail: { grantId: out.grantId, resource: 'pty', ttlMs: DIRECT_GRANT_TTL_MS }
    })
    expect(JSON.stringify(lines)).not.toContain(out.token)
  })

  it('offers a loopback listener only when the client and the computer are both on the hub’s machine', async () => {
    const { issuer, requests } = setup()
    expect(
      await issuer.issue({ kind: 'pty', sessionId: 't:t', taskId: 'task-1' }, remoteClient)
    ).toEqual({
      available: false,
      reason: 'unreachable'
    })
    const { issuer: other } = setup({}, [
      { computerId: 'c-local', directAddress: '127.0.0.1:5001', peerLoopback: false }
    ])
    expect(await other.issue({ kind: 'pty', sessionId: 't:t', taskId: 'task-1' }, local)).toEqual({
      available: false,
      reason: 'unreachable'
    })
    expect(requests).toEqual([])
  })

  it('offers a public address to any client', async () => {
    const { issuer } = setup()
    expect(
      await issuer.issue({ kind: 'pty', sessionId: 'r1', taskId: 'task-1' }, remoteClient)
    ).toMatchObject({
      available: true,
      address: 'box.example:7443'
    })
  })

  it('answers unavailable, never an error, when there is nothing direct to offer', async () => {
    const { issuer } = setup()
    expect(await issuer.issue({ kind: 'pty', sessionId: 'gone', taskId: 'task-1' }, local)).toEqual(
      {
        available: false,
        reason: 'no-computer'
      }
    )
    expect(await issuer.issue({ kind: 'chat', tabId: 'gone', taskId: 'task-1' }, local)).toEqual({
      available: false,
      reason: 'no-computer'
    })
    expect(
      await issuer.issue({ kind: 'pty', sessionId: 'hub-owned', taskId: 'task-1' }, local)
    ).toEqual({
      available: false,
      reason: 'not-direct'
    })
    const { issuer: none } = setup({}, [
      { computerId: 'c-local', directAddress: null, peerLoopback: true }
    ])
    expect(await none.issue({ kind: 'pty', sessionId: 't:t', taskId: 'task-1' }, local)).toEqual({
      available: false,
      reason: 'no-address'
    })
    const { issuer: offline } = setup({}, [])
    expect(await offline.issue({ kind: 'pty', sessionId: 't:t', taskId: 'task-1' }, local)).toEqual(
      {
        available: false,
        reason: 'no-computer'
      }
    )
  })

  // The target is a computer target (owner-checked by its task, G2): a session or
  // tab outside the task it names, or on another computer than it names, is refused.
  it('refuses a session or tab outside the task or computer the target names', async () => {
    const { issuer, requests } = setup()
    expect(await issuer.issue({ kind: 'pty', sessionId: 't:t', taskId: 'task-2' }, local)).toEqual({
      available: false,
      reason: 'wrong-target'
    })
    expect(await issuer.issue({ kind: 'chat', tabId: 'tab-1', taskId: 'task-2' }, local)).toEqual({
      available: false,
      reason: 'wrong-target'
    })
    expect(
      await issuer.issue(
        { kind: 'pty', sessionId: 't:t', taskId: 'task-1', computerId: 'c-remote' },
        local
      )
    ).toEqual({ available: false, reason: 'wrong-target' })
    expect(requests).toEqual([])
    expect(
      await issuer.issue(
        { kind: 'pty', sessionId: 't:t', taskId: 'task-1', computerId: 'c-local' },
        local
      )
    ).toMatchObject({ available: true })
  })

  it('refuses when the placement gate refuses, and registers nothing', async () => {
    const { issuer, requests } = setup({
      gate: async () => {
        throw new Error('not your computer')
      }
    })
    await expect(
      issuer.issue({ kind: 'pty', sessionId: 't:t', taskId: 'task-1' }, local)
    ).rejects.toThrow(/not your computer/)
    expect(requests).toEqual([])
  })

  it('remembers what it issued per computer (for reset and revocation)', async () => {
    const { issuer } = setup()
    const a = await issuer.issue({ kind: 'pty', sessionId: 't:t', taskId: 'task-1' }, local)
    const b = await issuer.issue({ kind: 'pty', sessionId: 'r1', taskId: 'task-1' }, remoteClient)
    if (!a.available || !b.available) throw new Error('unreachable')
    expect(issuer.heldGrantIds('c-local')).toEqual([a.grantId])
    expect(issuer.heldGrantIds('c-remote')).toEqual([b.grantId])
  })

  it('forgets a grant once its TTL has passed', async () => {
    let now = 0
    const { issuer } = setup({ now: () => now })
    await issuer.issue({ kind: 'pty', sessionId: 't:t', taskId: 'task-1' }, local)
    now += DIRECT_GRANT_TTL_MS
    expect(issuer.heldGrantIds('c-local')).toEqual([])
  })
})

describe('direct-link issued addresses (what Electron main may add to its CSP)', () => {
  it('names only the listener addresses of live grants this caller holds', async () => {
    let t = 1_000
    const { issuer } = setup({ now: () => t })
    expect(issuer.issuedAddresses('u1')).toEqual([])
    await issuer.issue({ kind: 'pty', sessionId: 'r1', taskId: 'task-1' }, remoteClient)
    await issuer.issue({ kind: 'pty', sessionId: 't:t', taskId: 'task-1' }, local)
    expect(issuer.issuedAddresses('u1').sort()).toEqual(['127.0.0.1:5001', 'box.example:7443'])
    // Another caller holds none of them.
    expect(issuer.issuedAddresses('u2')).toEqual([])
    expect(issuer.issuedAddresses(null)).toEqual([])
    // Revoked or expired: no longer issued.
    await issuer.revoke({ by: 'target', target: { kind: 'pty', sessionId: 'r1' } }, 'gone')
    expect(issuer.issuedAddresses('u1')).toEqual(['127.0.0.1:5001'])
    t += DIRECT_GRANT_TTL_MS + 1
    expect(issuer.issuedAddresses('u1')).toEqual([])
  })
})

describe('direct-link issuer: address spelling', () => {
  it("hands out and records the listener address with its scheme's default port dropped", async () => {
    const { issuer } = setup({}, [
      { computerId: 'c-remote', directAddress: 'Box.Example:443', peerLoopback: false }
    ])
    const out = await issuer.issue({ kind: 'pty', sessionId: 'r1', taskId: 'task-1' }, remoteClient)
    expect(out).toMatchObject({ available: true, address: 'box.example' })
    expect(issuer.issuedAddresses('u1')).toEqual(['box.example'])
  })
})

describe('direct-link revocation', () => {
  async function issued() {
    const ctx = setup()
    const a = await ctx.issuer.issue({ kind: 'pty', sessionId: 't:t', taskId: 'task-1' }, local)
    const b = await ctx.issuer.issue(
      { kind: 'pty', sessionId: 'other:t', taskId: 'task-2' },
      { ...local, userId: 'u2' }
    )
    const c = await ctx.issuer.issue({ kind: 'chat', tabId: 'tab-1', taskId: 'task-1' }, local)
    const d = await ctx.issuer.issue(
      { kind: 'pty', sessionId: 'r1', taskId: 'task-1' },
      remoteClient
    )
    if (!a.available || !b.available || !c.available || !d.available) throw new Error('unreachable')
    ctx.requests.length = 0
    return { ...ctx, ids: { a: a.grantId, b: b.grantId, c: c.grantId, d: d.grantId } }
  }
  const revokes = (requests: Array<{ computerId: string; method: string; params: unknown }>) =>
    requests.filter((r) => r.method === HubToComputerMethods.directRevoke)

  it('revokes a user’s grants on each computer that holds them, by grant id, and forgets them', async () => {
    const { issuer, requests, ids } = await issued()
    await issuer.revoke({ by: 'user', userId: 'u1' }, 'user_disabled')
    expect(revokes(requests)).toEqual([
      {
        computerId: 'c-local',
        method: HubToComputerMethods.directRevoke,
        params: { by: 'grant', grantIds: [ids.a, ids.c] }
      },
      {
        computerId: 'c-remote',
        method: HubToComputerMethods.directRevoke,
        params: { by: 'grant', grantIds: [ids.d] }
      }
    ])
    expect(issuer.heldGrantIds('c-local')).toEqual([ids.b])
    expect(lines.filter((l) => l.event === 'computer.direct_revoke')).toEqual([
      expect.objectContaining({
        targetId: 'c-local',
        detail: { reason: 'user_disabled', grants: 2 }
      }),
      expect.objectContaining({
        targetId: 'c-remote',
        detail: { reason: 'user_disabled', grants: 1 }
      })
    ])
  })

  it('revokes a task’s grants (pty and chat)', async () => {
    const { issuer, requests, ids } = await issued()
    await issuer.revoke({ by: 'task', taskId: 'task-1' }, 'task_closed')
    expect(revokes(requests).map((r) => r.params)).toEqual([
      { by: 'grant', grantIds: [ids.a, ids.c] },
      { by: 'grant', grantIds: [ids.d] }
    ])
    expect(issuer.heldGrantIds('c-local')).toEqual([ids.b])
  })

  it('revokes one session or tab', async () => {
    const { issuer, requests, ids } = await issued()
    await issuer.revoke({ by: 'target', target: { kind: 'chat', tabId: 'tab-1' } }, 'chat_moved')
    expect(revokes(requests).map((r) => r.params)).toEqual([{ by: 'grant', grantIds: [ids.c] }])
  })

  it('revokes a chat tab’s grants the moment its ownership moves (no waiting out the TTL)', async () => {
    let changed: ((tabIds: readonly string[]) => void) | undefined
    const ctx = setup({
      onChatOwnershipChange: (listener) => {
        changed = listener
        return () => {}
      }
    })
    const c = await ctx.issuer.issue({ kind: 'chat', tabId: 'tab-1', taskId: 'task-1' }, local)
    if (!c.available) throw new Error('unreachable')
    ctx.requests.length = 0
    changed?.(['tab-1'])
    await new Promise((r) => setTimeout(r, 0))
    expect(revokes(ctx.requests).map((r) => r.params)).toEqual([
      { by: 'grant', grantIds: [c.grantId] }
    ])
    expect(lines.filter((l) => l.event === 'computer.direct_revoke').at(-1)).toMatchObject({
      detail: { reason: 'chat_ownership_changed', grants: 1 }
    })
  })

  it('a revocation that runs while a grant is being registered still drops that grant', async () => {
    for (const which of [
      { by: 'task', taskId: 'task-1' },
      { by: 'user', userId: 'u1' },
      { by: 'target', target: { kind: 'pty', sessionId: 't:t' } },
      { by: 'computer', computerId: 'c-local' }
    ] as const) {
      let release: (() => void) | undefined
      const ctx = setup({
        gateway: {
          listUsableComputers: () => [
            { computerId: 'c-local', directAddress: '127.0.0.1:5001', peerLoopback: true }
          ],
          request: async (computerId, method, params) => {
            ctx.requests.push({ computerId, method, params: params as Record<string, unknown> })
            if (method === HubToComputerMethods.directGrant)
              await new Promise<void>((r) => (release = r))
            return { ok: true }
          }
        }
      })
      const issuing = ctx.issuer.issue({ kind: 'pty', sessionId: 't:t', taskId: 'task-1' }, local)
      await new Promise((r) => setTimeout(r, 0))
      await ctx.issuer.revoke(which, 'race')
      release?.()
      expect(await issuing, which.by).toEqual({ available: false, reason: 'revoked' })
      const grantId = ctx.requests.find((r) => r.method === HubToComputerMethods.directGrant)
        ?.params.grantId
      // Revoked on the computer after it registered there, and never held here.
      const after = ctx.requests.at(-1)
      expect(after?.method, which.by).toBe(HubToComputerMethods.directRevoke)
      expect(after?.params, which.by).toEqual({ by: 'grant', grantIds: [grantId] })
      expect(ctx.issuer.heldGrantIds('c-local'), which.by).toEqual([])
    }
  })

  it('a revocation that runs before the grant is even pending (issue still awaiting its gates) also drops it', async () => {
    for (const where of ['resolve', 'gate'] as const) {
      let release: (() => void) | undefined
      const wait = () => new Promise<void>((r) => (release = r))
      const ctx = setup({
        resolveChat: async () => {
          if (where === 'resolve') await wait()
          return { computerId: 'c-local', epoch: 4, taskId: 'task-1' }
        },
        gate: async () => {
          if (where === 'gate') await wait()
        }
      })
      const issuing = ctx.issuer.issue({ kind: 'chat', tabId: 'tab-1', taskId: 'task-1' }, local)
      await new Promise((r) => setTimeout(r, 0))
      // The chat moved while the issue had located (or was locating) the old epoch.
      await ctx.issuer.revoke(
        { by: 'target', target: { kind: 'chat', tabId: 'tab-1' } },
        'chat_ownership_changed'
      )
      release?.()
      expect(await issuing, where).toEqual({ available: false, reason: 'revoked' })
      // Never registered: nothing on the computer to revoke, nothing held here.
      expect(
        ctx.requests.filter((r) => r.method === HubToComputerMethods.directGrant),
        where
      ).toEqual([])
      expect(ctx.issuer.heldGrantIds('c-local'), where).toEqual([])
    }
  })

  it('a revocation that matches nothing in flight does not refuse a later issue', async () => {
    const ctx = setup()
    await ctx.issuer.revoke({ by: 'target', target: { kind: 'chat', tabId: 'tab-1' } }, 'gone')
    const out = await ctx.issuer.issue({ kind: 'chat', tabId: 'tab-1', taskId: 'task-1' }, local)
    expect(out.available).toBe(true)
  })

  it('revokes everything on a revoked computer', async () => {
    const { issuer, requests } = await issued()
    await issuer.revoke({ by: 'computer', computerId: 'c-local' }, 'computer_revoked')
    expect(revokes(requests)).toEqual([
      { computerId: 'c-local', method: HubToComputerMethods.directRevoke, params: { by: 'all' } }
    ])
    expect(issuer.heldGrantIds('c-local')).toEqual([])
  })

  it('sends nothing when nothing matches, and survives an offline computer', async () => {
    const { issuer, requests } = await issued()
    await issuer.revoke({ by: 'user', userId: 'nobody' }, 'user_disabled')
    expect(revokes(requests)).toEqual([])
    const failing = setup({
      gateway: {
        listUsableComputers: () => [
          { computerId: 'c-local', directAddress: '127.0.0.1:1', peerLoopback: true }
        ],
        request: async (_c, method) => {
          if (method === HubToComputerMethods.directRevoke) throw new Error('offline')
          return { ok: true }
        }
      }
    })
    await failing.issuer.issue({ kind: 'pty', sessionId: 't:t', taskId: 'task-1' }, local)
    lines = []
    // Forgotten anyway: the reconnect reset drops it on the computer. The failure is
    // reported, and audited as one.
    const out = await failing.issuer.revoke({ by: 'user', userId: 'u1' }, 'user_disabled')
    expect(out.failed).toEqual([{ computerId: 'c-local', error: 'Error: offline' }])
    expect(failing.issuer.heldGrantIds('c-local')).toEqual([])
    expect(lines.filter((l) => l.event === 'computer.direct_revoke')).toEqual([
      expect.objectContaining({ outcome: 'failure', targetId: 'c-local' })
    ])
  })

  // G2: on a hub with login every gateway request made inside a caller's request is
  // owner-checked against that caller. A revocation is the hub's own act: an admin
  // disabling user B (or revoking B's computer) must still reach B's computer.
  it('runs as the hub: an admin’s request still revokes on a computer the admin does not own', async () => {
    const owner: Record<string, string> = { 'c-local': 'u-b' }
    const authorize = createComputerRequestAuthorizer(async (computerId) => {
      if (currentSecurityContext()?.actor !== owner[computerId])
        throw new Error('not your computer')
    })
    if (!authorize) throw new Error('unreachable')
    const delivered: string[] = []
    const ctx = setup({
      gateway: {
        listUsableComputers: () => [
          { computerId: 'c-local', directAddress: '127.0.0.1:1', peerLoopback: true }
        ],
        request: async (computerId, method) => {
          await authorize(computerId, method)
          delivered.push(method)
          return { ok: true }
        }
      }
    })
    const as = <T>(actor: string, fn: () => Promise<T>) =>
      runWithSecurityContext({ actor, ip: '127.0.0.1', route: 'test' }, fn)
    await as('u-b', () =>
      ctx.issuer.issue(
        { kind: 'pty', sessionId: 't:t', taskId: 'task-1' },
        { ...local, userId: 'u-b' }
      )
    )
    lines = []
    const out = await as('admin', () =>
      ctx.issuer.revoke({ by: 'user', userId: 'u-b' }, 'user_disabled')
    )
    expect(out.failed).toEqual([])
    expect(delivered).toEqual([HubToComputerMethods.directGrant, HubToComputerMethods.directRevoke])
    expect(lines.filter((l) => l.event === 'computer.direct_revoke')).toEqual([
      expect.objectContaining({ outcome: 'success', targetId: 'c-local' })
    ])
    await as('admin', () =>
      ctx.issuer.revoke({ by: 'computer', computerId: 'c-local' }, 'computer_revoked')
    )
    await as('admin', () => ctx.issuer.computerConnected('c-local'))
    expect(delivered).toEqual([
      HubToComputerMethods.directGrant,
      HubToComputerMethods.directRevoke,
      HubToComputerMethods.directRevoke,
      HubToComputerMethods.directReset
    ])
  })

  it('resets a (re)connected computer to exactly the grants this hub still holds', async () => {
    const { issuer, requests, ids } = await issued()
    await issuer.computerConnected('c-local')
    expect(requests).toEqual([
      {
        computerId: 'c-local',
        method: HubToComputerMethods.directReset,
        params: { keep: [ids.a, ids.b, ids.c] }
      }
    ])
    // A fresh hub holds nothing: the computer drops every grant.
    const fresh = setup()
    await fresh.issuer.computerConnected('c-remote')
    expect(fresh.requests).toEqual([
      { computerId: 'c-remote', method: HubToComputerMethods.directReset, params: { keep: [] } }
    ])
  })
})

// M5: a remote computer without a reachable listener gets a WebRTC direct link,
// brokered by the hub (docs/direct-link.md). Only for a client that says it speaks
// WebRTC, and only to a computer that advertises it.
describe('direct-link issuer: WebRTC', () => {
  const rtcComputers: Computer[] = [
    { computerId: 'c-local', directAddress: '127.0.0.1:5001', peerLoopback: true, directRtc: true },
    { computerId: 'c-remote', directAddress: null, peerLoopback: false, directRtc: true },
    { computerId: 'c-none', directAddress: null, peerLoopback: false, directRtc: false }
  ]
  const STUN = ['stun.cloudflare.com:3478']
  function rtcSetup(over: Partial<DirectLinkIssuerDeps> = {}) {
    return setup(
      {
        stunAddresses: () => STUN,
        resolvePty: async (sessionId) => ({
          computerId: sessionId.startsWith('r')
            ? 'c-remote'
            : sessionId.startsWith('n')
              ? 'c-none'
              : 'c-local',
          direct: true,
          taskId: 'task-1'
        }),
        ...over
      },
      rtcComputers
    )
  }
  const pty = (sessionId: string) => ({ kind: 'pty' as const, sessionId, taskId: 'task-1' })

  it('offers WebRTC to a client that speaks it when the computer has no reachable listener', async () => {
    const { issuer, requests } = rtcSetup()
    const out = await issuer.issue(pty('r1'), remoteClient, { transports: ['ws', 'webrtc'] })
    expect(out).toMatchObject({
      available: true,
      transport: 'webrtc',
      computerId: 'c-remote',
      stunAddresses: STUN
    })
    expect(requests.map((r) => r.method)).toEqual([HubToComputerMethods.directGrant])
    // A loopback listener a remote client cannot dial: WebRTC too.
    expect(
      await issuer.issue(pty('t:t'), remoteClient, { transports: ['ws', 'webrtc'] })
    ).toMatchObject({ available: true, transport: 'webrtc', computerId: 'c-local' })
  })

  it('prefers the WebSocket listener when it is reachable', async () => {
    const { issuer } = rtcSetup()
    expect(await issuer.issue(pty('t:t'), local, { transports: ['ws', 'webrtc'] })).toMatchObject({
      available: true,
      transport: 'ws',
      address: '127.0.0.1:5001'
    })
  })

  it('keeps today’s answers for an older client, or a computer without WebRTC', async () => {
    const { issuer } = rtcSetup()
    expect(await issuer.issue(pty('r1'), remoteClient)).toEqual({
      available: false,
      reason: 'no-address'
    })
    expect(await issuer.issue(pty('n1'), remoteClient, { transports: ['webrtc'] })).toEqual({
      available: false,
      reason: 'no-address'
    })
  })

  it('brokers the offer to the granted computer, with STUN and the client address', async () => {
    const { issuer, requests } = rtcSetup({
      gateway: {
        listUsableComputers: () => rtcComputers,
        request: async (computerId, method, params) => {
          requests.push({ computerId, method, params: params as Record<string, unknown> })
          return method === HubToComputerMethods.directRtcOffer
            ? { sdp: 'answer-sdp' }
            : { ok: true }
        }
      }
    })
    const out = await issuer.issue(pty('r1'), remoteClient, { transports: ['webrtc'] })
    if (!out.available) throw new Error('unreachable')
    lines = []
    expect(await issuer.rtcConnect(out.grantId, 'offer-sdp', remoteClient)).toEqual({
      ok: true,
      sdp: 'answer-sdp'
    })
    expect(requests.at(-1)).toEqual({
      computerId: 'c-remote',
      method: HubToComputerMethods.directRtcOffer,
      params: {
        grantId: out.grantId,
        sdp: 'offer-sdp',
        stunAddresses: STUN,
        clientAddress: remoteClient.ip
      }
    })
    expect(lines.filter((l) => l.event === 'computer.direct_rtc_signal')).toEqual([
      expect.objectContaining({ outcome: 'success', targetId: 'c-remote' })
    ])
    expect(JSON.stringify(lines)).not.toContain('offer-sdp')
  })

  it('refuses an offer for a grant the caller does not hold', async () => {
    const { issuer, requests } = rtcSetup()
    const out = await issuer.issue(pty('r1'), remoteClient, { transports: ['webrtc'] })
    if (!out.available) throw new Error('unreachable')
    const before = requests.length
    expect(await issuer.rtcConnect('nope', 'sdp', remoteClient)).toEqual({
      ok: false,
      reason: 'no-grant'
    })
    expect(
      await issuer.rtcConnect(out.grantId, 'sdp', { userId: 'someone-else', ip: '203.0.113.1' })
    ).toEqual({ ok: false, reason: 'no-grant' })
    expect(requests.length).toBe(before)
  })

  it('rate-limits signaling per user and per address', async () => {
    const { issuer } = rtcSetup({ signalLimitPerMinute: 2 })
    const out = await issuer.issue(pty('r1'), remoteClient, { transports: ['webrtc'] })
    if (!out.available) throw new Error('unreachable')
    // The fake computer does not answer (refused), but the first two are let through.
    expect(await issuer.rtcConnect(out.grantId, 'sdp', remoteClient)).toEqual({
      ok: false,
      reason: 'refused'
    })
    expect((await issuer.rtcConnect(out.grantId, 'sdp', remoteClient)).ok).toBe(false)
    expect(await issuer.rtcConnect(out.grantId, 'sdp', remoteClient)).toEqual({
      ok: false,
      reason: 'rate-limited'
    })
  })
})

it('the SDP limit clients see equals the one the computer enforces', async () => {
  const { DIRECT_RTC_MAX_SDP: clientMax } = await import('@slayzone/computers/shared')
  const { DIRECT_RTC_MAX_SDP: wireMax } = await import('@slayzone/computer-transport/shared')
  expect(clientMax).toBe(wireMax)
})

describe("direct-link issuer: IdP-role deadline, end to end with the computer's grant store", () => {
  // One wall clock for hub and computer (the contract assumes synchronised clocks), and
  // the computer store's own monotonic clock; a "network" between them that can delay.
  function e2e(opts: { notAfterSupport?: boolean } = {}) {
    let wall = Date.parse('2026-11-09T12:00:00Z')
    let mono = 50_000
    const advance = (ms: number) => {
      wall += ms
      mono += ms
    }
    const store = createDirectGrantStore({ now: () => mono, wallNow: () => wall })
    let deliveryDelayMs = 0
    let ackDelayMs = 0
    const sent: Array<{ method: string; params: Record<string, unknown> }> = []
    const deadline = { at: (wall + 60_000) as number | null }
    const computers = [
      {
        computerId: 'c-local',
        directAddress: '127.0.0.1:5001',
        peerLoopback: true,
        ...(opts.notAfterSupport === false ? {} : { directNotAfter: true })
      }
    ]
    const { issuer } = setup(
      {
        now: () => wall,
        accessDeadlineMs: () => deadline.at,
        gateway: {
          listUsableComputers: () => computers,
          request: async (_computerId, method, params) => {
            sent.push({ method, params: params as Record<string, unknown> })
            advance(deliveryDelayMs) // on the wire
            if (method === HubToComputerMethods.directGrant) {
              store.grant('hub', params as DirectGrantParams) // throws when past notAfter
              advance(ackDelayMs) // the acknowledgement on its way back
              return { ok: true }
            }
            return { revoked: store.revoke('hub', params as DirectRevokeParams) }
          }
        }
      },
      computers
    )
    return {
      issuer,
      store,
      sent,
      advance,
      deadline,
      setDelay: (d: number, a = 0) => ((deliveryDelayMs = d), (ackDelayMs = a))
    }
  }

  it('a grant delivered late ends at the evidence deadline on the computer, not TTL after receipt', async () => {
    const t = e2e()
    t.deadline.at = Date.parse('2026-11-09T12:00:00Z') + 60_000 // 60 s of evidence left
    t.setDelay(20_000) // 20 s in transit
    const out = await t.issuer.issue({ kind: 'pty', sessionId: 't:t', taskId: 'task-1' }, local)
    expect(out.available).toBe(true)
    expect(t.sent[0]!.params.notAfter).toBe(t.deadline.at)
    if (!out.available) return
    // 40 s left at receipt (not the 60 s relative TTL counted from receipt): alive until
    // then, gone exactly at the absolute deadline.
    t.advance(39_999)
    expect(t.store.get(out.grantId)).not.toBeNull()
    t.advance(1)
    expect(t.store.get(out.grantId)).toBeNull()
  })

  it('delivered after the deadline: the computer refuses it, the hub offers nothing', async () => {
    const t = e2e()
    t.setDelay(61_000)
    expect(
      await t.issuer.issue({ kind: 'pty', sessionId: 't:t', taskId: 'task-1' }, local)
    ).toEqual({
      available: false,
      reason: 'revoked'
    })
    expect(t.store.size()).toBe(0)
  })

  it('registered in time but ACKed after the deadline: undone on the computer, no token handed out', async () => {
    const t = e2e()
    t.setDelay(10_000, 51_000)
    expect(
      await t.issuer.issue({ kind: 'pty', sessionId: 't:t', taskId: 'task-1' }, local)
    ).toEqual({
      available: false,
      reason: 'revoked'
    })
    expect(t.sent.map((r) => r.method)).toEqual([
      HubToComputerMethods.directGrant,
      HubToComputerMethods.directRevoke
    ])
    expect(t.store.size()).toBe(0)
  })

  it('a computer that does not enforce notAfter gets no grant while a deadline applies', async () => {
    const t = e2e({ notAfterSupport: false })
    expect(
      await t.issuer.issue({ kind: 'pty', sessionId: 't:t', taskId: 'task-1' }, local)
    ).toEqual({
      available: false,
      reason: 'unsupported'
    })
    expect(t.sent).toEqual([])
  })

  it('mode off (no deadline): the full TTL, no notAfter, any computer — unchanged', async () => {
    const t = e2e({ notAfterSupport: false })
    t.deadline.at = null
    const out = await t.issuer.issue({ kind: 'pty', sessionId: 't:t', taskId: 'task-1' }, local)
    expect(out.available).toBe(true)
    expect(t.sent[0]!.params.ttlMs).toBe(DIRECT_GRANT_TTL_MS)
    expect(t.sent[0]!.params).not.toHaveProperty('notAfter')
  })
})

// A renewal used to be a whole new grant: resolve (DB), gates, a new token, a
// `direct.grant` and an audit line, every 2.5 min per lease. `extend` keeps the grant,
// re-checks what is not pushed (owner gate in tRPC, placement gate here), and sends
// one frame per computer for all of a client's grants there.
describe('direct-link extend', () => {
  const extendable = [
    {
      computerId: 'c-local',
      directAddress: '127.0.0.1:5001',
      peerLoopback: true,
      directExtend: true
    },
    { computerId: 'c-old', directAddress: '127.0.0.1:5002', peerLoopback: true }
  ]
  function extendSetup(over: Partial<DirectLinkIssuerDeps> = {}) {
    let now = 1_000
    const resolved: string[] = []
    const ctx = setup(
      {
        now: () => now,
        resolvePty: async (sessionId) => {
          resolved.push(sessionId)
          return {
            computerId: sessionId.startsWith('old') ? 'c-old' : 'c-local',
            direct: true,
            taskId: 'task-1'
          }
        },
        ...over
      },
      extendable
    )
    ctx.requests.length = 0
    return { ...ctx, resolved, advance: (ms: number) => (now += ms) }
  }
  async function issued(
    issuer: ReturnType<typeof setup>['issuer'],
    sessionId: string,
    caller = local
  ) {
    const out = await issuer.issue({ kind: 'pty', sessionId, taskId: 'task-1' }, caller)
    if (!out.available) throw new Error('unreachable')
    return out
  }

  it('extends every grant of one computer with one direct.extend: no token, no resolve, no audit line', async () => {
    const ctx = extendSetup({
      gateway: {
        listUsableComputers: () => extendable,
        request: async (computerId, method, params) => {
          ctx.requests.push({ computerId, method, params: params as Record<string, unknown> })
          if (method === HubToComputerMethods.directExtend)
            return { extended: (params as { grantIds: string[] }).grantIds }
          return { ok: true }
        }
      }
    })
    const a = await issued(ctx.issuer, 's1')
    const b = await issued(ctx.issuer, 's2')
    ctx.requests.length = 0
    ctx.resolved.length = 0
    ctx.gated.length = 0
    lines = []
    ctx.advance(DIRECT_GRANT_TTL_MS / 2)

    const out = await ctx.issuer.extend(
      [
        { grantId: a.grantId, target: { kind: 'pty', sessionId: 's1', taskId: 'task-1' } },
        { grantId: b.grantId, target: { kind: 'pty', sessionId: 's2', taskId: 'task-1' } }
      ],
      local
    )
    expect(out).toEqual([
      { grantId: a.grantId, extended: true, expiresInMs: DIRECT_GRANT_TTL_MS },
      { grantId: b.grantId, extended: true, expiresInMs: DIRECT_GRANT_TTL_MS }
    ])
    expect(ctx.requests).toEqual([
      {
        computerId: 'c-local',
        method: HubToComputerMethods.directExtend,
        params: { grantIds: [a.grantId, b.grantId], ttlMs: DIRECT_GRANT_TTL_MS }
      }
    ])
    expect(ctx.resolved).toEqual([])
    expect(ctx.gated).toEqual([
      { computerId: 'c-local', work: { kind: 'session', id: 's1' } },
      { computerId: 'c-local', work: { kind: 'session', id: 's2' } }
    ])
    expect(lines.filter((l) => String(l.event).startsWith('computer.direct'))).toEqual([])
    // Still held past its first end.
    ctx.advance(DIRECT_GRANT_TTL_MS / 2 + 1)
    expect(ctx.issuer.heldGrantIds('c-local').sort()).toEqual([a.grantId, b.grantId].sort())
  })

  it('re-sends the same direct.grant (same id and hash) to a computer without direct.extend', async () => {
    const ctx = extendSetup()
    const a = await issued(ctx.issuer, 'old-1')
    const first = ctx.requests.find((r) => r.method === HubToComputerMethods.directGrant)
    ctx.requests.length = 0
    const out = await ctx.issuer.extend(
      [{ grantId: a.grantId, target: { kind: 'pty', sessionId: 'old-1', taskId: 'task-1' } }],
      local
    )
    expect(out).toEqual([{ grantId: a.grantId, extended: true, expiresInMs: DIRECT_GRANT_TTL_MS }])
    expect(ctx.requests).toEqual([
      { computerId: 'c-old', method: HubToComputerMethods.directGrant, params: first?.params }
    ])
  })

  it('refuses what it does not hold for this caller and target', async () => {
    const ctx = extendSetup()
    const a = await issued(ctx.issuer, 's1')
    ctx.requests.length = 0
    const out = await ctx.issuer.extend(
      [
        { grantId: 'never-issued', target: { kind: 'pty', sessionId: 's1', taskId: 'task-1' } },
        // Another session, another task, another computer than the grant's.
        { grantId: a.grantId, target: { kind: 'pty', sessionId: 's2', taskId: 'task-1' } },
        { grantId: a.grantId, target: { kind: 'pty', sessionId: 's1', taskId: 'task-2' } },
        {
          grantId: a.grantId,
          target: { kind: 'pty', sessionId: 's1', taskId: 'task-1', computerId: 'c-old' }
        }
      ],
      local
    )
    expect(out.map((r) => r.extended)).toEqual([false, false, false, false])
    expect(out.every((r) => !r.extended && r.reason === 'unknown')).toBe(true)
    // Another user's grant.
    const other = await ctx.issuer.extend(
      [{ grantId: a.grantId, target: { kind: 'pty', sessionId: 's1', taskId: 'task-1' } }],
      { userId: 'u2', ip: '127.0.0.1' }
    )
    expect(other).toEqual([{ grantId: a.grantId, extended: false, reason: 'unknown' }])
    expect(ctx.requests).toEqual([])
  })

  it('refuses when the placement gate now refuses, and sends nothing', async () => {
    let refuse = false
    const ctx = extendSetup({
      gate: async () => {
        if (refuse) throw new Error('computer no longer yours')
      }
    })
    const a = await issued(ctx.issuer, 's1')
    ctx.requests.length = 0
    refuse = true
    const out = await ctx.issuer.extend(
      [{ grantId: a.grantId, target: { kind: 'pty', sessionId: 's1', taskId: 'task-1' } }],
      local
    )
    expect(out).toEqual([{ grantId: a.grantId, extended: false, reason: 'refused' }])
    expect(ctx.requests).toEqual([])
  })

  it('a grant the computer no longer holds is not extended (the client issues anew)', async () => {
    const ctx = extendSetup({
      gateway: {
        listUsableComputers: () => extendable,
        request: async (computerId, method, params) => {
          ctx.requests.push({ computerId, method, params: params as Record<string, unknown> })
          return method === HubToComputerMethods.directExtend ? { extended: [] } : { ok: true }
        }
      }
    })
    const a = await issued(ctx.issuer, 's1')
    const out = await ctx.issuer.extend(
      [{ grantId: a.grantId, target: { kind: 'pty', sessionId: 's1', taskId: 'task-1' } }],
      local
    )
    expect(out).toEqual([{ grantId: a.grantId, extended: false, reason: 'unknown' }])
  })

  it('a revocation while extending wins: not extended, and revoked again on the computer', async () => {
    let release: (() => void) | undefined
    const ctx = extendSetup({
      gateway: {
        listUsableComputers: () => extendable,
        request: async (computerId, method, params) => {
          ctx.requests.push({ computerId, method, params: params as Record<string, unknown> })
          // The older computer re-registers on a re-sent grant: the dangerous case.
          if (method === HubToComputerMethods.directGrant && release === undefined && ctx.armed)
            await new Promise<void>((r) => (release = r))
          return { ok: true, revoked: 1 }
        }
      }
    }) as ReturnType<typeof extendSetup> & { armed?: boolean }
    const a = await issued(ctx.issuer, 'old-1')
    ctx.armed = true
    ctx.requests.length = 0
    const extending = ctx.issuer.extend(
      [{ grantId: a.grantId, target: { kind: 'pty', sessionId: 'old-1', taskId: 'task-1' } }],
      local
    )
    await new Promise((r) => setTimeout(r, 0))
    await ctx.issuer.revoke({ by: 'task', taskId: 'task-1' }, 'task_closed')
    release?.()
    expect(await extending).toEqual([{ grantId: a.grantId, extended: false, reason: 'revoked' }])
    expect(ctx.requests.at(-1)).toMatchObject({
      method: HubToComputerMethods.directRevoke,
      params: { by: 'grant', grantIds: [a.grantId] }
    })
    expect(ctx.issuer.heldGrantIds('c-old')).toEqual([])
  })

  it('carries the IdP deadline as notAfter, and refuses past it', async () => {
    let deadline: number | null = null
    const computers = [{ ...extendable[0]!, directNotAfter: true }]
    let now = 1_000_000
    const ctx = setup(
      {
        now: () => now,
        accessDeadlineMs: () => deadline,
        gateway: {
          listUsableComputers: () => computers,
          request: async (computerId, method, params) => {
            ctx.requests.push({ computerId, method, params: params as Record<string, unknown> })
            return method === HubToComputerMethods.directExtend
              ? { extended: (params as { grantIds: string[] }).grantIds }
              : { ok: true }
          }
        }
      },
      computers
    )
    const a = await issued(ctx.issuer, 't:t')
    const target = { kind: 'pty', sessionId: 't:t', taskId: 'task-1' } as const
    deadline = now + 60_000
    ctx.requests.length = 0
    expect(await ctx.issuer.extend([{ grantId: a.grantId, target }], local)).toEqual([
      { grantId: a.grantId, extended: true, expiresInMs: 60_000 }
    ])
    expect(ctx.requests[0]?.params).toEqual({
      grantIds: [a.grantId],
      ttlMs: 60_000,
      notAfter: deadline
    })
    // The evidence ended early (a role recheck): the held grant is not renewed.
    now += 30_000
    deadline = now
    expect(await ctx.issuer.extend([{ grantId: a.grantId, target }], local)).toEqual([
      { grantId: a.grantId, extended: false, reason: 'revoked' }
    ])
  })

  it("end to end with the computer's grant store: the same token keeps working past its first TTL", async () => {
    let wall = Date.parse('2026-11-09T12:00:00Z')
    let mono = 0
    const store = createDirectGrantStore({ now: () => mono, wallNow: () => wall })
    for (const directExtend of [true, false]) {
      const computers = [
        { computerId: 'c-local', directAddress: '127.0.0.1:5001', peerLoopback: true, directExtend }
      ]
      const { issuer } = setup(
        {
          now: () => wall,
          gateway: {
            listUsableComputers: () => computers,
            request: async (_c, method, params) => {
              if (method === HubToComputerMethods.directGrant) {
                store.grant('hub', params as DirectGrantParams)
                return { ok: true }
              }
              const p = params as { grantIds: string[]; ttlMs: number }
              return { extended: store.extend('hub', p.grantIds, p.ttlMs) }
            }
          }
        },
        computers
      )
      const out = await issuer.issue({ kind: 'pty', sessionId: 't:t', taskId: 'task-1' }, local)
      if (!out.available) throw new Error('unreachable')
      for (let i = 0; i < 3; i++) {
        wall += DIRECT_GRANT_TTL_MS / 2
        mono += DIRECT_GRANT_TTL_MS / 2
        const [r] = await issuer.extend(
          [{ grantId: out.grantId, target: { kind: 'pty', sessionId: 't:t', taskId: 'task-1' } }],
          local
        )
        expect(r?.extended, String(directExtend)).toBe(true)
      }
      expect(store.authenticate(out.token)?.grantId, String(directExtend)).toBe(out.grantId)
    }
  })
})
