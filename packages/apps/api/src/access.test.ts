/**
 * The ONE access function (T-17) against a real, fully migrated database: every
 * resource kind resolves to its project's owner, nobody else — an admin included —
 * gets in, ownerless and missing rows are refused, the hub-wide exceptions hold, and
 * a hub without login (the desktop app's) allows everything without a query.
 *
 * Run with: ELECTRON_RUN_AS_NODE=1 ./node_modules/.bin/electron node_modules/vitest/vitest.mjs run \
 *   --config packages/shared/test-utils/vitest.harness.config.ts \
 *   packages/apps/api/src/access.test.ts
 */
import {
  closeSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { createTestHarness } from '../../../shared/test-utils/ipc-harness.js'
import {
  RESOURCE_KINDS,
  canAccess,
  createAccessScope,
  hubStateRoots,
  invalidateAccessCache,
  resource,
  roleOn,
  setHubDiskComputer,
  setHubDiskTaskRoots,
  type AccessRequest,
  type AccessRole,
  type ResourceKind
} from './access'

const h = await createTestHarness()
const db = h.slayDb
const sql = (s: string, ...p: unknown[]): void => void h.db.prepare(s).run(...p)

const base = realpathSync(mkdtempSync(join(tmpdir(), 'slz-access-')))
const hubRoot = join(base, 'hub-root')
const aRoot = join(base, 'a-proj')
const bNested = join(aRoot, 'vendor', 'b-proj')
const aWorktree = join(base, 'a-worktrees', 'feat')
const placement = join(base, 'b-placement')
for (const d of [hubRoot, aRoot, bNested, aWorktree, placement]) mkdirSync(d, { recursive: true })
writeFileSync(join(hubRoot, 'slayzone.data.sqlite'), '')

const A = 'user-a'
const B = 'user-b'
const ADMIN = 'user-admin'

// ── fixtures: A's things, B's things, and things nobody owns ──
sql(
  `INSERT INTO projects (id, name, color, owner_user_id, path) VALUES
  ('pA', 'A', '#111', ?, ?), ('pB', 'B', '#222', ?, ?), ('pU', 'Unowned', '#333', NULL, NULL)`,
  A,
  aRoot,
  B,
  bNested
)
// A's worktree is on the hub's own computer, which reports it (hubDiskTaskRoots
// below): the hub keeps only whether a task has one (§9 7e).
sql(
  `INSERT INTO tasks (id, project_id, title, has_worktree) VALUES
  ('tA', 'pA', 'a', 1), ('tB', 'pB', 'b', 0), ('tU', 'pU', 'u', 0)`
)
// B's folder on a remote computer c1 — a second project of B's: pB's own folder is
// its (hub-disk) project path, and a placed project's legacy path is stale (M8).
sql(
  `INSERT INTO projects (id, name, color, owner_user_id) VALUES ('pBc1', 'B on c1', '#222', ?)`,
  B
)
sql(
  `INSERT INTO project_placements (computer_id, project_id, root_path, status, updated_at)
  VALUES ('c1', 'pBc1', ?, 'ok', 0)`,
  placement
)
sql(
  `INSERT INTO terminal_tabs (id, task_id, mode, is_main) VALUES ('tabA', 'tA', 'terminal', 0), ('tabB', 'tB', 'terminal', 0)`
)
sql(`INSERT INTO artifact_folders (id, task_id, name) VALUES ('fA', 'tA', 'f')`)
sql(`INSERT INTO task_artifacts (id, task_id, title) VALUES ('arA', 'tA', 't')`)
// A move of A's task to another hub (its tasks' owner decides; `created_by` once they left).
sql(`INSERT INTO task_moves (id, direction, peer_hub_id, target_project_id, root_task_ids,
  include_subtasks, step, status, created_by, created_at, updated_at)
  VALUES ('mvA', 'out', 'hub-b', 'pX', '["tA"]', 1, 'export', 'running', 'a', 0, 0)`)
sql(`INSERT INTO task_move_tasks (move_id, task_id) VALUES ('mvA', 'tA')`)
sql(`INSERT INTO processes (id, task_id, project_id, label, command) VALUES
  ('prcTask', 'tA', NULL, 'l', 'c'), ('prcProject', NULL, 'pA', 'l', 'c'), ('prcGlobal', NULL, NULL, 'l', 'c')`)
sql(`INSERT INTO tags (id, project_id, name) VALUES ('tagA', 'pA', 'x')`)
sql(`INSERT INTO task_templates (id, project_id, name) VALUES ('tmA', 'pA', 'x')`)
sql(`INSERT INTO test_categories (id, project_id, name, pattern) VALUES ('tcA', 'pA', 'x', '*')`)
sql(`INSERT INTO test_labels (id, project_id, name) VALUES ('tlA', 'pA', 'x')`)
sql(
  `INSERT INTO automations (id, project_id, name, trigger_config, actions) VALUES ('auA', 'pA', 'x', '{}', '[]')`
)
sql(`INSERT INTO automation_runs (id, automation_id) VALUES ('runA', 'auA')`)
sql(`INSERT INTO ai_config_items (id, type, scope, project_id, name, slug) VALUES
  ('aiA', 'skill', 'project', 'pA', 'x', 'x'), ('aiGlobal', 'skill', 'global', NULL, 'g', 'g')`)
sql(`INSERT INTO project_groups (id, name) VALUES ('gA', 'a'), ('gEmpty', 'e'), ('gMixed', 'm')`)
sql(`UPDATE projects SET group_id = 'gA' WHERE id = 'pA'`)
// Computers (T-19): A's, and one enrolled with nobody recorded as its minter.
sql(
  `INSERT INTO computers (id, name, platform, version, capabilities_json, last_seen_at, created_at,
  owner_user_id) VALUES ('cA', 'a', 'linux-x64', '0', '{}', 0, 0, ?), ('cU', 'u', 'linux-x64', '0', '{}', 0, 0, NULL)`,
  A
)
sql(
  `INSERT INTO projects (id, name, color, owner_user_id, group_id) VALUES
  ('pA2', 'A2', '#111', ?, 'gMixed'), ('pB2', 'B2', '#222', ?, 'gMixed')`,
  A,
  B
)

// A's worktree is on the hub's own computer (the desktop's): a record of the hub's disk.
// A task on no computer is not (Q1: removing a computer clears its tasks' computer).
sql(`UPDATE tasks SET computer_id = 'cA' WHERE id = 'tA'`)
setHubDiskComputer('cA')
// The hub keeps no task path (§9 Phase 7c): the hub's computer reports its tasks' folders.
const hubDiskTaskRoots = async () => [{ taskId: 'tA', root: aWorktree }]
setHubDiskTaskRoots(hubDiskTaskRoots)

const req = (userId: string | null, authRequired = true): AccessRequest => ({
  authRequired,
  principal: userId ? { userId } : null,
  hubRoots: [hubRoot]
})
const can = (userId: string | null, kind: ResourceKind, id: string, authRequired = true) =>
  canAccess(db, req(userId, authRequired), resource(kind, id))

/** One resource of each kind that A owns. */
const OF_A: Record<ResourceKind, string> = {
  project: 'pA',
  task: 'tA',
  tab: 'tabA',
  // A runtime session key names its task (the ledger is on the computers, §9).
  session: 'tA:tabA',
  artifact: 'arA',
  artifactFolder: 'fA',
  // An artifact operation's owner: a task (a view's is below).
  artifactOwner: 'tA',
  process: 'prcTask',
  tag: 'tagA',
  template: 'tmA',
  testCategory: 'tcA',
  testLabel: 'tlA',
  automationRun: 'runA',
  aiConfigItem: 'aiA',
  projectGroup: 'gA',
  // A project root of A's: a task's folders are its computer's to judge (§9 7e).
  path: join(aRoot, 'src', 'index.ts'),
  automation: 'auA',
  computer: 'cA',
  pathTree: aWorktree,
  ownedPath: join(aRoot, 'README.md'),
  taskMove: 'mvA',
  taskOwner: 'tA',
  projectOwner: 'pA',
  taskRunner: 'tA',
  projectRunner: 'pA'
}

describe('every kind: the owner, and nobody else', () => {
  test('the fixture covers every resource kind', () => {
    expect(Object.keys(OF_A).sort()).toEqual([...RESOURCE_KINDS].sort())
  })
  for (const kind of RESOURCE_KINDS) {
    test(`${kind}: A yes; B, an admin and no principal no`, async () => {
      expect(await can(A, kind, OF_A[kind])).toBe(true)
      expect(await can(B, kind, OF_A[kind])).toBe(false)
      expect(await can(ADMIN, kind, OF_A[kind])).toBe(false)
      expect(await can(null, kind, OF_A[kind])).toBe(false)
    })
  }
})

describe('a hub without login (the desktop app): everything, as before', () => {
  for (const kind of RESOURCE_KINDS) {
    test(`${kind}: allowed with or without a principal, missing or not`, async () => {
      expect(await can(null, kind, OF_A[kind], false)).toBe(true)
      expect(await can(B, kind, OF_A[kind], false)).toBe(true)
      expect(await can(null, kind, 'does-not-exist', false)).toBe(true)
    })
  }
  test('a scope there never queries (no database needed)', async () => {
    const scope = createAccessScope(
      new Proxy(
        {},
        {
          get: () => {
            throw new Error('queried')
          }
        }
      ) as typeof db,
      { authRequired: false, principal: null }
    )
    expect(scope.enforcing).toBe(false)
    expect(scope.allows(resource('task', 'x'))).toBe(true)
    expect(await scope.accessibleProjectIds()).toBeNull()
    expect(await scope.filter([1, 2], () => resource('task', 'x'))).toEqual([1, 2])
  })
})

describe('missing and ownerless: refused to everyone on a hub with login', () => {
  const refused: [ResourceKind, string, string][] = [
    ['project', 'nope', 'missing'],
    ['project', 'pU', 'unowned project (not backfilled)'],
    ['task', 'tU', 'task of an unowned project'],
    ['session', 'sPool', 'pooled agent session no task adopted yet'],
    ['session', 'random-uuid', 'unknown runtime key'],
    ['session', 'nope:tab', 'legacy key of a missing task'],
    ['process', 'prcGlobal', 'process with neither task nor project'],
    ['tab', 'some-uuid-tab', 'unknown tab'],
    ['path', join(hubRoot, 'slayzone.data.sqlite'), "the hub's own database file"],
    ['path', join(hubRoot, 'hub.owner.json'), "the hub's owner token"],
    ['path', hubRoot, "the hub's state directory itself"],
    ['path', '', 'an empty path'],
    ['computer', 'cU', 'unowned computer (nobody recorded minting its token)'],
    ['computer', 'nope', 'missing computer'],
    ['pathTree', aRoot, "a tree holding another user's nested project"],
    ['pathTree', base, "a tree holding the hub's state directory"]
  ]
  for (const [kind, id, what] of refused) {
    test(`${kind} — ${what}`, async () => {
      for (const who of [A, B, ADMIN]) expect(await can(who, kind, id)).toBe(false)
    })
  }
})

describe('how each kind finds its owner', () => {
  test('session: the agent-session row decides; else the legacy taskId:tabId key', async () => {
    expect(await can(A, 'session', 'tA:tabA')).toBe(true)
    expect(await can(B, 'session', 'tA:tabA')).toBe(false)
    expect(await can(B, 'session', 'tB:tB')).toBe(true)
  })
  test("tab: a task's main tab is named by the task id before its row exists", async () => {
    expect(await can(A, 'tab', 'tA')).toBe(true)
    expect(await can(B, 'tab', 'tA')).toBe(false)
  })
  test('process: by its task, else by its project', async () => {
    expect(await can(A, 'process', 'prcProject')).toBe(true)
    expect(await can(B, 'process', 'prcProject')).toBe(false)
  })
  test('aiConfigItem: a global library item is hub-wide', async () => {
    expect(await can(A, 'aiConfigItem', 'aiGlobal')).toBe(true)
    expect(await can(B, 'aiConfigItem', 'aiGlobal')).toBe(true)
  })
  test('projectGroup: an empty folder is hub-wide; a mixed one shows to each owner', async () => {
    expect(await can(B, 'projectGroup', 'gEmpty')).toBe(true)
    expect(await can(A, 'projectGroup', 'gMixed')).toBe(true)
    expect(await can(B, 'projectGroup', 'gMixed')).toBe(true)
    expect(await can(B, 'projectGroup', 'gA')).toBe(false)
  })
  test("path: inside a project's path or a computer placement; a task's folder is the computer's", async () => {
    // No hub record of a task folder (§9 7e): outside every root, so hub-wide here —
    // the request names its task and that computer's jail confines the path.
    expect(await can(B, 'path', aWorktree)).toBe(true)
    expect(await can(A, 'path', join(aRoot, 'README.md'))).toBe(true)
    expect(await can(B, 'path', join(aRoot, 'README.md'))).toBe(false)
    expect(await can(B, 'path', join(placement, 'x'))).toBe(true)
    expect(await can(A, 'path', join(placement, 'x'))).toBe(false)
  })
  test('path: the most specific root decides (a project nested in another one is its own)', async () => {
    expect(await can(B, 'path', join(bNested, 'lib.ts'))).toBe(true)
    expect(await can(A, 'path', join(bNested, 'lib.ts'))).toBe(false)
  })
  test('path: `..` and symlinks are resolved before matching', async () => {
    expect(await can(B, 'path', join(bNested, '..', '..', 'README.md'))).toBe(false)
    const link = join(base, 'link-to-hub')
    symlinkSync(hubRoot, link)
    expect(await can(A, 'path', join(link, 'slayzone.data.sqlite'))).toBe(false)
    // …including a file that does not exist yet (about to be written through the link).
    expect(await can(A, 'path', join(link, 'planted', 'hub.config.json'))).toBe(false)
  })
  test('path: `..` after a symlink is where the OS goes, not where it is spelled (T-107)', async () => {
    mkdirSync(join(hubRoot, 'sub'), { recursive: true })
    const link = join(aRoot, 'sub-link')
    symlinkSync(join(hubRoot, 'sub'), link)
    // Spelled inside A's project; the OS walks the link, then `..`: the hub root.
    expect(await can(A, 'path', `${link}/../slayzone.data.sqlite`)).toBe(false)
    expect(await can(A, 'path', `${link}/../planted.json`)).toBe(false)
    // …and back out of the hub root to A's own file is A's again.
    expect(await can(A, 'path', `${link}/../../a-proj/README.md`)).toBe(true)
  })
  test('path: the SSO certificate and key are hub state wherever they live (T-107)', async () => {
    const secrets = join(base, 'secrets')
    mkdirSync(secrets, { recursive: true })
    const key = join(secrets, 'sso-key.pem')
    const cert = join(aRoot, 'sso-cert.pem') // even inside a user's project
    writeFileSync(key, '')
    writeFileSync(cert, '')
    const hubRoots = hubStateRoots([hubRoot], {
      SLAYZONE_HUB_SSO_KEY_PATH: key,
      SLAYZONE_HUB_SSO_CERT_PATH: cert
    })
    const may = (id: string, kind: ResourceKind = 'path') =>
      canAccess(db, { authRequired: true, principal: { userId: A }, hubRoots }, resource(kind, id))
    expect(await may(key)).toBe(false)
    expect(await may(cert)).toBe(false)
    const link = join(aRoot, 'key-link.pem')
    symlinkSync(key, link)
    expect(await may(link)).toBe(false)
    // The file, not its directory: a sibling stays what it was.
    expect(await may(join(secrets, 'other.txt'))).toBe(true)
    expect(await may(join(aRoot, 'README.md'))).toBe(true)
    // …but a walk of the directory would reach the key.
    expect(await may(secrets, 'pathTree')).toBe(false)
    expect(hubStateRoots([hubRoot, null, undefined], {})).toEqual([hubRoot])
  })
  test('pathTree: refused when any root under it is one the caller may not touch', async () => {
    expect(await can(A, 'pathTree', aWorktree)).toBe(true)
    expect(await can(A, 'pathTree', join(aRoot, 'vendor'))).toBe(false) // holds B's project
    expect(await can(B, 'pathTree', join(aRoot, 'vendor'))).toBe(false) // A's directory
    expect(await can(B, 'pathTree', bNested)).toBe(true)
    // In nobody's root: a walk opens every file under it, so it needs a root (N1).
    expect(await can(A, 'pathTree', join(base, 'elsewhere'))).toBe(false)
    expect(await can(A, 'pathTree', base)).toBe(false) // holds the hub root
    expect(await can(A, 'pathTree', '/')).toBe(false)
  })
  test("path: inside nobody's project is hub-wide; an artifact file is its task's", async () => {
    expect(await can(A, 'path', join(base, 'elsewhere'))).toBe(true)
    expect(await can(B, 'path', '/usr/bin/git')).toBe(true)
    expect(await can(A, 'path', join(hubRoot, 'artifacts', 'tA', 'arA.md'))).toBe(true)
    expect(await can(B, 'path', join(hubRoot, 'artifacts', 'tA', 'arA.md'))).toBe(false)
  })
  test("path: a relative path is the hub process's own (cwd inside the hub root → refused)", async () => {
    const cwd = process.cwd()
    process.chdir(hubRoot)
    try {
      expect(await can(A, 'path', 'slayzone.data.sqlite')).toBe(false)
    } finally {
      process.chdir(cwd)
    }
  })
  test("path: a project registered inside the hub's directory keeps its own files; the rest stays refused", async () => {
    const inside = join(hubRoot, 'checkouts', 'a-inside')
    mkdirSync(inside, { recursive: true })
    sql(
      `INSERT INTO projects (id, name, color, owner_user_id, path) VALUES ('pInside', 'I', '#111', ?, ?)`,
      A,
      inside
    )
    expect(await can(A, 'path', join(inside, 'x.ts'))).toBe(true)
    expect(await can(B, 'path', join(inside, 'x.ts'))).toBe(false)
    expect(await can(A, 'path', join(hubRoot, 'slayzone.data.sqlite'))).toBe(false)
    // A project AT the hub's directory does not open it: the hub wins a tie.
    sql(
      `INSERT INTO projects (id, name, color, owner_user_id, path) VALUES ('pAtRoot', 'R', '#111', ?, ?)`,
      A,
      hubRoot
    )
    expect(await can(A, 'path', join(hubRoot, 'slayzone.data.sqlite'))).toBe(false)
    sql(`DELETE FROM projects WHERE id IN ('pInside', 'pAtRoot')`)
  })
  test("path: a Windows computer's path is compared as one, never as a hub path", async () => {
    expect(await can(A, 'path', 'C:\\Users\\a\\proj')).toBe(true)
  })
  // Round-5 K1: a leading `//` was read as a Windows UNC path — no realpath, matching
  // no root, so "hub-wide": anyone could read the hub's database or another user's
  // project. On POSIX `//x` IS `/x`.
  test('K1: a leading // is the same path, not a UNC one', async () => {
    expect(await can(A, 'path', `/${join(hubRoot, 'slayzone.data.sqlite')}`)).toBe(false)
    expect(await can(B, 'path', `/${join(aRoot, 'README.md')}`)).toBe(false)
    expect(await can(B, 'path', `//${join(aRoot, 'README.md')}`)).toBe(false)
    expect(await can(A, 'path', `/${join(aRoot, 'README.md')}`)).toBe(true)
  })
  // K2 on the hub side: on a case-insensitive volume a different letter case (or
  // Unicode form) of a path is the same file.
  test.skipIf(process.platform === 'linux')(
    'K2: case and Unicode variants of a path are the same path on a case-insensitive volume',
    async () => {
      expect(await can(A, 'path', join(hubRoot, 'SLAYZONE.DATA.SQLITE'))).toBe(false)
      expect(await can(B, 'path', join(aRoot.toUpperCase(), 'README.md'))).toBe(false)
    }
  )
})

describe('ownedPath: a hub-local open needs a root the caller may access (N1)', () => {
  test("inside a root: that root's owner only", async () => {
    expect(await can(A, 'ownedPath', join(aRoot, 'README.md'))).toBe(true)
    expect(await can(A, 'ownedPath', join(aWorktree, 'x.ts'))).toBe(true)
    // A folder computer c1 reports is c1's disk, never the hub's (Q1).
    expect(await can(B, 'ownedPath', join(placement, 'x'))).toBe(false)
    expect(await can(B, 'ownedPath', join(aRoot, 'README.md'))).toBe(false)
    expect(await can(A, 'ownedPath', join(bNested, 'lib.ts'))).toBe(false)
  })
  test("in nobody's root: refused (never hub-wide)", async () => {
    for (const p of [join(base, 'elsewhere'), '/usr/bin/git', '/etc/passwd', '/'])
      for (const who of [A, B, ADMIN]) expect(await can(who, 'ownedPath', p)).toBe(false)
  })
  test("the hub's state stays refused; an artifact file is still its task's", async () => {
    expect(await can(A, 'ownedPath', join(hubRoot, 'slayzone.data.sqlite'))).toBe(false)
    expect(await can(A, 'ownedPath', join(hubRoot, 'artifacts', 'tA', 'arA.md'))).toBe(true)
    expect(await can(B, 'ownedPath', join(hubRoot, 'artifacts', 'tA', 'arA.md'))).toBe(false)
  })
  test("a link inside your root to a file in nobody's root: refused", async () => {
    const outside = join(base, 'nobodys-file.txt')
    writeFileSync(outside, 'x')
    const link = join(aRoot, 'outside-link.txt')
    symlinkSync(outside, link)
    expect(await can(A, 'ownedPath', link)).toBe(false)
  })
  test('no login (the desktop app): allowed', async () => {
    expect(await can(null, 'ownedPath', '/etc/passwd', false)).toBe(true)
  })
  test("a task folder is decided by what the hub's computer reports, owned per the hub's task record", async () => {
    try {
      // The computer away: its tasks' folders are nobody's (refused), never a stale copy's.
      setHubDiskTaskRoots(async () => {
        throw new Error('computer offline')
      })
      expect(await can(A, 'ownedPath', join(aWorktree, 'x.ts'))).toBe(false)
      // A root the computer reports for B's task is B's — whatever project it claims.
      setHubDiskTaskRoots(async () => [{ taskId: 'tB', root: aWorktree }])
      expect(await can(A, 'ownedPath', join(aWorktree, 'x.ts'))).toBe(false)
      expect(await can(B, 'ownedPath', join(aWorktree, 'x.ts'))).toBe(true)
      // A task the hub does not have owns nothing.
      setHubDiskTaskRoots(async () => [{ taskId: 'ghost', root: aWorktree }])
      expect(await can(A, 'ownedPath', join(aWorktree, 'x.ts'))).toBe(false)
    } finally {
      setHubDiskTaskRoots(hubDiskTaskRoots)
    }
  })
})

describe('/dev, /proc, /sys and /.vol: refused for every path kind on a hub with login (N1)', () => {
  // A descriptor of this process: `/dev/fd/<n>` reads whatever it has open (the
  // hub's database, on a hub), and realpath of it is no real file.
  const dbFile = join(hubRoot, 'slayzone.data.sqlite')
  const fd = openSync(dbFile, 'r')
  afterAll(() => closeSync(fd))
  const PATH_KINDS: ResourceKind[] = ['path', 'ownedPath', 'pathTree']
  const system: [string, string][] = [
    [`/dev/fd/${fd}`, "a descriptor of the hub's database"],
    ['/dev/stdin', 'a /dev link to a descriptor'],
    ['/dev', '/dev itself'],
    ['/dev/../dev/null', '/dev spelled with ..'],
    ['/proc/self/environ', "the hub's environment (Linux)"],
    ['/proc/1/environ', 'another process (Linux)'],
    ['/sys/kernel', '/sys'],
    ['/.vol/1/2', '/.vol (macOS volfs)']
  ]
  if (process.platform === 'darwin') system.push([`/DEV/fd/${fd}`, '/dev in another case'])
  for (const kind of PATH_KINDS) {
    for (const [p, what] of system) {
      test(`${kind} — ${what}`, async () => {
        for (const who of [A, B, ADMIN]) expect(await can(who, kind, p)).toBe(false)
      })
    }
  }
  test('a link inside your own root to /dev/fd/<n>: refused after realpath', async () => {
    const link = join(aRoot, 'fd-link')
    symlinkSync(`/dev/fd/${fd}`, link)
    for (const kind of PATH_KINDS) expect(await can(A, kind, link)).toBe(false)
  })
  test('a project rooted at / does not open them', async () => {
    sql(
      `INSERT INTO projects (id, name, color, owner_user_id, path) VALUES ('pSlash', 'S', '#111', ?, '/')`,
      A
    )
    try {
      for (const kind of ['path', 'ownedPath'] as ResourceKind[]) {
        expect(await can(A, kind, `/dev/fd/${fd}`)).toBe(false)
        if (existsSync('/proc/self/environ'))
          expect(await can(A, kind, '/proc/self/environ')).toBe(false)
      }
    } finally {
      sql(`DELETE FROM projects WHERE id = 'pSlash'`)
    }
  })
  test('a directory holding one cannot be walked', async () => {
    expect(await can(A, 'pathTree', '/')).toBe(false)
  })
  test('no login (the desktop app): unchanged', async () => {
    for (const kind of PATH_KINDS) expect(await can(null, kind, `/dev/fd/${fd}`, false)).toBe(true)
  })
})

describe('scopes: many decisions for one request or one stream', () => {
  test('filter keeps the allowed rows and drops ownerless ones', async () => {
    const scope = createAccessScope(db, req(A))
    const rows = [{ p: 'pA' }, { p: 'pB' }, { p: null }, { p: 'pA2' }]
    const kept = await scope.filter(rows, (r) => (r.p ? resource('project', r.p) : null))
    expect(kept.map((r) => r.p)).toEqual(['pA', 'pA2'])
  })
  test('accessibleProjectIds: exactly the caller’s', async () => {
    const ids = await createAccessScope(db, req(A)).accessibleProjectIds()
    expect([...(ids ?? [])].sort()).toEqual(['pA', 'pA2'])
    expect(await createAccessScope(db, req(ADMIN)).accessibleProjectIds()).toEqual([])
  })
  test('a decided resource answers synchronously after the first query', async () => {
    const scope = createAccessScope(db, req(A), { ttlMs: 60_000 })
    expect(await scope.allows(resource('task', 'tA'))).toBe(true)
    expect(scope.allows(resource('task', 'tA'))).toBe(true)
  })
  test('invalidateAccessCache: a stream re-decides after an ownership change', async () => {
    const scope = createAccessScope(db, req(B), { ttlMs: 60_000 })
    expect(await scope.allows(resource('task', 'tA'))).toBe(false)
    sql(`UPDATE projects SET owner_user_id = ? WHERE id = 'pA'`, B)
    expect(scope.allows(resource('task', 'tA'))).toBe(false) // still the memo
    invalidateAccessCache()
    expect(await scope.allows(resource('task', 'tA'))).toBe(true)
    sql(`UPDATE projects SET owner_user_id = ? WHERE id = 'pA'`, A)
    invalidateAccessCache()
  })
})

describe('sharing (T-100): members, private tasks, grants', () => {
  // pS: A owns it; B is an edit member, C and F view members. Only the project's
  // people can be shared with: D and E are outside it, so the grant rows naming them
  // (refused by the sharing router, dropped by migration v227) open nothing.
  const C = 'user-c'
  const D = 'user-d'
  const E = 'user-e'
  const F = 'user-f'
  // In beforeAll: the describes above run first and count A's projects.
  beforeAll(seedSharing)
  function seedSharing(): void {
    sql(`INSERT INTO projects (id, name, color, owner_user_id) VALUES ('pS', 'S', '#444', ?)`, A)
    sql(
      `INSERT INTO project_members (project_id, user_id, role) VALUES ('pS', ?, 'edit'), ('pS', ?, 'view'), ('pS', ?, 'view')`,
      B,
      C,
      F
    )
    sql(
      `INSERT INTO tasks (id, project_id, title, created_by_user_id, visibility, parent_id) VALUES
    ('tS', 'pS', 'shared', ?, 'project', NULL),
    ('tSsub', 'pS', 'shared sub', ?, 'project', 'tS'),
    ('tPriv', 'pS', 'b private', ?, 'private', NULL),
    ('tPrivSub', 'pS', 'b private sub', ?, 'project', 'tPriv'),
    ('tGrant', 'pS', 'granted', ?, 'project', NULL)`,
      A,
      B,
      B,
      B,
      A
    )
    sql(`INSERT INTO task_grants (task_id, user_id, role) VALUES ('tGrant', ?, 'view')`, D)
    sql(`INSERT INTO task_grants (task_id, user_id, role) VALUES ('tPriv', ?, 'edit')`, D)
    sql(`INSERT INTO task_grants (task_id, user_id, role) VALUES ('tPriv', ?, 'edit')`, F)
    sql(
      `INSERT INTO task_artifacts (id, task_id, title) VALUES ('arS', 'tS', 's'), ('arOne', 'tA', 'one'),
        ('arPriv', 'tPriv', 'priv')`
    )
    sql(`INSERT INTO artifact_grants (artifact_id, user_id, role) VALUES ('arOne', ?, 'view')`, E)
    sql(`INSERT INTO artifact_grants (artifact_id, user_id, role) VALUES ('arPriv', ?, 'view')`, C)
    sql(`INSERT INTO artifact_folders (id, task_id, name) VALUES ('fS', 'tS', 'f')`)
    sql(`INSERT INTO tags (id, project_id, name) VALUES ('tagS', 'pS', 's')`)
    sql(
      `INSERT INTO automations (id, project_id, name, trigger_config, actions) VALUES ('auS', 'pS', 's', '{}', '[]')`
    )
    sql(
      `INSERT INTO terminal_tabs (id, task_id, mode, is_main, owner_user_id) VALUES
    ('tabSa', 'tS', 'terminal', 0, ?), ('tabSb', 'tS', 'terminal', 0, ?)`,
      A,
      B
    )
    sql(
      `INSERT INTO processes (id, task_id, project_id, label, command) VALUES ('prcS', 'tS', NULL, 'l', 'c')`
    )
  }

  const role = (userId: string | null, kind: ResourceKind, id: string) =>
    createAccessScope(db, req(userId)).roleOf(resource(kind, id))
  const at = (userId: string | null, kind: ResourceKind, id: string, need: AccessRole) =>
    canAccess(db, req(userId), resource(kind, id), need)

  test('project: owner manages, members get their role, others nothing', async () => {
    expect(await role(A, 'project', 'pS')).toBe('manage')
    expect(await role(B, 'project', 'pS')).toBe('edit')
    expect(await role(C, 'project', 'pS')).toBe('view')
    expect(await role(D, 'project', 'pS')).toBeNull()
    expect(await role(ADMIN, 'project', 'pS')).toBeNull()
  })

  test('a project-visible task: the project role; subtasks inherit', async () => {
    for (const t of ['tS', 'tSsub']) {
      expect(await role(A, 'task', t)).toBe('manage')
      expect(await role(C, 'task', t)).toBe('view')
      expect(await role(E, 'task', t)).toBeNull()
    }
    // The creator of a project task manages it while still a member.
    expect(await role(B, 'task', 'tSsub')).toBe('manage')
    expect(await role(B, 'task', 'tS')).toBe('edit')
  })

  test('a private task: creator + invited members only — the project owner gets nothing', async () => {
    expect(await role(B, 'task', 'tPriv')).toBe('manage')
    expect(await role(F, 'task', 'tPriv')).toBe('edit')
    expect(await role(A, 'task', 'tPriv')).toBeNull()
    expect(await role(C, 'task', 'tPriv')).toBeNull()
    // Its subtask follows the root's visibility and grants.
    expect(await role(A, 'task', 'tPrivSub')).toBeNull()
    expect(await role(F, 'task', 'tPrivSub')).toBe('edit')
    expect(await role(B, 'task', 'tPrivSub')).toBe('manage')
  })

  test('a task grant to someone outside the project opens nothing', async () => {
    expect(await role(D, 'task', 'tGrant')).toBeNull()
    expect(await role(D, 'task', 'tPriv')).toBeNull()
    expect(await role(D, 'task', 'tPrivSub')).toBeNull()
    expect(await role(D, 'task', 'tS')).toBeNull()
  })

  test("artifacts follow their task; a member's artifact grant opens that one artifact", async () => {
    expect(await role(C, 'artifact', 'arS')).toBe('view')
    expect(await role(C, 'artifactFolder', 'fS')).toBe('view')
    // Shared on its own: C opens the file, never its private task.
    expect(await role(C, 'artifact', 'arPriv')).toBe('view')
    expect(await role(C, 'task', 'tPriv')).toBeNull()
    // E is outside pA: the grant opens nothing.
    expect(await role(E, 'artifact', 'arOne')).toBeNull()
    expect(await role(E, 'task', 'tA')).toBeNull()
    expect(await role(E, 'artifact', 'arA')).toBeNull()
  })

  test('project-scoped hub data is shared with members', async () => {
    expect(await role(B, 'tag', 'tagS')).toBe('edit')
    expect(await role(C, 'tag', 'tagS')).toBe('view')
  })

  test('computer-resident things and automations stay with their one owner', async () => {
    expect(await role(A, 'tab', 'tabSa')).toBe('manage')
    expect(await role(B, 'tab', 'tabSa')).toBeNull()
    expect(await role(B, 'tab', 'tabSb')).toBe('manage')
    expect(await role(A, 'tab', 'tabSb')).toBeNull()
    expect(await role(B, 'session', 'tS:tabSb')).toBe('manage')
    expect(await role(A, 'session', 'tS:tabSb')).toBeNull()
    expect(await role(B, 'process', 'prcS')).toBeNull()
    expect(await role(B, 'automation', 'auS')).toBeNull()
    expect(await role(A, 'automation', 'auS')).toBe('manage')
  })

  test('taskOwner / projectOwner: the one owner user — members and grantees never', async () => {
    expect(await role(A, 'taskOwner', 'tS')).toBe('manage')
    expect(await role(B, 'taskOwner', 'tS')).toBeNull()
    expect(await role(B, 'taskOwner', 'tPriv')).toBe('manage')
    expect(await role(A, 'taskOwner', 'tPriv')).toBeNull()
    expect(await role(D, 'taskOwner', 'tGrant')).toBeNull()
    expect(await role(A, 'projectOwner', 'pS')).toBe('manage')
    expect(await role(B, 'projectOwner', 'pS')).toBeNull()
  })

  test("taskOwner is the task's CREATOR (its main agent): B's own project task is B's", async () => {
    // tSsub was created by member B inside A's project-visible task.
    expect(await role(B, 'taskOwner', 'tSsub')).toBe('manage')
    expect(await role(A, 'taskOwner', 'tSsub')).toBeNull()
    expect(await role(A, 'taskOwner', 'tS')).toBe('manage')
  })

  test('taskRunner / projectRunner: anyone who may edit runs it on their own computer', async () => {
    expect(await role(B, 'taskRunner', 'tS')).toBe('edit')
    expect(await role(C, 'taskRunner', 'tS')).toBe('view')
    expect(await role(D, 'taskRunner', 'tS')).toBeNull()
    expect(await at(B, 'taskRunner', 'tS', 'edit')).toBe(true)
    expect(await at(C, 'taskRunner', 'tS', 'edit')).toBe(false)
    expect(await role(B, 'projectRunner', 'pS')).toBe('edit')
    expect(await role(D, 'projectRunner', 'pS')).toBeNull()
  })

  test('canAccess with a need: view < edit < manage', async () => {
    expect(await at(C, 'task', 'tS', 'view')).toBe(true)
    expect(await at(C, 'task', 'tS', 'edit')).toBe(false)
    expect(await at(B, 'task', 'tS', 'edit')).toBe(true)
    expect(await at(B, 'task', 'tS', 'manage')).toBe(false)
    expect(await at(A, 'task', 'tS', 'manage')).toBe(true)
  })

  test('lists: private and ungranted tasks are cut', async () => {
    const scope = createAccessScope(db, req(C))
    const ids = ['tS', 'tSsub', 'tPriv', 'tPrivSub', 'tGrant']
    expect(await scope.filter(ids, (id) => resource('task', id))).toEqual(['tS', 'tSsub', 'tGrant'])
  })

  test('accessibleProjectIds includes member projects', async () => {
    const ids = await createAccessScope(db, req(C)).accessibleProjectIds()
    expect(ids).toEqual(['pS'])
  })

  test('no login: manage everywhere, as before', async () => {
    expect(await createAccessScope(db, req(null, false)).roleOf(resource('task', 'tPriv'))).toBe(
      'manage'
    )
  })
})

// Views own artifacts (docs/plans/spaces-and-views.md): a view is one user's, so its
// artifacts, folders and files are that user's alone — never shared, not even by a grant.
describe("a view's artifacts: its user's alone", () => {
  sql(`INSERT INTO view_artifact_owners (id, user_id, view_id) VALUES ('voA', ?, 'view-a')`, A)
  sql(`INSERT INTO view_artifact_owners (id, user_id, view_id) VALUES ('voB', ?, 'view-a')`, B)
  sql(
    `INSERT INTO artifact_folders (id, task_id, name, owner_kind) VALUES ('vfA', 'voA', 'f', 'view')`
  )
  sql(
    `INSERT INTO task_artifacts (id, task_id, title, folder_id, owner_kind)
     VALUES ('varA', 'voA', 'daily.md', 'vfA', 'view')`
  )
  // A stray grant (the sharing router refuses one: a view is in no project) opens nothing.
  sql(`INSERT INTO artifact_grants (artifact_id, user_id, role) VALUES ('varA', ?, 'edit')`, B)
  const viewThings: Array<[ResourceKind, string]> = [
    ['artifact', 'varA'],
    ['artifactFolder', 'vfA'],
    ['artifactOwner', 'voA'],
    ['path', join(hubRoot, 'artifacts', 'voA', 'varA.md')]
  ]

  for (const [kind, id] of viewThings) {
    test(`${kind}: its user manages it; B, an admin and no principal nothing`, async () => {
      expect(await roleOn(db, req(A), resource(kind, id))).toBe('manage')
      expect(await can(B, kind, id)).toBe(false)
      expect(await can(ADMIN, kind, id)).toBe(false)
      expect(await can(null, kind, id)).toBe(false)
    })
  }

  test("the same view id of another user is theirs, not A's", async () => {
    expect(await can(B, 'artifactOwner', 'voB')).toBe(true)
    expect(await can(A, 'artifactOwner', 'voB')).toBe(false)
  })

  test('an owner id that is neither a task nor a view owner is nobody’s', async () => {
    expect(await can(A, 'artifactOwner', 'no-such-owner')).toBe(false)
  })

  test('while its view is being deleted, nothing of it is reachable', async () => {
    sql(`UPDATE view_artifact_owners SET erasing = 1 WHERE id = 'voA'`)
    invalidateAccessCache()
    try {
      for (const [kind, id] of viewThings) expect(await can(A, kind, id)).toBe(false)
    } finally {
      sql(`UPDATE view_artifact_owners SET erasing = 0 WHERE id = 'voA'`)
    }
  })

  test('without login: everything, as before', async () => {
    for (const [kind, id] of viewThings) expect(await can(B, kind, id, false)).toBe(true)
  })
})

afterAll(() => {
  h.cleanup()
  rmSync(base, { recursive: true, force: true })
})
