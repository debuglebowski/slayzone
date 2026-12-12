/**
 * v261's names for a task's numbers: task progress, task size estimate, current and
 * next turn time estimates. Old input keys still work; moving into a done status sets
 * task progress to 100.
 *
 * Run with: ./node_modules/.bin/vitest run \
 *   --config packages/shared/test-utils/vitest.harness.config.ts \
 *   packages/domains/task/src/server/task-estimate-names.test.ts
 */
import crypto from 'node:crypto'
import { afterAll, describe, expect, test } from 'vitest'
import { createTestHarness } from '../../../../shared/test-utils/ipc-harness.js'
import { createTaskOp } from './ops/create.js'
import { getTaskOp } from './ops/get.js'
import { InvalidTaskUpdateError, updateTask } from './ops/shared.js'

const NOOP_DEPS = { ipcMain: undefined, onMutation: undefined } as never

const h = await createTestHarness()
afterAll(() => h.cleanup())

const projectId = crypto.randomUUID()
h.db
  .prepare('INSERT INTO projects (id, name, color, path, estimate_scale) VALUES (?, ?, ?, ?, ?)')
  .run(projectId, 'Tee', '#000', '/tmp/tee', 'tshirt')

async function newTask(over: Record<string, unknown> = {}): Promise<string> {
  const t = await createTaskOp(h.slayDb, { projectId, title: 't', ...over }, NOOP_DEPS)
  return t!.id
}
const get = async (id: string) => (await getTaskOp(h.slayDb, id))!
/** An input with the old keys, as an older CLI or app sends it. */
const legacy = (input: Record<string, unknown>) => input as never

describe('old input keys', () => {
  test('create: estimate / estimateBy', async () => {
    const id = await newTask({ estimate: 5, estimateBy: 'agent' })
    expect(await get(id)).toMatchObject({
      task_size_estimate: 5,
      task_size_estimate_source: 'agent'
    })
  })

  test('update: estimate, progress, nextRunMinutes', async () => {
    const id = await newTask()
    await updateTask(h.slayDb, legacy({ id, estimate: 3, progress: 40, nextRunMinutes: 45 }))
    expect(await get(id)).toMatchObject({
      task_size_estimate: 3,
      task_progress: 40,
      next_turn_time_estimate_minutes: 45
    })
  })

  test('a key given both ways keeps the new one', async () => {
    const id = await newTask()
    await updateTask(h.slayDb, legacy({ id, progress: 10, taskProgress: 70 }))
    expect((await get(id)).task_progress).toBe(70)
  })
})

describe('current turn time estimate', () => {
  test('minutes from now set its end; null clears; 1 – 1440', async () => {
    const id = await newTask()
    const before = Date.now()
    await updateTask(h.slayDb, { id, currentTurnTimeEstimateMinutes: 20 })
    const after = Date.now()
    const at = (await get(id)).current_turn_time_estimate_at!
    expect(at).toBeGreaterThanOrEqual(before + 20 * 60_000)
    expect(at).toBeLessThanOrEqual(after + 20 * 60_000)
    await updateTask(h.slayDb, { id, currentTurnTimeEstimateMinutes: null })
    expect((await get(id)).current_turn_time_estimate_at).toBeNull()
    for (const bad of [0, 1441, 2.5])
      await expect(
        updateTask(h.slayDb, { id, currentTurnTimeEstimateMinutes: bad })
      ).rejects.toBeInstanceOf(InvalidTaskUpdateError)
  })
})

describe('task progress', () => {
  test('0 – 100', async () => {
    const id = await newTask()
    for (const bad of [-1, 101, 2.5])
      await expect(updateTask(h.slayDb, { id, taskProgress: bad })).rejects.toBeInstanceOf(
        InvalidTaskUpdateError
      )
  })

  test('moving into a done status sets it to 100; reopening keeps 100', async () => {
    const id = await newTask()
    await updateTask(h.slayDb, { id, taskProgress: 40 })
    await updateTask(h.slayDb, { id, status: 'done' })
    expect((await get(id)).task_progress).toBe(100)
    await updateTask(h.slayDb, { id, status: 'todo' })
    expect((await get(id)).task_progress).toBe(100)
  })

  test('a progress given with the move wins', async () => {
    const id = await newTask()
    await updateTask(h.slayDb, { id, status: 'done', taskProgress: 90 })
    expect((await get(id)).task_progress).toBe(90)
  })

  test('a status move not into done leaves it', async () => {
    const id = await newTask()
    await updateTask(h.slayDb, { id, taskProgress: 40 })
    await updateTask(h.slayDb, { id, status: 'in_progress' })
    expect((await get(id)).task_progress).toBe(40)
  })
})
