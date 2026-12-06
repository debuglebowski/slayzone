import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import { createTestHarness } from '../../../../shared/test-utils/ipc-harness.js'
import {
  PR_MERGE_MARKS_DONE_SETTING,
  PR_MERGE_MARKS_DONE_SINCE_SETTING
} from '@slayzone/task-contracts'
import { completeTaskForMergedPr, createPrMergeDoneStore } from './pr-merge-done-store'
import { completionKey } from './pr-merge-done'

const h = await createTestHarness()
const raw = h.db
const store = createPrMergeDoneStore(h.slayDb)
afterAll(() => h.cleanup())

const CUSTOM_COLUMNS = JSON.stringify([
  { id: 'open', label: 'Open', color: 'blue', position: 0, category: 'unstarted' },
  { id: 'closed', label: 'Closed', color: 'green', position: 1, category: 'completed' },
  { id: 'wontfix', label: "Won't fix", color: 'slate', position: 2, category: 'canceled' }
])

function addTask(
  id: string,
  over: Partial<{
    project: string
    status: string
    pr_url: string | null
    has_worktree: number
    has_base_dir: number
    archived_at: string | null
    deleted_at: string | null
    is_temporary: number
    created_at: string
  }> = {}
) {
  raw
    .prepare(
      `INSERT INTO tasks (id, project_id, title, status, pr_url, has_worktree, has_base_dir,
         archived_at, deleted_at, is_temporary, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      id,
      over.project ?? 'p1',
      id,
      over.status ?? 'in_progress',
      over.pr_url === undefined ? null : over.pr_url,
      over.has_worktree ?? 0,
      over.has_base_dir ?? 0,
      over.archived_at ?? null,
      over.deleted_at ?? null,
      over.is_temporary ?? 0,
      over.created_at ?? '2026-12-01 00:00:00'
    )
}

function statusEvent(taskId: string, from: string, to: string, at: string) {
  raw
    .prepare(
      `INSERT INTO activity_events (id, entity_type, entity_id, project_id, task_id, kind,
         actor_type, source, summary, payload_json, created_at)
       VALUES (?, 'task', ?, 'p1', ?, 'task.status_changed', 'user', 'task', 's', ?, ?)`
    )
    .run(`${taskId}-${at}`, taskId, taskId, JSON.stringify({ from, to }), at)
}

beforeEach(() => {
  raw.exec(
    `DELETE FROM task_pr_merge_completions; DELETE FROM activity_events; DELETE FROM tasks;
     DELETE FROM projects; DELETE FROM settings WHERE key LIKE 'pr_merge_marks_done%';`
  )
  raw.prepare('INSERT INTO projects (id, name, color) VALUES (?, ?, ?)').run('p1', 'P', '#000')
  raw
    .prepare('INSERT INTO projects (id, name, color, columns_config) VALUES (?, ?, ?, ?)')
    .run('p2', 'Q', '#000', CUSTOM_COLUMNS)
})

describe('setting + watch start', () => {
  it('is on by default and off when switched off', async () => {
    expect(await store.isEnabled()).toBe(true)
    raw
      .prepare('INSERT INTO settings (key, value) VALUES (?, ?)')
      .run(PR_MERGE_MARKS_DONE_SETTING, '0')
    expect(await store.isEnabled()).toBe(false)
  })

  it('records when watching started once, and forgets it when cleared', async () => {
    const first = await store.ensureWatchingSince(Date.parse('2026-12-04T00:00:00Z'))
    expect(first).toBe(Date.parse('2026-12-04T00:00:00Z'))
    expect(await store.ensureWatchingSince(Date.parse('2026-12-09T00:00:00Z'))).toBe(first)
    await store.clearWatchingSince()
    expect(
      raw.prepare('SELECT 1 FROM settings WHERE key = ?').get(PR_MERGE_MARKS_DONE_SINCE_SETTING)
    ).toBeUndefined()
    expect(await store.ensureWatchingSince(Date.parse('2026-12-09T00:00:00Z'))).toBe(
      Date.parse('2026-12-09T00:00:00Z')
    )
  })
})

describe('listCandidates', () => {
  it('lists open tasks that have a linked PR or a checkout of their own', async () => {
    addTask('linked', { pr_url: 'https://github.com/a/b/pull/1' })
    addTask('worktree', { has_worktree: 1 })
    addTask('basedir', { has_base_dir: 1 })
    addTask('neither')
    addTask('emptyurl', { pr_url: '' })
    const ids = (await store.listCandidates()).map((t) => t.id).sort()
    expect(ids).toEqual(['basedir', 'linked', 'worktree'])
    const linked = (await store.listCandidates()).find((t) => t.id === 'linked')
    expect(linked).toEqual({
      id: 'linked',
      projectId: 'p1',
      prUrl: 'https://github.com/a/b/pull/1',
      hasOwnCheckout: false
    })
  })

  it("leaves out tasks in their project's completed or canceled columns, archived, deleted or temporary", async () => {
    addTask('done', { has_worktree: 1, status: 'done' })
    addTask('canceled', { has_worktree: 1, status: 'canceled' })
    addTask('closed', { project: 'p2', has_worktree: 1, status: 'closed' })
    addTask('wontfix', { project: 'p2', has_worktree: 1, status: 'wontfix' })
    addTask('custom-open', { project: 'p2', has_worktree: 1, status: 'open' })
    addTask('archived', { has_worktree: 1, archived_at: '2026-12-01 00:00:00' })
    addTask('deleted', { has_worktree: 1, deleted_at: '2026-12-01 00:00:00' })
    addTask('temp', { has_worktree: 1, is_temporary: 1 })
    const ids = (await store.listCandidates()).map((t) => t.id).sort()
    expect(ids).toEqual(['custom-open'])
  })

  it('narrows to one task or one project', async () => {
    addTask('a', { has_worktree: 1 })
    addTask('b', { project: 'p2', has_worktree: 1, status: 'open' })
    expect((await store.listCandidates({ taskId: 'a' })).map((t) => t.id)).toEqual(['a'])
    expect((await store.listCandidates({ projectId: 'p2' })).map((t) => t.id)).toEqual(['b'])
  })
})

describe('openSince', () => {
  it("is the task's creation, or its latest reopen from a terminal status", async () => {
    addTask('never', { created_at: '2026-12-01 08:00:00' })
    addTask('reopened', { created_at: '2026-12-01 08:00:00' })
    statusEvent('reopened', 'in_progress', 'done', '2026-12-02 09:00:00')
    statusEvent('reopened', 'done', 'in_progress', '2026-12-03 09:00:00')
    // A move between open columns is not a reopen.
    statusEvent('reopened', 'in_progress', 'review', '2026-12-04 09:00:00')
    addTask('custom', { project: 'p2', status: 'open', created_at: '2026-12-01 08:00:00' })
    statusEvent('custom', 'closed', 'open', '2026-12-05 09:00:00')
    const since = await store.openSince(['never', 'reopened', 'custom', 'missing'])
    expect(since.get('never')).toBe(Date.parse('2026-12-01T08:00:00Z'))
    expect(since.get('reopened')).toBe(Date.parse('2026-12-03T09:00:00Z'))
    expect(since.get('custom')).toBe(Date.parse('2026-12-05T09:00:00Z'))
    expect(since.has('missing')).toBe(false)
  })
})

describe('completions', () => {
  it('records each (task, PR) once, canonically', async () => {
    addTask('t1', { pr_url: 'https://github.com/a/b/pull/1' })
    const action = {
      taskId: 't1',
      prUrl: 'https://github.com/A/B/pull/1',
      prNumber: 1,
      mergedAt: '2026-12-03T10:00:00Z',
      source: 'linked' as const
    }
    await store.recordCompleted(action, Date.parse('2026-12-04T00:00:00Z'))
    await store.recordCompleted(action, Date.parse('2026-12-05T00:00:00Z'))
    expect(await store.completedPairs(['t1', 't2'])).toEqual(
      new Set([completionKey('t1', 'https://github.com/a/b/pull/1')])
    )
  })

  it('goes with its task', async () => {
    addTask('t1', { pr_url: 'https://github.com/a/b/pull/1' })
    await store.recordCompleted(
      {
        taskId: 't1',
        prUrl: 'https://github.com/a/b/pull/1',
        prNumber: 1,
        mergedAt: '2026-12-03T10:00:00Z',
        source: 'linked'
      },
      Date.parse('2026-12-04T00:00:00Z')
    )
    raw.prepare('DELETE FROM tasks WHERE id = ?').run('t1')
    expect(await store.completedPairs(['t1'])).toEqual(new Set())
  })
})

describe('completeTaskForMergedPr', () => {
  const writes: Array<[string, string]> = []
  const update = async (id: string, status: string) => {
    writes.push([id, status])
  }
  beforeEach(() => {
    writes.length = 0
  })

  it("moves the task to its project's completed column", async () => {
    addTask('t1')
    addTask('t2', { project: 'p2', status: 'open' })
    expect(await completeTaskForMergedPr(h.slayDb, 't1', update)).toBe(true)
    expect(await completeTaskForMergedPr(h.slayDb, 't2', update)).toBe(true)
    expect(writes).toEqual([
      ['t1', 'done'],
      ['t2', 'closed']
    ])
  })

  it('leaves a task that is already terminal, archived or gone', async () => {
    addTask('done', { status: 'done' })
    addTask('canceled', { status: 'canceled' })
    addTask('archived', { archived_at: '2026-12-01 00:00:00' })
    for (const id of ['done', 'canceled', 'archived', 'missing'])
      expect(await completeTaskForMergedPr(h.slayDb, id, update)).toBe(false)
    expect(writes).toEqual([])
  })
})
