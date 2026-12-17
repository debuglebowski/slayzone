/**
 * REST: POST /api/tasks/:id/worktree contract tests (`slay tasks worktree`).
 * The op itself is covered in task's worktree-exec-adapters.test.ts; these pin the
 * HTTP surface: prefix resolution, body validation, refusal → status mapping.
 */
import express from 'express'
import { describe, test, expect, afterAll } from 'vitest'
import { configureTaskRuntimeAdapters, type WorktreeExecAdapters } from '@slayzone/task/server'
import { createTestHarness } from '../../../../../../shared/test-utils/ipc-harness.js'
import { mountRestApp } from '../../../../../../shared/test-utils/rest-harness.js'
import { registerTaskWorktreeRoute } from './worktree.js'

const h = await createTestHarness()

const projectId = crypto.randomUUID()
h.db
  .prepare('INSERT INTO projects (id, name, color, path) VALUES (?, ?, ?, ?)')
  .run(projectId, 'Alpha', '#000', '/tmp/alpha')
const taskId = `44444444-${crypto.randomUUID().slice(9)}`
h.db
  .prepare('INSERT INTO tasks (id, project_id, title) VALUES (?, ?, ?)')
  .run(taskId, projectId, 'Worktree Task')
const linkedId = `55555555-${crypto.randomUUID().slice(9)}`
h.db
  .prepare('INSERT INTO tasks (id, project_id, title, has_worktree) VALUES (?, ?, ?, 1)')
  .run(linkedId, projectId, 'Linked Task')

const created: unknown[][] = []
const fakes: WorktreeExecAdapters = {
  createWorktree: async (_taskId, ...args) => {
    created.push(args)
    return { computerId: null }
  },
  removeWorktree: async () => ({}),
  runWorktreeSetupScript: async () => ({ ran: false }),
  copyIgnoredFiles: async () => undefined,
  getCurrentBranch: async () => 'main',
  isGitRepo: async () => true,
  pathExists: () => false,
  hubPathExists: () => false,
  removeArtifactDir: () => undefined
}
configureTaskRuntimeAdapters({
  worktrees: fakes,
  worktreePolicy: {
    resolveCopyBehavior: async () => ({ behavior: 'none', customPaths: [] }),
    defaultBasePathTemplate: '../{project-folder-name}-workspaces',
    resolveBasePathTemplate: () => '/tmp/alpha-workspaces'
  }
})

const notified: unknown[] = []
const app = express()
app.use(express.json())
registerTaskWorktreeRoute(app, { db: h.slayDb, notifyRenderer: (e) => notified.push(e) })
const rest = await mountRestApp(app)

type Res = { ok: boolean; error?: string; data?: Record<string, unknown> }

describe('POST /api/tasks/:id/worktree', () => {
  test('400: both branch and existingBranch', async () => {
    const res = await rest.request<Res>('POST', '/api/tasks/44444444/worktree', {
      branch: 'a',
      existingBranch: 'b'
    })
    expect(res.status).toBe(400)
    expect(created).toEqual([])
  })

  test('400: branch is not a string', async () => {
    const res = await rest.request<Res>('POST', '/api/tasks/44444444/worktree', { branch: 3 })
    expect(res.status).toBe(400)
  })

  test('404: unknown task', async () => {
    const res = await rest.request<Res>('POST', '/api/tasks/ffffffff/worktree', {})
    expect(res.status).toBe(404)
  })

  test('409: task already has a worktree', async () => {
    const res = await rest.request<Res>('POST', '/api/tasks/55555555/worktree', {})
    expect(res.status).toBe(409)
  })

  test('happy: existing branch by id prefix → created, linked, renderer told', async () => {
    const res = await rest.request<Res>('POST', '/api/tasks/44444444/worktree', {
      existingBranch: 'test/bogus-pr'
    })
    expect(res.status).toBe(200)
    expect(res.body.data).toEqual({
      taskId,
      worktreePath: '/tmp/alpha-workspaces/test-bogus-pr',
      branch: 'test/bogus-pr',
      existingBranch: true,
      parentBranch: 'main',
      recovered: false
    })
    expect(created).toEqual([
      ['/tmp/alpha', '/tmp/alpha-workspaces/test-bogus-pr', undefined, 'test/bogus-pr']
    ])
    expect(notified).toEqual([{ taskIds: [taskId], kinds: ['row'] }])
  })
})

afterAll(async () => {
  await rest.close()
  h.cleanup()
})
