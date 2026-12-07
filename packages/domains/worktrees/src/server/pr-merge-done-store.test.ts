import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import { createTestHarness } from '../../../../shared/test-utils/ipc-harness.js'
import {
  DEFAULT_PR_STATUS_MAPPING,
  PR_MERGE_MARKS_DONE_SETTING,
  PR_STATUS_MAPPING_SETTING,
  type PrPhase,
  type UpdateTaskInput
} from '@slayzone/task-contracts'
import {
  applyPrPhaseToTask,
  completeTaskForMergedPr,
  createPrMergeDoneStore
} from './pr-merge-done-store'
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
    `DELETE FROM task_pr_merge_completions; DELETE FROM task_pr_phase; DELETE FROM project_pr_merge_watch;
     DELETE FROM project_settings; DELETE FROM activity_events; DELETE FROM tasks;
     DELETE FROM projects; DELETE FROM settings WHERE key LIKE 'pr_merge_marks_done%' OR key = 'pr_status_mapping';`
  )
  raw.prepare('INSERT INTO projects (id, name, color) VALUES (?, ?, ?)').run('p1', 'P', '#000')
  raw
    .prepare('INSERT INTO projects (id, name, color, columns_config) VALUES (?, ?, ?, ?)')
    .run('p2', 'Q', '#000', CUSTOM_COLUMNS)
})

describe('which projects watch, and since when', () => {
  const T4 = Date.parse('2026-12-04T00:00:00Z')
  const T9 = Date.parse('2026-12-09T00:00:00Z')
  const hubSwitch = (value: string) =>
    raw
      .prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)')
      .run(PR_MERGE_MARKS_DONE_SETTING, value)
  const projectSwitch = (projectId: string, value: string | null) =>
    value === null
      ? raw
          .prepare('DELETE FROM project_settings WHERE project_id = ? AND key = ?')
          .run(projectId, PR_MERGE_MARKS_DONE_SETTING)
      : raw
          .prepare(
            'INSERT OR REPLACE INTO project_settings (project_id, key, value) VALUES (?, ?, ?)'
          )
          .run(projectId, PR_MERGE_MARKS_DONE_SETTING, value)
  const watched = async (now: number) => [...(await store.syncWatching(now)).entries()].sort()

  it('the hub switch is on by default: every project watches from its first sweep, once', async () => {
    expect(await watched(T4)).toEqual([
      ['p1', T4],
      ['p2', T4]
    ])
    expect(await watched(T9)).toEqual([
      ['p1', T4],
      ['p2', T4]
    ])
  })

  it("a project's own value wins over the hub switch, both ways", async () => {
    hubSwitch('0')
    projectSwitch('p2', '1')
    expect(await watched(T4)).toEqual([['p2', T4]])
    hubSwitch('1')
    projectSwitch('p2', '0')
    expect(await watched(T9)).toEqual([['p1', T9]])
  })

  it('off forgets when watching started, so on again starts afresh', async () => {
    await watched(T4)
    projectSwitch('p1', '0')
    expect(await watched(T9)).toEqual([['p2', T4]])
    projectSwitch('p1', null)
    expect(await watched(T9)).toEqual([
      ['p1', T9],
      ['p2', T4]
    ])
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
  const writes: UpdateTaskInput[] = []
  const update = async (input: UpdateTaskInput) => {
    writes.push(input)
  }
  const merged = (taskId: string) => ({
    taskId,
    prNumber: 4,
    prUrl: 'https://github.com/a/b/pull/4'
  })
  const cause = { kind: 'pr', prNumber: 4, prUrl: 'https://github.com/a/b/pull/4' }
  beforeEach(() => {
    writes.length = 0
  })

  it("moves the task to its project's completed column, as moved by the PR", async () => {
    addTask('t1')
    addTask('t2', { project: 'p2', status: 'open' })
    expect(await completeTaskForMergedPr(h.slayDb, merged('t1'), 'done', update)).toBe(true)
    expect(await completeTaskForMergedPr(h.slayDb, merged('t2'), 'done', update)).toBe(true)
    expect(writes).toEqual([
      { id: 't1', status: 'done', prState: 'merged', statusCause: cause },
      { id: 't2', status: 'closed', prState: 'merged', statusCause: cause }
    ])
  })

  it("goes where the project's mapping says; a column it lacks moves nothing", async () => {
    addTask('t1')
    addTask('t2', { project: 'p2', status: 'open' })
    expect(await completeTaskForMergedPr(h.slayDb, merged('t1'), 'review', update)).toBe(true)
    expect(await completeTaskForMergedPr(h.slayDb, merged('t2'), 'review', update)).toBe(false)
    expect(writes).toEqual([{ id: 't1', status: 'review', prState: 'merged', statusCause: cause }])
  })

  it('leaves a task that is already terminal, archived or gone', async () => {
    addTask('done', { status: 'done' })
    addTask('canceled', { status: 'canceled' })
    addTask('archived', { archived_at: '2026-12-01 00:00:00' })
    for (const id of ['done', 'canceled', 'archived', 'missing'])
      expect(await completeTaskForMergedPr(h.slayDb, merged(id), 'done', update)).toBe(false)
    expect(writes).toEqual([])
  })
})

describe('status moves: watching, last seen phases, mappings', () => {
  const T4 = Date.parse('2026-12-04T00:00:00Z')
  const T9 = Date.parse('2026-12-09T00:00:00Z')

  it('statuses are watched from when a project first watches, kept like merges', async () => {
    await store.syncWatching(T4)
    expect([...(await store.statusWatching()).entries()].sort()).toEqual([
      ['p1', T4],
      ['p2', T4]
    ])
    await store.syncWatching(T9)
    expect((await store.statusWatching()).get('p1')).toBe(T4)
  })

  it('a project that watched merges before statuses existed watches statuses from the upgrade', async () => {
    // A row as v237 wrote it: no status_since.
    raw
      .prepare('INSERT INTO project_pr_merge_watch (project_id, since) VALUES (?, ?)')
      .run('p1', '2026-11-01T00:00:00.000Z')
    await store.syncWatching(T9)
    expect((await store.statusWatching()).get('p1')).toBe(T9)
    // Merges keep their own, older start.
    expect((await store.syncWatching(T9)).get('p1')).toBe(Date.parse('2026-11-01T00:00:00Z'))
  })

  it('records the last phase seen per task, one row, replaced', async () => {
    addTask('t1')
    const change = {
      taskId: 't1',
      prUrl: 'https://github.com/A/B/pull/1/files',
      prNumber: 1,
      phase: 'draft' as const,
      event: true
    }
    await store.recordPhase(change, T4)
    await store.recordPhase({ ...change, phase: 'ready' }, T9)
    expect(await store.lastSeenPhases(['t1', 'missing'])).toEqual(
      new Map([['t1', { prUrl: 'https://github.com/a/b/pull/1', phase: 'ready' }]])
    )
    raw.prepare('DELETE FROM tasks WHERE id = ?').run('t1')
    expect(await store.lastSeenPhases(['t1'])).toEqual(new Map())
  })

  it("each project's mapping: its own value, else the hub's, else the defaults", async () => {
    raw
      .prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)')
      .run(PR_STATUS_MAPPING_SETTING, JSON.stringify({ approved: 'done' }))
    raw
      .prepare('INSERT INTO project_settings (project_id, key, value) VALUES (?, ?, ?)')
      .run('p2', PR_STATUS_MAPPING_SETTING, JSON.stringify({ ready: 'open' }))
    const mappings = await store.statusMappings(['p1', 'p2'])
    expect(mappings.get('p1')).toEqual({ ...DEFAULT_PR_STATUS_MAPPING, approved: 'done' })
    expect(mappings.get('p2')).toEqual({ ...DEFAULT_PR_STATUS_MAPPING, ready: 'open' })
  })
})

describe('applyPrPhaseToTask', () => {
  const writes: UpdateTaskInput[] = []
  let midReply = false
  const deps = {
    update: async (input: UpdateTaskInput) => {
      writes.push(input)
    },
    isMidReply: async () => midReply
  }
  const change = (taskId: string, phase: PrPhase, target: string | null) => ({
    taskId,
    prNumber: 12,
    prUrl: 'https://github.com/a/b/pull/12',
    phase,
    target
  })
  const cause = { kind: 'pr', prNumber: 12, prUrl: 'https://github.com/a/b/pull/12' }
  const prState = (id: string, value: string) =>
    raw.prepare('UPDATE tasks SET pr_state = ? WHERE id = ?').run(value, id)
  beforeEach(() => {
    writes.length = 0
    midReply = false
  })

  it('moves the task and records its PR state in one update, logged as moved by the PR', async () => {
    addTask('t1', { status: 'in_progress' })
    expect(await applyPrPhaseToTask(h.slayDb, change('t1', 'ready', 'review'), deps)).toBe('moved')
    expect(writes).toEqual([{ id: 't1', status: 'review', prState: 'ready', statusCause: cause }])
  })

  it('a target of stay, or the column it is already in, only records the state', async () => {
    addTask('t1', { status: 'in_progress' })
    expect(await applyPrPhaseToTask(h.slayDb, change('t1', 'approved', null), deps)).toBe('state')
    addTask('t2', { status: 'in_progress' })
    expect(await applyPrPhaseToTask(h.slayDb, change('t2', 'draft', 'in_progress'), deps)).toBe(
      'state'
    )
    expect(writes).toEqual([
      { id: 't1', prState: 'approved' },
      { id: 't2', prState: 'draft' }
    ])
  })

  it('writes nothing when there is nothing to change', async () => {
    addTask('t1', { status: 'review' })
    prState('t1', 'ready')
    expect(await applyPrPhaseToTask(h.slayDb, change('t1', 'ready', 'review'), deps)).toBe(
      'unchanged'
    )
    expect(writes).toEqual([])
  })

  it('never moves a task out of a terminal column, nor into one while its agent is mid-reply', async () => {
    addTask('done', { status: 'done' })
    expect(await applyPrPhaseToTask(h.slayDb, change('done', 'closed', 'in_progress'), deps)).toBe(
      'state'
    )
    addTask('busy', { status: 'review' })
    midReply = true
    expect(await applyPrPhaseToTask(h.slayDb, change('busy', 'closed', 'canceled'), deps)).toBe(
      'deferred'
    )
    expect(writes).toEqual([{ id: 'done', prState: 'closed' }])
  })

  it('leaves an archived, deleted or missing task alone', async () => {
    addTask('archived', { archived_at: '2026-12-01 00:00:00' })
    for (const id of ['archived', 'missing'])
      expect(await applyPrPhaseToTask(h.slayDb, change(id, 'ready', 'review'), deps)).toBe('gone')
    expect(writes).toEqual([])
  })
})
