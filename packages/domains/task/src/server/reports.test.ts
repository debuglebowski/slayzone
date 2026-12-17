/**
 * Agent reports in the database: who may write what, the Activity view, the board's
 * digest, and rows older releases stored (asks, done, blocked) read as-is.
 * Run with: ELECTRON_RUN_AS_NODE=1 ./node_modules/.bin/electron node_modules/vitest/vitest.mjs run --config packages/shared/test-utils/vitest.harness.config.ts packages/domains/task/src/server/reports.test.ts
 */
import { describe, expect, it } from 'vitest'
import { createTestHarness } from '../../../../shared/test-utils/ipc-harness.js'
import {
  addReport,
  listRecentReports,
  listRecentReportsSince,
  listReportDigests,
  readTaskReports,
  ReportError
} from './reports'

const h = await createTestHarness()
const projectId = crypto.randomUUID()
h.db
  .prepare('INSERT INTO projects (id, name, color, path) VALUES (?, ?, ?, ?)')
  .run(projectId, 'Alpha', '#000', '/tmp/alpha')
const task = (title: string): string => {
  const id = crypto.randomUUID()
  h.db
    .prepare(
      'INSERT INTO tasks (id, project_id, title, status, priority, "order") VALUES (?, ?, ?, ?, ?, ?)'
    )
    .run(id, projectId, title, 'in_progress', 3, 0)
  return id
}
/** A row as v0.46 stored it (addReport no longer writes these types). */
const legacy = (taskId: string, type: string, text: string, ref: string | null = null): string => {
  const id = crypto.randomUUID()
  h.db
    .prepare(
      `INSERT INTO task_reports (id, task_id, type, text, ref_id, author_type, author_id)
       VALUES (?, ?, ?, ?, ?, 'agent', 'claude-code')`
    )
    .run(id, taskId, type, text, ref)
  return id
}
const tick = () => new Promise((r) => setTimeout(r, 5))
const agent = { type: 'agent' as const, id: 'claude-code' }
const hook = { type: 'hook' as const, id: 'claude-code' }

describe('addReport', () => {
  it('stores a note by an agent and a reply / todo by a hook', async () => {
    const t = task('Writes')
    const note = await addReport(h.slayDb, t, { type: 'note', text: 'Root cause found' }, agent)
    expect(note).toMatchObject({ type: 'note', text: 'Root cause found', author: agent, ref: null })
    const reply = await addReport(h.slayDb, t, { type: 'reply', text: 'Fixed it' }, hook)
    expect(reply).toMatchObject({ type: 'reply', author: hook })
    const todo = await addReport(h.slayDb, t, { type: 'todo', item: 'a', state: 'doing' }, hook)
    expect(todo).toMatchObject({ item: 'a', payload: { state: 'doing' } })
  })

  it('refuses removed and unknown types with a 400 naming the replacement', async () => {
    const t = task('Refused')
    for (const [type, author] of [
      ['done', agent],
      ['blocked', agent],
      ['ask', agent],
      ['ask', hook],
      ['answer', { type: 'user' as const, id: null }],
      ['reply', agent],
      ['milestone', agent]
    ] as const) {
      const err = await addReport(h.slayDb, t, { type, text: 'x' }, author).catch((e) => e)
      expect(err, `${type} by ${author.type}`).toBeInstanceOf(ReportError)
      expect((err as ReportError).status).toBe(400)
    }
    expect((await readTaskReports(h.slayDb, t)).reports).toEqual([])
  })
})

describe('reading', () => {
  it('a task keeps its legacy rows; the headline is the newest note, reply, done or blocked', async () => {
    const t = task('Legacy')
    const ask = legacy(t, 'ask', 'Pin?')
    await tick()
    legacy(t, 'answer', 'No', ask)
    await tick()
    legacy(t, 'blocked', 'CI')
    const data = await readTaskReports(h.slayDb, t)
    expect(data.reports.map((r) => [r.type, r.ref])).toEqual([
      ['ask', null],
      ['answer', ask],
      ['blocked', null]
    ])
    expect(data.headline).toMatchObject({ type: 'blocked', text: 'CI' })
    expect(data).not.toHaveProperty('asks')
    await tick()
    await addReport(h.slayDb, t, { type: 'reply', text: 'Green now' }, hook)
    expect((await readTaskReports(h.slayDb, t)).headline).toMatchObject({ type: 'reply' })
  })

  it('recent: newest first across tasks, paged by created_at', async () => {
    const c = task('C')
    // Recent reads every task, earlier tests' rows too: step past the last of them
    // (same millisecond = a tie the random id breaks, either way).
    await tick()
    await addReport(h.slayDb, c, { type: 'note', text: 'one' }, agent)
    await tick()
    await addReport(h.slayDb, c, { type: 'note', text: 'two' }, agent)
    const recent = await listRecentReports(h.slayDb, { limit: 2 })
    expect(recent.map((r) => r.text)).toEqual(['two', 'one'])
    const older = await listRecentReports(h.slayDb, { before: recent[1].createdAt })
    expect(older.every((r) => r.createdAt < recent[1].createdAt)).toBe(true)
  })

  it('recentSince: the newest page and a cursor, then only what came after it', async () => {
    const d = task('D')
    await tick()
    await addReport(h.slayDb, d, { type: 'note', text: 'first' }, agent)
    const page = await listRecentReportsSince(h.slayDb, { limit: 3 })
    expect(page.full).toBe(true)
    expect(page.reports[0]?.text).toBe('first')
    expect(page.reports.length).toBeLessThanOrEqual(3)
    // Nothing new: an empty delta at the same cursor.
    const none = await listRecentReportsSince(h.slayDb, { limit: 3, after: page.cursor })
    expect(none).toMatchObject({ full: false, reports: [], cursor: page.cursor })
    await addReport(h.slayDb, d, { type: 'note', text: 'second' }, agent)
    await addReport(h.slayDb, d, { type: 'note', text: 'third' }, agent)
    const delta = await listRecentReportsSince(h.slayDb, { limit: 3, after: page.cursor })
    expect(delta.full).toBe(false)
    expect(delta.reports.map((r) => r.text)).toEqual(['third', 'second'])
    expect(delta.reports[0]).toMatchObject({ taskTitle: 'D', projectId })
    expect(delta.cursor).toBeGreaterThan(page.cursor)
  })

  it('recentSince: more new than a page answers the newest page whole (full)', async () => {
    const e = task('E')
    const page = await listRecentReportsSince(h.slayDb, { limit: 2 })
    for (const text of ['a', 'b', 'c']) await addReport(h.slayDb, e, { type: 'note', text }, agent)
    const out = await listRecentReportsSince(h.slayDb, { limit: 2, after: page.cursor })
    expect(out.full).toBe(true)
    expect(out.reports.map((r) => r.text)).toEqual(['c', 'b'])
  })

  it("recentSince: the asked tasks' current refs; a gone or archived task has none", async () => {
    const f = task('F')
    const g = task('G')
    await addReport(h.slayDb, f, { type: 'note', text: 'x' }, agent)
    const page = await listRecentReportsSince(h.slayDb, { limit: 5 })
    h.db.prepare('UPDATE tasks SET title = ? WHERE id = ?').run('F renamed', f)
    h.db.prepare("UPDATE tasks SET archived_at = datetime('now') WHERE id = ?").run(g)
    const out = await listRecentReportsSince(h.slayDb, {
      limit: 5,
      after: page.cursor,
      refsFor: [f, g, 'nope']
    })
    expect(out.refs[f]).toMatchObject({ taskTitle: 'F renamed', projectId })
    expect(out.refs[g]).toBeNull()
    expect(out.refs.nope).toBeNull()
  })

  it('digest: the headline and todos done of total per task, archived left out', async () => {
    const d = task('D')
    const quiet = task('Quiet')
    const gone = task('Archived digest')
    await addReport(h.slayDb, d, { type: 'note', text: 'old' }, agent)
    await tick()
    await addReport(h.slayDb, d, { type: 'note', text: 'Root cause found' }, agent)
    // Legacy asks count for nothing now.
    legacy(d, 'ask', 'Re-record?')
    // snap: doing then done; e2e: open; docs: a todo whose later report states nothing.
    await addReport(h.slayDb, d, { type: 'todo', item: 'snap', state: 'doing' }, hook)
    await tick()
    await addReport(h.slayDb, d, { type: 'todo', item: 'snap', state: 'done' }, hook)
    await addReport(h.slayDb, d, { type: 'todo', item: 'e2e', text: 'E2e' }, hook)
    await addReport(h.slayDb, d, { type: 'todo', item: 'docs', state: 'done' }, hook)
    await tick()
    await addReport(h.slayDb, d, { type: 'todo', item: 'docs', text: 'Docs, renamed' }, hook)
    await addReport(h.slayDb, gone, { type: 'note', text: 'gone' }, agent)
    h.db.prepare("UPDATE tasks SET archived_at = datetime('now') WHERE id = ?").run(gone)

    const digests = await listReportDigests(h.slayDb)
    const mine = digests.find((x) => x.taskId === d)
    expect(mine).toEqual({
      taskId: d,
      note: 'Root cause found',
      noteAt: expect.any(String),
      noteType: 'note',
      todosDone: 2,
      todosTotal: 3
    })
    expect(digests.some((x) => x.taskId === quiet)).toBe(false)
    expect(digests.some((x) => x.taskId === gone)).toBe(false)
  })

  it('digest: a reply or a legacy done is the headline when newest', async () => {
    const d = task('Status')
    await addReport(h.slayDb, d, { type: 'note', text: 'working' }, agent)
    await tick()
    legacy(d, 'done', 'Ready to review')
    await addReport(h.slayDb, d, { type: 'todo', item: 'x', state: 'open' }, hook)
    const of = async () => (await listReportDigests(h.slayDb)).find((x) => x.taskId === d)
    expect(await of()).toMatchObject({ note: 'Ready to review', noteType: 'done' })
    await tick()
    await addReport(h.slayDb, d, { type: 'reply', text: 'All green' }, hook)
    expect(await of()).toMatchObject({ note: 'All green', noteType: 'reply' })
  })
})
