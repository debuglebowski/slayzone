/**
 * Board revisions on a REAL hub with login (`startServer()` in this process: its real
 * auth, `/trpc` socket, routers and owner gate; see owner-checks-harness.ts):
 * `task.loadBoardChanges` is the catch-up after a dropped socket, cut to the caller
 * like the board itself.
 *
 *   A owns a project with a private task. B is an edit member: B's delta never holds
 *   the private task's row nor names it. Removing B from the project between two deltas
 *   makes B's next one a full reload (B's board still holds rows B lost); D, whom the
 *   change does not concern, keeps getting deltas.
 *
 * Run with: ELECTRON_RUN_AS_NODE=1 ./node_modules/.bin/electron node_modules/vitest/vitest.mjs run \
 *   --config packages/shared/test-utils/vitest.harness.config.ts \
 *   packages/apps/hub/src/board-changes.test.ts
 */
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

type Client = ReturnType<typeof hubClient>

interface Revision {
  epoch: string
  revision: number
}
interface Delta extends Revision {
  full?: true
  reason?: string
  taskIds?: string[]
  tasks?: { id: string; title: string }[]
}

const q = (c: Client, path: string, input?: unknown): Promise<unknown> =>
  procedureAt(c.client, path).query(input)
const m = (c: Client, path: string, input?: unknown): Promise<unknown> =>
  procedureAt(c.client, path).mutate(input)

async function boardOf(c: Client): Promise<Revision & { tasks: { id: string }[] }> {
  return (await q(c, 'task.loadBoardData', { rows: 'card' })) as Revision & {
    tasks: { id: string }[]
  }
}
async function changesOf(c: Client, since: Revision): Promise<Delta> {
  return (await q(c, 'task.loadBoardChanges', {
    epoch: since.epoch,
    sinceRevision: since.revision,
    rows: 'card'
  })) as Delta
}

describe('board revisions: a delta is cut to the caller, an access change reloads', () => {
  let hub: Awaited<ReturnType<typeof bootInProcessHub>>
  let A: Owned
  const ids = { b: '' }
  let ca: Client
  let cb: Client
  let cd: Client
  let raw: Database.Database

  beforeAll(async () => {
    hub = await bootInProcessHub({ login: true })
    const a = await signedInUser(hub, 'a@example.com')
    const b = await signedInUser(hub, 'b@example.com')
    const d = await signedInUser(hub, 'd@example.com')
    ids.b = b.userId
    A = ownedBy('A_PROJ', a.userId, hub.root)
    seedOwned(hub.dbPath, A)
    raw = new Database(hub.dbPath)
    raw
      .prepare(
        `INSERT INTO tasks (id, project_id, title, created_by_user_id) VALUES ('t_a_private', ?, 'A_PRIVATE', ?)`
      )
      .run(A.project, a.userId)
    ca = hubClient(hub, a.token)
    cb = hubClient(hub, b.token)
    cd = hubClient(hub, d.token)
    await m(ca, 'sharing.setProjectMember', { projectId: A.project, userId: ids.b, role: 'edit' })
    await m(ca, 'sharing.setTaskVisibility', { taskId: 't_a_private', visibility: 'private' })
  })

  afterAll(async () => {
    raw?.close()
    for (const c of [ca, cb, cd]) c?.close()
    await hub?.stop()
  })

  test('the board answers the revision it is up to', async () => {
    const board = await boardOf(cb)
    expect(typeof board.epoch).toBe('string')
    expect(board.epoch.length).toBeGreaterThan(0)
    expect(Number.isInteger(board.revision)).toBe(true)
    expect(board.tasks.map((t) => t.id)).toContain(A.task)
    expect(board.tasks.map((t) => t.id)).not.toContain('t_a_private')
  })

  test("a delta never holds a row (or names a task) the caller can't see", async () => {
    const since = await boardOf(cb)
    await m(ca, 'task.update', { id: 't_a_private', title: 'SECRET_EDIT' })
    await m(ca, 'task.update', { id: A.task, title: 'VISIBLE_EDIT' })
    const b = await changesOf(cb, since)
    expect(b.full).toBeUndefined()
    expect(b.taskIds).toContain(A.task)
    expect(b.taskIds).not.toContain('t_a_private')
    expect(b.tasks?.map((t) => [t.id, t.title])).toEqual([[A.task, 'VISIBLE_EDIT']])
    expect(JSON.stringify(b)).not.toContain('SECRET_EDIT')
    expect(JSON.stringify(b)).not.toContain('A_PRIVATE')
    // A, who may see both, gets both rows.
    const a = await changesOf(ca, since)
    expect(a.tasks?.map((t) => t.id).sort()).toEqual([A.task, 't_a_private'].sort())
    // D sees neither.
    const d = await changesOf(cd, since)
    expect(d.full).toBeUndefined()
    expect(d.taskIds).toEqual([])
    expect(d.tasks).toEqual([])
  })

  test('a sharing revoke between two deltas makes the next one full, for that user only', async () => {
    const first = await changesOf(cb, await boardOf(cb))
    expect(first.full).toBeUndefined()
    const forD = await boardOf(cd)
    await m(ca, 'sharing.removeProjectMember', { projectId: A.project, userId: ids.b })
    expect(await changesOf(cb, first)).toMatchObject({ full: true, reason: 'access' })
    expect((await changesOf(cd, forD)).full).toBeUndefined()
    // The full reload B then does holds none of A's project.
    expect((await boardOf(cb)).tasks.map((t) => t.id)).not.toContain(A.task)
  })

  test('a board of another epoch (the hub restarted) reloads', async () => {
    const board = await boardOf(cb)
    expect(await changesOf(cb, { epoch: 'gone', revision: board.revision })).toMatchObject({
      full: true,
      reason: 'epoch'
    })
  })
})
