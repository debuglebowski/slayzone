/**
 * The hub records every agent state change as history (the Timeline), ends what its
 * last run left open, prunes old spans, and closes the hook asks of an agent that exited.
 * Run with: ELECTRON_RUN_AS_NODE=1 ./node_modules/.bin/electron node_modules/vitest/vitest.mjs run --config packages/shared/test-utils/vitest.harness.config.ts packages/apps/hub/src/agent-state-history.test.ts
 */
import { describe, expect, it } from 'vitest'
import type { TerminalState } from '@slayzone/terminal-contracts'
import { addReport, readTaskReports } from '@slayzone/task/server'
import { createTestHarness } from '../../../shared/test-utils/ipc-harness.js'
import { wireAgentStateHistory } from './agent-state-history'

const h = await createTestHarness()
const projectId = crypto.randomUUID()
h.db
  .prepare('INSERT INTO projects (id, name, color, path) VALUES (?, ?, ?, ?)')
  .run(projectId, 'Alpha', '#000', '/tmp/alpha')
const task = (): string => {
  const id = crypto.randomUUID()
  h.db
    .prepare(
      'INSERT INTO tasks (id, project_id, title, status, priority, "order") VALUES (?, ?, ?, ?, ?, ?)'
    )
    .run(id, projectId, 'Agent task', 'in_progress', 3, 0)
  return id
}
const spans = (taskId: string) =>
  h.db
    .prepare(
      'SELECT state, started_at, ended_at FROM task_agent_states WHERE task_id = ? ORDER BY started_at'
    )
    .all(taskId)

type Listener = (s: string, n: TerminalState, o: TerminalState) => void | Promise<void>
function stateBus() {
  const listeners = new Set<Listener>()
  return {
    onGlobalStateChange: (cb: Listener) => {
      listeners.add(cb)
      return () => listeners.delete(cb)
    },
    emit: (s: string, n: TerminalState, o: TerminalState) =>
      Promise.all([...listeners].map((cb) => cb(s, n, o))),
    size: () => listeners.size
  }
}

describe('wireAgentStateHistory', () => {
  it('records each change of every session as spans; an unchanged state records nothing', async () => {
    const t = task()
    const bus = stateBus()
    let clock = Date.UTC(2026, 11, 1, 9)
    const history = wireAgentStateHistory({
      db: h.slayDb,
      onGlobalStateChange: bus.onGlobalStateChange,
      notifyRenderer: () => undefined,
      now: () => clock
    })
    await history.ready
    await bus.emit(`${t}:${t}`, 'running', 'starting')
    clock += 60_000
    await bus.emit(`${t}:${t}`, 'running', 'running')
    clock += 60_000
    await bus.emit(`${t}:${t}`, 'idle', 'running')
    expect(spans(t)).toEqual([
      {
        state: 'running',
        started_at: '2026-12-01T09:00:00.000Z',
        ended_at: '2026-12-01T09:02:00.000Z'
      },
      { state: 'idle', started_at: '2026-12-01T09:02:00.000Z', ended_at: null }
    ])
    history.stop()
    expect(bus.size()).toBe(0)
  })

  it('stamps when the main agent entered its state, and refreshes the task', async () => {
    const t = task()
    const bus = stateBus()
    const notified: string[][] = []
    const history = wireAgentStateHistory({
      db: h.slayDb,
      onGlobalStateChange: bus.onGlobalStateChange,
      notifyRenderer: (c) => notified.push(c.taskIds),
      now: () => 5_000
    })
    await history.ready
    await bus.emit(`${t}:${t}`, 'idle', 'running')
    expect(h.db.prepare('SELECT agent_state_at FROM tasks WHERE id = ?').get(t)).toEqual({
      agent_state_at: 5_000
    })
    expect(notified).toEqual([[t]])
    await bus.emit(`${t}:tab2`, 'idle', 'running')
    expect(notified).toEqual([[t]])
    history.stop()
  })

  it('at boot, ends spans the last run left open and prunes old ones', async () => {
    const t = task()
    const now = Date.UTC(2026, 11, 1, 12)
    const day = 86_400_000
    const insert = h.db.prepare(
      'INSERT INTO task_agent_states (id, task_id, tab_id, state, started_at, ended_at) VALUES (?, ?, ?, ?, ?, ?)'
    )
    insert.run('open', t, t, 'running', new Date(now - 3_600_000).toISOString(), null)
    insert.run(
      'old',
      t,
      t,
      'running',
      new Date(now - 40 * day).toISOString(),
      new Date(now - 39 * day).toISOString()
    )
    const history = wireAgentStateHistory({
      db: h.slayDb,
      onGlobalStateChange: stateBus().onGlobalStateChange,
      notifyRenderer: () => undefined,
      now: () => now
    })
    await history.ready
    history.stop()
    expect(spans(t)).toEqual([
      {
        state: 'running',
        started_at: new Date(now - 3_600_000).toISOString(),
        ended_at: new Date(now).toISOString()
      }
    ])
  })

  it('an agent that exits closes what its session asked, and refreshes the task', async () => {
    const t = task()
    const bus = stateBus()
    const notified: unknown[] = []
    const history = wireAgentStateHistory({
      db: h.slayDb,
      onGlobalStateChange: bus.onGlobalStateChange,
      notifyRenderer: (c) => notified.push(c)
    })
    await history.ready
    const ask = await addReport(
      h.slayDb,
      t,
      { type: 'ask', text: 'Allow Bash?', payload: { source: 'hook', hookKey: 'k', tabId: t } },
      { type: 'hook', id: 'claude-code' }
    )
    await bus.emit(`${t}:${t}`, 'running', 'idle')
    // Its time changed.
    expect(notified).toEqual([{ taskIds: [t] }])
    notified.length = 0
    await bus.emit(`${t}:${t}`, 'dead', 'running')
    const data = await readTaskReports(h.slayDb, t)
    expect(data.asks.find((a) => a.id === ask.report.id)?.answer?.text).toBe('Agent stopped')
    // Once, for its time and its asks.
    expect(notified).toEqual([{ taskIds: [t] }])
    // The exit ended the span; no new one began.
    expect(spans(t)).toMatchObject([{ state: 'running', ended_at: expect.any(String) }])
    history.stop()
  })

  it('a failed write is recorded, never thrown into the state chain', async () => {
    const bus = stateBus()
    const recorded: Array<{ event: string }> = []
    const history = wireAgentStateHistory({
      db: {
        ...h.slayDb,
        batchTxn: () => Promise.reject(new Error('disk full')),
        run: h.slayDb.run.bind(h.slayDb),
        all: h.slayDb.all.bind(h.slayDb),
        get: h.slayDb.get.bind(h.slayDb)
      } as typeof h.slayDb,
      onGlobalStateChange: bus.onGlobalStateChange,
      notifyRenderer: () => undefined,
      record: (e) => recorded.push(e)
    })
    await history.ready
    await expect(bus.emit('t:t', 'running', 'idle')).resolves.toBeDefined()
    expect(recorded.map((e) => e.event)).toEqual(['task.agent_state_record_failed'])
    history.stop()
  })
})
