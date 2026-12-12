/**
 * What SuperSlay's Smart rule reads off a task (v254):
 * - `task_size_estimate_source`: who set the estimate. An agent sizes a task (`taskSizeEstimateBy:
 *   'agent'`) but never overwrites a person's estimate; a person's always wins.
 * - `next_turn_time_estimate_minutes`: how long the agent says it works alone once you answer its
 *   current wait. Set by the agent, cleared by the hub when the main agent runs again.
 * - A new project starts with T-shirt estimates.
 *
 * Run with: ./node_modules/.bin/vitest run \
 *   --config packages/shared/test-utils/vitest.harness.config.ts \
 *   packages/domains/task/src/server/smart-queue-fields.test.ts
 */
import crypto from 'node:crypto'
import { afterAll, describe, expect, test } from 'vitest'
import { createTestHarness } from '../../../../shared/test-utils/ipc-harness.js'
import { handleAttentionTransition } from './attention.js'
import { createTaskOp } from './ops/create.js'
import { duplicateTaskOp } from './ops/duplicate.js'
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

describe('who set the estimate', () => {
  test('at create: a person by default, the agent when it says so', async () => {
    expect(await get(await newTask({ taskSizeEstimate: 3 }))).toMatchObject({
      task_size_estimate: 3,
      task_size_estimate_source: 'user'
    })
    expect(
      await get(await newTask({ taskSizeEstimate: 5, taskSizeEstimateBy: 'agent' }))
    ).toMatchObject({
      task_size_estimate: 5,
      task_size_estimate_source: 'agent'
    })
    expect((await get(await newTask())).task_size_estimate_source).toBeNull()
  })

  test('an agent sizes an unsized task, and resizes its own', async () => {
    const id = await newTask()
    await updateTask(h.slayDb, { id, taskSizeEstimate: 3, taskSizeEstimateBy: 'agent' })
    expect(await get(id)).toMatchObject({
      task_size_estimate: 3,
      task_size_estimate_source: 'agent'
    })
    await updateTask(h.slayDb, { id, taskSizeEstimate: 8, taskSizeEstimateBy: 'agent' })
    expect(await get(id)).toMatchObject({
      task_size_estimate: 8,
      task_size_estimate_source: 'agent'
    })
  })

  test('an agent never overwrites a person’s estimate; a person overwrites any', async () => {
    const id = await newTask({ taskSizeEstimate: 2, taskSizeEstimateBy: 'agent' })
    await updateTask(h.slayDb, { id, taskSizeEstimate: 5 })
    expect(await get(id)).toMatchObject({
      task_size_estimate: 5,
      task_size_estimate_source: 'user'
    })
    await updateTask(h.slayDb, { id, taskSizeEstimate: 1, taskSizeEstimateBy: 'agent' })
    await updateTask(h.slayDb, { id, taskSizeEstimate: null, taskSizeEstimateBy: 'agent' })
    expect(await get(id)).toMatchObject({
      task_size_estimate: 5,
      task_size_estimate_source: 'user'
    })
  })

  test('clearing clears who set it', async () => {
    const id = await newTask({ taskSizeEstimate: 3 })
    await updateTask(h.slayDb, { id, taskSizeEstimate: null })
    expect(await get(id)).toMatchObject({
      task_size_estimate: null,
      task_size_estimate_source: null
    })
  })

  test('a duplicate keeps who set it', async () => {
    const id = await newTask({ taskSizeEstimate: 5, taskSizeEstimateBy: 'agent' })
    const { taskId } = await duplicateTaskOp(
      h.slayDb,
      { taskId: id, targetProjectId: projectId },
      {}
    )
    expect(await get(taskId)).toMatchObject({
      task_size_estimate: 5,
      task_size_estimate_source: 'agent'
    })
  })
})

describe('Next turn time estimate', () => {
  test('set and cleared by an update; minutes 1 – 1440', async () => {
    const id = await newTask()
    expect((await get(id)).next_turn_time_estimate_minutes).toBeNull()
    await updateTask(h.slayDb, { id, nextTurnTimeEstimateMinutes: 60 })
    expect((await get(id)).next_turn_time_estimate_minutes).toBe(60)
    await updateTask(h.slayDb, { id, nextTurnTimeEstimateMinutes: null })
    expect((await get(id)).next_turn_time_estimate_minutes).toBeNull()
    for (const bad of [0, 1441, 2.5])
      await expect(
        updateTask(h.slayDb, { id, nextTurnTimeEstimateMinutes: bad })
      ).rejects.toBeInstanceOf(InvalidTaskUpdateError)
  })

  test('cleared when the main agent runs again; another tab’s agent leaves it', async () => {
    const id = await newTask()
    await updateTask(h.slayDb, { id, nextTurnTimeEstimateMinutes: 45 })
    const gate = { hasUserInput: true }
    await handleAttentionTransition(h.slayDb, `${id}:other`, 'running', 'idle', gate)
    expect((await get(id)).next_turn_time_estimate_minutes).toBe(45)
    await handleAttentionTransition(h.slayDb, `${id}:${id}`, 'running', 'idle', gate)
    expect((await get(id)).next_turn_time_estimate_minutes).toBeNull()
  })

  test('a spawn settle (no real turn) leaves it', async () => {
    const id = await newTask()
    await updateTask(h.slayDb, { id, nextTurnTimeEstimateMinutes: 30 })
    await handleAttentionTransition(h.slayDb, `${id}:${id}`, 'running', 'starting', {
      hasUserInput: false
    })
    expect((await get(id)).next_turn_time_estimate_minutes).toBe(30)
  })
})

describe('Current turn time estimate', () => {
  const gate = { hasUserInput: true }

  test('the main agent starting the turn its next turn time estimate was said for: current_turn_time_estimate_at = now + minutes', async () => {
    const id = await newTask()
    await updateTask(h.slayDb, { id, nextTurnTimeEstimateMinutes: 20 })
    const before = Date.now()
    await handleAttentionTransition(h.slayDb, `${id}:${id}`, 'running', 'idle', gate)
    const after = Date.now()
    const t = await get(id)
    expect(t.next_turn_time_estimate_minutes).toBeNull()
    expect(t.current_turn_time_estimate_at).toBeGreaterThanOrEqual(before + 20 * 60_000)
    expect(t.current_turn_time_estimate_at).toBeLessThanOrEqual(after + 20 * 60_000)
  })

  test('no next turn time estimate said: none set', async () => {
    const id = await newTask()
    await handleAttentionTransition(h.slayDb, `${id}:${id}`, 'running', 'idle', gate)
    expect((await get(id)).current_turn_time_estimate_at).toBeNull()
  })

  test('cleared when the main agent’s turn ends; subagents left (background) keep it', async () => {
    const id = await newTask()
    await updateTask(h.slayDb, { id, nextTurnTimeEstimateMinutes: 30 })
    await handleAttentionTransition(h.slayDb, `${id}:${id}`, 'running', 'idle', gate)
    await handleAttentionTransition(h.slayDb, `${id}:${id}`, 'background', 'running', gate)
    expect((await get(id)).current_turn_time_estimate_at).not.toBeNull()
    await handleAttentionTransition(h.slayDb, `${id}:${id}`, 'idle', 'background', gate)
    expect((await get(id)).current_turn_time_estimate_at).toBeNull()
  })

  test('another tab’s agent never touches it', async () => {
    const id = await newTask()
    await updateTask(h.slayDb, { id, nextTurnTimeEstimateMinutes: 30 })
    await handleAttentionTransition(h.slayDb, `${id}:${id}`, 'running', 'idle', gate)
    await handleAttentionTransition(h.slayDb, `${id}:other`, 'running', 'idle', gate)
    await handleAttentionTransition(h.slayDb, `${id}:other`, 'idle', 'running', gate)
    expect((await get(id)).current_turn_time_estimate_at).not.toBeNull()
  })
})
