/**
 * REST: /api/tasks/:id/reports contract tests (`slay report`).
 * Run with: ELECTRON_RUN_AS_NODE=1 ./node_modules/.bin/electron node_modules/vitest/vitest.mjs run --config packages/shared/test-utils/vitest.harness.config.ts packages/apps/api/src/http/rest-api/tasks/reports.test.ts
 */
import express from 'express'
import { describe, test, expect } from 'vitest'
import { createTestHarness } from '../../../../../../shared/test-utils/ipc-harness.js'
import { mountRestApp } from '../../../../../../shared/test-utils/rest-harness.js'
import { registerTaskReportRoutes } from './reports.js'

const h = await createTestHarness()

const projectId = crypto.randomUUID()
h.db
  .prepare('INSERT INTO projects (id, name, color, path) VALUES (?, ?, ?, ?)')
  .run(projectId, 'Alpha', '#000', '/tmp/alpha')
const taskId = `66666666-${crypto.randomUUID().slice(9)}`
h.db
  .prepare(
    'INSERT INTO tasks (id, project_id, title, status, priority, "order") VALUES (?, ?, ?, ?, ?, ?)'
  )
  .run(taskId, projectId, 'Reporter', 'in_progress', 3, 0)

const notified: unknown[] = []
const app = express()
app.use(express.json())
// No chat/pty: an answer is stored but cannot be delivered (standalone).
registerTaskReportRoutes(app, {
  db: h.slayDb,
  notifyRenderer: (c: unknown) => notified.push(c)
} as never)
const rest = await mountRestApp(app)

type Ok<T> = { ok: true; data: T }
interface Report {
  id: string
  type: string
  text: string | null
  ref: string | null
  author: { type: string; id: string | null }
}
interface Data {
  reports: Report[]
  headline: Report | null
  asks: {
    id: string
    question: string
    options: unknown[]
    answer: { text: string } | null
  }[]
  todos: { item: string; state: string }[]
}
const path = `/api/tasks/${taskId.slice(0, 8)}/reports`
const post = (body: unknown) =>
  rest.request<
    Ok<{ report: Report; delivered: boolean; deliveryError: string | null }> & {
      error?: string
    }
  >('POST', path, body)

describe('/api/tasks/:id/reports', () => {
  let askId = ''

  test('a note becomes the headline and pings the renderer', async () => {
    const res = await post({
      type: 'note',
      text: 'Root cause found',
      author: { type: 'agent', id: 'claude-code' }
    })
    expect(res.status).toBe(200)
    expect(res.body.data.report).toMatchObject({
      type: 'note',
      author: { type: 'agent', id: 'claude-code' }
    })
    expect(notified.at(-1)).toEqual({ taskIds: [taskId] })
    const list = await rest.request<Ok<Data>>('GET', path)
    expect(list.body.data.headline?.text).toBe('Root cause found')
  })

  test('an ask keeps its options; open=1 lists it until answered', async () => {
    const res = await post({
      type: 'ask',
      text: 'Re-record or pin 26.1?',
      options: [
        { title: 'Re-record', description: 'Accept the new rendering' },
        { title: 'Pin 26.1' }
      ]
    })
    askId = res.body.data.report.id
    const open = await rest.request<Ok<Data>>('GET', `${path}?open=1`)
    expect(open.body.data.asks.map((a) => a.id)).toEqual([askId])
    expect(open.body.data.asks[0].options).toHaveLength(2)
  })

  test('the first answer wins (by id prefix); a second is refused', async () => {
    const first = await post({
      type: 'answer',
      ref: askId.slice(0, 8),
      text: 'Re-record'
    })
    expect(first.status).toBe(200)
    expect(first.body.data.report.ref).toBe(askId)
    expect(first.body.data.delivered).toBe(false)
    expect(first.body.data.deliveryError).toBeTruthy()
    const second = await post({ type: 'answer', ref: askId, text: 'Pin' })
    expect(second.status).toBe(409)
    const open = await rest.request<Ok<Data>>('GET', `${path}?open=1`)
    expect(open.body.data.asks).toEqual([])
  })

  test('todos: the last state per id wins', async () => {
    await post({
      type: 'todo',
      text: 'Snapshot tests',
      item: 'snap',
      state: 'doing'
    })
    await post({ type: 'todo', item: 'snap', state: 'done' })
    const list = await rest.request<Ok<Data>>('GET', path)
    expect(list.body.data.todos).toMatchObject([{ item: 'snap', state: 'done' }])
  })

  test('bad input: 400; unknown ask: 404; unknown task: 404', async () => {
    expect((await post({ type: 'note' })).status).toBe(400)
    expect((await post({ type: 'Bad Type', text: 'x' })).status).toBe(400)
    expect((await post({ type: 'forward', ref: 'nope' })).status).toBe(404)
    const missing = await rest.request('POST', '/api/tasks/ffffffff-0000/reports', {
      type: 'note',
      text: 'x'
    })
    expect(missing.status).toBe(404)
  })

  test('unknown types are stored as-is; type filter', async () => {
    await post({ type: 'milestone', text: 'v1 shipped' })
    const list = await rest.request<Ok<Data>>('GET', `${path}?type=milestone`)
    expect(list.body.data.reports.map((r) => r.text)).toEqual(['v1 shipped'])
  })
})
