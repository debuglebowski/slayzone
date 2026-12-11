/**
 * What the Claude app's tools reach through the REST API on a REAL hub with login, for
 * people sharing a project (the security review of the AI-app connector):
 *
 *   A owns a project; B is an edit member, C a view member; D is in none of it.
 *   Switching a task's agent is the task owner's alone; a project named by name is
 *   checked like one named by id; the recent-reports feed reads only the caller's
 *   projects; an id prefix never names a private task; a `.` path segment is refused.
 *
 * Run with: ELECTRON_RUN_AS_NODE=1 ./node_modules/.bin/electron node_modules/vitest/vitest.mjs run \
 *   --config packages/shared/test-utils/vitest.harness.config.ts \
 *   packages/apps/hub/src/mcp-app-access.test.ts
 */
import { request } from 'node:http'
import Database from 'better-sqlite3'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import {
  bootInProcessHub,
  hubClient,
  ownedBy,
  procedureAt,
  seedOwned,
  signedInUser,
  type Owned
} from './owner-checks-harness.js'

const OWNERS_TASK = 'c0ffee01-0000-4000-8000-000000000001'
const D_TASK = 'c0ffee02-0000-4000-8000-000000000002'

/** A raw request: fetch() would resolve the `.` segments before sending. */
function rawGet(port: number, path: string, token: string): Promise<number> {
  return new Promise((resolve, reject) => {
    const req = request(
      {
        host: '127.0.0.1',
        port,
        path,
        method: 'GET',
        headers: { authorization: `Bearer ${token}` }
      },
      (res) => {
        res.resume()
        res.on('end', () => resolve(res.statusCode ?? 0))
      }
    )
    req.on('error', reject)
    req.end()
  })
}

describe('AI-app tools on a shared project: the REST routes they call', () => {
  let hub: Awaited<ReturnType<typeof bootInProcessHub>>
  let A: Owned
  let D: Owned
  const tokens = { a: '', b: '', c: '', d: '' }
  let raw: Database.Database
  let close: () => void = () => {}

  const rest = async (who: keyof typeof tokens, method: string, path: string, body?: unknown) => {
    const res = await fetch(`http://127.0.0.1:${hub.port}${path}`, {
      method,
      headers: {
        authorization: `Bearer ${tokens[who]}`,
        ...(body === undefined ? {} : { 'content-type': 'application/json' })
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) })
    })
    const text = await res.text()
    let json: { ok?: boolean; data?: unknown; error?: string } = {}
    try {
      json = JSON.parse(text)
    } catch {
      /* not JSON */
    }
    return { status: res.status, body: json }
  }

  beforeAll(async () => {
    hub = await bootInProcessHub({ login: true })
    const a = await signedInUser(hub, 'a@example.com')
    const b = await signedInUser(hub, 'b@example.com')
    const c = await signedInUser(hub, 'c@example.com')
    const d = await signedInUser(hub, 'd@example.com')
    Object.assign(tokens, { a: a.token, b: b.token, c: c.token, d: d.token })
    A = ownedBy('A_PROJ', a.userId, hub.root)
    D = ownedBy('D_PROJ', d.userId, hub.root)
    seedOwned(hub.dbPath, A)
    seedOwned(hub.dbPath, D)
    raw = new Database(hub.dbPath)
    const insert = raw.prepare(
      `INSERT INTO tasks (id, project_id, title, created_by_user_id) VALUES (?, ?, ?, ?)`
    )
    // Same id prefix: A's task and B's soon-private task, both in A's project.
    insert.run('feed0001-a-task', A.project, 'A_PREFIXED', a.userId)
    insert.run(OWNERS_TASK, A.project, 'A_OWNERS_TASK', a.userId)
    insert.run(D_TASK, D.project, 'D_OWN_TASK', d.userId)
    insert.run('feed0002-b-private', A.project, 'B_PREFIXED_PRIVATE', b.userId)
    // C's and B's own tasks in projects of their own.
    const cProject = ownedBy('C_PROJ', c.userId, hub.root)
    const bProject = ownedBy('B_PROJ', b.userId, hub.root)
    seedOwned(hub.dbPath, cProject)
    seedOwned(hub.dbPath, bProject)
    const ca = hubClient(hub, a.token)
    const cb = hubClient(hub, b.token)
    close = () => {
      ca.close()
      cb.close()
    }
    const share = procedureAt(ca.client, 'sharing.setProjectMember')
    await share.mutate({ projectId: A.project, userId: b.userId, role: 'edit' })
    await share.mutate({ projectId: A.project, userId: c.userId, role: 'view' })
    await procedureAt(cb.client, 'sharing.setTaskVisibility').mutate({
      taskId: 'feed0002-b-private',
      visibility: 'private'
    })
  })

  afterAll(async () => {
    close()
    raw?.close()
    await hub?.stop()
  })

  test("an editor edits the owner's task but may not switch its agent", async () => {
    const edited = await rest('b', 'PATCH', `/api/tasks/${OWNERS_TASK}`, { title: 'Edited by B' })
    expect(edited.status, JSON.stringify(edited.body)).toBe(200)
    const switched = await rest('b', 'PATCH', `/api/tasks/${OWNERS_TASK}`, { agentId: 'codex' })
    expect([403, 404]).toContain(switched.status)
    const row = raw.prepare('SELECT title FROM tasks WHERE id = ?').get(OWNERS_TASK) as {
      title: string
    }
    expect(row.title).toBe('Edited by B')
  })

  test('a project named by name is checked like one named by id', async () => {
    const name = `${A.mark}_PROJECT_NAME`
    // C may only view A's project: their own task cannot move in, by id or by name.
    const cTask = 'C_PROJ_task'
    expect((await rest('c', 'PATCH', `/api/tasks/${cTask}`, { projectId: A.project })).status).toBe(
      403
    )
    expect((await rest('c', 'PATCH', `/api/tasks/${cTask}`, { project: name })).status).toBe(403)
    const still = raw.prepare('SELECT project_id FROM tasks WHERE id = ?').get(cTask) as {
      project_id: string
    }
    expect(still.project_id).not.toBe(A.project)
  })

  test("the recent-reports feed reads only the caller's projects", async () => {
    expect(
      (await rest('d', 'POST', `/api/tasks/${D_TASK}/reports`, { type: 'note', text: 'd own' }))
        .status
    ).toBe(200)
    await new Promise((r) => setTimeout(r, 20))
    for (let i = 0; i < 12; i++) {
      const r = await rest('a', 'POST', `/api/tasks/${OWNERS_TASK}/reports`, {
        type: 'note',
        text: `a ${i}`
      })
      expect(r.status, JSON.stringify(r.body)).toBe(200)
    }
    // A wrote 12 newer notes; D still gets their own within a limit of 5.
    const feed = await rest('d', 'GET', '/api/reports/recent?limit=5')
    expect(feed.status).toBe(200)
    const rows = feed.body.data as { taskId: string }[]
    expect(rows.map((r) => r.taskId)).toEqual([D_TASK])
  })

  test('an id prefix never names a private task of someone else', async () => {
    const res = await rest('c', 'GET', '/api/tasks/feed000')
    expect(res.status).toBe(200)
    expect((res.body.data as { id: string }).id).toBe('feed0001-a-task')
    expect(JSON.stringify(res.body)).not.toContain('feed0002')
  })

  test('a path with a `.` segment is refused, credential or not', async () => {
    for (const path of [
      '/api/auth/./oauth2/consent',
      '/api/auth/x/../api-key/list',
      '/api/auth/%2e/oauth2/get-consents',
      '/api/./tasks'
    ]) {
      expect(await rawGet(hub.port, path, tokens.b), path).toBe(400)
    }
  })
})
