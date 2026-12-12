/**
 * REST: GET /api/tasks/:id contract tests.
 * Run with: ELECTRON_RUN_AS_NODE=1 ./node_modules/.bin/electron node_modules/vitest/vitest.mjs run --config packages/shared/test-utils/vitest.harness.config.ts packages/apps/api/src/http/rest-api/tasks/get.test.ts
 */
import express from 'express'
import { describe, test, expect, afterAll } from 'vitest'
import { createTestHarness } from '../../../../../../shared/test-utils/ipc-harness.js'
import { mountRestApp } from '../../../../../../shared/test-utils/rest-harness.js'
import { registerGetTaskRoute } from './get.js'

const h = await createTestHarness()

const projectId = crypto.randomUUID()
h.db
  .prepare('INSERT INTO projects (id, name, color, path) VALUES (?, ?, ?, ?)')
  .run(projectId, 'Alpha', '#000', '/tmp/alpha')

const insertTask = h.db.prepare('INSERT INTO tasks (id, project_id, title) VALUES (?, ?, ?)')
const taskId = `11111111-${crypto.randomUUID().slice(9)}`
const blockerId = crypto.randomUUID()
const blockedId = crypto.randomUUID()
insertTask.run(taskId, projectId, 'Main task')
insertTask.run(blockerId, projectId, 'Blocker task')
insertTask.run(blockedId, projectId, 'Blocked task')
// Ambiguous-prefix pair.
insertTask.run(`22222222-aaaa-${crypto.randomUUID().slice(14)}`, projectId, 'Amb 1')
insertTask.run(`22222222-bbbb-${crypto.randomUUID().slice(14)}`, projectId, 'Amb 2')

const tagId = crypto.randomUUID()
h.db
  .prepare('INSERT INTO tags (id, project_id, name, color) VALUES (?, ?, ?, ?)')
  .run(tagId, projectId, 'Bug', '#f00')
h.db.prepare('INSERT INTO task_tags (task_id, tag_id) VALUES (?, ?)').run(taskId, tagId)
const insertDep = h.db.prepare(
  'INSERT INTO task_dependencies (task_id, blocks_task_id) VALUES (?, ?)'
)
insertDep.run(blockerId, taskId) // blocker blocks main
insertDep.run(taskId, blockedId) // main blocks blocked

const app = express()
app.use(express.json())
registerGetTaskRoute(app, { db: h.slayDb, notifyRenderer: () => {} })
const rest = await mountRestApp(app)

interface Detail {
  ok: boolean
  data: {
    id: string
    title: string
    project_name: string
    project_path: string | null
    tags: string[]
    blockers: { id: string; title: string }[]
    blocking: { id: string; title: string }[]
  }
  error?: string
}

describe('GET /api/tasks/:id', () => {
  test('§9 7d: no worktree path / base dir leaves the hub, only whether one is set', async () => {
    // The hub records only the flags (§9 7e); the paths are on the task's computer.
    h.db.prepare('UPDATE tasks SET has_worktree = 1, has_base_dir = 1 WHERE id = ?').run(blockedId)
    const res = await rest.request<{ data: Record<string, unknown> }>(
      'GET',
      `/api/tasks/${blockedId}`
    )
    const body = res.body
    expect(body.data).not.toHaveProperty('worktree_path')
    expect(body.data).not.toHaveProperty('base_dir')
    expect(body.data).toMatchObject({ has_worktree: true, has_base_dir: true })
  })

  test('happy: full id returns task + project_name + tags + blockers + blocking', async () => {
    const res = await rest.request<Detail>('GET', `/api/tasks/${taskId}`)
    expect(res.status).toBe(200)
    expect(res.body.data.id).toBe(taskId)
    expect(res.body.data.title).toBe('Main task')
    expect(res.body.data.project_name).toBe('Alpha')
    expect(res.body.data.tags).toEqual(['Bug'])
    expect(res.body.data.blockers.map((b) => b.id)).toEqual([blockerId])
    expect(res.body.data.blocking.map((b) => b.id)).toEqual([blockedId])
  })

  test('happy: unique id prefix resolves', async () => {
    const res = await rest.request<Detail>('GET', '/api/tasks/11111111')
    expect(res.status).toBe(200)
    expect(res.body.data.id).toBe(taskId)
  })

  test('carries project_path (worktree-owner derivation needs it, no DB read)', async () => {
    const res = await rest.request<Detail>('GET', `/api/tasks/${taskId}`)
    expect(res.status).toBe(200)
    expect(res.body.data.project_path).toBe('/tmp/alpha')
  })

  test("carries the estimate as its project's scale shows it", async () => {
    h.db.prepare("UPDATE projects SET estimate_scale = 'tshirt' WHERE id = ?").run(projectId)
    h.db.prepare('UPDATE tasks SET task_size_estimate = 8 WHERE id = ?').run(taskId)
    try {
      const res = await rest.request<{
        data: { task_size_estimate: number; task_size_estimate_label: string }
      }>('GET', `/api/tasks/${taskId}`)
      expect(res.body.data).toMatchObject({ task_size_estimate: 8, task_size_estimate_label: 'XL' })
    } finally {
      h.db.prepare('UPDATE projects SET estimate_scale = NULL WHERE id = ?').run(projectId)
      h.db.prepare('UPDATE tasks SET task_size_estimate = NULL WHERE id = ?').run(taskId)
    }
  })

  test('404: unknown id', async () => {
    const res = await rest.request<Detail>('GET', '/api/tasks/ffffffff')
    expect(res.status).toBe(404)
    expect(res.body.ok).toBe(false)
  })

  test('400: ambiguous prefix', async () => {
    const res = await rest.request<Detail>('GET', '/api/tasks/22222222')
    expect(res.status).toBe(400)
    expect(res.body.ok).toBe(false)
  })
})

afterAll(async () => {
  await rest.close()
  h.cleanup()
})
