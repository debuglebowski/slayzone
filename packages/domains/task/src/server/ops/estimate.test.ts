/**
 * Task estimates (projects-contracts estimates.ts, v241): `tasks.task_size_estimate` (v261 name) is set at
 * create, written / cleared by updates, kept by a duplicate, and read back on the row.
 *
 * Run with: ./node_modules/.bin/vitest run \
 *   --config packages/shared/test-utils/vitest.harness.config.ts \
 *   packages/domains/task/src/server/ops/estimate.test.ts
 */
import crypto from 'node:crypto'
import { expect, test } from 'vitest'
import { createTestHarness } from '../../../../../shared/test-utils/ipc-harness.js'
import { createTaskOp } from './create.js'
import { duplicateTaskOp } from './duplicate.js'
import { getTaskOp } from './get.js'
import { InvalidTaskUpdateError, updateTask } from './shared.js'

const h = await createTestHarness()
const projectId = crypto.randomUUID()
h.db
  .prepare(
    'INSERT INTO projects (id, name, color, path, columns_config, estimate_scale) VALUES (?, ?, ?, ?, ?, ?)'
  )
  .run(projectId, 'Proj', '#000', '/tmp/proj', JSON.stringify([]), 'fibonacci')

test('a new task has no task size estimate unless given one', async () => {
  const plain = await createTaskOp(h.slayDb, { projectId, title: 'Plain' }, {})
  expect(plain?.task_size_estimate).toBeNull()
  const sized = await createTaskOp(h.slayDb, { projectId, title: 'Sized', taskSizeEstimate: 5 }, {})
  expect(sized?.task_size_estimate).toBe(5)
})

test('an update writes and clears the estimate', async () => {
  const t = await createTaskOp(h.slayDb, { projectId, title: 'Upd' }, {})
  expect((await updateTask(h.slayDb, { id: t!.id, taskSizeEstimate: 8 }))?.task_size_estimate).toBe(
    8
  )
  // Another field leaves it alone.
  expect((await updateTask(h.slayDb, { id: t!.id, title: 'Renamed' }))?.task_size_estimate).toBe(8)
  expect(
    (await updateTask(h.slayDb, { id: t!.id, taskSizeEstimate: null }))?.task_size_estimate
  ).toBeNull()
})

test('an out-of-range estimate is refused', async () => {
  const t = await createTaskOp(h.slayDb, { projectId, title: 'Bad' }, {})
  await expect(updateTask(h.slayDb, { id: t!.id, taskSizeEstimate: 0 })).rejects.toBeInstanceOf(
    InvalidTaskUpdateError
  )
  await expect(updateTask(h.slayDb, { id: t!.id, taskSizeEstimate: 2.5 })).rejects.toBeInstanceOf(
    InvalidTaskUpdateError
  )
  expect((await getTaskOp(h.slayDb, t!.id))?.task_size_estimate).toBeNull()
})

test('a duplicate keeps the estimate', async () => {
  const t = await createTaskOp(h.slayDb, { projectId, title: 'Src', taskSizeEstimate: 3 }, {})
  const { taskId } = await duplicateTaskOp(
    h.slayDb,
    { taskId: t!.id, targetProjectId: projectId },
    {}
  )
  expect((await getTaskOp(h.slayDb, taskId))?.task_size_estimate).toBe(3)
})

test('an estimate change is in the task history, on the project scale', async () => {
  const tee = crypto.randomUUID()
  h.db
    .prepare('INSERT INTO projects (id, name, color, path, estimate_scale) VALUES (?, ?, ?, ?, ?)')
    .run(tee, 'Tee', '#000', '/tmp/tee', 'tshirt')
  const t = await createTaskOp(h.slayDb, { projectId: tee, title: 'Hist' }, {})
  await updateTask(h.slayDb, { id: t!.id, taskSizeEstimate: 3 })
  await updateTask(h.slayDb, { id: t!.id, taskSizeEstimate: 5 })
  await updateTask(h.slayDb, { id: t!.id, taskSizeEstimate: 5 })
  await updateTask(h.slayDb, { id: t!.id, taskSizeEstimate: null })
  const rows = h.db
    .prepare(
      "SELECT summary, payload_json FROM activity_events WHERE task_id = ? AND kind = 'task.estimate_changed' ORDER BY rowid"
    )
    .all(t!.id) as { summary: string; payload_json: string }[]
  // An unchanged estimate writes nothing.
  expect(rows.map((r) => r.summary)).toEqual([
    'Task size estimate set to M',
    'Task size estimate changed from M to L',
    'Task size estimate cleared'
  ])
  expect(JSON.parse(rows[1]!.payload_json)).toEqual({ from: 3, to: 5, scale: 'tshirt' })
})
