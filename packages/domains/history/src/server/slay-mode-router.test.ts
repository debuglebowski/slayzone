/**
 * history.slayMode: Slay Mode's history per user — sessions with their entries, newest
 * first and paged, undo states kept, other users' sessions never seen or changed, old
 * sessions pruned by the retention setting.
 *
 * Run with: ELECTRON_RUN_AS_NODE=1 ./node_modules/.bin/electron ./node_modules/vitest/vitest.mjs run \
 *   --config packages/shared/test-utils/vitest.harness.config.ts \
 *   packages/domains/history/src/server/slay-mode-router.test.ts
 */
import crypto from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { createTestHarness } from '@slayzone/test-utils'
import { EMPTY_SESSION_META, type SlayModeHistoryEntry } from '../shared/slay-mode'
import { historyRouter } from './history-router'

const h = await createTestHarness()
const projectId = crypto.randomUUID()
h.db
  .prepare('INSERT INTO projects (id, name, color, path) VALUES (?, ?, ?, ?)')
  .run(projectId, 'Alpha', '#000', '/tmp/alpha')
const taskId = crypto.randomUUID()
h.db
  .prepare(
    'INSERT INTO tasks (id, project_id, title, status, priority, "order") VALUES (?, ?, ?, ?, ?, ?)'
  )
  .run(taskId, projectId, 'Fix the build', 'todo', 3, 0)

const callerFor = (userId: string) =>
  historyRouter.createCaller({
    db: h.slayDb,
    principal: { userId, role: 'owner', scopes: ['full'] }
  } as never).slayMode

const entry = (
  kind: SlayModeHistoryEntry['kind'],
  at: number,
  extra: Partial<SlayModeHistoryEntry> = {}
): SlayModeHistoryEntry => ({
  id: crypto.randomUUID(),
  at,
  kind,
  taskId,
  payload: null,
  undo: null,
  undoneAt: null,
  ...extra
})

describe('history.slayMode', () => {
  it("keeps a user's sessions with their entries, newest first; another user sees none", async () => {
    const alice = callerFor(`alice-${crypto.randomUUID()}`)
    const bob = callerFor(`bob-${crypto.randomUUID()}`)
    await alice.startSession({ id: 's1', startedAt: 1_000, meta: EMPTY_SESSION_META })
    await alice.startSession({ id: 's2', startedAt: 2_000, meta: EMPTY_SESSION_META })
    const ack = entry('acknowledge', 2_100)
    const done = entry('done', 2_200, { payload: { from: 'todo', to: 'done' } })
    await alice.addEvents({
      sessionId: 's2',
      events: [ack, done, entry('show', 2_300, { taskId: null })]
    })
    await alice.updateSession({
      id: 's2',
      meta: { ...EMPTY_SESSION_META, slain: 2, done: 1, lengthMinutes: 25 },
      endedAt: 3_000
    })
    await alice.setUndo({ updates: [{ id: done.id, undo: 'undone', undoneAt: 2_500 }] })
    // Bob can write to neither Alice's session nor her entries.
    await bob.addEvents({ sessionId: 's2', events: [entry('slain', 2_400)] })
    await bob.setUndo({ updates: [{ id: ack.id, undo: 'final', undoneAt: 1 }] })
    await bob.updateSession({ id: 's2', meta: EMPTY_SESSION_META, endedAt: 1 })

    const page = await alice.listSessions()
    expect(page.sessions.map((s) => s.id)).toEqual(['s2', 's1'])
    const [s2] = page.sessions
    expect(s2.endedAt).toBe(3_000)
    expect(s2.meta).toMatchObject({ slain: 2, done: 1, lengthMinutes: 25 })
    expect(s2.events.map((e) => [e.kind, e.undo])).toEqual([
      ['acknowledge', null],
      ['done', 'undone'],
      ['show', null]
    ])
    expect(s2.events[1].payload).toEqual({ from: 'todo', to: 'done' })
    expect(s2.titles).toEqual({ [taskId]: 'Fix the build' })
    expect((await bob.listSessions()).sessions).toEqual([])
  })

  it("an app that names no kinds gets only the ones it knows (v0.48's); one that names them gets those", async () => {
    const u = callerFor(`kinds-${crypto.randomUUID()}`)
    const id = `k-${crypto.randomUUID()}`
    await u.startSession({ id, startedAt: 1_000, meta: EMPTY_SESSION_META })
    await u.addEvents({
      sessionId: id,
      events: [
        entry('back-to-todo', 1_100),
        entry('triage', 1_200, { payload: { action: 'accept', to: 'Todo' } }),
        entry('done', 1_300)
      ]
    })
    // An older app throws on a kind it does not know (its History panel's look table).
    const old = await u.listSessions()
    expect(old.sessions[0].events.map((e) => e.kind)).toEqual(['done'])
    const current = await u.listSessions({ kinds: ['back-to-todo', 'triage', 'done'] })
    expect(current.sessions[0].events.map((e) => e.kind)).toEqual([
      'back-to-todo',
      'triage',
      'done'
    ])
    // A kind this hub does not know (an app newer than it) is no error.
    const newer = await u.listSessions({ kinds: ['done', 'from-the-future'] })
    expect(newer.sessions[0].events.map((e) => e.kind)).toEqual(['done'])
  })

  it('pages by start time', async () => {
    const u = callerFor(`pager-${crypto.randomUUID()}`)
    for (let i = 1; i <= 5; i++)
      await u.startSession({
        id: `p${i}-${crypto.randomUUID()}`,
        startedAt: i * 1_000,
        meta: EMPTY_SESSION_META
      })
    const first = await u.listSessions({ limit: 2 })
    expect(first.sessions.map((s) => s.startedAt)).toEqual([5_000, 4_000])
    const second = await u.listSessions({ limit: 2, before: first.nextBefore })
    expect(second.sessions.map((s) => s.startedAt)).toEqual([3_000, 2_000])
    const last = await u.listSessions({ limit: 2, before: second.nextBefore })
    expect(last.sessions.map((s) => s.startedAt)).toEqual([1_000])
    expect(last.nextBefore).toBeNull()
  })

  it('prunes sessions older than the days kept; 0 keeps all', async () => {
    const u = callerFor(`pruner-${crypto.randomUUID()}`)
    const now = Date.now()
    const day = 86_400_000
    await u.startSession({
      id: `old-${crypto.randomUUID()}`,
      startedAt: now - 40 * day,
      meta: EMPTY_SESSION_META
    })
    await u.startSession({
      id: `new-${crypto.randomUUID()}`,
      startedAt: now - 2 * day,
      meta: EMPTY_SESSION_META
    })
    expect(await u.prune({ keepDays: 0 })).toBe(0)
    expect(await u.prune({ keepDays: 30 })).toBe(1)
    expect((await u.listSessions()).sessions).toHaveLength(1)
  })
})
