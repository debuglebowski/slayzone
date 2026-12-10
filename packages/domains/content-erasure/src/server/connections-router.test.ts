/**
 * `hub.connections`: the caller's own AI-app connections. Only the principal's own
 * account, only a full sign-in, and "not available" when the hub has no provider.
 */
import { afterEach, expect, test } from 'vitest'
import { hubConnectionsRouter, setMcpConnectionsDeps } from './connections-router'

const calls: { op: string; userId: string; clientId?: string }[] = []
const wire = (): void =>
  setMcpConnectionsDeps({
    list: async (userId) => {
      calls.push({ op: 'list', userId })
      return [{ clientId: 'c1', clientName: 'Claude', scopes: ['mcp'], connectedAt: 'x' }]
    },
    revoke: async (userId, clientId) => {
      calls.push({ op: 'revoke', userId, clientId })
      return 1
    }
  })
const callerAs = (principal: unknown) =>
  hubConnectionsRouter.createCaller({ db: null, principal } as never)
const ada = { userId: 'ada', role: 'user', orgId: null, scopes: ['full'] }

afterEach(() => {
  setMcpConnectionsDeps(null)
  calls.length = 0
})

test('unwired or signed out: not available', async () => {
  expect(await callerAs(ada).list()).toEqual({ available: false, connections: [] })
  wire()
  expect(await callerAs(undefined).list()).toEqual({ available: false, connections: [] })
  await expect(callerAs(ada).revoke({})).resolves.toEqual({ disconnected: 1 })
  setMcpConnectionsDeps(null)
  await expect(callerAs(ada).revoke({})).rejects.toThrow(/no connected apps/)
})

test('lists and revokes only the caller’s own', async () => {
  wire()
  const listed = await callerAs(ada).list()
  expect(listed.available).toBe(true)
  expect(listed.connections[0]?.clientName).toBe('Claude')
  await callerAs(ada).revoke({ clientId: 'c1' })
  expect(calls).toEqual([
    { op: 'list', userId: 'ada' },
    { op: 'revoke', userId: 'ada', clientId: 'c1' }
  ])
})

test('a scoped token is refused', async () => {
  wire()
  const scoped = { ...ada, scopes: ['read'] }
  await expect(callerAs(scoped).list()).rejects.toThrow(/full sign-in/)
  await expect(callerAs(scoped).revoke({})).rejects.toThrow(/full sign-in/)
  await expect(callerAs(undefined).revoke({})).rejects.toThrow(/Sign in/)
  expect(calls).toEqual([])
})
