/**
 * Relayed hook reports: stored as `hook`, an answer finds its ask by the tool call.
 * Run with: ELECTRON_RUN_AS_NODE=1 ./node_modules/.bin/electron node_modules/vitest/vitest.mjs run --config packages/shared/test-utils/vitest.harness.config.ts packages/apps/hub/src/agent-reports-relay-consumer.test.ts
 */
import { describe, expect, it } from 'vitest'
import { readTaskReports } from '@slayzone/task/server'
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

describe('storeRelayedReports', () => {
  it('stores todos and asks by hook, and answers an ask by its tool call', async () => {
    const hookKey = 'sess-1:tu-1#0'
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
              payload: { source: 'hook', hookKey }
            }
          ]
        },
        deps
      )
    ).toBe(2)
    expect(notified).toEqual([{ taskIds: [taskId] }])
    expect(
      await storeRelayedReports(
        {
          taskId,
          agentId: 'claude-code',
          reports: [{ type: 'answer', text: 'Yes', payload: { hookKey } }]
        },
        deps
      )
    ).toBe(1)
    const data = await readTaskReports(h.slayDb, taskId)
    expect(data.todos).toMatchObject([{ item: 'Unit tests', state: 'doing' }])
    expect(data.asks[0]).toMatchObject({
      question: 'Re-record?',
      author: { type: 'hook', id: 'claude-code' },
      answer: { text: 'Yes', author: { type: 'hook' } }
    })
  })

  it('stores events in the order they came: a prompt left at once still finds its ask', async () => {
    let listener: ((e: { computerId: string; name: string; payload?: unknown }) => void) | null =
      null
    // The first event's reads are slow: unordered, the answer would look for its ask first.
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
    const hookKey = 'sess-2:permission:p1'
    const send = (reports: unknown[]) =>
      listener!({
        computerId: 'c1',
        name: AGENT_REPORTS_EVENT_NAME,
        payload: { taskId, agentId: 'claude-code', reports }
      })
    send([{ type: 'ask', text: 'Allow Bash?', payload: { source: 'hook', hookKey } }])
    send([{ type: 'answer', text: 'Allowed', payload: { source: 'hook', hookKey } }])
    await expect
      .poll(async () =>
        (await readTaskReports(h.slayDb, taskId)).asks.find((a) => a.question === 'Allow Bash?')
      )
      .toMatchObject({ answer: { text: 'Allowed', author: { type: 'hook' } } })
  })

  it('drops what it cannot place: unknown task, invalid report, unmatched answer', async () => {
    expect(
      await storeRelayedReports({ taskId: 'nope', reports: [{ type: 'note', text: 'x' }] }, deps)
    ).toBe(0)
    expect(await storeRelayedReports({ taskId, reports: [{ type: 'Bad' }] }, deps)).toBe(0)
    expect(
      await storeRelayedReports(
        { taskId, reports: [{ type: 'answer', text: 'x', payload: { hookKey: 'none' } }] },
        deps
      )
    ).toBe(0)
  })
})
