/**
 * REST: GET /api/tasks/search contract tests.
 * Run with: ELECTRON_RUN_AS_NODE=1 ./node_modules/.bin/electron node_modules/vitest/vitest.mjs run --config packages/shared/test-utils/vitest.harness.config.ts packages/apps/api/src/http/rest-api/tasks/search.test.ts
 */
import express from 'express'
import { describe, test, expect, afterAll } from 'vitest'
import { createTestHarness } from '../../../../../../shared/test-utils/ipc-harness.js'
import { mountRestApp } from '../../../../../../shared/test-utils/rest-harness.js'
import { registerSearchTasksRoute } from './search.js'

const h = await createTestHarness()

const p1 = crypto.randomUUID()
const p2 = crypto.randomUUID()
h.db
  .prepare('INSERT INTO projects (id, name, color, path) VALUES (?, ?, ?, ?)')
  .run(p1, 'Alpha', '#000', '/tmp/a')
h.db
  .prepare('INSERT INTO projects (id, name, color, path) VALUES (?, ?, ?, ?)')
  .run(p2, 'Beta', '#000', '/tmp/b')

const insertTask = h.db.prepare(
  `INSERT INTO tasks (id, project_id, title, description, deleted_at, is_temporary) VALUES (?, ?, ?, ?, ?, ?)`
)
const titleHit = crypto.randomUUID()
const descHit = crypto.randomUUID()
const otherProject = crypto.randomUUID()
insertTask.run(titleHit, p1, 'Fix LOGIN bug', null, null, 0)
insertTask.run(descHit, p1, 'Unrelated', 'the login flow is broken', null, 0)
insertTask.run(otherProject, p2, 'login page', null, null, 0)
insertTask.run(crypto.randomUUID(), p1, 'login deleted', null, '2026-01-01', 0)
insertTask.run(crypto.randomUUID(), p1, 'login temp', null, null, 1)

const app = express()
app.use(express.json())
registerSearchTasksRoute(app, { db: h.slayDb, notifyRenderer: () => {} })
const rest = await mountRestApp(app)

type SearchResponse = { ok: boolean; data: { id: string; title: string }[] }

describe('GET /api/tasks/search', () => {
  test('happy: case-insensitive title + description match, deleted/temp excluded', async () => {
    const res = await rest.request<SearchResponse>('GET', '/api/tasks/search?q=login')
    expect(res.status).toBe(200)
    const ids = res.body.data.map((t) => t.id).sort()
    expect(ids).toEqual([titleHit, descHit, otherProject].sort())
  })

  test('filter: project narrows results', async () => {
    const res = await rest.request<SearchResponse>('GET', '/api/tasks/search?q=login&project=Beta')
    expect(res.status).toBe(200)
    expect(res.body.data.map((t) => t.id)).toEqual([otherProject])
  })

  test('filter: project by id prefix, as every --project takes it', async () => {
    const res = await rest.request<SearchResponse>(
      'GET',
      `/api/tasks/search?q=login&project=${p2.slice(0, 8)}`
    )
    expect(res.status).toBe(200)
    expect(res.body.data.map((t) => t.id)).toEqual([otherProject])
  })

  test('404: a project this hub does not have (the CLI then asks the other hubs)', async () => {
    const res = await rest.request<{ ok: boolean; error: string }>(
      'GET',
      '/api/tasks/search?q=login&project=0f0f0f0f'
    )
    expect(res.status).toBe(404)
    expect(res.body.ok).toBe(false)
  })

  test('limit caps result count', async () => {
    const res = await rest.request<SearchResponse>('GET', '/api/tasks/search?q=login&limit=1')
    expect(res.status).toBe(200)
    expect(res.body.data).toHaveLength(1)
  })

  test('400: missing q', async () => {
    const res = await rest.request<{ ok: boolean }>('GET', '/api/tasks/search')
    expect(res.status).toBe(400)
    expect(res.body.ok).toBe(false)
  })
})

afterAll(async () => {
  await rest.close()
  h.cleanup()
})
