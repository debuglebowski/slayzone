/**
 * "May this user use this computer" is asked before every hub → computer request
 * (each keystroke). A yes is reused until the computer's ownership changes; a no is
 * never reused (a computer just enrolled or claimed must work at once).
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { SlayzoneDb } from '@slayzone/platform'
import { computerOwnershipChanged } from '@slayzone/computers/server'
import { mayUseComputer, OWNED_COMPUTER_TTL_MS } from './computer-access'

function fakeDb(owners: Record<string, string | null>) {
  const get = vi.fn(async (_sql: string, params: unknown[]) => {
    const id = params[0] as string
    return id in owners ? { owner_user_id: owners[id] } : undefined
  })
  return { db: { get } as unknown as SlayzoneDb, get, owners }
}
const as = (userId: string) => ({ authRequired: true, principal: { userId } })

afterEach(() => vi.useRealTimers())

describe('mayUseComputer', () => {
  it('asks the database once for an owner, then reuses the yes', async () => {
    const { db, get } = fakeDb({ c1: 'u1' })
    expect(await mayUseComputer(db, as('u1'), 'c1')).toBe(true)
    expect(await mayUseComputer(db, as('u1'), 'c1')).toBe(true)
    expect(get).toHaveBeenCalledTimes(1)
  })

  it('never reuses a no', async () => {
    const { db, get, owners } = fakeDb({ c2: null })
    expect(await mayUseComputer(db, as('u1'), 'c2')).toBe(false)
    owners.c2 = 'u1'
    expect(await mayUseComputer(db, as('u1'), 'c2')).toBe(true)
    expect(get).toHaveBeenCalledTimes(2)
  })

  it('is per user', async () => {
    const { db } = fakeDb({ c3: 'u1' })
    expect(await mayUseComputer(db, as('u1'), 'c3')).toBe(true)
    expect(await mayUseComputer(db, as('u2'), 'c3')).toBe(false)
  })

  it('drops every yes when a computer changes hands', async () => {
    const { db, get, owners } = fakeDb({ c4: 'u1' })
    expect(await mayUseComputer(db, as('u1'), 'c4')).toBe(true)
    owners.c4 = 'u2'
    computerOwnershipChanged()
    expect(await mayUseComputer(db, as('u1'), 'c4')).toBe(false)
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
    expect(await mayUseComputer(db, as('u1'), 'c5')).toBe(true)
    ;(db as { get: typeof db.get }).get = original as typeof db.get
    expect(await mayUseComputer(db, as('u1'), 'c5')).toBe(false)
  })

  it('a yes expires after its TTL', async () => {
    vi.useFakeTimers()
    const { db, get } = fakeDb({ c6: 'u1' })
    await mayUseComputer(db, as('u1'), 'c6')
    vi.advanceTimersByTime(OWNED_COMPUTER_TTL_MS + 1)
    await mayUseComputer(db, as('u1'), 'c6')
    expect(get).toHaveBeenCalledTimes(2)
  })

  it('no login: yes without a query; no principal: no', async () => {
    const { db, get } = fakeDb({ c7: 'u1' })
    expect(await mayUseComputer(db, { authRequired: false, principal: null }, 'c7')).toBe(true)
    expect(await mayUseComputer(db, { authRequired: true, principal: null }, 'c7')).toBe(false)
    expect(get).not.toHaveBeenCalled()
  })
})
