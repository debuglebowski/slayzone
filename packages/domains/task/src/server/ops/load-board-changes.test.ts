/**
 * `loadBoardChangesOp`: what changed on the board since a revision (the hub's board
 * journal), as the rows a patch needs — or why the caller must reload the whole board.
 * Run with: vitest (packages/shared/test-utils/vitest.harness.config.ts).
 */
import crypto from 'node:crypto'
import { expect, test } from 'vitest'
import { createTestHarness } from '../../../../../shared/test-utils/ipc-harness.js'
import { createBoardJournal } from '@slayzone/notify/server'
import { createTaskOp } from './create.js'
import { loadBoardChangesOp, BOARD_CHANGES_MAX_ROWS } from './load-board-data.js'

async function setup() {
  const h = await createTestHarness()
  const projectId = crypto.randomUUID()
  h.db
    .prepare('INSERT INTO projects (id, name, color, path, columns_config) VALUES (?, ?, ?, ?, ?)')
    .run(projectId, 'Proj', '#000', '/tmp/proj', JSON.stringify([]))
  const a = (await createTaskOp(h.slayDb, { projectId, title: 'a' }, {}))!.id
  const b = (await createTaskOp(h.slayDb, { projectId, title: 'b' }, {}))!.id
  return { h, projectId, a, b, journal: createBoardJournal() }
}

test('the changed rows since a revision, placed like a patch places them', async () => {
  const { h, a, journal } = await setup()
  const since = journal.revision
  h.db.prepare('UPDATE tasks SET title = ? WHERE id = ?').run('a2', a)
  journal.record({ taskIds: [a] })
  const out = await loadBoardChangesOp(h.slayDb, journal, {
    epoch: journal.epoch,
    sinceRevision: since,
    rows: 'card'
  })
  expect(out).toMatchObject({ epoch: journal.epoch, revision: journal.revision, taskIds: [a] })
  if ('full' in out) throw new Error('expected a delta')
  expect(out.tasks.map((t) => [t.id, t.title])).toEqual([[a, 'a2']])
  expect(Object.keys(out.nextTaskIds)).toEqual([a])
  expect(out.parts).toEqual([])
  expect(out.projects).toBeUndefined()
  h.cleanup()
})

test('a deleted task is named without a row; nothing changed answers an empty delta', async () => {
  const { h, b, journal } = await setup()
  const since = journal.revision
  const none = await loadBoardChangesOp(h.slayDb, journal, {
    epoch: journal.epoch,
    sinceRevision: since
  })
  expect(none).toMatchObject({ taskIds: [], tasks: [] })
  h.db.prepare('UPDATE tasks SET deleted_at = ? WHERE id = ?').run(new Date().toISOString(), b)
  journal.record({ taskIds: [b] })
  const out = await loadBoardChangesOp(h.slayDb, journal, {
    epoch: journal.epoch,
    sinceRevision: since
  })
  expect(out).toMatchObject({ taskIds: [b], tasks: [] })
  h.cleanup()
})

test('named lists come along: tags with which tasks carry them, projects', async () => {
  const { h, a, projectId, journal } = await setup()
  const since = journal.revision
  const tagId = crypto.randomUUID()
  h.db
    .prepare('INSERT INTO tags (id, project_id, name, color) VALUES (?, ?, ?, ?)')
    .run(tagId, projectId, 'T', '#fff')
  h.db.prepare('INSERT INTO task_tags (task_id, tag_id) VALUES (?, ?)').run(a, tagId)
  journal.record({ taskIds: [], parts: ['tags', 'projects', 'projectGroups'] })
  const out = await loadBoardChangesOp(h.slayDb, journal, {
    epoch: journal.epoch,
    sinceRevision: since
  })
  if ('full' in out) throw new Error('expected a delta')
  expect(out.parts.sort()).toEqual(['projectGroups', 'projects', 'tags'])
  expect((out.tags as { id: string }[]).map((t) => t.id)).toEqual([tagId])
  expect(out.allTaskTags).toEqual({ [a]: [tagId] })
  expect(out.projects?.map((p) => p.id)).toEqual([projectId])
  h.cleanup()
})

test('a whole board is due: another epoch, unknown scope, too far behind, too many rows', async () => {
  const { h, journal } = await setup()
  const full = (input: { epoch?: string; sinceRevision: number }) =>
    loadBoardChangesOp(h.slayDb, journal, { epoch: journal.epoch, ...input })
  expect(await full({ epoch: 'other', sinceRevision: 0 })).toEqual({
    epoch: journal.epoch,
    revision: journal.revision,
    full: true,
    reason: 'epoch'
  })
  const before = journal.revision
  journal.record({
    taskIds: Array.from({ length: BOARD_CHANGES_MAX_ROWS + 1 }, (_, i) => `id${i}`)
  })
  expect(await full({ sinceRevision: before })).toMatchObject({
    full: true,
    reason: 'too-many-rows'
  })
  journal.record(undefined)
  expect(await full({ sinceRevision: journal.revision - 1 })).toMatchObject({
    full: true,
    reason: 'unscoped'
  })
  expect(await full({ sinceRevision: journal.revision + 5 })).toMatchObject({
    full: true,
    reason: 'ahead'
  })
  expect(await loadBoardChangesOp(h.slayDb, null, { epoch: 'x', sinceRevision: 0 })).toEqual({
    epoch: '',
    revision: 0,
    full: true,
    reason: 'no-journal'
  })
  h.cleanup()
})

test('the revision answered is read before the rows: a change racing the read comes again', async () => {
  const { h, a, journal } = await setup()
  const since = journal.revision
  journal.record({ taskIds: [a] })
  const at = journal.revision
  const out = await loadBoardChangesOp(h.slayDb, journal, {
    epoch: journal.epoch,
    sinceRevision: since
  })
  expect(out.revision).toBe(at)
  h.cleanup()
})
