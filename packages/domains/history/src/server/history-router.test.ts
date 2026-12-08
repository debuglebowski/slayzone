/**
 * history.listForTask answers each app only the event kinds it can draw. An app before
 * the `kinds` option switches over a closed set of kinds and throws on any other (its
 * History panel goes blank), so a hub sends it only LEGACY_ACTIVITY_EVENT_KINDS; an app
 * that sends `kinds` gets those.
 *
 * Run with: ELECTRON_RUN_AS_NODE=1 ./node_modules/.bin/electron ./node_modules/vitest/vitest.mjs run \
 *   --config packages/shared/test-utils/vitest.harness.config.ts \
 *   packages/domains/history/src/server/history-router.test.ts
 */
import crypto from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { createTestHarness } from '../../../../shared/test-utils/ipc-harness.js'
import {
  ACTIVITY_EVENT_KINDS,
  LEGACY_ACTIVITY_EVENT_KINDS,
  type ActivityEventKind
} from '../shared/types'
import { historyRouter } from './history-router'
import { recordActivityEvent } from './recorder'

const h = await createTestHarness()
const projectId = crypto.randomUUID()
h.db
  .prepare('INSERT INTO projects (id, name, color, path) VALUES (?, ?, ?, ?)')
  .run(projectId, 'Alpha', '#000', '/tmp/alpha')

const ctx = { db: h.slayDb, principal: { userId: 'u1', role: 'owner', scopes: ['full'] } } as never
const history = historyRouter.createCaller(ctx)

/** A task whose history holds one event of each kind, oldest first. */
function taskWith(kinds: readonly ActivityEventKind[]): string {
  const taskId = crypto.randomUUID()
  h.db
    .prepare(
      'INSERT INTO tasks (id, project_id, title, status, priority, "order") VALUES (?, ?, ?, ?, ?, ?)'
    )
    .run(taskId, projectId, 'T', 'todo', 3, 0)
  for (const kind of kinds) {
    recordActivityEvent(h.db, {
      entityType: 'task',
      entityId: taskId,
      projectId,
      taskId,
      kind,
      actorType: 'user',
      source: 'task',
      summary: kind
    })
  }
  return taskId
}

const kindsOf = (r: { events: { kind: string }[] }): string[] => r.events.map((e) => e.kind).sort()

describe('history.listForTask event kinds', () => {
  it('an app that names no kinds gets only the kinds every app can draw', async () => {
    const taskId = taskWith(['task.created', 'task.estimate_changed', 'task.triaged'])
    expect(kindsOf(await history.listForTask({ taskId }))).toEqual(['task.created'])
  })

  it('an app that names its kinds gets exactly those', async () => {
    const taskId = taskWith(['task.created', 'task.estimate_changed', 'task.triaged'])
    const all = await history.listForTask({ taskId, options: { kinds: [...ACTIVITY_EVENT_KINDS] } })
    expect(kindsOf(all)).toEqual(['task.created', 'task.estimate_changed', 'task.triaged'])
    const some = await history.listForTask({ taskId, options: { kinds: ['task.triaged'] } })
    expect(kindsOf(some)).toEqual(['task.triaged'])
  })

  it('a kind this hub does not know is no error, it just matches nothing', async () => {
    const taskId = taskWith(['task.created'])
    const r = await history.listForTask({
      taskId,
      options: { kinds: ['task.created', 'task.from_the_future'] }
    })
    expect(kindsOf(r)).toEqual(['task.created'])
  })

  it('pages over the filtered events: a hidden kind takes no room on a page', async () => {
    const taskId = taskWith(['task.created', 'task.triaged', 'task.title_changed', 'task.triaged'])
    const page1 = await history.listForTask({ taskId, options: { limit: 1 } })
    expect(page1.events).toHaveLength(1)
    const page2 = await history.listForTask({
      taskId,
      options: { limit: 1, before: page1.nextCursor }
    })
    expect(page2.events).toHaveLength(1)
    expect(page2.nextCursor).toBeNull()
    expect(kindsOf({ events: [...page1.events, ...page2.events] })).toEqual([
      'task.created',
      'task.title_changed'
    ])
  })

  it('the legacy kinds are a subset of all kinds, and miss the ones added since', () => {
    for (const k of LEGACY_ACTIVITY_EVENT_KINDS) expect(ACTIVITY_EVENT_KINDS).toContain(k)
    expect(LEGACY_ACTIVITY_EVENT_KINDS).not.toContain('task.estimate_changed')
    expect(LEGACY_ACTIVITY_EVENT_KINDS).not.toContain('task.triaged')
  })
})
