/**
 * Which computer work runs on, and whether it may (T-19), against a real, fully
 * migrated database: on a hub with login a computer works only for its owner — a
 * binding, an auto-pick, a caller naming one directly, the gate the routing backends
 * ask before every request — and without login nothing changes.
 *
 * vitest under Electron's node (better-sqlite3 native ABI):
 * packages/shared/test-utils/vitest.harness.config.ts
 */
import { afterAll, expect, test } from 'vitest'
import Database from 'better-sqlite3'
import { DB_PRAGMAS } from '@slayzone/platform'
import { runWithSecurityContext, setSecurityLogSink } from '@slayzone/platform/security-log'
import { createSlayzoneDbAdapter } from '@slayzone/test-utils'
import { runMigrations } from '@slayzone/db-migrations'
import {
  BindComputerError,
  ComputerNotYoursError,
  createComputerPlacement,
  type UsableComputer
} from './computer-placement.js'
import { resolveTaskComputerId, setTaskComputer } from '@slayzone/computers/server'

/** The error `p` rejects with, or null when it resolves. */
async function rejection(p: Promise<unknown>): Promise<Error | null> {
  return p.then(
    () => null,
    (e: unknown) => (e instanceof Error ? e : new Error(String(e)))
  )
}

const A = 'user-a'
const B = 'user-b'

const raw = new Database(':memory:')
for (const pragma of DB_PRAGMAS) raw.pragma(pragma)
runMigrations(raw)
const db = createSlayzoneDbAdapter(raw)
const sql = (s: string, ...p: unknown[]): void => void raw.prepare(s).run(...p)

sql(
  `INSERT INTO projects (id, name, color, owner_user_id) VALUES
   ('pA', 'A', '#111', ?), ('pB', 'B', '#222', ?)`,
  A,
  B
)
sql(`INSERT INTO tasks (id, project_id, title) VALUES
  ('tA', 'pA', 'a'), ('tB', 'pB', 'b'), ('tA-boundB', 'pA', 'x'), ('tA-boundU', 'pA', 'y')`)
sql(
  `INSERT INTO computers (id, name, platform, version, capabilities_json, last_seen_at, created_at,
     owner_user_id) VALUES
   ('cA', 'a-box', 'linux-x64', '0', '{}', 0, 0, ?),
   ('cB', 'b-box', 'linux-x64', '0', '{}', 0, 0, ?),
   ('cU', 'nobodys', 'linux-x64', '0', '{}', 0, 0, NULL)`,
  A,
  B
)
sql(`UPDATE tasks SET computer_id = 'cB' WHERE id = 'tA-boundB'`)
sql(`UPDATE tasks SET computer_id = 'cU' WHERE id = 'tA-boundU'`)

let usable: UsableComputer[] = []
const placementFor = (requireLogin: boolean) =>
  createComputerPlacement({ db, requireLogin, usable: () => usable })
const as = <T>(userId: string | null, fn: () => Promise<T>): Promise<T> =>
  runWithSecurityContext({ actor: userId, ip: null, route: 'test' }, fn)

const audit: Array<{ event: string; targetId: string | null }> = []
setSecurityLogSink((line) => audit.push(JSON.parse(line) as { event: string; targetId: string }))

afterAll(async () => {
  setSecurityLogSink()
  raw.close()
})

test('no login (the desktop hub): today’s resolution, no gate, nothing refused', async () => {
  const p = placementFor(false)
  usable = [{ computerId: 'cA' }]
  expect(p.gate, 'no gate').toBeUndefined()
  expect(await p.forTask('tB'), 'an unbound task takes the sole connected computer').toBe('cA')
  expect(await p.forTask('tA-boundB'), 'a binding is returned as is').toBe('cB')
  expect(p.forSpec(null), 'a spec with no computer takes the connected default').toBe('cA')
  expect(await p.forProject('pB'), 'a project takes the connected default').toBe('cA')
  expect(await p.forCaller(), 'so does a caller').toBe('cA')
  expect(await p.forTarget({ computerId: 'cU' }), 'an explicit id is returned as is').toBe('cU')
  expect(await p.servesProject('cA', 'pB'), 'every project').toBe(true)
})

const p = placementFor(true)

test("an unbound task never lands on someone else's computer: bind a computer", async () => {
  usable = [{ computerId: 'cA' }]
  const err = await rejection(p.forTask('tB'))
  expect(err instanceof BindComputerError, 'BindComputerError').toBe(true)
  expect(/bind a computer/.test(err?.message ?? ''), err?.message ?? 'no error').toBe(true)
  expect(p.forSpec(null), 'and the backends never guess either').toBeNull()
})

test("an unbound task takes its owner's connected computer", async () => {
  usable = [{ computerId: 'cA' }, { computerId: 'cB' }, { computerId: 'cU' }]
  expect(await p.forTask('tA'), "A's task").toBe('cA')
  expect(await p.forTask('tB'), "B's task").toBe('cB')
})

test("a binding to someone else's (or an unowned) computer is refused and audited", async () => {
  for (const task of ['tA-boundB', 'tA-boundU']) {
    const before = audit.filter((l) => l.event === 'authz.denied').length
    const err = await rejection(p.forTask(task))
    expect(err instanceof ComputerNotYoursError, `${task}: ComputerNotYoursError`).toBe(true)
    expect(
      audit.filter((l) => l.event === 'authz.denied').length,
      `${task}: one authz.denied line`
    ).toBe(before + 1)
  }
})

test('the gate: the computer must belong to the owner of the work', async () => {
  const gate = p.gate!
  expect(await rejection(gate('cA', { kind: 'task', id: 'tA' })), "A's computer, A's task").toBe(
    null
  )
  expect(
    (await rejection(gate('cA', { kind: 'task', id: 'tB' }))) instanceof ComputerNotYoursError,
    "A's computer, B's task"
  ).toBe(true)
  expect(
    (await rejection(gate('cB', { kind: 'session', id: 'tA:tab' }))) instanceof
      ComputerNotYoursError,
    "B's computer, a session of A's task"
  ).toBe(true)
  expect(
    (await rejection(gate('cU', { kind: 'task', id: 'tA' }))) !== null,
    'an unowned computer serves nobody'
  ).toBe(true)
})

test("the gate for a caller's own request: their computer, nobody else's", async () => {
  const gate = p.gate!
  expect(await as(A, () => rejection(gate('cA', null))), 'A on A’s').toBeNull()
  expect((await as(B, () => rejection(gate('cA', null)))) !== null, 'B on A’s').toBe(true)
  expect((await as(null, () => rejection(gate('cA', null)))) !== null, 'no caller').toBe(true)
})

test('a caller naming a computer directly gets only their own', async () => {
  usable = [{ computerId: 'cA' }, { computerId: 'cB' }]
  expect(await as(A, () => p.forTarget({ computerId: 'cA' })), 'A names A’s').toBe('cA')
  expect(
    (await as(B, () => rejection(p.forTarget({ computerId: 'cA' })))) !== null,
    'B names A’s'
  ).toBe(true)
  expect(
    (await as(A, () => rejection(p.forTarget({ computerId: 'cA', taskId: 'tB' })))) !== null,
    "A's computer for B's task"
  ).toBe(true)
  expect(await as(B, () => p.forTarget({})), "B's default is B's own").toBe('cB')
  expect(await as(null, () => p.forCaller()), 'no caller, no computer').toBeNull()
})

test("a project with none of its owner's computers: the warm pool skips, a request is told to bind", async () => {
  usable = [{ computerId: 'cB' }]
  expect(await p.forProject('pA'), 'warm pool: nothing to warm on').toBeNull()
  expect(
    (await rejection(p.forTarget({ projectId: 'pA' }))) instanceof BindComputerError,
    'workspace: bind a computer'
  ).toBe(true)
})

test("a computer holds only its owner's project paths", async () => {
  expect(await p.servesProject('cA', 'pA'), 'own project').toBe(true)
  expect(await p.servesProject('cA', 'pB'), "someone else's").toBe(false)
  expect(await p.servesProject('cU', 'pA'), 'unowned computer').toBe(false)
})

test('a disabled computer is left out of every default pick, with or without login', async () => {
  sql(`UPDATE computers SET disabled_at = 1 WHERE id = 'cU'`)
  try {
    // Without login: the sole usable ENABLED computer, not the disabled one.
    const open = placementFor(false)
    usable = [{ computerId: 'cU' }, { computerId: 'cA' }]
    expect(await open.forTask('tB')).toBe('cA')
    expect(await open.forProject('pB')).toBe('cA')
    expect(await open.forCaller()).toBe('cA')
    // Only a disabled one connected: nothing to pick.
    usable = [{ computerId: 'cU' }]
    expect(await open.forTask('tB')).toBeNull()
    // An explicit binding is returned as is — the spawn guard refuses the work itself,
    // with a message that names the computer, rather than placement silently rerouting.
    expect(await open.forTask('tA-boundU')).toBe('cU')

    // With login: the owner's disabled computer is not theirs to auto-pick either.
    sql(`UPDATE computers SET disabled_at = 1 WHERE id = 'cA'`)
    usable = [{ computerId: 'cA' }]
    expect((await rejection(as(A, () => placementFor(true).forTask('tA'))))?.name).toBe(
      'BindComputerError'
    )
  } finally {
    sql(`UPDATE computers SET disabled_at = NULL`)
    usable = []
  }
})

test("a desktop's joined computer is the default only where it is the user's only one", async () => {
  const p = placementFor(false)
  const desktop = { computerId: 'cA', name: 'kalles-mac', capabilities: ['pty', 'desktop'] }
  const vps = { computerId: 'cB', name: 'vps-1', capabilities: ['pty'] }
  try {
    // Alone, the desktop is the default — work on this hub runs on the user's machine.
    usable = [desktop]
    expect(await p.forTask('tB')).toBe('cA')
    // Beside a computer the user already had there, that one stays the default.
    usable = [desktop, vps]
    expect(await p.forTask('tB')).toBe('cB')
    expect(await p.forCaller()).toBe('cB')
    // Two of each kind: still ambiguous, as before.
    usable = [desktop, vps, { computerId: 'cU', name: 'other', capabilities: ['pty'] }]
    expect(await p.forTask('tB')).toBeNull()
  } finally {
    usable = []
  }
})

test("work whose rows are gone (permanent deletion) picks among its owner's computers", async () => {
  usable = [{ computerId: 'cA' }, { computerId: 'cB' }]
  const withLogin = placementFor(true)
  expect(await withLogin.forOwner(A), "the owner's own connected computer").toBe('cA')
  expect(await withLogin.forOwner(B)).toBe('cB')
  expect(await withLogin.forOwner(null), 'no owner: no computer').toBeNull()
  usable = [{ computerId: 'cB' }]
  expect(await withLogin.forOwner(A), "never someone else's").toBeNull()
  usable = [{ computerId: 'cA' }]
  expect(await placementFor(false).forOwner(null), 'no login: the connected default').toBe('cA')
})

test("T-100: a member's request runs A's task in the member's own workspace, on the member's computer", async () => {
  const p = placementFor(true)
  sql(
    `INSERT OR IGNORE INTO project_members (project_id, user_id, role) VALUES ('pA', ?, 'edit')`,
    B
  )
  sql(`UPDATE tasks SET created_by_user_id = ? WHERE id = 'tA'`, A)
  usable = [{ computerId: 'cA' }, { computerId: 'cB' }]
  expect(await as(A, () => p.forTask('tA')), "A, the creator: A's computer").toBe('cA')
  expect(await as(B, () => p.forTask('tA')), "B: B's own computer").toBe('cB')
  // B's pin is B's alone: the task row (A's workspace) is untouched.
  await setTaskComputer(db, 'tA', 'cB', B)
  expect(raw.prepare(`SELECT computer_id FROM tasks WHERE id = 'tA'`).get()).toEqual({
    computer_id: null
  })
  expect(await resolveTaskComputerId(db, 'tA', B)).toBe('cB')
  expect(await resolveTaskComputerId(db, 'tA', A)).toBeNull()
  // B pinned to A's computer is refused, whatever the row says.
  raw.prepare(`UPDATE task_workspaces SET computer_id = 'cA' WHERE user_id = ?`).run(B)
  expect((await as(B, () => rejection(p.forTask('tA')))) instanceof ComputerNotYoursError).toBe(
    true
  )
  // An outsider (no edit) gets nothing to run on.
  sql(`UPDATE project_members SET role = 'view' WHERE user_id = ?`, B)
  raw.prepare(`DELETE FROM task_workspaces`).run()
  expect(await as(B, () => rejection(p.forTask('tA')))).not.toBeNull()
  sql(`DELETE FROM project_members WHERE project_id = 'pA'`)
  sql(`UPDATE tasks SET created_by_user_id = NULL WHERE id = 'tA'`)
  usable = []
})

test("T-100: a user's request reaches only that user's computers, even for work it may touch", async () => {
  const gate = placementFor(true).gate!
  // B is a member of A's project: B may touch A's task, never A's computer.
  sql(
    `INSERT OR IGNORE INTO project_members (project_id, user_id, role) VALUES ('pA', ?, 'edit')`,
    B
  )
  expect(
    (await as(B, () => rejection(gate('cA', { kind: 'task', id: 'tA' })))) instanceof
      ComputerNotYoursError,
    "B's request on A's computer"
  ).toBe(true)
  expect(await as(A, () => rejection(gate('cA', { kind: 'task', id: 'tA' }))), "A's own").toBe(null)
  // The hub's own work (no acting user) is decided by the work alone, as before.
  expect(await as(null, () => rejection(gate('cA', { kind: 'task', id: 'tA' })))).toBe(null)
  sql(`DELETE FROM project_members WHERE project_id = 'pA'`)
})

test("callerComputers: the caller's usable computers (account-level gh chooses among them)", async () => {
  usable = [{ computerId: 'cA' }, { computerId: 'cB' }, { computerId: 'cU' }]
  expect(
    (await placementFor(false).callerComputers()).map((c) => c.computerId),
    'no login: every usable one'
  ).toEqual(['cA', 'cB', 'cU'])
  expect(
    (await as(A, () => p.callerComputers())).map((c) => c.computerId),
    "A's own"
  ).toEqual(['cA'])
  expect(await as(null, () => p.callerComputers()), 'no caller: none').toEqual([])
})
