/**
 * Who may see a task changes with its visibility, its parent and its project — and a
 * live stream must honour that on its very next event, not after its 5 s decision TTL
 * (T5). On a real hub with login: C, a view member of A's project, follows
 * `task.onChanged`; A then makes a task private, files a task (and its subtask) under
 * a private task, and moves a task to a project C is not in. From that write on, C
 * hears nothing about those tasks — while a task C still sees keeps reaching C.
 *
 * Run with: ELECTRON_RUN_AS_NODE=1 ./node_modules/.bin/electron node_modules/vitest/vitest.mjs run \
 *   --config packages/shared/test-utils/vitest.harness.config.ts \
 *   packages/apps/hub/src/access-revocation-live.test.ts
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
const m = (c: Client, path: string, input?: unknown): Promise<unknown> =>
  procedureAt(c.client, path).mutate(input)
const settle = (): Promise<void> => new Promise((r) => setTimeout(r, 300))

describe('a revocation by visibility, parent or project reaches a live stream at once', () => {
  let hub: Awaited<ReturnType<typeof bootInProcessHub>>
  let A: Owned
  let ca: Client
  let cc: Client
  let raw: Database.Database
  let sub: { unsubscribe: () => void } | null = null
  const heard: string[] = []
  const OTHER = 'rv_other_project'

  beforeAll(async () => {
    hub = await bootInProcessHub({ login: true })
    const a = await signedInUser(hub, 'a@example.com')
    const c = await signedInUser(hub, 'c@example.com')
    A = ownedBy('RV', a.userId, hub.root)
    seedOwned(hub.dbPath, A)
    raw = new Database(hub.dbPath)
    const run = (sql: string, ...p: unknown[]): void => void raw.prepare(sql).run(...p)
    run(
      `INSERT INTO project_members (project_id, user_id, role) VALUES (?, ?, 'view')`,
      A.project,
      c.userId
    )
    run(
      `INSERT INTO projects (id, name, color, owner_user_id) VALUES (?, 'OTHER', '#1', ?)`,
      OTHER,
      a.userId
    )
    const task = (id: string, visibility = 'project', parent: string | null = null): void =>
      run(
        `INSERT INTO tasks (id, project_id, title, created_by_user_id, visibility, parent_id)
         VALUES (?, ?, ?, ?, ?, ?)`,
        id,
        A.project,
        id,
        a.userId,
        visibility,
        parent
      )
    task('rv_private_root', 'private')
    task('rv_flip')
    task('rv_refile')
    task('rv_refile_child', 'project', 'rv_refile')
    task('rv_move')
    task('rv_stays')
    ca = hubClient(hub, a.token)
    cc = hubClient(hub, c.token)
    await new Promise<void>((resolve, reject) => {
      sub = procedureAt(cc.client, 'task.onChanged').subscribe(undefined, {
        onStarted: () => resolve(),
        onData: (v) => heard.push((v as { taskId: string }).taskId),
        onError: (e) => reject(new Error(String(e)))
      })
    })
  })
  afterAll(async () => {
    sub?.unsubscribe()
    raw?.close()
    for (const c of [ca, cc]) c?.close()
    await hub?.stop()
  })

  /** What C heard while `act` ran (and its events settled). */
  async function heardDuring(act: () => Promise<unknown>): Promise<string[]> {
    await settle()
    heard.length = 0
    await act()
    await settle()
    return [...heard]
  }
  const touch = (id: string, title: string) => m(ca, 'task.update', { id, title })

  /** C hears each of `ids` now: each decided for C, and remembered as allowed. */
  async function heardNow(ids: string[]): Promise<void> {
    const got = await heardDuring(async () => {
      for (const id of ids) await touch(id, `${id}_${Date.now()}`)
    })
    expect([...new Set(got)].sort()).toEqual([...ids].sort())
  }

  test('made private: C hears nothing more of it', async () => {
    await heardNow(['rv_flip', 'rv_stays'])
    const got = await heardDuring(async () => {
      await m(ca, 'sharing.setTaskVisibility', { taskId: 'rv_flip', visibility: 'private' })
      await touch('rv_flip', 'rv_flip_2')
      await touch('rv_stays', 'rv_stays_2')
    })
    expect(got).not.toContain('rv_flip')
    expect(got).toContain('rv_stays')
  })

  test('filed under a private task: C hears nothing more of it nor of its subtask', async () => {
    await heardNow(['rv_refile', 'rv_refile_child', 'rv_stays'])
    const got = await heardDuring(async () => {
      await m(ca, 'task.update', { id: 'rv_refile', parentId: 'rv_private_root' })
      await touch('rv_refile', 'rv_refile_2')
      await touch('rv_refile_child', 'rv_refile_child_2')
      await touch('rv_stays', 'rv_stays_3')
    })
    expect(got).not.toContain('rv_refile')
    expect(got).not.toContain('rv_refile_child')
    expect(got).toContain('rv_stays')
  })

  test('moved to a project C is not in: C hears nothing more of it', async () => {
    await heardNow(['rv_move', 'rv_stays'])
    const got = await heardDuring(async () => {
      await m(ca, 'task.moveToProject', { taskIds: ['rv_move'], targetProjectId: OTHER })
      await touch('rv_move', 'rv_move_2')
      await touch('rv_stays', 'rv_stays_4')
    })
    expect(got).not.toContain('rv_move')
    expect(got).toContain('rv_stays')
  })
})
