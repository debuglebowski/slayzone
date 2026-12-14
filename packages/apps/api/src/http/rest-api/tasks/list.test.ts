/**
 * REST: GET /api/tasks contract tests.
 * Run with: ELECTRON_RUN_AS_NODE=1 ./node_modules/.bin/electron node_modules/vitest/vitest.mjs run --config packages/shared/test-utils/vitest.harness.config.ts packages/apps/api/src/http/rest-api/tasks/list.test.ts
 */
import express from 'express'
import { describe, test, expect, afterAll } from 'vitest'
import { createTestHarness } from '../../../../../../shared/test-utils/ipc-harness.js'
import { mountRestApp } from '../../../../../../shared/test-utils/rest-harness.js'
import { registerListTasksRoute } from './list.js'

const h = await createTestHarness()

const p1 = crypto.randomUUID()
const p2 = crypto.randomUUID()
h.db
  .prepare('INSERT INTO projects (id, name, color, path) VALUES (?, ?, ?, ?)')
  .run(p1, 'Alpha', '#000', '/tmp/alpha')
h.db
  .prepare('INSERT INTO projects (id, name, color, path) VALUES (?, ?, ?, ?)')
  .run(p2, 'Beta', '#000', '/tmp/beta')

const insertTask = h.db.prepare(
  `INSERT INTO tasks (id, project_id, title, status, "order", archived_at, deleted_at, is_temporary)
   VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
)
const t1 = crypto.randomUUID()
const t2 = crypto.randomUUID()
const t3 = crypto.randomUUID()
insertTask.run(t1, p1, 'Alpha in progress', 'in_progress', 1, null, null, 0)
insertTask.run(t2, p1, 'Alpha done', 'done', 2, null, null, 0)
insertTask.run(t3, p2, 'Beta todo', 'todo', 0, null, null, 0)
// Excluded rows: archived, deleted, temporary.
insertTask.run(crypto.randomUUID(), p1, 'Archived', 'todo', 3, '2026-01-01', null, 0)
insertTask.run(crypto.randomUUID(), p1, 'Deleted', 'todo', 4, null, '2026-01-01', 0)
insertTask.run(crypto.randomUUID(), p1, 'Temp', 'todo', 5, null, null, 1)

// Tag on t1 + a dependency making t3 blocked.
const tagId = crypto.randomUUID()
h.db
  .prepare('INSERT INTO tags (id, project_id, name, color) VALUES (?, ?, ?, ?)')
  .run(tagId, p1, 'Bug', '#f00')
h.db.prepare('INSERT INTO task_tags (task_id, tag_id) VALUES (?, ?)').run(t1, tagId)
h.db.prepare('INSERT INTO task_dependencies (task_id, blocks_task_id) VALUES (?, ?)').run(t1, t3)

const app = express()
app.use(express.json())
registerListTasksRoute(app, { db: h.slayDb, notifyRenderer: () => {} })
const rest = await mountRestApp(app)

interface TaskJson {
  id: string
  title: string
  status: string
  project_name: string
  is_blocked: boolean
  tags: string[]
}
type ListResponse = { ok: boolean; data: TaskJson[] }

describe('GET /api/tasks', () => {
  test('happy: lists visible tasks ordered by "order", enriched with tags + is_blocked', async () => {
    const res = await rest.request<ListResponse>('GET', '/api/tasks')
    expect(res.status).toBe(200)
    expect(res.body.ok).toBe(true)
    expect(res.body.data.map((t) => t.id)).toEqual([t3, t1, t2])
    const first = res.body.data.find((t) => t.id === t1)!
    expect(first.project_name).toBe('Alpha')
    expect(first.tags).toEqual(['Bug'])
    expect(first.is_blocked).toBe(false)
    expect(res.body.data.find((t) => t.id === t3)!.is_blocked).toBe(true)
  })

  test('filter: project by case-insensitive name substring', async () => {
    const res = await rest.request<ListResponse>('GET', '/api/tasks?project=alph')
    expect(res.status).toBe(200)
    expect(res.body.data.map((t) => t.id)).toEqual([t1, t2])
  })

  test('filter: project by id prefix, as every --project takes it', async () => {
    const res = await rest.request<ListResponse>('GET', `/api/tasks?project=${p1.slice(0, 8)}`)
    expect(res.status).toBe(200)
    expect(res.body.data.map((t) => t.id)).toEqual([t1, t2])
  })

  test('filter: status aliases resolve against the project an id prefix names', async () => {
    const res = await rest.request<ListResponse>(
      'GET',
      `/api/tasks?project=${p1.slice(0, 8)}&status=in_progress`
    )
    expect(res.status).toBe(200)
    expect(res.body.data.map((t) => t.id)).toEqual([t1])
  })

  test('404: a project this hub does not have (the CLI then asks the other hubs)', async () => {
    const res = await rest.request<{ ok: boolean; error: string }>(
      'GET',
      '/api/tasks?project=0f0f0f0f'
    )
    expect(res.status).toBe(404)
    expect(res.body.ok).toBe(false)
    expect(res.body.error).toContain('No project matching "0f0f0f0f"')
  })

  test('filter: status', async () => {
    const res = await rest.request<ListResponse>('GET', '/api/tasks?status=in_progress')
    expect(res.status).toBe(200)
    expect(res.body.data.map((t) => t.id)).toEqual([t1])
  })

  test('filter: done returns completed tasks only', async () => {
    const res = await rest.request<ListResponse>('GET', '/api/tasks?done=1')
    expect(res.status).toBe(200)
    expect(res.body.data.map((t) => t.id)).toEqual([t2])
  })

  test('limit caps result count', async () => {
    const res = await rest.request<ListResponse>('GET', '/api/tasks?limit=1')
    expect(res.status).toBe(200)
    expect(res.body.data).toHaveLength(1)
  })

  test("each row carries its estimate, as its project's scale shows it", async () => {
    h.db.prepare("UPDATE projects SET estimate_scale = 'tshirt' WHERE id = ?").run(p1)
    h.db.prepare('UPDATE tasks SET task_size_estimate = 5 WHERE id = ?').run(t1)
    try {
      const res = await rest.request<{
        data: {
          id: string
          task_size_estimate: number | null
          task_size_estimate_label: string | null
        }[]
      }>('GET', '/api/tasks')
      const row = (id: string) => res.body.data.find((t) => t.id === id)!
      expect(row(t1)).toMatchObject({ task_size_estimate: 5, task_size_estimate_label: 'L' })
      expect(row(t3)).toMatchObject({ task_size_estimate: null, task_size_estimate_label: null })
    } finally {
      h.db.prepare('UPDATE projects SET estimate_scale = NULL WHERE id = ?').run(p1)
      h.db.prepare('UPDATE tasks SET task_size_estimate = NULL WHERE id = ?').run(t1)
    }
  })

  test('400: invalid limit', async () => {
    const res = await rest.request<{ ok: boolean }>('GET', '/api/tasks?limit=abc')
    expect(res.status).toBe(400)
    expect(res.body.ok).toBe(false)
  })
})

afterAll(async () => {
  await rest.close()
  h.cleanup()
})
