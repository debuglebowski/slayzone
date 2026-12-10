/**
 * Closing a task (done or canceled) acknowledges it: it leaves Needs you, its unread
 * dot goes, and its phone push is withdrawn with it. A flag the caller sets itself wins.
 * Run with: vitest (packages/shared/test-utils/vitest.harness.config.ts).
 */
import crypto from 'node:crypto'
import { afterAll, describe, expect, test } from 'vitest'
import { createTestHarness } from '../../../../shared/test-utils/ipc-harness.js'
import { createTaskOp } from './ops/create.js'
import { updateTaskOp } from './ops/update.js'

const NOOP_DEPS = { ipcMain: undefined, onMutation: undefined } as never

const h = await createTestHarness()
afterAll(() => h.cleanup())

interface Row {
  needs_attention: number
  needs_attention_at: number | null
  acknowledged: number
}
const rowOf = (id: string): Row =>
  h.db
    .prepare('SELECT needs_attention, needs_attention_at, acknowledged FROM tasks WHERE id = ?')
    .get(id) as Row

/** A stopped agent's finished turn: unread, not acknowledged (in Needs you). */
async function needsYouTask(): Promise<string> {
  const pid = crypto.randomUUID()
  h.db
    .prepare('INSERT INTO projects (id, name, color, path) VALUES (?, ?, ?, ?)')
    .run(pid, `P-${pid.slice(0, 4)}`, '#000', '/tmp/p')
  const t = await createTaskOp(h.slayDb, { projectId: pid, title: 't' }, NOOP_DEPS)
  h.db
    .prepare(
      'UPDATE tasks SET needs_attention = 1, needs_attention_at = 1000, acknowledged = 0 WHERE id = ?'
    )
    .run(t!.id)
  return t!.id
}

describe('updateTask: closing a task acknowledges it', () => {
  test('done: acknowledged and read', async () => {
    const id = await needsYouTask()
    const t = await updateTaskOp(h.slayDb, { id, status: 'done' }, NOOP_DEPS)
    expect(rowOf(id)).toEqual({ needs_attention: 0, needs_attention_at: null, acknowledged: 1 })
    expect(t?.acknowledged).toBe(true)
    expect(t?.needs_attention).toBe(false)
  })

  test('canceled: acknowledged and read', async () => {
    const id = await needsYouTask()
    await updateTaskOp(h.slayDb, { id, status: 'canceled' }, NOOP_DEPS)
    expect(rowOf(id)).toEqual({ needs_attention: 0, needs_attention_at: null, acknowledged: 1 })
  })

  test('a non-closing status change leaves both alone', async () => {
    const id = await needsYouTask()
    await updateTaskOp(h.slayDb, { id, status: 'in_progress' }, NOOP_DEPS)
    expect(rowOf(id)).toMatchObject({ needs_attention: 1, acknowledged: 0 })
  })

  test('a flag the caller sets itself wins', async () => {
    const id = await needsYouTask()
    await updateTaskOp(h.slayDb, { id, status: 'done', needsAttention: true }, NOOP_DEPS)
    expect(rowOf(id)).toMatchObject({ needs_attention: 1, acknowledged: 1 })
  })
})
