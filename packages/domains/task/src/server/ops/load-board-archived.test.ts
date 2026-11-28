/**
 * A board without archived tasks (`archived: 'exclude'`): archived rows are left out
 * (about half a long-lived workspace's rows) and fetched per project on demand
 * (`loadArchivedRowsOp`). Patches stay placeable: a row's board successor is
 * computed over the same, archive-free rows.
 * Run with: vitest (packages/shared/test-utils/vitest.harness.config.ts).
 */
import crypto from 'node:crypto'
import { expect, test } from 'vitest'
import { createTestHarness } from '../../../../../shared/test-utils/ipc-harness.js'
import { isFullTaskRow } from '@slayzone/task-contracts'
import { loadArchivedRowsOp, loadBoardDataOp, loadBoardRowsOp } from './load-board-data.js'

async function setup() {
  const h = await createTestHarness()
  const project = () => {
    const id = crypto.randomUUID()
    h.db.prepare('INSERT INTO projects (id, name, color) VALUES (?, ?, ?)').run(id, 'P', '#000')
    return id
  }
  const p1 = project()
  const p2 = project()
  let order = 0
  const task = (projectId: string, archived = false) => {
    const id = crypto.randomUUID()
    h.db
      .prepare(
        'INSERT INTO tasks (id, project_id, title, status, priority, "order", archived_at) VALUES (?, ?, ?, ?, ?, ?, ?)'
      )
      .run(id, projectId, id, 'todo', 3, order++, archived ? '2026-01-01' : null)
    return id
  }
  return { h, p1, p2, task }
}

test('archived rows are left out on request, kept by default', async () => {
  const s = await setup()
  const live = s.task(s.p1)
  const old = s.task(s.p1, true)
  const all = await loadBoardDataOp(s.h.slayDb)
  expect(all.tasks.map((t) => t.id).sort()).toEqual([live, old].sort())
  expect(all.archivedExcluded).toBeUndefined()
  const scoped = await loadBoardDataOp(s.h.slayDb, { archived: 'exclude' })
  expect(scoped.tasks.map((t) => t.id)).toEqual([live])
  expect(scoped.archivedExcluded).toBe(true)
  s.h.cleanup()
})

test("a patched row's successor skips archived rows when the board does", async () => {
  const s = await setup()
  const a = s.task(s.p1)
  s.task(s.p1, true) // archived, between a and b in board order
  const b = s.task(s.p1)
  const rows = await loadBoardRowsOp(s.h.slayDb, [a], { archived: 'exclude' })
  expect(rows.nextTaskIds[a]).toBe(b)
  s.h.cleanup()
})

test("a project's archived rows, as card rows, on demand", async () => {
  const s = await setup()
  s.task(s.p1)
  const old = s.task(s.p1, true)
  s.task(s.p2, true)
  const rows = await loadArchivedRowsOp(s.h.slayDb, s.p1, { rows: 'card' })
  expect(rows.tasks.map((t) => t.id)).toEqual([old])
  expect(isFullTaskRow(rows.tasks[0]!)).toBe(false)
  s.h.cleanup()
})
