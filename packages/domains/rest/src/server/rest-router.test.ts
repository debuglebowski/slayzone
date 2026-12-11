/**
 * rest: SuperSlay's rest log per user — entries opened, heard from and closed, other
 * users' never seen or changed — and the rest state the hub computes from it and the
 * user's SuperSlay setting, pushed again when the log changes.
 *
 * Run with: ELECTRON_RUN_AS_NODE=1 ./node_modules/.bin/electron ./node_modules/vitest/vitest.mjs run \
 *   --config packages/shared/test-utils/vitest.harness.config.ts \
 *   packages/domains/rest/src/server/rest-router.test.ts
 */
import crypto from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { createTestHarness } from '@slayzone/test-utils'
import { SettingsService } from '@slayzone/settings-core/server'
import { REST_STALE_MS } from '../shared'
import { restRouter, type RestStateAt } from './rest-router'

const h = await createTestHarness()
const MIN = 60_000

const callerFor = (userId: string) =>
  restRouter.createCaller({
    db: h.slayDb,
    principal: { userId, role: 'owner', scopes: ['full'] }
  } as never)

const user = () => `u-${crypto.randomUUID()}`

/** Slaying from `start` to `now`, heard from every minute (as a client beats). */
async function slay(caller: ReturnType<typeof callerFor>, start: number, now: number) {
  const id = crypto.randomUUID()
  await caller.log.open({ id, kind: 'slaying', start })
  for (let t = start + MIN; t <= now; t += MIN) await caller.log.touch({ ids: [id], at: t })
  await caller.log.touch({ ids: [id], at: now })
  return id
}
const uid = () => crypto.randomUUID()

describe('rest.log', () => {
  it("keeps a user's entries; another user sees and closes none of them", async () => {
    const aliceId = user()
    const alice = callerFor(aliceId)
    const bob = callerFor(user())
    const now = Date.now()
    const slaying = uid()
    await alice.log.open({ id: slaying, kind: 'slaying', start: now - 2 * MIN })
    await alice.log.open({
      id: uid(),
      kind: 'break',
      start: now - 30 * MIN,
      end: now - 20 * MIN,
      breakId: 'walk',
      reason: 'full'
    })
    // The same id again: nothing.
    await alice.log.open({ id: slaying, kind: 'away', start: now })

    expect(await bob.log.list({ since: 0 })).toEqual([])
    await bob.log.close({ id: slaying, end: now })

    const log = await alice.log.list({ since: 0 })
    expect(log.map((e) => [e.kind, e.end === null])).toEqual([
      ['break', false],
      ['slaying', true]
    ])
    expect(log[0]).toMatchObject({ breakId: 'walk', reason: 'full', end: now - 20 * MIN })

    await alice.log.close({ id: slaying, end: now })
    // Closed once: a second close leaves it.
    await alice.log.close({ id: slaying, end: now + MIN })
    expect((await alice.log.list({ since: 0 })).at(-1)?.end).toBe(now)
  })

  it('the heartbeat moves an entry still going; the list leaves out what ended before `since`', async () => {
    const alice = callerFor(user())
    const now = Date.now()
    const a = uid()
    await alice.log.open({ id: a, kind: 'slaying', start: now - 2 * MIN })
    await alice.log.touch({ ids: [a], at: now - MIN })
    await alice.log.open({ id: uid(), kind: 'away', start: now - 200 * MIN, end: now - 190 * MIN })
    const log = await alice.log.list({ since: now - 120 * MIN })
    expect(log).toHaveLength(1)
    expect(log[0].seenAt).toBe(now - MIN)
  })
})

describe('rest.log: away, opened when the computer was last used', () => {
  it('is heard from from when it was opened', async () => {
    const alice = callerFor(user())
    const now = Date.now()
    const a = uid()
    await alice.log.open({ id: a, kind: 'away', start: now - 10 * MIN, seenAt: now - MIN })
    await alice.log.touch({ ids: [a], at: now })
    expect((await alice.log.list({ since: 0 }))[0]).toMatchObject({
      start: now - 10 * MIN,
      seenAt: now
    })
  })
})

describe('rest.log: an entry not heard from', () => {
  it('stays ended when last heard from: a late heartbeat or close does not count the silence', async () => {
    const alice = callerFor(user())
    const now = Date.now()
    const a = uid()
    const b = uid()
    const start = now - 60 * MIN
    await alice.log.open({ id: a, kind: 'slaying', start })
    await alice.log.open({ id: b, kind: 'slaying', start })
    await alice.log.touch({ ids: [a], at: now })
    await alice.log.close({ id: b, end: now })
    const log = await alice.log.list({ since: 0 })
    expect(log.find((e) => e.id === a)).toMatchObject({ seenAt: start, end: null })
    expect(log.find((e) => e.id === b)).toMatchObject({ end: start })
  })
})

describe('rest.state', () => {
  it('Smart: the meter from the log and the user’s setting', async () => {
    const id = user()
    const alice = callerFor(id)
    await SettingsService.forDatabase(h.slayDb)
      .forUser(id)
      .set(
        'superslay',
        JSON.stringify({ rest: { rhythm: 'smart', smart: { fullAfterMinutes: 60 } } })
      )
    const now = Date.now()
    await slay(alice, now - 30 * MIN, now)
    const { state } = await alice.state({ timeZone: 'UTC' })
    expect(state.rhythm).toBe('smart')
    expect(state.level).toBeCloseTo(0.5, 2)
    expect(state.untilBreakMs).toBeGreaterThan(29 * MIN)
  })

  it('a client no longer heard from stops filling the meter', async () => {
    const id = user()
    const alice = callerFor(id)
    await SettingsService.forDatabase(h.slayDb)
      .forUser(id)
      .set(
        'superslay',
        JSON.stringify({ rest: { rhythm: 'smart', smart: { fullAfterMinutes: 60 } } })
      )
    const now = Date.now()
    await alice.log.open({ id: uid(), kind: 'slaying', start: now - REST_STALE_MS - 31 * MIN })
    const { state } = await alice.state({ timeZone: 'UTC' })
    // Seen only at its start, 30-odd minutes before: it ended there, nothing filled.
    expect(state.level).toBe(0)
  })

  it('Off with nothing set before rhythms: the old No limit', async () => {
    const id = user()
    await SettingsService.forDatabase(h.slayDb)
      .forUser(id)
      .set('superslay', JSON.stringify({ sessionMinutes: 0 }))
    const { state } = await callerFor(id).state({ timeZone: 'UTC' })
    expect(state).toMatchObject({ rhythm: 'off', level: null, due: null })
  })

  it('onState sends the state, and again when the log changes', async () => {
    const id = user()
    const alice = callerFor(id)
    const got: RestStateAt[] = []
    const sub = (await alice.onState({ timeZone: 'UTC' })) as unknown as {
      subscribe: (o: { next: (v: RestStateAt) => void }) => { unsubscribe: () => void }
    }
    const handle = sub.subscribe({ next: (v) => got.push(v) })
    await expect.poll(() => got.length).toBe(1)
    await alice.log.open({ id: uid(), kind: 'skipped', start: Date.now(), end: Date.now() + MIN })
    await expect.poll(() => got.length).toBeGreaterThanOrEqual(2)
    // Bob's writes are not Alice's.
    const before = got.length
    await callerFor(user()).log.open({ id: uid(), kind: 'slaying', start: Date.now() })
    await new Promise((r) => setTimeout(r, 50))
    expect(got.length).toBe(before)
    handle.unsubscribe()
  })
})
