/**
 * REST: /api/tasks/:id/findings contract tests (`slay tasks findings`).
 * Run with: ELECTRON_RUN_AS_NODE=1 ./node_modules/.bin/electron node_modules/vitest/vitest.mjs run --config packages/shared/test-utils/vitest.harness.config.ts packages/apps/api/src/http/rest-api/tasks/findings.test.ts
 */
import express from 'express'
import { describe, expect, test } from 'vitest'
import { recordFindings, setFindingsRouterDeps } from '@slayzone/task/server'
import { createTestHarness } from '../../../../../../shared/test-utils/ipc-harness.js'
import { mountRestApp } from '../../../../../../shared/test-utils/rest-harness.js'
import { registerTaskFindingRoutes } from './findings.js'

const h = await createTestHarness()
const projectId = crypto.randomUUID()
h.db
  .prepare('INSERT INTO projects (id, name, color, path) VALUES (?, ?, ?, ?)')
  .run(projectId, 'Alpha', '#000', '/tmp/alpha')
const taskId = `77777777-${crypto.randomUUID().slice(9)}`
h.db
  .prepare(
    'INSERT INTO tasks (id, project_id, title, status, priority, "order") VALUES (?, ?, ?, ?, ?, ?)'
  )
  .run(taskId, projectId, 'Finder', 'in_progress', 3, 0)

const notified: unknown[] = []
const gitCalls: string[] = []
setFindingsRouterDeps({
  deliver: async () => {},
  changed: () => {},
  gitOp: async (_t, op) => {
    gitCalls.push(op)
    return op === 'uncommitLast' ? true : undefined
  },
  createWorktree: async () => ({ worktreePath: '/wt/feat-x' })
})
const app = express()
app.use(express.json())
registerTaskFindingRoutes(app, {
  db: h.slayDb,
  notifyRenderer: (c: unknown) => notified.push(c)
} as never)
const rest = await mountRestApp(app)

type Res<T> = { ok: boolean; data: T; error?: string }
interface Finding {
  id: string
  kind: string
  state: string
}
const base = `/api/tasks/${taskId.slice(0, 8)}/findings`
const list = (all = false) => rest.request<Res<Finding[]>>('GET', `${base}${all ? '?all=1' : ''}`)

await recordFindings(h.slayDb, taskId, [
  {
    kind: 'url',
    source: 'hook',
    payload: { url: 'https://react.dev/learn', category: 'other' }
  },
  {
    kind: 'url',
    source: 'hook',
    payload: { url: 'http://localhost:3000', category: 'local' }
  },
  {
    kind: 'branch_switch',
    source: 'hook',
    payload: { branch: 'feat-x', from: 'main', folder: '/tmp/alpha' }
  }
])

describe('/api/tasks/:id/findings', () => {
  test('lists the pending ones', async () => {
    const res = await list()
    expect(res.status).toBe(200)
    expect(res.body.data.map((f) => f.kind).sort()).toEqual(['branch_switch', 'url', 'url'])
  })

  test('dismiss by id prefix; then only all=1 shows it', async () => {
    const [first] = (await list()).body.data
    const res = await rest.request<Res<{ ids: string[] }>>('POST', `${base}/dismiss`, {
      ids: [first.id.slice(0, 8)]
    })
    expect(res.status).toBe(200)
    expect(res.body.data.ids).toEqual([first.id])
    expect(notified).toContainEqual({ taskIds: [taskId], kinds: ['findings'] })
    expect((await list()).body.data.map((f) => f.id)).not.toContain(first.id)
    expect((await list(true)).body.data.find((f) => f.id === first.id)?.state).toBe('dismissed')
  })

  test('an unknown id is a 404; no ids is a 400', async () => {
    expect((await rest.request('POST', `${base}/resolve`, { ids: ['zzzz'] })).status).toBe(404)
    expect((await rest.request('POST', `${base}/resolve`, {})).status).toBe(400)
  })

  test('move: a branch switch goes to a task worktree', async () => {
    const sw = (await list()).body.data.find((f) => f.kind === 'branch_switch')!
    const res = await rest.request<Res<{ worktreePath: string; carryUndone: boolean }>>(
      'POST',
      `${base}/${sw.id}/move`,
      { files: ['a.ts'] }
    )
    expect(res.status).toBe(200)
    expect(res.body.data).toEqual({ worktreePath: '/wt/feat-x', carryUndone: true })
    expect(gitCalls).toEqual(['commitPaths', 'checkoutBranch', 'uncommitLast'])
    expect((await list()).body.data.find((f) => f.id === sw.id)).toBeUndefined()
  })

  test('move: anything but a branch switch is refused', async () => {
    const url = (await list()).body.data.find((f) => f.kind === 'url')!
    const res = await rest.request<Res<unknown>>('POST', `${base}/${url.id}/move`, {})
    expect(res.status).toBe(400)
    expect(res.body.error).toBe('Not a branch switch')
  })
})
