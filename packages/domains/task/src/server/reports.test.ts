/**
 * Agent reports across tasks: the Inbox's open/answered asks and the Activity view.
 * Run with: ELECTRON_RUN_AS_NODE=1 ./node_modules/.bin/electron node_modules/vitest/vitest.mjs run --config packages/shared/test-utils/vitest.harness.config.ts packages/domains/task/src/server/reports.test.ts
 */
import { describe, expect, it } from 'vitest'
import { createTestHarness } from '../../../../shared/test-utils/ipc-harness.js'
import { TURN_CLOSING_REPORT_TYPES } from '@slayzone/task-contracts'
import {
  addReport,
  hasTurnClosingReportSince,
  latestAgentReportAt,
  listAsks,
  listRecentReports,
  listReportDigests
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
const agent = { type: 'agent' as const, id: 'claude-code' }
const you = { type: 'user' as const, id: null }

describe('reports across tasks', () => {
  it('open asks oldest first; answered ones newest answer first; archived tasks left out', async () => {
    const a = task('A')
    const b = task('B')
    const gone = task('Archived')
    const askA = (await addReport(h.slayDb, a, { type: 'ask', text: 'A?' }, agent)).report
    await new Promise((r) => setTimeout(r, 5))
    const askB = (await addReport(h.slayDb, b, { type: 'ask', text: 'B?' }, agent)).report
    await addReport(h.slayDb, gone, { type: 'ask', text: 'Gone?' }, agent)
    h.db.prepare("UPDATE tasks SET archived_at = datetime('now') WHERE id = ?").run(gone)
    await addReport(h.slayDb, b, { type: 'forward', ref: askB.id }, agent)

    const open = await listAsks(h.slayDb, { state: 'open' })
    expect(open.map((x) => x.question)).toEqual(['A?', 'B?'])
    expect(open[1].forwardedAt).not.toBeNull()

    await addReport(h.slayDb, a, { type: 'answer', ref: askA.id, text: 'Yes' }, you)
    expect((await listAsks(h.slayDb, { state: 'open' })).map((x) => x.question)).toEqual(['B?'])
    expect(await listAsks(h.slayDb, { state: 'answered' })).toMatchObject([
      { question: 'A?', answer: { text: 'Yes', author: { type: 'user' } } }
    ])
  })

  it('recent: newest first across tasks, paged by created_at', async () => {
    const c = task('C')
    await addReport(h.slayDb, c, { type: 'note', text: 'one' }, agent)
    await new Promise((r) => setTimeout(r, 5))
    await addReport(h.slayDb, c, { type: 'note', text: 'two' }, agent)
    const recent = await listRecentReports(h.slayDb, { limit: 2 })
    expect(recent.map((r) => r.text)).toEqual(['two', 'one'])
    const older = await listRecentReports(h.slayDb, { before: recent[1].createdAt })
    expect(older.every((r) => r.createdAt < recent[1].createdAt)).toBe(true)
  })

  it('digest: newest note, open asks and todos done of total per task, archived left out', async () => {
    const d = task('D')
    const quiet = task('Quiet')
    const gone = task('Archived digest')
    await addReport(h.slayDb, d, { type: 'note', text: 'old' }, agent)
    await new Promise((r) => setTimeout(r, 5))
    await addReport(h.slayDb, d, { type: 'note', text: 'Root cause found' }, agent)
    const ask = (await addReport(h.slayDb, d, { type: 'ask', text: 'Pin?' }, agent)).report
    await addReport(h.slayDb, d, { type: 'ask', text: 'Re-record?' }, agent)
    await addReport(h.slayDb, d, { type: 'answer', ref: ask.id, text: 'No' }, you)
    // snap: doing then done; e2e: open; notes: a todo whose later report states nothing.
    await addReport(h.slayDb, d, { type: 'todo', item: 'snap', state: 'doing' }, agent)
    await new Promise((r) => setTimeout(r, 5))
    await addReport(h.slayDb, d, { type: 'todo', item: 'snap', state: 'done' }, agent)
    await addReport(h.slayDb, d, { type: 'todo', item: 'e2e', text: 'E2e' }, agent)
    await addReport(h.slayDb, d, { type: 'todo', item: 'docs', state: 'done' }, agent)
    await new Promise((r) => setTimeout(r, 5))
    await addReport(h.slayDb, d, { type: 'todo', item: 'docs', text: 'Docs, renamed' }, agent)
    await addReport(h.slayDb, gone, { type: 'note', text: 'gone' }, agent)
    h.db.prepare("UPDATE tasks SET archived_at = datetime('now') WHERE id = ?").run(gone)

    const digests = await listReportDigests(h.slayDb)
    const mine = digests.find((x) => x.taskId === d)
    expect(mine).toMatchObject({
      note: 'Root cause found',
      noteType: 'note',
      openAsks: 1,
      todosDone: 2,
      todosTotal: 3
    })
    expect(mine?.noteAt).toBeTruthy()
    expect(digests.some((x) => x.taskId === quiet)).toBe(false)
    expect(digests.some((x) => x.taskId === gone)).toBe(false)
  })

  it('digest: the headline is the newest status report, whatever its type', async () => {
    const d = task('Status')
    await addReport(h.slayDb, d, { type: 'note', text: 'working' }, agent)
    await new Promise((r) => setTimeout(r, 5))
    await addReport(h.slayDb, d, { type: 'done', text: 'Ready to review' }, agent)
    await addReport(h.slayDb, d, { type: 'todo', item: 'x', state: 'open' }, agent)
    const mine = (await listReportDigests(h.slayDb)).find((x) => x.taskId === d)
    expect(mine).toMatchObject({ note: 'Ready to review', noteType: 'done' })
  })
})

describe('turn-closing reports (the Stop gate)', () => {
  it('finds an agent’s note/done/blocked/ask since a time, nothing else', async () => {
    const t = task('Turn')
    const before = new Date(Date.now() - 1000).toISOString()
    expect(await hasTurnClosingReportSince(h.slayDb, t, before)).toBe(false)
    // Not turn-closing: a todo, a user's note, a hook's ask.
    await addReport(h.slayDb, t, { type: 'todo', text: 'Step' }, agent)
    await addReport(h.slayDb, t, { type: 'note', text: 'From the user' }, you)
    await addReport(h.slayDb, t, { type: 'ask', text: 'Tool ask?' }, { type: 'hook', id: null })
    expect(await hasTurnClosingReportSince(h.slayDb, t, before)).toBe(false)
    expect(TURN_CLOSING_REPORT_TYPES).toEqual(['note', 'done', 'blocked', 'ask'])
    for (const type of TURN_CLOSING_REPORT_TYPES) {
      const u = task(`Turn ${type}`)
      await addReport(h.slayDb, u, { type, text: 'Closing' }, agent)
      expect(await hasTurnClosingReportSince(h.slayDb, u, before)).toBe(true)
      // Reported before the turn began: does not close it.
      const later = new Date(Date.now() + 1000).toISOString()
      expect(await hasTurnClosingReportSince(h.slayDb, u, later)).toBe(false)
    }
  })

  it('latestAgentReportAt: the newest agent-authored report of any type', async () => {
    const t = task('Latest')
    expect(await latestAgentReportAt(h.slayDb, t)).toBeNull()
    // The user's and a hook's reports are not the agent's.
    await addReport(h.slayDb, t, { type: 'note', text: 'From the user' }, you)
    await addReport(h.slayDb, t, { type: 'ask', text: 'Tool ask?' }, { type: 'hook', id: null })
    expect(await latestAgentReportAt(h.slayDb, t)).toBeNull()
    const first = (await addReport(h.slayDb, t, { type: 'todo', text: 'Step' }, agent)).report
    await new Promise((r) => setTimeout(r, 5))
    const second = (await addReport(h.slayDb, t, { type: 'todo', text: 'Step 2' }, agent)).report
    expect(await latestAgentReportAt(h.slayDb, t)).toBe(second.createdAt)
    expect(second.createdAt > first.createdAt).toBe(true)
  })
})
