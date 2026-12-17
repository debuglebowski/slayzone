/**
 * Batched access decisions (T5): `rolesOn` and `AccessScope.prime` decide many tasks
 * and projects in a few queries, and must decide EXACTLY as `roleOn` does one by one.
 * A seeded random fixture (visibility, nesting past the 64-level cap, a parent cycle,
 * creators, assignees, grants to members and to outsiders, missing ids) is compared
 * resource by resource, for every user, with and without a principal or login.
 *
 * Run with: ELECTRON_RUN_AS_NODE=1 ./node_modules/.bin/electron node_modules/vitest/vitest.mjs run \
 *   --config packages/shared/test-utils/vitest.harness.config.ts \
 *   packages/apps/api/src/access-batch.test.ts
 */
import { describe, expect, test } from 'vitest'
import type { SlayzoneDb } from '@slayzone/platform'
import { createTestHarness } from '../../../shared/test-utils/ipc-harness.js'
import {
  createAccessScope,
  resource,
  roleOn,
  rolesOn,
  type AccessRequest,
  type OwnedResource,
  type ResourceKind
} from './access'

const h = await createTestHarness()
const db = h.slayDb
const sql = (s: string, ...p: unknown[]): void => void h.db.prepare(s).run(...p)

/** Deterministic PRNG (mulberry32): the same fixture on every run. */
function rng(seed: number): () => number {
  let a = seed
  return () => {
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}
const rand = rng(0x51a7)
const pick = <T>(xs: readonly T[]): T => xs[Math.floor(rand() * xs.length)] as T
const chance = (p: number): boolean => rand() < p

const USERS = ['u0', 'u1', 'u2', 'u3', 'u4', 'u5']
const ROLES = ['view', 'edit', 'manage'] as const
const PROJECTS = ['bp0', 'bp1', 'bp2', 'bp3', 'bp4']

// ── fixture ──
for (const p of PROJECTS) {
  sql(
    `INSERT INTO projects (id, name, color, owner_user_id) VALUES (?, ?, '#123', ?)`,
    p,
    p,
    chance(0.15) ? null : pick(USERS)
  )
  for (const u of USERS)
    if (chance(0.4))
      sql(
        `INSERT OR IGNORE INTO project_members (project_id, user_id, role) VALUES (?, ?, ?)`,
        p,
        u,
        pick(ROLES)
      )
}
const TASKS: string[] = []
const addTask = (id: string, projectId: string, parent: string | null): void => {
  sql(
    `INSERT INTO tasks (id, project_id, title, created_by_user_id, assignee_user_id, visibility, parent_id)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    id,
    projectId,
    id,
    chance(0.2) ? null : pick(USERS),
    chance(0.25) ? pick(USERS) : null,
    chance(0.35) ? 'private' : 'project',
    parent
  )
  TASKS.push(id)
  if (chance(0.3))
    sql(
      `INSERT OR IGNORE INTO task_grants (task_id, user_id, role) VALUES (?, ?, ?)`,
      id,
      pick([...USERS, 'outsider']),
      pick(ROLES)
    )
}
for (let i = 0; i < 400; i++) {
  const projectId = pick(PROJECTS)
  // A subtask of an earlier task — of this project or, rarely, another one.
  const parent = TASKS.length > 0 && chance(0.55) ? pick(TASKS) : null
  addTask(`bt${i}`, projectId, parent)
}
// A chain deeper than the 64-level cap: its far end is cut the same way both ways.
for (let i = 0; i < 70; i++) addTask(`deep${i}`, 'bp0', i === 0 ? null : `deep${i - 1}`)
// A parent cycle (only a broken row can make one): both stop at the cap.
addTask('cyc0', 'bp1', null)
addTask('cyc1', 'bp1', 'cyc0')
sql(`UPDATE tasks SET parent_id = 'cyc1' WHERE id = 'cyc0'`)

const KINDS: ResourceKind[] = ['task', 'taskRunner', 'project', 'projectRunner']
const ALL: OwnedResource[] = [
  ...KINDS.flatMap((kind) =>
    (kind.startsWith('task') ? [...TASKS, 'missing-task'] : [...PROJECTS, 'missing-project']).map(
      (id) => resource(kind, id)
    )
  ),
  // Kinds with no batch path still answer (one by one).
  resource('taskOwner', 'bt3'),
  resource('tag', 'no-such-tag')
]

const req = (userId: string | null, authRequired = true): AccessRequest => ({
  authRequired,
  principal: userId ? { userId } : null
})
const key = (r: OwnedResource): string => `${r.kind}\u0000${r.id}`

describe('rolesOn: the batch decides exactly as roleOn one by one', () => {
  const callers: Array<[string, AccessRequest]> = [
    ...[...USERS, 'outsider'].map((u): [string, AccessRequest] => [u, req(u)]),
    ['no principal', req(null)],
    ['no login', req('u0', false)]
  ]
  test.each(callers)('%s', async (_name, request) => {
    const batch = await rolesOn(db, request, ALL)
    for (const r of ALL) {
      expect([r.kind, r.id, batch.get(key(r))]).toEqual([
        r.kind,
        r.id,
        await roleOn(db, request, r)
      ])
    }
  })
  test('the fixture is varied: some tasks allowed and some refused for each user', async () => {
    for (const u of USERS) {
      const roles = await rolesOn(
        db,
        req(u),
        TASKS.map((t) => resource('task', t))
      )
      const values = [...roles.values()]
      expect(values.some((v) => v === null)).toBe(true)
      expect(values.some((v) => v !== null)).toBe(true)
    }
  })
})

/** The DB, counting every statement it runs. */
function counting(inner: SlayzoneDb): SlayzoneDb & { calls: number } {
  const out = Object.create(inner) as SlayzoneDb & { calls: number }
  out.calls = 0
  out.get = (s, p) => (out.calls++, inner.get(s, p))
  out.all = (s, p) => (out.calls++, inner.all(s, p))
  out.run = (s, p) => (out.calls++, inner.run(s, p))
  return out
}

describe('a scope filters many tasks in a few queries', () => {
  test('filter: the same rows as one by one, in O(chunks) queries', async () => {
    for (const u of USERS) {
      const cdb = counting(db)
      const scope = createAccessScope(cdb, req(u))
      const kept = await scope.filter(TASKS, (t) => resource('task', t))
      const expected: string[] = []
      for (const t of TASKS)
        if ((await roleOn(db, req(u), resource('task', t))) !== null) expected.push(t)
      expect(kept).toEqual(expected)
      // 471 tasks: one chain query, one projects query, one members query.
      expect(cdb.calls).toBeLessThanOrEqual(4)
      // Every task decided: later checks answer from the memo, synchronously.
      expect(typeof scope.allows(resource('task', TASKS[0] as string))).toBe('boolean')
      expect(cdb.calls).toBeLessThanOrEqual(4)
    }
  })
  test('prime: decides in bulk; allowsAll then needs no query', async () => {
    const cdb = counting(db)
    const scope = createAccessScope(cdb, req('u1'))
    const some = TASKS.slice(0, 50).map((t) => resource('task', t))
    await scope.prime(some)
    const after = cdb.calls
    await scope.allowsAll(some)
    expect(cdb.calls).toBe(after)
  })
})
