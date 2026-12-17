/**
 * Computer heartbeats (T5): every 15 s in memory, in the database only when a
 * computer connects, every few minutes after, and when it goes away — while every
 * reader of `last_seen_at` / `health_json` through the store still sees the latest.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { SlayzoneDb } from '@slayzone/platform'
import {
  createHeartbeatPersister,
  flushComputerHeartbeats,
  setComputerHeartbeats,
  withLatestHeartbeat
} from './heartbeats'
import { getComputer, listComputers, registerComputer, revokeComputer } from './store'
import { createMigratedDb, type TestDb } from './test-db'

const EVERY = 300_000
let t: TestDb
let writes: number
let db: SlayzoneDb

beforeEach(async () => {
  t = createMigratedDb()
  writes = 0
  db = Object.create(t.db) as SlayzoneDb
  db.run = (sql, params) => {
    if (/UPDATE computers SET health_json/.test(sql)) writes++
    return t.db.run(sql, params)
  }
  await registerComputer(t.db, {
    id: 'c1',
    name: 'one',
    platform: 'darwin',
    version: '1',
    capabilities: {},
    now: 0
  })
})
afterEach(() => {
  setComputerHeartbeats(null)
  t.close()
})

const stored = () =>
  t.raw.prepare('SELECT last_seen_at, health_json FROM computers WHERE id = ?').get('c1') as {
    last_seen_at: number
    health_json: string | null
  }
const health = (n: number) => ({ live: n })

describe('createHeartbeatPersister', () => {
  it('writes the first beat, then at most once per interval', async () => {
    const beats = createHeartbeatPersister({ db, persistEveryMs: EVERY })
    const t0 = 10_000_000
    beats.record('c1', health(1), t0)
    await beats.idle()
    expect(writes).toBe(1)
    expect(stored()).toEqual({ last_seen_at: t0, health_json: JSON.stringify(health(1)) })
    for (let i = 1; i < 20; i++) beats.record('c1', health(i + 1), t0 + i * 15_000)
    await beats.idle()
    expect(writes).toBe(1)
    expect(beats.latest('c1')).toEqual({
      last_seen_at: t0 + 19 * 15_000,
      health_json: JSON.stringify(health(20))
    })
    beats.record('c1', health(99), t0 + EVERY)
    await beats.idle()
    expect(writes).toBe(2)
    expect(stored().last_seen_at).toBe(t0 + EVERY)
  })

  it('flush: writes the latest beat; the next connection writes its first at once', async () => {
    const beats = createHeartbeatPersister({ db, persistEveryMs: EVERY })
    beats.record('c1', health(1), 1_000)
    beats.record('c1', health(2), 16_000)
    await beats.flush('c1')
    expect(writes).toBe(2)
    expect(stored()).toEqual({ last_seen_at: 16_000, health_json: JSON.stringify(health(2)) })
    await beats.flush('c1') // nothing newer: no write
    expect(writes).toBe(2)
    beats.record('c1', health(3), 31_000)
    await beats.idle()
    expect(writes).toBe(3)
  })

  it('an older beat never moves the latest back', async () => {
    const beats = createHeartbeatPersister({ db, persistEveryMs: EVERY })
    beats.record('c1', health(2), 20_000)
    beats.record('c1', health(1), 10_000)
    expect(beats.latest('c1')?.last_seen_at).toBe(20_000)
    await beats.idle()
    expect(stored().last_seen_at).toBe(20_000)
  })

  it('flushAll writes every computer with an unsaved beat', async () => {
    const beats = createHeartbeatPersister({ db, persistEveryMs: EVERY })
    beats.record('c1', health(1), 1_000)
    beats.record('c1', health(2), 2_000)
    await beats.flushAll()
    expect(stored().last_seen_at).toBe(2_000)
  })
})

describe('readers through the store see the latest beat', () => {
  it('getComputer and listComputers', async () => {
    const beats = createHeartbeatPersister({ db, persistEveryMs: EVERY })
    setComputerHeartbeats(beats)
    beats.record('c1', health(1), 1_000)
    beats.record('c1', health(2), 2_000)
    await beats.idle()
    expect(stored().last_seen_at).toBe(1_000)
    expect((await getComputer(t.db, 'c1'))?.last_seen_at).toBe(2_000)
    expect((await getComputer(t.db, 'c1'))?.health_json).toBe(JSON.stringify(health(2)))
    expect((await listComputers(t.db)).find((c) => c.id === 'c1')?.last_seen_at).toBe(2_000)
    expect(withLatestHeartbeat('c1', { last_seen_at: 1_000, health_json: null })).toEqual({
      last_seen_at: 2_000,
      health_json: JSON.stringify(health(2))
    })
  })

  it('a revoked computer keeps what the database has', async () => {
    const beats = createHeartbeatPersister({ db, persistEveryMs: EVERY })
    setComputerHeartbeats(beats)
    beats.record('c1', health(1), 1_000)
    await beats.idle()
    await revokeComputer(t.db, 'c1')
    beats.record('c1', health(2), 2_000)
    const row = (await listComputers(t.db, { includeRevoked: true })).find((c) => c.id === 'c1')
    expect(row?.last_seen_at).toBe(1_000)
  })

  it('a database value newer than memory wins', () => {
    const beats = createHeartbeatPersister({ db, persistEveryMs: EVERY })
    setComputerHeartbeats(beats)
    beats.record('c1', health(1), 1_000)
    expect(withLatestHeartbeat('c1', { last_seen_at: 5_000, health_json: 'x' })).toEqual({
      last_seen_at: 5_000,
      health_json: 'x'
    })
  })
})

describe('flushComputerHeartbeats (the hub stopping)', () => {
  it('settles once every latest beat is in the row, writes in flight included', async () => {
    const beats = createHeartbeatPersister({ db, persistEveryMs: EVERY })
    setComputerHeartbeats(beats)
    beats.record('c1', health(1), 1_000) // its write is in flight
    beats.record('c1', health(2), 2_000) // memory only
    await flushComputerHeartbeats()
    expect(stored()).toEqual({ last_seen_at: 2_000, health_json: JSON.stringify(health(2)) })
  })
  it('without a persister: nothing to wait for', async () => {
    setComputerHeartbeats(null)
    await expect(flushComputerHeartbeats()).resolves.toBeUndefined()
  })
})
