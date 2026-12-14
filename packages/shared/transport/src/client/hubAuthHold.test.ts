import { createTRPCClient, TRPCClientError, type TRPCLink } from '@trpc/client'
import type { AnyTRPCRouter } from '@trpc/server'
import { observable } from '@trpc/server/observable'
import { describe, expect, it } from 'vitest'
import {
  AUTH_UNAVAILABLE,
  SESSION_ENDED_CLOSE_CODE,
  SIGNED_OUT
} from '@slayzone/trpc-server/connection-auth'
import { createHubAuthHold, FAIL_WHILE_SIGNED_OUT, signInStateOf } from './hubAuthHold'

type Reply = { ok: unknown } | { refuse: string | null } | { fail: string } | 'hang'

/** A hub: answers each call from a script; `hub.describe` from `describeAnswer`. */
function fakeHub() {
  const calls: string[] = []
  const replies: Record<string, Reply[]> = {}
  const subscribers: Array<{ next: (v: unknown) => void; error: (e: unknown) => void }> = []
  const hub = {
    calls,
    describeAnswer: { authRequired: true, auth: 'signed-in', scopes: ['full'] } as unknown,
    describeFails: false,
    pendingDescribes: [] as Array<() => void>,
    holdDescribes: false,
    script(path: string, ...r: Reply[]) {
      replies[path] = [...(replies[path] ?? []), ...r]
    },
    subscribers
  }
  const describe = (): Promise<unknown> => {
    calls.push('hub.describe')
    const answer = (): Promise<unknown> =>
      hub.describeFails ? Promise.reject(new Error('down')) : Promise.resolve(hub.describeAnswer)
    if (!hub.holdDescribes) return answer()
    return new Promise((resolve, reject) => {
      hub.pendingDescribes.push(() => answer().then(resolve, reject))
    })
  }
  const terminal: TRPCLink<AnyTRPCRouter> =
    () =>
    ({ op }) =>
      observable((observer) => {
        calls.push(op.path)
        if (op.type === 'subscription') {
          const reply = replies[op.path]?.shift()
          if (reply && typeof reply === 'object' && 'refuse' in reply) {
            observer.error(refusal(reply.refuse))
            return
          }
          subscribers.push({
            next: (v) => observer.next({ result: { type: 'data', data: v } }),
            error: (e) => observer.error(e as TRPCClientError<AnyTRPCRouter>)
          })
          return
        }
        const reply = replies[op.path]?.shift() ?? { ok: `${op.path}:ok` }
        if (reply === 'hang') return
        if ('ok' in reply) {
          observer.next({ result: { type: 'data', data: reply.ok } })
          observer.complete()
        } else if ('refuse' in reply) observer.error(refusal(reply.refuse))
        else observer.error(TRPCClientError.from(new Error(reply.fail)))
      })
  return { hub, describe, terminal }
}

function refusal(appCode: string | null, code = 'UNAUTHORIZED') {
  return TRPCClientError.from({
    error: {
      code: -32001,
      message: 'refused',
      data: { code, httpStatus: 401, ...(appCode ? { appCode } : {}) }
    }
  })
}

function setup() {
  const { hub, describe, terminal } = fakeHub()
  const hold = createHubAuthHold({ describe })
  const client = createTRPCClient<AnyTRPCRouter>({ links: [hold.link, terminal] })
  const untyped = client as unknown as Record<
    string,
    Record<
      string,
      {
        query: (input?: unknown, opts?: { signal?: AbortSignal }) => Promise<unknown>
        subscribe: (
          input: unknown,
          opts: Record<string, (v: unknown) => void>
        ) => {
          unsubscribe: () => void
        }
      }
    >
  >
  return {
    hub,
    hold,
    call: (path: string, signal?: AbortSignal) => {
      const [router, proc] = path.split('.')
      return untyped[router][proc].query(undefined, signal ? { signal } : undefined)
    },
    /** A call that must not wait for a sign-in (a poller's). */
    callNoWait: (path: string) => {
      const [router, proc] = path.split('.')
      return (
        untyped[router][proc].query as (
          input: unknown,
          opts: { context: Record<string, unknown> }
        ) => Promise<unknown>
      )(undefined, { context: { [FAIL_WHILE_SIGNED_OUT]: true } })
    },
    untyped
  }
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 0))

describe('signInStateOf', () => {
  it('reads `auth`, and for a hub too old to send it, the scopes rule', () => {
    expect(signInStateOf({ authRequired: true, auth: 'signed-in', scopes: ['full'] })).toBe('open')
    expect(signInStateOf({ authRequired: false, auth: null, scopes: null })).toBe('open')
    expect(signInStateOf({ authRequired: true, auth: 'refused', scopes: null })).toBe('signed-out')
    expect(signInStateOf({ authRequired: true, auth: 'none', scopes: null })).toBe('signed-out')
    expect(signInStateOf({ authRequired: true, auth: 'pending', scopes: null })).toBe('verifying')
    // Older hubs: no `auth`.
    expect(signInStateOf({ authRequired: true, scopes: null })).toBe('signed-out')
    expect(signInStateOf({ authRequired: true, scopes: ['full'] })).toBe('open')
    expect(signInStateOf({ authRequired: true })).toBe('open')
    expect(signInStateOf(null)).toBe('open')
  })
})

describe('hubAuthHold', () => {
  it('passes calls through while signed in', async () => {
    const { hub, call, hold } = setup()
    await expect(call('tasks.list')).resolves.toBe('tasks.list:ok')
    expect(hold.state()).toBe('open')
    expect(hub.calls).toEqual(['tasks.list'])
  })

  it('a call refused for sign-in is held, the hub asked, and re-sent once signed in again', async () => {
    const { hub, call, hold } = setup()
    hub.script('tasks.list', { refuse: SIGNED_OUT })
    hub.describeAnswer = { authRequired: true, auth: 'refused', scopes: null }
    const states: string[] = []
    hold.subscribe(() => states.push(hold.state()))
    let result: unknown
    void call('tasks.list').then((v) => {
      result = v
    })
    await settle()
    expect(hold.state()).toBe('signed-out')
    expect(states).toEqual(['checking', 'signed-out'])
    // Nothing else reaches the hub meanwhile, but `hub.describe` does.
    void call('tasks.get')
    await expect(call('hub.describe')).resolves.toBe('hub.describe:ok')
    expect(hub.calls).toEqual(['tasks.list', 'hub.describe', 'hub.describe'])
    // Signed in again: the next socket's describe releases both.
    hub.describeAnswer = { authRequired: true, auth: 'signed-in', scopes: ['full'] }
    hold.onActive()
    await settle()
    expect(hold.state()).toBe('open')
    expect(result).toBe('tasks.list:ok')
    expect(hub.calls.slice(-2).sort()).toEqual(['tasks.get', 'tasks.list'])
  })

  it('an old hub (no appCode) refusing UNAUTHORIZED also holds', async () => {
    const { hub, call, hold } = setup()
    hub.script('tasks.list', { refuse: null })
    hub.describeAnswer = { authRequired: true, scopes: null }
    void call('tasks.list')
    await settle()
    expect(hold.state()).toBe('signed-out')
  })

  it('other errors pass through untouched', async () => {
    const { hub, call, hold } = setup()
    hub.script('tasks.list', { fail: 'boom' })
    await expect(call('tasks.list')).rejects.toThrow('boom')
    hub.script('tasks.get', { refuse: 'ADMIN_ONLY' })
    await expect(call('tasks.get')).rejects.toThrow('refused')
    expect(hold.state()).toBe('open')
    expect(hub.calls).not.toContain('hub.describe')
  })

  it('re-sends a refused call at most twice when the hub says it is signed in', async () => {
    const { hub, call } = setup()
    hub.script('tasks.list', { refuse: SIGNED_OUT }, { refuse: SIGNED_OUT }, { refuse: SIGNED_OUT })
    await expect(call('tasks.list')).rejects.toThrow('refused')
    expect(hub.calls.filter((c) => c === 'tasks.list')).toHaveLength(3)
  })

  it('a socket being verified holds calls until the hub says signed in', async () => {
    const { hub, call, hold } = setup()
    hub.script('tasks.list', { refuse: AUTH_UNAVAILABLE })
    hub.describeAnswer = { authRequired: true, auth: 'pending', scopes: null }
    const done = call('tasks.list')
    await settle()
    expect(hold.state()).toBe('verifying')
    hub.describeAnswer = { authRequired: true, auth: 'signed-in', scopes: ['full'] }
    hold.onActive()
    await expect(done).resolves.toBe('tasks.list:ok')
  })

  it('every new socket is described: a refused one holds before any call is refused', async () => {
    const { hub, call, hold } = setup()
    hub.describeAnswer = { authRequired: true, auth: 'refused', scopes: null }
    hold.onActive()
    await settle()
    expect(hold.state()).toBe('signed-out')
    void call('tasks.list')
    await settle()
    expect(hub.calls).toEqual(['hub.describe'])
  })

  it('a 4401 close holds calls until the hub is asked; a signed-in answer releases them', async () => {
    const { hub, call, hold } = setup()
    hub.holdDescribes = true
    hold.onClose(SESSION_ENDED_CLOSE_CODE)
    expect(hold.state()).toBe('checking')
    const done = call('tasks.list')
    await settle()
    expect(hub.calls).toEqual(['hub.describe'])
    hub.pendingDescribes.shift()?.()
    await expect(done).resolves.toBe('tasks.list:ok')
    hold.onClose(1006)
    expect(hold.state()).toBe('open')
  })

  it('when the hub cannot be asked, a check lets calls go (the hub stays the boundary)', async () => {
    const { hub, call, hold } = setup()
    hub.script('tasks.list', { refuse: SIGNED_OUT })
    hub.describeFails = true
    await expect(call('tasks.list')).resolves.toBe('tasks.list:ok')
    expect(hold.state()).toBe('open')
  })

  it('an answer from an earlier socket is not taken for the current one', async () => {
    const { hub, hold } = setup()
    hub.holdDescribes = true
    hub.describeAnswer = { authRequired: true, auth: 'refused', scopes: null }
    hold.onActive()
    const stale = hub.pendingDescribes.shift()
    hold.onActive()
    hub.describeAnswer = { authRequired: true, auth: 'signed-in', scopes: ['full'] }
    hub.pendingDescribes.shift()?.()
    await settle()
    expect(hold.state()).toBe('open')
    hub.describeAnswer = { authRequired: true, auth: 'refused', scopes: null }
    stale?.()
    await settle()
    expect(hold.state()).toBe('open')
  })

  it('concurrent checks share one `hub.describe`', async () => {
    const { hub, hold } = setup()
    hub.holdDescribes = true
    const a = hold.check()
    const b = hold.check()
    expect(hub.pendingDescribes).toHaveLength(1)
    hub.pendingDescribes.shift()?.()
    await expect(Promise.all([a, b])).resolves.toHaveLength(2)
  })

  it('every answer goes to answer listeners', async () => {
    const { hold } = setup()
    const answers: unknown[] = []
    hold.subscribeAnswers((a) => answers.push(a))
    hold.onActive()
    await settle()
    expect(answers).toEqual([{ authRequired: true, auth: 'signed-in', scopes: ['full'] }])
  })

  it('an aborted held call ends without reaching the hub', async () => {
    const { hub, call, hold } = setup()
    hub.describeAnswer = { authRequired: true, auth: 'refused', scopes: null }
    hold.onActive()
    await settle()
    const abort = new AbortController()
    const done = call('tasks.list', abort.signal)
    abort.abort()
    await expect(done).rejects.toThrow()
    hub.describeAnswer = { authRequired: true, auth: 'signed-in', scopes: ['full'] }
    hold.onActive()
    await settle()
    expect(hub.calls).not.toContain('tasks.list')
  })

  it('a call marked failWhileSignedOut fails at once instead of waiting', async () => {
    const { hub, hold, callNoWait } = setup()
    hub.describeAnswer = { authRequired: true, auth: 'refused', scopes: null }
    hold.onActive()
    await settle()
    await expect(callNoWait('pty.sessionList')).rejects.toMatchObject({
      data: { code: 'UNAUTHORIZED', appCode: SIGNED_OUT }
    })
    expect(hub.calls).not.toContain('pty.sessionList')
    // Refused on the hub: the error is its own, not sent again — the hold still asks.
    hub.describeAnswer = { authRequired: true, auth: 'signed-in', scopes: ['full'] }
    hold.onActive()
    await settle()
    hub.script('pty.sessionList', { refuse: SIGNED_OUT })
    hub.describeAnswer = { authRequired: true, auth: 'refused', scopes: null }
    await expect(callNoWait('pty.sessionList')).rejects.toThrow('refused')
    await settle()
    expect(hold.state()).toBe('signed-out')
  })

  it('a subscription refused for sign-in is subscribed again once signed in', async () => {
    const { hub, hold, untyped } = setup()
    hub.script('tasks.changes', { refuse: SIGNED_OUT })
    hub.describeAnswer = { authRequired: true, auth: 'refused', scopes: null }
    const seen: unknown[] = []
    const errors: unknown[] = []
    const sub = untyped.tasks.changes.subscribe(undefined, {
      onData: (v) => seen.push(v),
      onError: (e) => errors.push(e)
    })
    await settle()
    expect(hold.state()).toBe('signed-out')
    hub.describeAnswer = { authRequired: true, auth: 'signed-in', scopes: ['full'] }
    hold.onActive()
    await settle()
    hub.subscribers[0].next(1)
    expect(seen).toEqual([1])
    expect(errors).toEqual([])
    sub.unsubscribe()
  })
})
