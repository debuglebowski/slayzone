/**
 * Input to a terminal (`pty.write`, `pty.resize`) is checked against its owner on
 * every call — each keystroke. On one socket the decision is reused for a few
 * seconds (as a live stream does, `STREAM_DECISION_TTL_MS`), and dropped at once on
 * an access change (`invalidateAccessCache`, or a task change naming its task).
 */
import { afterEach, describe, expect, test, vi } from 'vitest'
import { setAuthGate, type TrpcContext } from '@slayzone/trpc-server'
import { invalidateAccessCache, invalidateTaskAccess } from './access'
import { checkOwnership, STREAM_DECISION_TTL_MS } from './owner-gate'

function fakeDb(owner: () => string) {
  // A tab the owner opened, in a task they created, in their project.
  const get = vi.fn(async () => ({ owner_user_id: owner() }))
  const all = vi.fn(async (sql: string) =>
    sql.includes('WITH RECURSIVE chain')
      ? [
          {
            id: 't1',
            project_id: 'p1',
            visibility: 'project',
            created_by_user_id: owner(),
            assignee_user_id: null,
            grants: '[]'
          }
        ]
      : []
  )
  return { db: { get, all } as unknown as TrpcContext['db'], get }
}

const ctxOf = (db: TrpcContext['db'], userId: string) =>
  ({ db, principal: { userId }, dataRoot: '/nonexistent' }) as unknown as TrpcContext

const write = (ctx: TrpcContext, path = 'pty.write') =>
  checkOwnership({
    ctx,
    path,
    type: 'mutation',
    getRawInput: async () => ({ sessionId: 't1:tab1', data: 'x' })
  })

afterEach(() => {
  setAuthGate(() => false)
  vi.useRealTimers()
})

describe('terminal input owner checks', () => {
  test('one socket: decided once, reused for the next keystrokes', async () => {
    setAuthGate(() => true)
    const { db, get } = fakeDb(() => 'u-a')
    const ctx = ctxOf(db, 'u-a')
    await write(ctx)
    const asked = get.mock.calls.length
    expect(asked).toBeGreaterThan(0)
    await write(ctx)
    await write(ctx, 'pty.resize')
    expect(get.mock.calls.length).toBe(asked)
  })

  test('another socket of the same user decides for itself', async () => {
    setAuthGate(() => true)
    const { db, get } = fakeDb(() => 'u-a')
    await write(ctxOf(db, 'u-a'))
    const asked = get.mock.calls.length
    await write(ctxOf(db, 'u-a'))
    expect(get.mock.calls.length).toBe(asked * 2)
  })

  test('an access change, or the TTL, decides again', async () => {
    setAuthGate(() => true)
    vi.useFakeTimers()
    let owner = 'u-a'
    const { db } = fakeDb(() => owner)
    const ctx = ctxOf(db, 'u-a')
    await write(ctx)
    owner = 'u-b'
    invalidateAccessCache()
    await expect(write(ctx)).rejects.toMatchObject({ code: 'NOT_FOUND' })
    // A refusal is reused for at most 1s (the scope's negative TTL).
    owner = 'u-a'
    vi.advanceTimersByTime(1_001)
    await write(ctx)
    owner = 'u-b'
    vi.advanceTimersByTime(STREAM_DECISION_TTL_MS + 1)
    await expect(write(ctx)).rejects.toMatchObject({ code: 'NOT_FOUND' })
  })

  test("a task's parent, project or visibility changing revokes on the next keystroke", async () => {
    setAuthGate(() => true)
    let owner = 'u-a'
    const { db } = fakeDb(() => owner)
    const ctx = ctxOf(db, 'u-a')
    await write(ctx)
    // Moved away (the task's chain now ends in someone else's project): no access-cache
    // bump, only the task change T5 logs (`task:access-changed`).
    owner = 'u-b'
    invalidateTaskAccess(['t1'])
    await expect(write(ctx)).rejects.toMatchObject({ code: 'NOT_FOUND' })
  })

  test('any other mutation is decided per call, as before', async () => {
    setAuthGate(() => true)
    const { db, get } = fakeDb(() => 'u-a')
    const ctx = ctxOf(db, 'u-a')
    await write(ctx, 'pty.kill')
    const asked = get.mock.calls.length
    await write(ctx, 'pty.kill')
    expect(get.mock.calls.length).toBe(asked * 2)
  })
})
