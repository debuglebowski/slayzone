/**
 * A new task stands in Needs you until the user acknowledges it or starts a real turn
 * of its agent (`agentGroup`, @slayzone/task-contracts): it is created unacknowledged
 * and `untouched`. Untouched: nothing to read (no unread dot), nothing to tell a phone,
 * SuperSlay's reason "New". An integration's bulk import (its first sync, a manual
 * import) starts acknowledged instead.
 * Run with: vitest (packages/shared/test-utils/vitest.harness.config.ts).
 */
import crypto from 'node:crypto'
import { afterAll, describe, expect, test } from 'vitest'
import { createTestHarness } from '../../../../shared/test-utils/ipc-harness.js'
import { handleAttentionTransition, handleBlockerTransition } from './attention.js'
import { createImportedTaskOp } from './ops/create-imported.js'
import { createTaskOp } from './ops/create.js'
import { updateTaskOp } from './ops/update.js'

const NOOP_DEPS = { ipcMain: undefined, onMutation: undefined } as never

const h = await createTestHarness()
afterAll(() => h.cleanup())

interface Row {
  needs_attention: number
  acknowledged: number
  untouched: number
}
const rowOf = (id: string): Row =>
  h.db
    .prepare('SELECT needs_attention, acknowledged, untouched FROM tasks WHERE id = ?')
    .get(id) as Row

function project(): string {
  const pid = crypto.randomUUID()
  h.db
    .prepare('INSERT INTO projects (id, name, color, path) VALUES (?, ?, ?, ?)')
    .run(pid, `P-${pid.slice(0, 4)}`, '#000', '/tmp/p')
  return pid
}

async function newTask(): Promise<string> {
  const t = await createTaskOp(h.slayDb, { projectId: project(), title: 't' }, NOOP_DEPS)
  return t!.id
}

const main = (id: string): string => `${id}:${id}`

describe('a new task starts in Needs you', () => {
  test('created unacknowledged and untouched, not unread', async () => {
    const id = await newTask()
    expect(rowOf(id)).toEqual({ needs_attention: 0, acknowledged: 0, untouched: 1 })
  })

  test('the parsed task carries it', async () => {
    const t = await createTaskOp(h.slayDb, { projectId: project(), title: 't' }, NOOP_DEPS)
    expect(t).toMatchObject({ acknowledged: false, untouched: true, needs_attention: false })
  })

  test('an import says which: a bulk import starts acknowledged, a later one in Needs you', async () => {
    const base = {
      projectId: project(),
      title: 'i',
      descriptionHtml: null,
      status: 'todo',
      priority: 3,
      assignee: null,
      externalUpdatedAt: new Date().toISOString()
    }
    const bulk = await createImportedTaskOp(h.slayDb, { ...base, acknowledged: true })
    expect(rowOf(bulk!.id)).toEqual({ needs_attention: 0, acknowledged: 1, untouched: 0 })
    const later = await createImportedTaskOp(h.slayDb, { ...base, acknowledged: false })
    expect(rowOf(later!.id)).toEqual({ needs_attention: 0, acknowledged: 0, untouched: 1 })
  })
})

describe('untouched: what takes a new task out of it', () => {
  test('its agent settling at its prompt (no real turn) changes nothing, marks nothing unread', async () => {
    const id = await newTask()
    const gate = { hasUserInput: false, mode: 'codex' }
    await handleAttentionTransition(h.slayDb, main(id), 'running', 'starting', gate)
    await handleAttentionTransition(h.slayDb, main(id), 'idle', 'running', gate)
    expect(rowOf(id)).toEqual({ needs_attention: 0, acknowledged: 0, untouched: 1 })
  })

  test('a real turn of its main agent: no longer untouched; its end is unread as any', async () => {
    const id = await newTask()
    const gate = { hasUserInput: true, mode: 'codex' }
    await handleAttentionTransition(h.slayDb, main(id), 'running', 'idle', gate)
    expect(rowOf(id)).toEqual({ needs_attention: 0, acknowledged: 0, untouched: 0 })
    await handleAttentionTransition(h.slayDb, main(id), 'idle', 'running', gate)
    expect(rowOf(id)).toEqual({ needs_attention: 1, acknowledged: 0, untouched: 0 })
  })

  test('a blocker on it is news: unread, still untouched', async () => {
    const id = await newTask()
    const edge = { taskId: id, mainState: 'idle', before: false, after: true, live: true } as const
    expect(await handleBlockerTransition(h.slayDb, edge)).toBe(true)
    expect(rowOf(id)).toEqual({ needs_attention: 1, acknowledged: 0, untouched: 1 })
  })

  test("another tab's agent never touches it", async () => {
    const id = await newTask()
    const gate = { hasUserInput: true, mode: 'codex' }
    await handleAttentionTransition(h.slayDb, `${id}:other`, 'running', 'idle', gate)
    expect(rowOf(id).untouched).toBe(1)
  })

  test('Acknowledge: out of Needs you, no longer untouched', async () => {
    const id = await newTask()
    await updateTaskOp(h.slayDb, { id, acknowledged: true }, NOOP_DEPS)
    expect(rowOf(id)).toEqual({ needs_attention: 0, acknowledged: 1, untouched: 0 })
  })

  test('closing it (done) acknowledges it, so no longer untouched', async () => {
    const id = await newTask()
    await updateTaskOp(h.slayDb, { id, status: 'done' }, NOOP_DEPS)
    expect(rowOf(id)).toMatchObject({ acknowledged: 1, untouched: 0 })
  })
})
