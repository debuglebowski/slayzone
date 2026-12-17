/**
 * The socket status route on a REAL login hub: an app (main, with the hub's bearer)
 * asks about one of its sockets; another account learns nothing; no bearer, no answer.
 * In-process, isolated SLAYZONE_ROOT.
 */
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { createTRPCClient, createWSClient, wsLink } from '@trpc/client'
import superjson from 'superjson'
import { bootInProcessHub, type InProcessHub, signedInUser } from './owner-checks-harness'

let hub: InProcessHub
beforeAll(async () => {
  hub = await bootInProcessHub({ login: true })
}, 60_000)
afterAll(() => hub?.stop())

const SID = 'Zm9vYmFyYmF6cXV4MTIzND'

async function statusOf(sid: string, token: string | null) {
  const res = await fetch(`http://127.0.0.1:${hub.port}/api/trpc-sockets/status?sid=${sid}`, {
    headers: token ? { authorization: `Bearer ${token}` } : {}
  })
  return { status: res.status, body: await res.text() }
}

describe('GET /api/trpc-sockets/status on a login hub', () => {
  test('answers for the asking account’s socket, and the same nothing for anyone else', async () => {
    const token = hub.adminToken
    if (!token) throw new Error('a login hub has an admin token')
    const ws = createWSClient({
      url: `ws://127.0.0.1:${hub.port}/trpc?windowId=7&sid=${SID}`,
      connectionParams: { token }
    })
    const client = createTRPCClient<never>({
      links: [wsLink({ client: ws, transformer: superjson })]
    }) as unknown as { hub: { describe: { query: () => Promise<unknown> } } }
    try {
      await client.hub.describe.query()
      const mine = await statusOf(SID, token)
      expect(mine.status).toBe(200)
      // The connection params frame and the call, at least.
      expect(JSON.parse(mine.body)).toMatchObject({ known: true })
      expect(JSON.parse(mine.body).received).toBeGreaterThanOrEqual(2)

      const other = await signedInUser(hub, 'other@example.com')
      const foreign = await statusOf(SID, other.token)
      const unknown = await statusOf('AAAAAAAAAAAAAAAAAAAAAA', other.token)
      expect(foreign).toEqual({ status: 200, body: '{"known":false}' })
      expect(unknown).toEqual(foreign)

      expect((await statusOf(SID, null)).status).toBe(401)
    } finally {
      await ws.close()
    }
  })
})
