/**
 * Relayed hook reports: todos and turn-end replies stored as `hook`; anything else an
 * older computer still relays (asks, answers) is dropped.
 * Run with: ELECTRON_RUN_AS_NODE=1 ./node_modules/.bin/electron node_modules/vitest/vitest.mjs run --config packages/shared/test-utils/vitest.harness.config.ts packages/apps/hub/src/agent-reports-relay-consumer.test.ts
 */
import { describe, expect, it } from 'vitest'
import { createTestHarness } from '../../../shared/test-utils/ipc-harness.js'
import { AGENT_REPORTS_EVENT_NAME } from '@slayzone/computer-transport/shared'
import {
  attachAgentReportsRelayConsumer,
  storeRelayedReports
} from './agent-reports-relay-consumer'

const h = await createTestHarness()
const projectId = crypto.randomUUID()
h.db
  .prepare('INSERT INTO projects (id, name, color, path) VALUES (?, ?, ?, ?)')
  .run(projectId, 'Alpha', '#000', '/tmp/alpha')
const taskId = crypto.randomUUID()
h.db
  .prepare(
    'INSERT INTO tasks (id, project_id, title, status, priority, "order") VALUES (?, ?, ?, ?, ?, ?)'
  )
  .run(taskId, projectId, 'Hooked', 'in_progress', 3, 0)
const notified: unknown[] = []
const deps = { db: h.slayDb, notifyRenderer: (c: unknown) => notified.push(c) } as never

const rows = (id = taskId) =>
  h.db
    .prepare(
      'SELECT type, text, item, author_type, author_id FROM task_reports WHERE task_id = ? ORDER BY rowid'
    )
    .all(id) as Array<Record<string, unknown>>

describe('storeRelayedReports', () => {
  it('stores todos and replies by hook; drops asks, answers and every other type', async () => {
    expect(
      await storeRelayedReports(
        {
          taskId,
          agentId: 'claude-code',
          reports: [
            { type: 'todo', text: 'Unit tests', item: 'Unit tests', state: 'doing' },
            {
              type: 'ask',
              text: 'Re-record?',
              options: [{ title: 'Yes' }],
              payload: { source: 'hook', hookKey: 'sess-1:tu-1#0' }
            },
            { type: 'answer', text: 'Yes', payload: { hookKey: 'sess-1:tu-1#0' } },
            { type: 'note', text: 'not from a hook' },
            { type: 'done', text: 'not from a hook' },
            { type: 'reply', text: 'Fixed the bug.' }
          ]
        },
        deps
      )
    ).toBe(2)
    expect(notified).toEqual([{ taskIds: [taskId], kinds: ['reports'] }])
    expect(rows()).toEqual([
      {
        type: 'todo',
        text: 'Unit tests',
        item: 'Unit tests',
        author_type: 'hook',
        author_id: 'claude-code'
      },
      {
        type: 'reply',
        text: 'Fixed the bug.',
        item: null,
        author_type: 'hook',
        author_id: 'claude-code'
      }
    ])
  })

  it('an older computer relaying only asks and answers stores nothing and notifies no one', async () => {
    notified.length = 0
    expect(
      await storeRelayedReports(
        {
          taskId,
          agentId: 'claude-code',
          reports: [
            { type: 'ask', text: 'Allow Bash?', payload: { source: 'hook', hookKey: 'k' } },
            { type: 'answer', text: 'Allowed', payload: { source: 'hook', hookKey: 'k' } }
          ]
        },
        deps
      )
    ).toBe(0)
    expect(notified).toEqual([])
  })

  it('stores events in the order they came', async () => {
    const other = crypto.randomUUID()
    h.db
      .prepare(
        'INSERT INTO tasks (id, project_id, title, status, priority, "order") VALUES (?, ?, ?, ?, ?, ?)'
      )
      .run(other, projectId, 'Ordered', 'in_progress', 3, 0)
    let listener: ((e: { computerId: string; name: string; payload?: unknown }) => void) | null =
      null
    // The first event's reads are slow: unordered, the second reply would land first.
    let slow = true
    const db = Object.create(h.slayDb) as typeof h.slayDb
    db.get = (async (sql: string, params?: unknown[]) => {
      if (slow) {
        slow = false
        await new Promise((r) => setTimeout(r, 50))
      }
      return h.slayDb.get(sql, params)
    }) as typeof db.get
    attachAgentReportsRelayConsumer(
      { events: { on: (_e, l) => void (listener = l) } },
      { db, notifyRenderer: () => undefined }
    )
    const send = (text: string) =>
      listener!({
        computerId: 'c1',
        name: AGENT_REPORTS_EVENT_NAME,
        payload: { taskId: other, agentId: 'codex', reports: [{ type: 'reply', text }] }
      })
    send('first')
    send('second')
    await expect.poll(() => rows(other).map((r) => r.text)).toEqual(['first', 'second'])
  })

  it('drops what it cannot place: unknown task, invalid report', async () => {
    expect(
      await storeRelayedReports({ taskId: 'nope', reports: [{ type: 'reply', text: 'x' }] }, deps)
    ).toBe(0)
    expect(await storeRelayedReports({ taskId, reports: [{ type: 'Bad' }] }, deps)).toBe(0)
    expect(await storeRelayedReports({ taskId, reports: [{ type: 'reply' }] }, deps)).toBe(0)
  })
})
