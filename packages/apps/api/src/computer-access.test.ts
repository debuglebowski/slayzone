/**
 * "May this user use this computer" is asked before every hub → computer request
 * (each keystroke): the hub's placement keeps a cache for it (`createComputerUseCache`).
 * A yes is reused until the computer's ownership changes; a no is never reused (a
 * computer just enrolled or claimed must work at once). Every other decision
 * (`mayUseComputer`, `mayManageComputer`) reads the owner fresh.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { SlayzoneDb } from '@slayzone/platform'
import { computerOwnershipChanged } from '@slayzone/computers/server'
import {
  createComputerUseCache,
  mayManageComputer,
  mayUseComputer,
  OWNED_COMPUTER_TTL_MS
} from './computer-access'

function fakeDb(owners: Record<string, string | null>) {
  const get = vi.fn(async (_sql: string, params: unknown[]) => {
    const id = params[0] as string
    return id in owners ? { owner_user_id: owners[id] } : undefined
  })
  return { db: { get } as unknown as SlayzoneDb, get, owners }
}
const as = (userId: string) => ({ authRequired: true, principal: { userId } })
/** One cache per database, as the hub's placement holds one for its database. */
const caches = new WeakMap<SlayzoneDb, ReturnType<typeof createComputerUseCache>>()
function cachedUse(
  db: SlayzoneDb,
  req: ReturnType<typeof as> | { authRequired: boolean; principal: null },
  computerId: string
) {
  let cache = caches.get(db)
  if (!cache) {
    cache = createComputerUseCache(db)
    caches.set(db, cache)
  }
  return cache(req, computerId)
}

afterEach(() => vi.useRealTimers())

describe('createComputerUseCache', () => {
  it('asks the database once for an owner, then reuses the yes', async () => {
    const { db, get } = fakeDb({ c1: 'u1' })
    expect(await cachedUse(db, as('u1'), 'c1')).toBe(true)
    expect(await cachedUse(db, as('u1'), 'c1')).toBe(true)
    expect(get).toHaveBeenCalledTimes(1)
  })

  it('never reuses a no', async () => {
    const { db, get, owners } = fakeDb({ c2: null })
    expect(await cachedUse(db, as('u1'), 'c2')).toBe(false)
    owners.c2 = 'u1'
    expect(await cachedUse(db, as('u1'), 'c2')).toBe(true)
    expect(get).toHaveBeenCalledTimes(2)
  })

  it('is per user', async () => {
    const { db } = fakeDb({ c3: 'u1' })
    expect(await cachedUse(db, as('u1'), 'c3')).toBe(true)
    expect(await cachedUse(db, as('u2'), 'c3')).toBe(false)
  })

  it('drops every yes when a computer changes hands', async () => {
    const { db, get, owners } = fakeDb({ c4: 'u1' })
    expect(await cachedUse(db, as('u1'), 'c4')).toBe(true)
    owners.c4 = 'u2'
    computerOwnershipChanged()
    expect(await cachedUse(db, as('u1'), 'c4')).toBe(false)
    expect(get).toHaveBeenCalledTimes(2)
  })

  it('a change during the lookup is not cached over', async () => {
    const { db, owners } = fakeDb({ c5: 'u1' })
    const original = db.get.bind(db)
    ;(db as { get: typeof db.get }).get = (async (sql: string, params: unknown[]) => {
      const row = await original(sql, params)
      owners.c5 = 'u2'
      computerOwnershipChanged()
      return row
    }) as typeof db.get
    expect(await cachedUse(db, as('u1'), 'c5')).toBe(true)
    ;(db as { get: typeof db.get }).get = original as typeof db.get
    expect(await cachedUse(db, as('u1'), 'c5')).toBe(false)
  })

  it('a yes expires after its TTL', async () => {
    vi.useFakeTimers()
    const { db, get } = fakeDb({ c6: 'u1' })
    await cachedUse(db, as('u1'), 'c6')
    vi.advanceTimersByTime(OWNED_COMPUTER_TTL_MS + 1)
    await cachedUse(db, as('u1'), 'c6')
    expect(get).toHaveBeenCalledTimes(2)
  })

  it('no login: yes without a query; no principal: no', async () => {
    const { db, get } = fakeDb({ c7: 'u1' })
    expect(await cachedUse(db, { authRequired: false, principal: null }, 'c7')).toBe(true)
    expect(await cachedUse(db, { authRequired: true, principal: null }, 'c7')).toBe(false)
    expect(get).not.toHaveBeenCalled()
  })
})

describe('decisions outside the keystroke path read the owner fresh', () => {
  it('a yes cached for keystrokes never decides management or use elsewhere', async () => {
    const { db, owners } = fakeDb({ c8: 'u1' })
    expect(await cachedUse(db, as('u1'), 'c8')).toBe(true)
    // An owner change no generation saw (another database, a test reset, a write
    // made some other way): only the keystroke cache may lag, for its TTL.
    owners.c8 = 'u2'
    expect(await mayUseComputer(db, as('u1'), 'c8')).toBe(false)
    expect(await mayManageComputer(db, as('u1'), 'c8')).toBe(false)
  })

  it('another database with the same ids is never answered from this one', async () => {
    const mine = fakeDb({ c9: 'u1' })
    const theirs = fakeDb({ c9: 'u2' })
    expect(await mayManageComputer(mine.db, as('u1'), 'c9')).toBe(true)
    expect(await mayManageComputer(theirs.db, as('u1'), 'c9')).toBe(false)
    expect(await cachedUse(mine.db, as('u1'), 'c9')).toBe(true)
    expect(await cachedUse(theirs.db, as('u1'), 'c9')).toBe(false)
  })
})
