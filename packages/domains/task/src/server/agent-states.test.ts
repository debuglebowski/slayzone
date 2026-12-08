/**
 * Agent state history (`task_agent_states`) and what the Timeline reads of it.
 * Run with: ELECTRON_RUN_AS_NODE=1 ./node_modules/.bin/electron node_modules/vitest/vitest.mjs run --config packages/shared/test-utils/vitest.harness.config.ts packages/domains/task/src/server/agent-states.test.ts
 */
import { describe, expect, it } from 'vitest'
import { createTestHarness } from '../../../../shared/test-utils/ipc-harness.js'
import {
  agentStateSessionParts,
  closeOpenAgentStates,
  listAgentStates,
  pruneAgentStates,
  recordAgentState,
  stampAgentStateAt
} from './agent-states'
import { addReport, closeHookAsksOfTab, readTaskReports } from './reports'
import { readTimeline } from './timeline'

const h = await createTestHarness()
const project = (name: string, columns: unknown = null): string => {
  const id = crypto.randomUUID()
  h.db
    .prepare('INSERT INTO projects (id, name, color, path, columns_config) VALUES (?, ?, ?, ?, ?)')
    .run(id, name, '#123456', `/tmp/${id}`, columns ? JSON.stringify(columns) : null)
  return id
}
const alpha = project('Alpha')
const beta = project('Beta')
const task = (title: string, projectId = alpha, status = 'in_progress'): string => {
  const id = crypto.randomUUID()
  h.db
    .prepare(
      'INSERT INTO tasks (id, project_id, title, status, priority, "order") VALUES (?, ?, ?, ?, ?, ?)'
    )
    .run(id, projectId, title, status, 3, 0)
  return id
}
const spans = (taskId: string) =>
  h.db
    .prepare(
      'SELECT tab_id, state, started_at, ended_at FROM task_agent_states WHERE task_id = ? ORDER BY started_at'
    )
    .all(taskId) as Array<{
    tab_id: string
    state: string
    started_at: string
    ended_at: string | null
  }>
const iso = (min: number): string => new Date(Date.UTC(2026, 11, 1, 9, min)).toISOString()
const agent = { type: 'agent' as const, id: 'claude-code' }
const hook = { type: 'hook' as const, id: 'claude-code' }

describe('agent state history', () => {
  it('session ids name the task and its tab; a bare task id is its main tab', () => {
    expect(agentStateSessionParts('t1:tab2')).toEqual({ taskId: 't1', tabId: 'tab2' })
    expect(agentStateSessionParts('t1:t1')).toEqual({ taskId: 't1', tabId: 't1' })
    expect(agentStateSessionParts('t1')).toEqual({ taskId: 't1', tabId: 't1' })
  })

  it('each change ends the tab’s open span and begins the next; an exit only ends it', async () => {
    const t = task('Recorded')
    await recordAgentState(h.slayDb, `${t}:${t}`, 'running', iso(0))
    await recordAgentState(h.slayDb, `${t}:${t}`, 'idle', iso(5))
    await recordAgentState(h.slayDb, `${t}:other`, 'running', iso(6))
    await recordAgentState(h.slayDb, `${t}:${t}`, 'running', iso(7))
    await recordAgentState(h.slayDb, `${t}:${t}`, 'dead', iso(9))
    expect(spans(t)).toEqual([
      { tab_id: t, state: 'running', started_at: iso(0), ended_at: iso(5) },
      { tab_id: t, state: 'idle', started_at: iso(5), ended_at: iso(7) },
      // Another tab of the task keeps its own span.
      { tab_id: 'other', state: 'running', started_at: iso(6), ended_at: null },
      { tab_id: t, state: 'running', started_at: iso(7), ended_at: iso(9) }
    ])
  })

  it('records nothing for a task that does not exist, and never throws for it', async () => {
    await recordAgentState(h.slayDb, 'no-such-task:tab', 'running', iso(0))
    expect(
      h.db
        .prepare("SELECT COUNT(*) AS n FROM task_agent_states WHERE task_id = 'no-such-task'")
        .get()
    ).toEqual({ n: 0 })
  })

  it('a deleted task takes its history with it', async () => {
    const t = task('Gone')
    await recordAgentState(h.slayDb, `${t}:${t}`, 'running', iso(0))
    h.db.prepare('DELETE FROM tasks WHERE id = ?').run(t)
    expect(spans(t)).toEqual([])
  })

  it('an erased task records no new history', async () => {
    const t = task('Erased')
    h.db.exec(
      "INSERT OR IGNORE INTO content_erasure_jobs (id, scope, manifest) VALUES ('job-erased', '{}', '{}')"
    )
    h.db
      .prepare("INSERT INTO content_erasure_tasks (task_id, job_id) VALUES (?, 'job-erased')")
      .run(t)
    await expect(recordAgentState(h.slayDb, `${t}:${t}`, 'running', iso(0))).rejects.toThrow(
      /erased/
    )
    expect(spans(t)).toEqual([])
  })

  it('boot ends what the last run left open, not what began since', async () => {
    const t = task('Restarted')
    await recordAgentState(h.slayDb, `${t}:a`, 'running', iso(0))
    await recordAgentState(h.slayDb, `${t}:b`, 'running', iso(20))
    expect(await closeOpenAgentStates(h.slayDb, iso(10))).toBeGreaterThanOrEqual(1)
    expect(spans(t)).toEqual([
      { tab_id: 'a', state: 'running', started_at: iso(0), ended_at: iso(10) },
      { tab_id: 'b', state: 'running', started_at: iso(20), ended_at: null }
    ])
  })

  it('prunes spans that ended over 30 days ago; open ones stay', async () => {
    const t = task('Old')
    const day = 86_400_000
    const now = Date.UTC(2026, 11, 1)
    const at = (daysAgo: number) => new Date(now - daysAgo * day).toISOString()
    await recordAgentState(h.slayDb, `${t}:${t}`, 'running', at(40))
    await recordAgentState(h.slayDb, `${t}:${t}`, 'idle', at(35))
    await recordAgentState(h.slayDb, `${t}:${t}`, 'running', at(29))
    await recordAgentState(h.slayDb, `${t}:${t}`, 'idle', at(1))
    await pruneAgentStates(h.slayDb, now)
    expect(spans(t).map((s) => s.started_at)).toEqual([at(35), at(29), at(1)])
  })

  it('lists the spans overlapping a range, of live tasks only, by project', async () => {
    const own = project('Listed')
    const a = task('In range', own)
    const b = task('Other project', beta)
    const archived = task('Archived', own)
    await recordAgentState(h.slayDb, `${a}:${a}`, 'running', '2030-01-01T08:00:00.000Z')
    await recordAgentState(h.slayDb, `${a}:${a}`, 'idle', '2030-01-01T09:00:00.000Z')
    await recordAgentState(h.slayDb, `${a}:${a}`, 'running', '2030-01-01T10:00:00.000Z')
    await recordAgentState(h.slayDb, `${b}:${b}`, 'running', '2030-01-01T10:00:00.000Z')
    await recordAgentState(h.slayDb, `${archived}:x`, 'running', '2030-01-01T10:00:00.000Z')
    h.db.prepare("UPDATE tasks SET archived_at = datetime('now') WHERE id = ?").run(archived)
    const rows = await listAgentStates(h.slayDb, {
      since: '2030-01-01T09:30:00.000Z',
      projectId: own
    })
    expect(rows.map((r) => [r.taskId, r.state, r.startedAt])).toEqual([
      // The idle span 9:00 → 10:00 overlaps 9:30; the first running span does not.
      [a, 'idle', '2030-01-01T09:00:00.000Z'],
      [a, 'running', '2030-01-01T10:00:00.000Z']
    ])
  })
})

describe('when the main agent entered its state (tasks.agent_state_at)', () => {
  const at = (id: string) =>
    (
      h.db.prepare('SELECT agent_state_at FROM tasks WHERE id = ?').get(id) as {
        agent_state_at: number | null
      }
    ).agent_state_at

  it('stamps the main tab entering another state; returns whether it did', async () => {
    const t = task('Stamped')
    expect(await stampAgentStateAt(h.slayDb, `${t}:${t}`, 'running', 'starting', 1_000)).toBe(false)
    expect(at(t)).toBeNull()
    expect(await stampAgentStateAt(h.slayDb, `${t}:${t}`, 'idle', 'running', 2_000)).toBe(true)
    expect(at(t)).toBe(2_000)
    expect(await stampAgentStateAt(h.slayDb, t, 'running', 'idle', 3_000)).toBe(true)
    expect(at(t)).toBe(3_000)
    expect(await stampAgentStateAt(h.slayDb, `${t}:${t}`, 'dead', 'running', 4_000)).toBe(true)
    expect(at(t)).toBe(4_000)
  })

  it('running, background and starting are one state: still running', async () => {
    const t = task('Working')
    await stampAgentStateAt(h.slayDb, `${t}:${t}`, 'running', 'idle', 1_000)
    expect(await stampAgentStateAt(h.slayDb, `${t}:${t}`, 'background', 'running', 2_000)).toBe(
      false
    )
    expect(await stampAgentStateAt(h.slayDb, `${t}:${t}`, 'running', 'background', 3_000)).toBe(
      false
    )
    expect(at(t)).toBe(1_000)
  })

  it('another tab of the task, or no such task, stamps nothing', async () => {
    const t = task('Panes')
    expect(await stampAgentStateAt(h.slayDb, `${t}:tab2`, 'idle', 'running', 1_000)).toBe(false)
    expect(at(t)).toBeNull()
    expect(await stampAgentStateAt(h.slayDb, 'nope:nope', 'idle', 'running', 1_000)).toBe(false)
  })
})

describe('closing hook asks of an agent that exited', () => {
  it('answers the open hook asks of that tab (and tabless ones on the main tab)', async () => {
    const t = task('Hooked')
    const ask = async (text: string, payload: Record<string, unknown>) =>
      (await addReport(h.slayDb, t, { type: 'ask', text, payload }, hook)).report.id
    const mainTab = await ask('Allow Bash?', { source: 'hook', hookKey: 'k1', tabId: t })
    const legacy = await ask('Re-record?', { source: 'hook', hookKey: 'k2' })
    const otherTab = await ask('Allow Edit?', { source: 'hook', hookKey: 'k3', tabId: 'tab2' })
    const own = (await addReport(h.slayDb, t, { type: 'ask', text: 'Ship it?' }, agent)).report.id
    const later = new Date(Date.now() + 60_000).toISOString()

    expect(await closeHookAsksOfTab(h.slayDb, t, t, later)).toBe(2)
    const asks = new Map((await readTaskReports(h.slayDb, t)).asks.map((a) => [a.id, a]))
    expect(asks.get(mainTab)?.answer).toMatchObject({
      text: 'Agent stopped',
      author: { type: 'hook' }
    })
    expect(asks.get(legacy)?.answer?.text).toBe('Agent stopped')
    // Another tab's agent may still show its prompt; the agent's own `slay report` ask waits.
    expect(asks.get(otherTab)?.answer).toBeNull()
    expect(asks.get(own)?.answer).toBeNull()
    expect(await closeHookAsksOfTab(h.slayDb, t, 'tab2', later)).toBe(1)
  })

  it('leaves asks made after the exit', async () => {
    const t = task('Respawned')
    await addReport(
      h.slayDb,
      t,
      { type: 'ask', text: 'Allow Bash?', payload: { source: 'hook', hookKey: 'k', tabId: t } },
      hook
    )
    expect(await closeHookAsksOfTab(h.slayDb, t, t, '2000-01-01T00:00:00.000Z')).toBe(0)
  })
})

describe('readTimeline', () => {
  it('one row per task with activity since: spans, asks open in the range, marks', async () => {
    const p = project('Timeline', [
      { id: 'todo', label: 'Todo', color: 'gray', position: 0, category: 'unstarted' },
      { id: 'shipped', label: 'Shipped', color: 'green', position: 1, category: 'completed' }
    ])
    const ran = task('Ran', p, 'todo')
    const asked = task('Asked', p, 'shipped')
    const quiet = task('Quiet', p)
    const now = Date.now()
    const ago = (min: number) => new Date(now - min * 60_000).toISOString()
    await recordAgentState(h.slayDb, `${ran}:${ran}`, 'running', ago(50))
    await recordAgentState(h.slayDb, `${ran}:${ran}`, 'idle', ago(40))
    // An ask from before the range, still open, and one answered before it.
    const openAsk = (await addReport(h.slayDb, asked, { type: 'ask', text: 'Pin 26.1?' }, agent))
      .report.id
    h.db.prepare('UPDATE task_reports SET created_at = ? WHERE id = ?').run(ago(300), openAsk)
    const oldAsk = (await addReport(h.slayDb, quiet, { type: 'ask', text: 'Old?' }, agent)).report
      .id
    await addReport(h.slayDb, quiet, { type: 'answer', ref: oldAsk, text: 'Yes' }, agent)
    h.db.prepare('UPDATE task_reports SET created_at = ? WHERE task_id = ?').run(ago(400), quiet)
    await addReport(h.slayDb, ran, { type: 'note', text: 'Root cause found' }, agent)
    await new Promise((r) => setTimeout(r, 5))
    await addReport(
      h.slayDb,
      ran,
      { type: 'todo', text: 'Snapshot tests', item: 'snap', state: 'doing' },
      agent
    )

    const rows = await readTimeline(h.slayDb, { since: ago(60), projectId: p })
    const byTitle = new Map(rows.map((r) => [r.title, r]))
    expect([...byTitle.keys()].sort()).toEqual(['Asked', 'Ran'])
    expect(byTitle.get('Ran')).toMatchObject({
      projectId: p,
      projectName: 'Timeline',
      projectColor: '#123456',
      done: false,
      spans: [
        { tabId: ran, state: 'running', startedAt: ago(50), endedAt: ago(40) },
        { tabId: ran, state: 'idle', startedAt: ago(40), endedAt: null }
      ],
      waits: [],
      marks: [
        { type: 'note', text: 'Root cause found', state: null, author: agent },
        { type: 'todo', text: 'Snapshot tests', state: 'doing' }
      ]
    })
    // A project's own done column counts as done.
    expect(byTitle.get('Asked')).toMatchObject({
      done: true,
      spans: [],
      marks: [],
      waits: [{ askId: openAsk, question: 'Pin 26.1?', askedAt: ago(300), answeredAt: null }]
    })
    // Another project: nothing of this one.
    expect(await readTimeline(h.slayDb, { since: ago(60), projectId: project('Empty') })).toEqual(
      []
    )
  })
})
