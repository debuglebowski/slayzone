/**
 * MCP: `estimate` on create_task / update_task, checked against the task's project
 * scale like `slay tasks --estimate` (rest-api/tasks/estimate-ref.ts): a t-shirt size
 * by name, a number on the scale, null clears; off the scale or estimates off = error.
 * Run with: ./node_modules/.bin/vitest run --config packages/shared/test-utils/vitest.harness.config.ts packages/apps/api/src/http/mcp-tools/estimate.test.ts
 */
import { afterAll, describe, expect, test } from 'vitest'
import { tmpdir } from 'node:os'
import { createTestHarness } from '../../../../../shared/test-utils/ipc-harness.js'
import { captureMcpServer } from '../../../../../shared/test-utils/mcp-harness.js'
import { ipcMain } from '../../../../../shared/test-utils/mock-electron.js'
import { configureTaskRuntimeAdapters } from '@slayzone/task/server'
import { registerCreateTaskTool } from './create-task.js'
import { registerUpdateTaskTool } from './update-task.js'

const h = await createTestHarness()
configureTaskRuntimeAdapters({ getDataRoot: () => tmpdir() })

function seedProject(scale: string | null): string {
  const id = crypto.randomUUID()
  h.db
    .prepare('INSERT INTO projects (id, name, color, path, estimate_scale) VALUES (?, ?, ?, ?, ?)')
    .run(id, `P-${id.slice(0, 4)}`, '#000', '/tmp/p', scale)
  return id
}
const tshirt = seedProject('tshirt')
const fib = seedProject('fibonacci')
const off = seedProject(null)

const stub = captureMcpServer()
const deps = { db: h.slayDb, taskBus: ipcMain, notifyRenderer: () => {} }
registerCreateTaskTool(stub.server as never, deps)
registerUpdateTaskTool(stub.server as never, {
  ...deps,
  taskAgents: { midReplySessionIds: async () => [] }
})

type Res = { content: { text: string }[]; isError?: boolean }
const create = async (input: Record<string, unknown>) =>
  (await stub.invoke('create_task', { title: 'T', ...input })) as Res
const update = async (input: Record<string, unknown>) =>
  (await stub.invoke('update_task', input)) as Res
const estimateOf = (id: string) =>
  (
    h.db.prepare('SELECT task_size_estimate FROM tasks WHERE id = ?').get(id) as {
      task_size_estimate: number | null
    }
  ).task_size_estimate

describe('mcp create_task estimate', () => {
  test('a size by name on a t-shirt project', async () => {
    const res = await create({ projectId: tshirt, estimate: 'M' })
    expect(res.isError === true).toBe(false)
    expect(estimateOf(JSON.parse(res.content[0].text).id)).toBe(3)
  })

  test('off the scale, or estimates off: an error naming why', async () => {
    const bad = await create({ projectId: fib, estimate: 4 })
    expect(bad.isError).toBe(true)
    expect(bad.content[0].text).toContain('1, 2, 3, 5, 8')
    const offRes = await create({ projectId: off, estimate: 2 })
    expect(offRes.isError).toBe(true)
    expect(offRes.content[0].text).toMatch(/Estimates are off/)
  })
})

describe('mcp task size estimate (new names)', () => {
  test('create taskSizeEstimate; update task_size_estimate, task_progress, turn time estimates', async () => {
    const res = await create({ projectId: tshirt, taskSizeEstimate: 'L' })
    const id = JSON.parse(res.content[0].text).id as string
    expect(estimateOf(id)).toBe(5)
    const before = Date.now()
    const up = await update({
      task_id: id,
      task_size_estimate: 'S',
      task_progress: 60,
      current_turn_time_estimate_minutes: 20,
      next_turn_time_estimate_minutes: 45
    })
    expect(up.isError === true).toBe(false)
    const row = h.db
      .prepare(
        'SELECT task_size_estimate, task_progress, current_turn_time_estimate_at, next_turn_time_estimate_minutes FROM tasks WHERE id = ?'
      )
      .get(id) as Record<string, number>
    expect(row).toMatchObject({
      task_size_estimate: 2,
      task_progress: 60,
      next_turn_time_estimate_minutes: 45
    })
    expect(row.current_turn_time_estimate_at).toBeGreaterThanOrEqual(before + 20 * 60_000)
  })
})

describe('mcp update_task estimate', () => {
  test('sets on the scale, null clears, off the scale is refused', async () => {
    const id = JSON.parse((await create({ projectId: fib })).content[0].text).id as string
    expect((await update({ task_id: id, estimate: 5 })).isError === true).toBe(false)
    expect(estimateOf(id)).toBe(5)
    const bad = await update({ task_id: id, estimate: 'XL' })
    expect(bad.isError).toBe(true)
    expect(estimateOf(id)).toBe(5)
    expect((await update({ task_id: id, estimate: null })).isError === true).toBe(false)
    expect(estimateOf(id)).toBeNull()
  })
})

afterAll(() => h.cleanup())
