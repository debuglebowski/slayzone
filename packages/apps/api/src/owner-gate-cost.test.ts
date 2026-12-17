/**
 * What the owner gate's board filter costs (T5): `task.loadBoardData`'s output cut for
 * a 2.4k-task board takes a few DB-worker messages, not ~3 per task, and a filter that
 * is slow anyway leaves one diagnostic event (rows, DB calls, ms).
 *
 * Run with: ELECTRON_RUN_AS_NODE=1 ./node_modules/.bin/electron node_modules/vitest/vitest.mjs run \
 *   --config packages/shared/test-utils/vitest.harness.config.ts \
 *   packages/apps/api/src/owner-gate-cost.test.ts
 */
import { describe, expect, test } from 'vitest'
import { createTestHarness } from '../../../shared/test-utils/ipc-harness.js'
import { createAccessScope, resource, roleOn, type AccessRequest } from './access'
import { meteredDb, slowOwnerFilterEvent, SLOW_OWNER_FILTER_MS } from './owner-gate'
import { TRPC_OWNER_POLICY } from './owner-policy'

const h = await createTestHarness()
const sql = (s: string, ...p: unknown[]): void => void h.db.prepare(s).run(...p)

const OWNER = 'cost-owner'
const MEMBER = 'cost-member'
const TASKS = 2_400
sql(
  `INSERT INTO projects (id, name, color, owner_user_id) VALUES ('cp0', 'c0', '#1', ?), ('cp1', 'c1', '#2', ?)`,
  OWNER,
  OWNER
)
sql(`INSERT INTO project_members (project_id, user_id, role) VALUES ('cp0', ?, 'view')`, MEMBER)
const ids: string[] = []
for (let i = 0; i < TASKS; i++) {
  const id = `ct${i}`
  ids.push(id)
  sql(
    `INSERT INTO tasks (id, project_id, title, created_by_user_id, visibility, parent_id) VALUES (?, ?, ?, ?, ?, ?)`,
    id,
    i % 2 ? 'cp1' : 'cp0',
    id,
    OWNER,
    i % 7 === 0 ? 'private' : 'project',
    i % 5 === 0 && i > 0 ? `ct${i - 1}` : null
  )
}

const board = {
  tasks: ids.map((id) => ({ id })),
  projects: [{ id: 'cp0' }, { id: 'cp1' }],
  tags: [],
  taskTags: Object.fromEntries(ids.map((id) => [id, []])),
  blockedTaskIds: ids.filter((_, i) => i % 11 === 0),
  nextTaskIds: Object.fromEntries(ids.slice(0, 200).map((id, i) => [id, ids[i + 1] ?? null])),
  archivedExcluded: true
}
const req = (userId: string): AccessRequest => ({
  authRequired: true,
  principal: { userId }
})
const filter = TRPC_OWNER_POLICY['task.loadBoardData']!.output!

describe('task.loadBoardData: the output cut of a 2.4k-task board', () => {
  test.each([OWNER, MEMBER])(
    '%s: a few DB messages, the same cut as one by one',
    async (userId) => {
      const meter = meteredDb(h.slayDb)
      const started = performance.now()
      const out = (await filter(board, createAccessScope(meter.db, req(userId)))) as typeof board
      const ms = performance.now() - started

      // What the cut was before batching: each task decided alone.
      const one = meteredDb(h.slayDb)
      const oneStarted = performance.now()
      const expected: string[] = []
      for (const id of ids) {
        if ((await roleOn(one.db, req(userId), resource('task', id))) !== null) expected.push(id)
      }
      const oneMs = performance.now() - oneStarted
      console.log(
        `[owner-gate cost] ${userId}: ${TASKS} tasks, batched ${meter.calls()} DB calls in ${ms.toFixed(1)} ms; one by one ${one.calls()} DB calls in ${oneMs.toFixed(1)} ms`
      )
      expect(out.tasks.map((t) => t.id)).toEqual(expected)
      expect(Object.keys(out.taskTags)).toEqual(expected)
      // 5 chunks of chain + projects + members, nothing per row.
      expect(meter.calls()).toBeLessThanOrEqual(12)
    }
  )
})

describe('slowOwnerFilterEvent: only a slow filter leaves a diagnostic', () => {
  test('fast: nothing', () => {
    expect(
      slowOwnerFilterEvent('task.loadBoardData', board, 7, SLOW_OWNER_FILTER_MS - 1)
    ).toBeNull()
  })
  test('slow: path, rows, DB calls and ms', () => {
    const event = slowOwnerFilterEvent('task.loadBoardData', board, 7, 250.4)
    expect(event).toMatchObject({
      level: 'warn',
      event: 'owner_gate.slow_output_filter',
      payload: { path: 'task.loadBoardData', rows: TASKS, dbCalls: 7, ms: 250 }
    })
  })
  test('a plain list counts its rows', () => {
    expect(slowOwnerFilterEvent('x', [1, 2, 3], 1, 500)?.payload).toMatchObject({ rows: 3 })
  })
})
