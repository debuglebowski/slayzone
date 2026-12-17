/**
 * REST: /api/tasks/:id/reports contract tests (`slay report note` / `list`).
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
  todos: { item: string; state: string }[]
}
const path = `/api/tasks/${taskId.slice(0, 8)}/reports`
const post = (body: unknown) =>
  rest.request<
    Ok<{ report: Report; delivered: boolean; deliveryError: string | null }> & {
      error?: string
    }
  >('POST', path, body)

/** A row as v0.46 stored it. */
const legacy = (type: string, text: string): void => {
  h.db
    .prepare(
      `INSERT INTO task_reports (id, task_id, type, text, author_type) VALUES (?, ?, ?, ?, 'agent')`
    )
    .run(crypto.randomUUID(), taskId, type, text)
}

describe('/api/tasks/:id/reports', () => {
  test('a note becomes the headline and pings the renderer', async () => {
    const res = await post({
      type: 'note',
      text: 'Root cause found',
      author: { type: 'agent', id: 'claude-code' }
    })
    expect(res.status).toBe(200)
    expect(res.body.data).toMatchObject({
      report: { type: 'note', author: { type: 'agent', id: 'claude-code' } },
      delivered: false
    })
    expect(notified.at(-1)).toEqual({ taskIds: [taskId], kinds: ['reports'] })
    const list = await rest.request<Ok<Data>>('GET', path)
    expect(list.body.data.headline?.text).toBe('Root cause found')
    expect(list.body.data).not.toHaveProperty('asks')
  })

  test('a caller cannot pose as a hook: its reply is refused', async () => {
    const res = await post({
      type: 'reply',
      text: 'x',
      author: { type: 'hook', id: 'claude-code' }
    })
    expect(res.status).toBe(400)
  })

  test('a removed type (an older CLI) is a 400 naming its replacement; nothing stored', async () => {
    const before = (await rest.request<Ok<Data>>('GET', path)).body.data.reports.length
    for (const [body, hint] of [
      [{ type: 'done', text: 'x' }, /slay tasks update --status review/],
      [{ type: 'blocked', text: 'x' }, /slay tasks blockers --add/],
      [{ type: 'ask', text: 'Q?', options: [{ title: 'A' }] }, /your own session/],
      [{ type: 'answer', ref: 'abc', text: 'A' }, /slay agent send/],
      [{ type: 'todo', item: 'x' }, /TodoWrite/],
      [{ type: 'milestone', text: 'v1' }, /only a note/]
    ] as const) {
      const res = await post(body)
      expect(res.status, body.type).toBe(400)
      expect(res.body.error).toMatch(hint)
    }
    expect((await rest.request<Ok<Data>>('GET', path)).body.data.reports).toHaveLength(before)
  })

  test('legacy rows are read as-is; a type filter; the newest legacy done is the headline', async () => {
    await new Promise((r) => setTimeout(r, 5))
    legacy('ask', 'Pin?')
    legacy('done', 'Shipped')
    const asks = await rest.request<Ok<Data>>('GET', `${path}?type=ask`)
    expect(asks.body.data.reports.map((r) => r.text)).toEqual(['Pin?'])
    const all = await rest.request<Ok<Data>>('GET', path)
    expect(all.body.data.headline).toMatchObject({ type: 'done', text: 'Shipped' })
  })

  test('bad input: 400; unknown task: 404', async () => {
    expect((await post({ type: 'note' })).status).toBe(400)
    expect((await post({ type: 'Bad Type', text: 'x' })).status).toBe(400)
    const missing = await rest.request('POST', '/api/tasks/ffffffff-0000/reports', {
      type: 'note',
      text: 'x'
    })
    expect(missing.status).toBe(404)
  })
})
