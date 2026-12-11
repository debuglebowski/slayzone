/**
 * REST: GET /api/tasks/:id/paths — the task's worktree and base dir, read from the
 * computer holding them (the same relay as the app's `task.paths`).
 */
import express from 'express'
import { afterAll, describe, expect, test } from 'vitest'
import { createTestHarness } from '../../../../../../shared/test-utils/ipc-harness.js'
import { mountRestApp } from '../../../../../../shared/test-utils/rest-harness.js'
import { getTaskPathsDelegate, setTaskPathsDelegate } from '@slayzone/task/server'
import { registerTaskPathsRoute } from './paths.js'

const h = await createTestHarness()
const projectId = crypto.randomUUID()
h.db
  .prepare('INSERT INTO projects (id, name, color, path) VALUES (?, ?, ?, ?)')
  .run(projectId, 'Alpha', '#000', '/tmp/alpha')
const taskId = `33333333-${crypto.randomUUID().slice(9)}`
h.db
  .prepare('INSERT INTO tasks (id, project_id, title) VALUES (?, ?, ?)')
  .run(taskId, projectId, 'T')

const app = express()
app.use(express.json())
registerTaskPathsRoute(app, { db: h.slayDb, notifyRenderer: () => {} })
const rest = await mountRestApp(app)
const prior = getTaskPathsDelegate()

afterAll(async () => {
  setTaskPathsDelegate(prior)
  await rest.close()
  h.cleanup()
})

describe('GET /api/tasks/:id/paths', () => {
  test('answers what the task computer holds, by id prefix', async () => {
    const asked: string[][] = []
    setTaskPathsDelegate({
      read: async (ids: readonly string[]) => {
        asked.push([...ids])
        return { [taskId]: { state: 'ok', worktreePath: '/r/wt', baseDir: null } }
      }
    } as never)
    const res = await rest.request<{ ok: boolean; data: unknown }>(
      'GET',
      `/api/tasks/${taskId.slice(0, 8)}/paths`
    )
    expect(res.status).toBe(200)
    expect(res.body.data).toEqual({ state: 'ok', worktree_path: '/r/wt', base_dir: null })
    expect(asked).toEqual([[taskId]])
  })

  test('a computer not connected: offline, no paths', async () => {
    setTaskPathsDelegate({
      read: async () => ({ [taskId]: { state: 'offline', computerId: 'c1' } })
    } as never)
    const res = await rest.request<{ data: unknown }>('GET', `/api/tasks/${taskId}/paths`)
    expect(res.body.data).toEqual({ state: 'offline', worktree_path: null, base_dir: null })
  })

  test('unknown task: 404', async () => {
    const res = await rest.request('GET', `/api/tasks/${crypto.randomUUID()}/paths`)
    expect(res.status).toBe(404)
  })
})
