/**
 * The auth gate says WHY a socket's call was refused (`data.appCode`, connection-auth.ts),
 * so a client can tell "sign in again" from "the hub could not check yet" — and it tells
 * the hub's socket context when a presented credential was refused, so that socket can
 * be closed for a client that asked for it.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { setAuthGate } from './auth-gate'
import { AUTH_REQUIRED, AUTH_UNAVAILABLE, SESSION_ENDED, SIGNED_OUT } from './connection-auth'
import type { TrpcContext } from './context'
import { publicProcedure, router } from './trpc'

const appRouter = router({
  ping: publicProcedure.query(() => 'pong')
})

async function refusal(ctx: Partial<TrpcContext>): Promise<{ code?: string; appCode?: string }> {
  const caller = appRouter.createCaller({ db: {} as never, dataRoot: '/x', ...ctx })
  return caller.ping().then(
    () => ({}),
    (err: { code?: string; cause?: { code?: string } }) => ({
      code: err.code,
      appCode: err.cause?.code
    })
  )
}

afterEach(() => setAuthGate(() => false))

describe('auth gate refusals', () => {
  it('no credential: AUTH_REQUIRED, the socket is not told', async () => {
    setAuthGate(() => true)
    const onAuthRefused = vi.fn()
    expect(await refusal({ principal: null, onAuthRefused })).toEqual({
      code: 'UNAUTHORIZED',
      appCode: AUTH_REQUIRED
    })
    expect(onAuthRefused).not.toHaveBeenCalled()
  })

  it('a refused credential: SIGNED_OUT, and the socket is told (once per refusal)', async () => {
    setAuthGate(() => true)
    const onAuthRefused = vi.fn()
    expect(await refusal({ principal: null, connectionAuth: 'refused', onAuthRefused })).toEqual({
      code: 'UNAUTHORIZED',
      appCode: SIGNED_OUT
    })
    expect(onAuthRefused).toHaveBeenCalledTimes(1)
  })

  it('a credential not checked yet: AUTH_UNAVAILABLE, the socket is not told', async () => {
    setAuthGate(() => true)
    const onAuthRefused = vi.fn()
    expect(
      await refusal({ principal: null, connectionAuth: 'unavailable', onAuthRefused })
    ).toEqual({ code: 'UNAUTHORIZED', appCode: AUTH_UNAVAILABLE })
    expect(onAuthRefused).not.toHaveBeenCalled()
  })

  it('a session that ended on an open socket: SESSION_ENDED', async () => {
    setAuthGate(() => true)
    expect(
      await refusal({
        principal: { userId: 'u', role: 'user', scopes: ['full'] },
        principalLive: () => false
      })
    ).toEqual({ code: 'UNAUTHORIZED', appCode: SESSION_ENDED })
  })

  it('login off: nothing is refused, whatever the context says', async () => {
    expect(await refusal({ principal: null, connectionAuth: 'refused' })).toEqual({})
  })
})
