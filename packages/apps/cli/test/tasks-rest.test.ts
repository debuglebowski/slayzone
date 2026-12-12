/**
 * CLI → REST integration tests (post wave-3 swap).
 *
 * Spawns the bundled CLI (dist/slay.js) as a subprocess against an in-process
 * Express+REST stack on an ephemeral port. Subprocess is required because the
 * CLI source is loaded as CJS by tsx and pulls in @slayzone/* ESM modules; if
 * we direct-import CLI actions in this ESM test the REST routes' transitive
 * ESM imports trigger an unbreakable require(esm) cycle.
 *
 * Subprocess CLI hits localhost:<port> which routes through OUR registered
 * handlers — so taskEvents + ipcMain spies in this process still fire.
 *
 * Run with: ELECTRON_RUN_AS_NODE=1 ./node_modules/.bin/electron node_modules/vitest/vitest.mjs run --config packages/shared/test-utils/vitest.harness.config.ts packages/apps/cli/test/tasks-rest.test.ts
 *
 * Pre-req: pnpm --filter @slayzone/cli build  (or rely on existing dist/slay.js)
 */
import * as fs from 'node:fs'
import * as http from 'node:http'
import * as path from 'node:path'
import * as os from 'node:os'
import { spawn, execSync } from 'node:child_process'
import express from 'express'
import Database from 'better-sqlite3'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { createSlayzoneDbAdapter } from '../../../shared/test-utils/ipc-harness.js'
import { configureTaskRuntimeAdapters } from '../../../domains/task/src/server/ops/shared.js'
import {
  defaultWorktreeExecAdapters,
  defaultWorktreePolicyAdapters
} from '../../../domains/worktrees/src/server/task-adapters.js'
import { mountRestApp } from '../../../shared/test-utils/rest-harness.js'
import { installTaskPathsComputer } from '../../../shared/test-utils/task-paths-computer.js'
import { spyTaskEvents } from '../../../shared/test-utils/event-spy.js'
import { __ipcEmitCalls, __resetIpcEmitCalls } from '../../../shared/test-utils/mock-electron.js'
import { DEFAULT_HUB_PORT_BLOCK } from '../../../shared/platform/src/paths.js'
import {
  DB_PRAGMAS,
  SIDECAR_FIXED_PORT,
  getDbName,
  getStorageDir
} from '../../../shared/platform/src/index.js'
import { taskEvents } from '../../../domains/task/src/server/events.js'
import { registerRestApi } from '../../../apps/api/src/http/rest-api/index.js'
import { registerCreateTaskRoute } from '../../../apps/api/src/http/rest-api/tasks/create.js'
import { registerUpdateTaskRoute } from '../../../apps/api/src/http/rest-api/tasks/update.js'
import { registerArchiveTaskRoute } from '../../../apps/api/src/http/rest-api/tasks/archive.js'
import { registerDeleteTaskRoute } from '../../../apps/api/src/http/rest-api/tasks/delete.js'
import { registerUnarchiveTaskRoute } from '../../../apps/api/src/http/rest-api/tasks/unarchive.js'
import { registerOpenTaskRoute } from '../../../apps/api/src/http/rest-api/tasks/open.js'
// `tasks update --worktree-path` reads the project path from the task detail
// route (it must not open the hub's DB file), so that route has to be mounted here.
import { registerGetTaskRoute } from '../../../apps/api/src/http/rest-api/tasks/get.js'
import { registerTaskPathsRoute } from '../../../apps/api/src/http/rest-api/tasks/paths.js'
import { registerTaskWorktreeRoute } from '../../../apps/api/src/http/rest-api/tasks/worktree.js'
import { registerTaskFindingRoutes } from '../../../apps/api/src/http/rest-api/tasks/findings.js'
import { recordFindings } from '../../../domains/task/src/server/findings.js'
import { BrowserWindow, ipcMain } from '../../../shared/test-utils/mock-electron.js'

const SLAY_BIN = path.resolve(import.meta.dirname, '../dist/slay.js')
// Without the bundle there is nothing to spawn: every suite below is skipped (the old
// runner's `process.exit(0)` SKIP, kept). CI builds the CLI before the unit tests.
const HAS_SLAY_BIN = fs.existsSync(SLAY_BIN)
if (!HAS_SLAY_BIN) {
  console.error(`SKIP: dist/slay.js not built. Run \`pnpm --filter @slayzone/cli build\` first.`)
}

/**
 * The storage dir a process anchored at `root` resolves — derived by running the
 * production resolver against that root rather than spelling the layout out here.
 * It is `<ROOT>` itself today (the `storage/` subfolder went away when the root
 * became role-scoped), and every hardcoded `'storage'` segment in this file
 * silently pointed its assertions at a directory nothing writes to.
 */
function storageDirFor(root: string): string {
  const prev = process.env.SLAYZONE_ROOT
  process.env.SLAYZONE_ROOT = root
  try {
    return getStorageDir()
  } finally {
    if (prev === undefined) delete process.env.SLAYZONE_ROOT
    else process.env.SLAYZONE_ROOT = prev
  }
}

// tmpDir is the install ROOT handed to the CLI; the DB filename is the `.dev` one
// (SLAYZONE_DEV=1 below), and it sits directly in that root's storage dir.
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'slay-rest-test-'))
const storageDir = storageDirFor(tmpDir)
fs.mkdirSync(storageDir, { recursive: true })

const db = new Database(path.join(storageDir, getDbName(false)))
for (const pragma of DB_PRAGMAS) db.pragma(pragma)
const migrationsPath = path.resolve(
  import.meta.dirname,
  // Canonical schema moved out of apps/app/src/main/db in the Wave C2 split.
  '../../../shared/db-migrations/src/migrations.ts'
)
const mod = await import(migrationsPath)
mod.runMigrations(db)
// The REST task ops are async (worker SlayzoneDb) + resolve their data root via
// the task runtime adapter — wrap the raw connection + configure the adapter so
// the mounted routes don't 500 (which would make the CLI subprocess exit 1).
const slayDb = createSlayzoneDbAdapter(db)
configureTaskRuntimeAdapters({
  getDataRoot: () => tmpDir,
  // The in-process worktree impls a composition root injects (task owns the seams).
  worktrees: defaultWorktreeExecAdapters,
  worktreePolicy: defaultWorktreePolicyAdapters
})
// The computer holding task folders (§9 7e): a path the CLI sets is written there.
const folders = installTaskPathsComputer()

const projectId = crypto.randomUUID()
db.prepare('INSERT INTO projects (id, name, color, path) VALUES (?, ?, ?, ?)').run(
  projectId,
  'CLIREST',
  '#000',
  tmpDir
)

let notifyCount = 0
const app = express()
app.use(express.json())
// The task ops emit their `db:tasks:*:done` completion events through an injected
// `taskBus` (dep-injection refactor — they no longer import `electron` directly).
// Wire mock-electron's `ipcMain` as that bus so its emits land in `__ipcEmitCalls`
// for the assertions below; without it the routes fall back to NOOP_TASK_BUS and
// nothing is captured.
const taskBus = ipcMain as unknown as { emit: (channel: string, ...args: unknown[]) => boolean }
registerCreateTaskRoute(app, {
  db: slayDb,
  taskBus,
  notifyRenderer: () => {
    notifyCount++
  }
})
registerUpdateTaskRoute(app, {
  db: slayDb,
  taskBus,
  notifyRenderer: () => {
    notifyCount++
  }
})
registerArchiveTaskRoute(app, {
  db: slayDb,
  taskBus,
  notifyRenderer: () => {
    notifyCount++
  }
})
registerDeleteTaskRoute(app, {
  db: slayDb,
  taskBus,
  notifyRenderer: () => {
    notifyCount++
  }
})
registerUnarchiveTaskRoute(app, {
  db: slayDb,
  taskBus,
  notifyRenderer: () => {
    notifyCount++
  }
})
registerTaskWorktreeRoute(app, {
  db: slayDb,
  taskBus,
  notifyRenderer: () => {
    notifyCount++
  }
})
registerTaskFindingRoutes(app, {
  db: slayDb,
  taskBus,
  notifyRenderer: () => {
    notifyCount++
  }
} as never)
registerTaskPathsRoute(app, { db: slayDb, notifyRenderer: () => {} })
registerGetTaskRoute(app, {
  db: slayDb,
  taskBus,
  notifyRenderer: () => {
    notifyCount++
  }
})

// Capture app:open-task broadcasts + the `open-task` menu event. The open route
// never raises a window itself: it asks the renderer that opens the tab to (`raise`),
// because the hub it runs on may not be the desktop's own.
const openTaskBroadcasts: Array<{ taskId: string; background: boolean }> = []
const openTaskEvents: Array<{ taskId: string; background?: boolean; raise?: boolean }> = []
const fakeWin = {
  webContents: {
    send: (channel: string, ...args: unknown[]) => {
      if (channel === 'app:open-task') {
        openTaskBroadcasts.push({ taskId: args[0] as string, background: args[1] as boolean })
      }
    }
  },
  isMinimized: () => false,
  restore: () => {},
  show: () => {},
  focus: () => {}
}
;(BrowserWindow as unknown as { getAllWindows: () => unknown[] }).getAllWindows = () => [fakeWin]

registerOpenTaskRoute(app, {
  db: slayDb,
  notifyRenderer: () => {
    notifyCount++
  },
  legacyBroadcast: (channel: string, ...args: unknown[]) =>
    fakeWin.webContents.send(channel, ...args),
  menu: {
    emit: (event: string, payload: (typeof openTaskEvents)[number]) => {
      if (event === 'open-task') openTaskEvents.push(payload)
    }
  }
} as never)
function resetOpenSpies(): void {
  openTaskBroadcasts.length = 0
  openTaskEvents.length = 0
}
const rest = await mountRestApp(app)

interface CliResult {
  exitCode: number | null
  stdout: string
  stderr: string
}

function runCli(
  args: string[],
  envOverrides: Record<string, string | undefined> = {}
): Promise<CliResult> {
  return new Promise((resolve) => {
    const env: Record<string, string> = {
      ...(process.env as Record<string, string>),
      SLAYZONE_ROOT: tmpDir,
      SLAYZONE_DEV: '1',
      // Authority only (host:port) — the http scheme derives from the host (loopback).
      SLAYZONE_HUB_ADDRESS: `127.0.0.1:${rest.port}`
    }
    for (const [k, v] of Object.entries(envOverrides)) {
      if (v === undefined) delete env[k]
      else env[k] = v
    }
    const p = spawn('node', [SLAY_BIN, ...args], { env, stdio: ['ignore', 'pipe', 'pipe'] })
    let stdout = ''
    let stderr = ''
    p.stdout.on('data', (d) => {
      stdout += d.toString()
    })
    p.stderr.on('data', (d) => {
      stderr += d.toString()
    })
    p.on('close', (code) => resolve({ exitCode: code, stdout, stderr }))
  })
}

/**
 * Serve `handler` on the dev channel's fixed sidecar port — the port a `slay` with no
 * hub address probes (SIDECAR_FIXED_PORT, keyed on SLAYZONE_DEV).
 *
 * The test runner moved the hub port block off the shipped one (caller-env.ts
 * `isolateFromCaller`), so this port is this run's own and never the developer's
 * running app. Checked before binding: on the shipped block this would bind, or
 * probe, the live app's port.
 */
async function serveOnFixedPort(handler: http.RequestListener): Promise<() => Promise<void>> {
  const port: number = SIDECAR_FIXED_PORT.dev
  expect(
    port < DEFAULT_HUB_PORT_BLOCK.start || port > DEFAULT_HUB_PORT_BLOCK.end,
    `fixed port ${port} is the shipped one: the runner did not move the hub port block`
  ).toBe(true)
  const server = http.createServer(handler)
  server.keepAliveTimeout = 1
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(port, '127.0.0.1', () => resolve())
  })
  return () =>
    new Promise<void>((resolve) => {
      server.closeAllConnections()
      server.close(() => resolve())
    })
}

describe.skipIf(!HAS_SLAY_BIN)('CLI tasks create → REST', () => {
  test('happy: subprocess CLI hits POST /api/tasks; DB row appears; taskEvents fires', async () => {
    __resetIpcEmitCalls()
    const spy = spyTaskEvents(taskEvents, 'task:created')
    notifyCount = 0
    const r = await runCli(['tasks', 'create', 'From CLI', '--project', 'CLIREST'])
    spy.stop()
    expect(r.exitCode).toBe(0)
    expect(r.stdout.startsWith('Created:')).toBe(true)
    const row = db.prepare('SELECT id, title FROM tasks WHERE title = ?').get('From CLI') as
      | { id: string; title: string }
      | undefined
    expect(row?.title).toBe('From CLI')
    expect(spy.calls.length).toBe(1)
    const emits = __ipcEmitCalls.filter((c) => c[0] === 'db:tasks:create:done')
    expect(emits.length).toBeGreaterThanOrEqual(1)
    expect(notifyCount).toBeGreaterThanOrEqual(1)
  })

  test('happy: --description, --priority, --status forwarded through REST', async () => {
    const r = await runCli([
      'tasks',
      'create',
      'Detailed',
      '--project',
      'CLIREST',
      '--description',
      'desc text',
      '--priority',
      '1',
      '--status',
      'todo'
    ])
    expect(r.exitCode).toBe(0)
    const row = db
      .prepare('SELECT title, description, priority, status FROM tasks WHERE title = ?')
      .get('Detailed') as { title: string; description: string; priority: number; status: string }
    expect(row.priority).toBe(1)
    expect(row.status).toBe('todo')
    expect(row.description).toBe('desc text')
  })

  test('error: unknown project → exits 1, helpful stderr', async () => {
    const r = await runCli(['tasks', 'create', 'NoProj', '--project', 'totally-not-a-project'])
    expect(r.exitCode).toBe(1)
    expect(r.stderr.includes('No project matching')).toBe(true)
  })
})

describe.skipIf(!HAS_SLAY_BIN)('CLI --assignee (a hub user in the project)', () => {
  const assigneeOf = (where: string, arg: string) =>
    (
      db.prepare(`SELECT assignee_user_id AS a FROM tasks WHERE ${where}`).get(arg) as {
        a: string | null
      }
    ).a
  beforeAll(() => {
    db.prepare("UPDATE projects SET owner_user_id = 'u_owner' WHERE id = ?").run(projectId)
    db.prepare(
      "INSERT OR IGNORE INTO project_members (project_id, user_id, role) VALUES (?, 'u_member', 'edit')"
    ).run(projectId)
  })

  test('tasks create --assignee <user id> assigns it', async () => {
    const r = await runCli([
      'tasks',
      'create',
      'Assigned at birth',
      '--project',
      'CLIREST',
      '--assignee',
      'u_member'
    ])
    expect(r.exitCode).toBe(0)
    expect(assigneeOf('title = ?', 'Assigned at birth')).toBe('u_member')
  })

  test('tasks create --assignee: someone outside the project exits 1 and creates nothing', async () => {
    const r = await runCli([
      'tasks',
      'create',
      'Assigned to a stranger',
      '--project',
      'CLIREST',
      '--assignee',
      'u_stranger'
    ])
    expect(r.exitCode).toBe(1)
    expect(r.stderr).toMatch(/not in this task's project/i)
    expect(db.prepare('SELECT 1 FROM tasks WHERE title = ?').get('Assigned to a stranger')).toBe(
      undefined
    )
  })

  test('tasks create --assignee me: no signed-in user on a hub without login', async () => {
    const r = await runCli(['tasks', 'create', 'Me', '--project', 'CLIREST', '--assignee', 'me'])
    expect(r.exitCode).toBe(1)
    expect(r.stderr).toMatch(/needs a hub with login/i)
  })

  test('tasks update --assignee reassigns; --no-assignee unassigns', async () => {
    const id = crypto.randomUUID()
    db.prepare(
      'INSERT INTO tasks (id, project_id, title, status, priority, "order") VALUES (?, ?, ?, ?, ?, ?)'
    ).run(id, projectId, 'Reassign me', 'todo', 3, 0)
    let r = await runCli(['tasks', 'update', id, '--assignee', 'u_owner'])
    expect(r.exitCode).toBe(0)
    expect(assigneeOf('id = ?', id)).toBe('u_owner')
    r = await runCli(['tasks', 'update', id, '--no-assignee'])
    expect(r.exitCode).toBe(0)
    expect(assigneeOf('id = ?', id)).toBeNull()
  })
})

describe.skipIf(!HAS_SLAY_BIN)('CLI tasks update → REST', () => {
  test('happy: PATCH /api/tasks/:id; DB updates; taskEvents fires', async () => {
    const id = crypto.randomUUID()
    db.prepare(
      'INSERT INTO tasks (id, project_id, title, status, priority, "order") VALUES (?, ?, ?, ?, ?, ?)'
    ).run(id, projectId, 'OrigTitle', 'todo', 3, 0)
    __resetIpcEmitCalls()
    const spy = spyTaskEvents(taskEvents, 'task:updated')
    const r = await runCli(['tasks', 'update', id, '--title', 'NewTitle'])
    spy.stop()
    expect(r.exitCode).toBe(0)
    const row = db.prepare('SELECT title FROM tasks WHERE id = ?').get(id) as { title: string }
    expect(row.title).toBe('NewTitle')
    expect(spy.calls.length).toBe(1)
    const emits = __ipcEmitCalls.filter((c) => c[0] === 'db:tasks:update:done')
    expect(emits.length).toBeGreaterThanOrEqual(1)
  })

  test('--pr links a PR; --no-pr unlinks; a non-URL exits 1', async () => {
    const id = crypto.randomUUID()
    db.prepare(
      'INSERT INTO tasks (id, project_id, title, status, priority, "order") VALUES (?, ?, ?, ?, ?, ?)'
    ).run(id, projectId, 'Link my PR', 'todo', 3, 0)
    const prOf = () =>
      (db.prepare('SELECT pr_url FROM tasks WHERE id = ?').get(id) as { pr_url: string | null })
        .pr_url
    let r = await runCli(['tasks', 'update', id, '--pr', 'https://github.com/acme/app/pull/12'])
    expect(r.exitCode).toBe(0)
    expect(prOf()).toBe('https://github.com/acme/app/pull/12')
    r = await runCli(['tasks', 'update', id, '--no-pr'])
    expect(r.exitCode).toBe(0)
    expect(prOf()).toBeNull()
    r = await runCli(['tasks', 'update', id, '--pr', 'not a url'])
    expect(r.exitCode).toBe(1)
    expect(prOf()).toBeNull()
  })

  test('--needs-attention puts the task in Needs you; --no-needs-attention acknowledges', async () => {
    const id = crypto.randomUUID()
    db.prepare(
      'INSERT INTO tasks (id, project_id, title, status, priority, "order", needs_attention, acknowledged) VALUES (?, ?, ?, ?, ?, ?, 0, 1)'
    ).run(id, projectId, 'Flag me', 'todo', 3, 0)
    const flags = () =>
      db
        .prepare('SELECT needs_attention, needs_attention_at, acknowledged FROM tasks WHERE id = ?')
        .get(id) as {
        needs_attention: number
        needs_attention_at: number | null
        acknowledged: number
      }
    let r = await runCli(['tasks', 'update', id, '--needs-attention'])
    expect(r.exitCode).toBe(0)
    expect(flags().needs_attention).toBe(1)
    expect(flags().needs_attention_at).toEqual(expect.any(Number))
    expect(flags().acknowledged).toBe(0)
    r = await runCli(['tasks', 'update', id, '--no-needs-attention'])
    expect(r.exitCode).toBe(0)
    expect(flags()).toEqual({ needs_attention: 0, needs_attention_at: null, acknowledged: 1 })
  })

  test('--issue links an issue; --no-issue unlinks', async () => {
    const id = crypto.randomUUID()
    db.prepare(
      'INSERT INTO tasks (id, project_id, title, status, priority, "order") VALUES (?, ?, ?, ?, ?, ?)'
    ).run(id, projectId, 'Link my issue', 'todo', 3, 0)
    const issueOf = () =>
      (
        db.prepare('SELECT issue_url FROM tasks WHERE id = ?').get(id) as {
          issue_url: string | null
        }
      ).issue_url
    let r = await runCli(['tasks', 'update', id, '--issue', 'https://github.com/acme/app/issues/4'])
    expect(r.exitCode).toBe(0)
    expect(issueOf()).toBe('https://github.com/acme/app/issues/4')
    r = await runCli(['tasks', 'update', id, '--no-issue'])
    expect(r.exitCode).toBe(0)
    expect(issueOf()).toBeNull()
  })
})

describe.skipIf(!HAS_SLAY_BIN)('CLI tasks findings', () => {
  test('list, link an issue, dismiss a link', async () => {
    const id = crypto.randomUUID()
    db.prepare(
      'INSERT INTO tasks (id, project_id, title, status, priority, "order") VALUES (?, ?, ?, ?, ?, ?)'
    ).run(id, projectId, 'Findings', 'todo', 3, 0)
    await recordFindings(slayDb, id, [
      {
        kind: 'url',
        source: 'hook',
        payload: { url: 'https://github.com/acme/app/issues/8', category: 'issue' }
      },
      {
        kind: 'url',
        source: 'hook',
        payload: { url: 'https://react.dev/learn', category: 'other' }
      }
    ])
    const rows = db.prepare('SELECT id, key FROM task_findings WHERE task_id = ?').all(id) as {
      id: string
      key: string
    }[]
    const idOf = (key: string) => rows.find((r) => r.key === key)!.id

    let r = await runCli(['tasks', 'findings', 'list', '--task', id])
    expect(r.exitCode).toBe(0)
    expect(r.stdout).toContain('issue https://github.com/acme/app/issues/8')
    expect(r.stdout).toContain('link https://react.dev/learn')

    r = await runCli([
      'tasks',
      'findings',
      'link',
      idOf('https://github.com/acme/app/issues/8').slice(0, 8),
      '--task',
      id
    ])
    expect(r.exitCode).toBe(0)
    expect(
      (db.prepare('SELECT issue_url FROM tasks WHERE id = ?').get(id) as { issue_url: string })
        .issue_url
    ).toBe('https://github.com/acme/app/issues/8')

    r = await runCli([
      'tasks',
      'findings',
      'dismiss',
      idOf('https://react.dev/learn'),
      '--task',
      id
    ])
    expect(r.exitCode).toBe(0)
    r = await runCli(['tasks', 'findings', 'list', '--task', id])
    expect(r.stdout).toContain('No findings.')
  })
})

describe.skipIf(!HAS_SLAY_BIN)('CLI tasks update --worktree-path', () => {
  function git(cmd: string, cwd: string): string {
    return execSync(cmd, {
      cwd,
      encoding: 'utf-8',
      env: {
        ...process.env,
        GIT_AUTHOR_NAME: 'Test',
        GIT_AUTHOR_EMAIL: 't@t.com',
        GIT_COMMITTER_NAME: 'Test',
        GIT_COMMITTER_EMAIL: 't@t.com'
      }
    }).trim()
  }

  test('happy: single-repo project — derives parent_branch, repo_name=null', async () => {
    const wtProjectDir = fs.mkdtempSync(path.join(os.tmpdir(), 'slay-wt-proj-'))
    git('git init -q -b main', wtProjectDir)
    fs.writeFileSync(path.join(wtProjectDir, 'README.md'), '#')
    git('git add -A', wtProjectDir)
    git('git -c commit.gpgsign=false commit -qm init', wtProjectDir)

    const wtProjectId = crypto.randomUUID()
    db.prepare('INSERT INTO projects (id, name, color, path) VALUES (?, ?, ?, ?)').run(
      wtProjectId,
      'WTPROJ',
      '#000',
      wtProjectDir
    )

    const wtPath = path.join(os.tmpdir(), `slay-wt-${crypto.randomUUID().slice(0, 8)}`)
    git(`git worktree add -b feature-x ${wtPath}`, wtProjectDir)

    const taskId = crypto.randomUUID()
    db.prepare(
      'INSERT INTO tasks (id, project_id, title, status, priority, "order") VALUES (?, ?, ?, ?, ?, ?)'
    ).run(taskId, wtProjectId, 'Link me', 'todo', 3, 0)

    const r = await runCli(['tasks', 'update', taskId, '--worktree-path', wtPath])
    expect(r.exitCode).toBe(0)

    const row = db
      .prepare('SELECT has_worktree, worktree_parent_branch, repo_name FROM tasks WHERE id = ?')
      .get(taskId) as {
      has_worktree: number
      worktree_parent_branch: string
      repo_name: string | null
    }
    expect(row.has_worktree).toBe(1)
    expect(folders.get(taskId).worktreePath).toBe(path.resolve(wtPath))
    expect(row.worktree_parent_branch).toBe('main')
    expect(row.repo_name).toBeNull()

    git(`git worktree remove --force ${wtPath}`, wtProjectDir)
    fs.rmSync(wtProjectDir, { recursive: true, force: true })
  })

  test('--no-worktree-path unlinks a worktree, even one whose folder was deleted', async () => {
    const wtProjectDir = fs.mkdtempSync(path.join(os.tmpdir(), 'slay-wt-unlink-'))
    git('git init -q -b main', wtProjectDir)
    fs.writeFileSync(path.join(wtProjectDir, 'README.md'), '#')
    git('git add -A', wtProjectDir)
    git('git -c commit.gpgsign=false commit -qm init', wtProjectDir)
    const wtProjectId = crypto.randomUUID()
    db.prepare('INSERT INTO projects (id, name, color, path) VALUES (?, ?, ?, ?)').run(
      wtProjectId,
      'WTUNLINK',
      '#000',
      wtProjectDir
    )
    const wtPath = path.join(os.tmpdir(), `slay-wt-${crypto.randomUUID().slice(0, 8)}`)
    git(`git worktree add -b feature-u ${wtPath}`, wtProjectDir)
    const taskId = crypto.randomUUID()
    db.prepare(
      'INSERT INTO tasks (id, project_id, title, status, priority, "order") VALUES (?, ?, ?, ?, ?, ?)'
    ).run(taskId, wtProjectId, 'Unlink me', 'todo', 3, 0)
    expect((await runCli(['tasks', 'update', taskId, '--worktree-path', wtPath])).exitCode).toBe(0)
    // The folder goes; the task still names it.
    git(`git worktree remove --force ${wtPath}`, wtProjectDir)

    // `view` names the folder (from the task's computer), so a gone one can be spotted.
    const viewed = await runCli(['tasks', 'view', taskId])
    expect(viewed.stdout).toContain(`Worktree: ${path.resolve(wtPath)}`)
    const json = await runCli(['tasks', 'view', taskId, '--json'])
    expect(JSON.parse(json.stdout)).toMatchObject({
      id: taskId,
      worktree_path: path.resolve(wtPath),
      base_dir: null
    })

    const r = await runCli(['tasks', 'update', taskId, '--no-worktree-path'])
    expect(r.exitCode).toBe(0)
    expect((await runCli(['tasks', 'view', taskId])).stdout).not.toContain('Worktree:')
    const row = db
      .prepare('SELECT has_worktree, worktree_parent_branch FROM tasks WHERE id = ?')
      .get(taskId) as { has_worktree: number; worktree_parent_branch: string | null }
    expect(row).toEqual({ has_worktree: 0, worktree_parent_branch: null })
    expect(folders.get(taskId).worktreePath ?? null).toBeNull()
    fs.rmSync(wtProjectDir, { recursive: true, force: true })
  })

  test('happy: multi-repo project — repo_name set to child repo dir', async () => {
    const wtProjectDir = fs.mkdtempSync(path.join(os.tmpdir(), 'slay-wt-multi-'))
    const childRepo = path.join(wtProjectDir, 'svc-a')
    fs.mkdirSync(childRepo, { recursive: true })
    git('git init -q -b main', childRepo)
    fs.writeFileSync(path.join(childRepo, 'README.md'), '#')
    git('git add -A', childRepo)
    git('git -c commit.gpgsign=false commit -qm init', childRepo)

    const wtProjectId = crypto.randomUUID()
    db.prepare('INSERT INTO projects (id, name, color, path) VALUES (?, ?, ?, ?)').run(
      wtProjectId,
      'WTMULTI',
      '#000',
      wtProjectDir
    )

    const wtPath = path.join(os.tmpdir(), `slay-wt-${crypto.randomUUID().slice(0, 8)}`)
    git(`git worktree add -b feature-y ${wtPath}`, childRepo)

    const taskId = crypto.randomUUID()
    db.prepare(
      'INSERT INTO tasks (id, project_id, title, status, priority, "order") VALUES (?, ?, ?, ?, ?, ?)'
    ).run(taskId, wtProjectId, 'Multi link', 'todo', 3, 0)

    const r = await runCli(['tasks', 'update', taskId, '--worktree-path', wtPath])
    expect(r.exitCode).toBe(0)

    const row = db
      .prepare('SELECT has_worktree, worktree_parent_branch, repo_name FROM tasks WHERE id = ?')
      .get(taskId) as {
      has_worktree: number
      worktree_parent_branch: string
      repo_name: string | null
    }
    expect(row.has_worktree).toBe(1)
    expect(folders.get(taskId).worktreePath).toBe(path.resolve(wtPath))
    expect(row.worktree_parent_branch).toBe('main')
    expect(row.repo_name).toBe('svc-a')

    git(`git worktree remove --force ${wtPath}`, childRepo)
    fs.rmSync(wtProjectDir, { recursive: true, force: true })
  })

  test('error: path not a git worktree', async () => {
    const bogus = fs.mkdtempSync(path.join(os.tmpdir(), 'slay-wt-bogus-'))
    const taskId = crypto.randomUUID()
    db.prepare(
      'INSERT INTO tasks (id, project_id, title, status, priority, "order") VALUES (?, ?, ?, ?, ?, ?)'
    ).run(taskId, projectId, 'Bogus link', 'todo', 3, 0)
    const r = await runCli(['tasks', 'update', taskId, '--worktree-path', bogus])
    expect(r.exitCode).toBe(1)
    expect(r.stderr.includes('Not a git worktree')).toBe(true)
    fs.rmSync(bogus, { recursive: true, force: true })
  })

  test('error: worktree not owned by any project repo', async () => {
    const wtProjectDir = fs.mkdtempSync(path.join(os.tmpdir(), 'slay-wt-orphan-'))
    git('git init -q -b main', wtProjectDir)
    fs.writeFileSync(path.join(wtProjectDir, 'README.md'), '#')
    git('git add -A', wtProjectDir)
    git('git -c commit.gpgsign=false commit -qm init', wtProjectDir)

    const wtProjectId = crypto.randomUUID()
    db.prepare('INSERT INTO projects (id, name, color, path) VALUES (?, ?, ?, ?)').run(
      wtProjectId,
      'WTORPH',
      '#000',
      wtProjectDir
    )

    // Worktree under a foreign repo
    const foreignRepo = fs.mkdtempSync(path.join(os.tmpdir(), 'slay-wt-foreign-'))
    git('git init -q -b main', foreignRepo)
    fs.writeFileSync(path.join(foreignRepo, 'README.md'), '#')
    git('git add -A', foreignRepo)
    git('git -c commit.gpgsign=false commit -qm init', foreignRepo)
    const wtPath = path.join(os.tmpdir(), `slay-wt-${crypto.randomUUID().slice(0, 8)}`)
    git(`git worktree add -b feature-z ${wtPath}`, foreignRepo)

    const taskId = crypto.randomUUID()
    db.prepare(
      'INSERT INTO tasks (id, project_id, title, status, priority, "order") VALUES (?, ?, ?, ?, ?, ?)'
    ).run(taskId, wtProjectId, 'Orphan link', 'todo', 3, 0)

    const r = await runCli(['tasks', 'update', taskId, '--worktree-path', wtPath])
    expect(r.exitCode).toBe(1)
    expect(r.stderr.includes('does not belong to any repo')).toBe(true)

    git(`git worktree remove --force ${wtPath}`, foreignRepo)
    fs.rmSync(wtProjectDir, { recursive: true, force: true })
    fs.rmSync(foreignRepo, { recursive: true, force: true })
  })
})

describe.skipIf(!HAS_SLAY_BIN)('CLI tasks worktree (create + link)', () => {
  function git(cmd: string, cwd: string): string {
    return execSync(cmd, {
      cwd,
      encoding: 'utf-8',
      env: {
        ...process.env,
        GIT_AUTHOR_NAME: 'Test',
        GIT_AUTHOR_EMAIL: 't@t.com',
        GIT_COMMITTER_NAME: 'Test',
        GIT_COMMITTER_EMAIL: 't@t.com'
      }
    }).trim()
  }

  /** A one-commit repo on `main` as a project, plus a task in it. */
  function seedRepoTask(title: string): { repo: string; taskId: string } {
    const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'slay-wtc-'))
    git('git init -q -b main', repo)
    fs.writeFileSync(path.join(repo, 'README.md'), '#')
    git('git add -A', repo)
    git('git -c commit.gpgsign=false commit -qm init', repo)
    const pid = crypto.randomUUID()
    db.prepare('INSERT INTO projects (id, name, color, path) VALUES (?, ?, ?, ?)').run(
      pid,
      'WTC-' + pid.slice(0, 6),
      '#000',
      repo
    )
    const taskId = crypto.randomUUID()
    db.prepare(
      'INSERT INTO tasks (id, project_id, title, status, priority, "order") VALUES (?, ?, ?, ?, ?, ?)'
    ).run(taskId, pid, title, 'todo', 3, 0)
    return { repo, taskId }
  }

  const cleanup = (repo: string) => {
    fs.rmSync(`${repo}-workspaces`, { recursive: true, force: true })
    fs.rmSync(repo, { recursive: true, force: true })
  }

  test('--existing: checks the branch out in the worktree folder and links it', async () => {
    const { repo, taskId } = seedRepoTask('Existing branch task')
    git('git branch test/bogus-pr', repo)

    const r = await runCli(['tasks', 'worktree', taskId.slice(0, 8), '--existing', 'test/bogus-pr'])
    expect(r.stderr).toBe('')
    expect(r.exitCode).toBe(0)

    const wt = path.join(`${repo}-workspaces`, 'test-bogus-pr')
    expect(git('git branch --show-current', wt)).toBe('test/bogus-pr')
    const row = db
      .prepare('SELECT has_worktree, worktree_parent_branch FROM tasks WHERE id = ?')
      .get(taskId) as { has_worktree: number; worktree_parent_branch: string }
    expect(row.has_worktree).toBe(1)
    expect(row.worktree_parent_branch).toBe('main')
    expect(folders.get(taskId).worktreePath).toBe(wt)
    cleanup(repo)
  })

  test('no flags: new branch named after the task', async () => {
    const { repo, taskId } = seedRepoTask('Fix The Panel')

    const r = await runCli(['tasks', 'worktree', taskId, '--json'])
    expect(r.exitCode).toBe(0)
    const out = JSON.parse(r.stdout) as { branch: string; worktreePath: string }
    expect(out.branch).toBe('fix-the-panel')
    expect(git('git branch --show-current', out.worktreePath)).toBe('fix-the-panel')
    cleanup(repo)
  })

  test('error: already linked → exits 1, nothing created', async () => {
    const { repo, taskId } = seedRepoTask('Twice')
    expect((await runCli(['tasks', 'worktree', taskId])).exitCode).toBe(0)

    const r = await runCli(['tasks', 'worktree', taskId, '--branch', 'other'])
    expect(r.exitCode).toBe(1)
    expect(r.stderr).toContain('already has a worktree')
    expect(fs.existsSync(path.join(`${repo}-workspaces`, 'other'))).toBe(false)
    cleanup(repo)
  })

  test('error: unknown existing branch → git message, not linked', async () => {
    const { repo, taskId } = seedRepoTask('Missing branch')

    const r = await runCli(['tasks', 'worktree', taskId, '--existing', 'nope'])
    expect(r.exitCode).toBe(1)
    expect(r.stderr).toContain('git worktree add failed')
    const row = db.prepare('SELECT has_worktree FROM tasks WHERE id = ?').get(taskId) as {
      has_worktree: number
    }
    expect(row.has_worktree).toBe(0)
    cleanup(repo)
  })
})

describe.skipIf(!HAS_SLAY_BIN)('CLI tasks archive → REST', () => {
  test('happy: POST /api/tasks/:id/archive; DB archived_at set; taskEvents fires', async () => {
    const id = crypto.randomUUID()
    db.prepare(
      'INSERT INTO tasks (id, project_id, title, status, priority, "order") VALUES (?, ?, ?, ?, ?, ?)'
    ).run(id, projectId, 'ToArchive', 'todo', 3, 0)
    __resetIpcEmitCalls()
    const spy = spyTaskEvents(taskEvents, 'task:archived')
    const r = await runCli(['tasks', 'archive', id])
    spy.stop()
    expect(r.exitCode).toBe(0)
    const row = db.prepare('SELECT archived_at FROM tasks WHERE id = ?').get(id) as {
      archived_at: string | null
    }
    expect(row.archived_at !== null).toBe(true)
    expect(spy.calls.length).toBe(1)
  })
})

/**
 * Id-PREFIX addressing over REST only. These run with `SLAYZONE_ROOT` pointed at a
 * directory that has NO database file, which is the whole point: the CLI used to
 * open the hub's SQLite file to expand a prefix, so a hub on another machine
 * (where that file does not exist) died on `openDb()`'s "Database not found"
 * `process.exit(1)`. The hub still has the DB; this CLI does not.
 */
describe.skipIf(!HAS_SLAY_BIN)('CLI id-prefix addressing works without a local database', () => {
  const noDbRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'slay-no-db-'))
  const noDbEnv = { SLAYZONE_ROOT: noDbRoot }

  function seed(title: string, id = crypto.randomUUID()): string {
    db.prepare(
      'INSERT INTO tasks (id, project_id, title, status, priority, "order") VALUES (?, ?, ?, ?, ?, ?)'
    ).run(id, projectId, title, 'todo', 3, 0)
    return id
  }

  test('sanity: this root really has no database file', () => {
    expect(fs.existsSync(path.join(storageDirFor(noDbRoot), getDbName(false)))).toBe(false)
  })

  test('tasks update <prefix> --title', async () => {
    const id = seed('PrefixUpdate')
    const r = await runCli(['tasks', 'update', id.slice(0, 8), '--title', 'Renamed'], noDbEnv)
    expect(r.exitCode).toBe(0)
    const row = db.prepare('SELECT title FROM tasks WHERE id = ?').get(id) as { title: string }
    expect(row.title).toBe('Renamed')
  })

  test('tasks update <prefix> --status accepts a label alias', async () => {
    const id = seed('PrefixStatus')
    const r = await runCli(['tasks', 'update', id.slice(0, 8), '--status', 'In Progress'], noDbEnv)
    expect(r.exitCode).toBe(0)
    const row = db.prepare('SELECT status FROM tasks WHERE id = ?').get(id) as { status: string }
    expect(row.status).toBe('in_progress')
  })

  test('tasks update <prefix> --estimate sets it on the project scale; --no-estimate clears', async () => {
    db.prepare("UPDATE projects SET estimate_scale = 'tshirt' WHERE id = ?").run(projectId)
    try {
      const id = seed('PrefixEstimate')
      const est = () =>
        (
          db.prepare('SELECT task_size_estimate FROM tasks WHERE id = ?').get(id) as {
            task_size_estimate: number | null
          }
        ).task_size_estimate
      let r = await runCli(['tasks', 'update', id.slice(0, 8), '--estimate', 'L'], noDbEnv)
      expect(r.exitCode).toBe(0)
      expect(est()).toBe(5)
      r = await runCli(['tasks', 'update', id.slice(0, 8), '--estimate', '4'], noDbEnv)
      expect(r.exitCode).toBe(1)
      expect(r.stderr).toContain('Estimate must be one of XS, S, M, L, XL.')
      expect(est()).toBe(5)
      r = await runCli(['tasks', 'update', id.slice(0, 8), '--no-estimate'], noDbEnv)
      expect(r.exitCode).toBe(0)
      expect(est()).toBeNull()
    } finally {
      db.prepare('UPDATE projects SET estimate_scale = NULL WHERE id = ?').run(projectId)
    }
  })

  test('tasks update --agent-estimate sizes the task as its agent; a person’s estimate stays', async () => {
    db.prepare("UPDATE projects SET estimate_scale = 'tshirt' WHERE id = ?").run(projectId)
    try {
      const id = seed('AgentEstimate')
      const row = () =>
        db
          .prepare('SELECT task_size_estimate, task_size_estimate_source FROM tasks WHERE id = ?')
          .get(id) as {
          task_size_estimate: number | null
          task_size_estimate_source: string | null
        }
      let r = await runCli(['tasks', 'update', id.slice(0, 8), '--agent-estimate', 'L'], noDbEnv)
      expect(r.exitCode).toBe(0)
      expect(row()).toEqual({ task_size_estimate: 5, task_size_estimate_source: 'agent' })
      r = await runCli(['tasks', 'update', id.slice(0, 8), '--estimate', 'S'], noDbEnv)
      expect(row()).toEqual({ task_size_estimate: 2, task_size_estimate_source: 'user' })
      r = await runCli(['tasks', 'update', id.slice(0, 8), '--agent-estimate', 'XL'], noDbEnv)
      expect(r.exitCode).toBe(0)
      expect(r.stdout).toContain('Kept the task size estimate a person set')
      expect(row()).toEqual({ task_size_estimate: 2, task_size_estimate_source: 'user' })
      r = await runCli(
        ['tasks', 'update', id.slice(0, 8), '--estimate', 'M', '--agent-estimate', 'L'],
        noDbEnv
      )
      expect(r.exitCode).toBe(1)
      expect(r.stderr).toContain(
        'Cannot use both --task-size-estimate and --agent-task-size-estimate.'
      )
    } finally {
      db.prepare('UPDATE projects SET estimate_scale = NULL WHERE id = ?').run(projectId)
    }
  })

  test('tasks update --next-run sets the minutes (60, 90m, 1.5h); --no-next-run clears', async () => {
    const id = seed('NextRun')
    const minutes = () =>
      (
        db.prepare('SELECT next_turn_time_estimate_minutes FROM tasks WHERE id = ?').get(id) as {
          next_turn_time_estimate_minutes: number | null
        }
      ).next_turn_time_estimate_minutes
    for (const [arg, want] of [
      ['60', 60],
      ['90m', 90],
      ['1.5h', 90],
      ['2h', 120]
    ] as const) {
      const r = await runCli(['tasks', 'update', id.slice(0, 8), '--next-run', arg], noDbEnv)
      expect(r.exitCode).toBe(0)
      expect(minutes()).toBe(want)
    }
    let r = await runCli(['tasks', 'update', id.slice(0, 8), '--next-run', 'soon'], noDbEnv)
    expect(r.exitCode).toBe(1)
    expect(r.stderr).toContain(
      '--next-turn-time-estimate takes minutes or hours: 45, 90m, 1.5h (up to 24h).'
    )
    expect(minutes()).toBe(120)
    r = await runCli(['tasks', 'update', id.slice(0, 8), '--no-next-run'], noDbEnv)
    expect(r.exitCode).toBe(0)
    expect(minutes()).toBeNull()
  })

  test('tasks update: the new flag names for task size, progress and turn time estimates', async () => {
    db.prepare("UPDATE projects SET estimate_scale = 'tshirt' WHERE id = ?").run(projectId)
    try {
      const id = seed('NewNames')
      const row = () =>
        db
          .prepare(
            'SELECT task_size_estimate, task_size_estimate_source, task_progress, current_turn_time_estimate_at, next_turn_time_estimate_minutes FROM tasks WHERE id = ?'
          )
          .get(id) as Record<string, number | string | null>
      const before = Date.now()
      let r = await runCli(
        [
          'tasks',
          'update',
          id.slice(0, 8),
          '--agent-task-size-estimate',
          'M',
          '--task-progress',
          '40',
          '--current-turn-time-estimate',
          '20m',
          '--next-turn-time-estimate',
          '1h'
        ],
        noDbEnv
      )
      expect(r.exitCode).toBe(0)
      expect(row()).toMatchObject({
        task_size_estimate: 3,
        task_size_estimate_source: 'agent',
        task_progress: 40,
        next_turn_time_estimate_minutes: 60
      })
      expect(row().current_turn_time_estimate_at as number).toBeGreaterThanOrEqual(
        before + 20 * 60_000
      )
      r = await runCli(
        [
          'tasks',
          'update',
          id.slice(0, 8),
          '--task-size-estimate',
          'L',
          '--no-current-turn-time-estimate',
          '--no-next-turn-time-estimate'
        ],
        noDbEnv
      )
      expect(r.exitCode).toBe(0)
      expect(row()).toMatchObject({
        task_size_estimate: 5,
        task_size_estimate_source: 'user',
        current_turn_time_estimate_at: null,
        next_turn_time_estimate_minutes: null
      })
      r = await runCli(['tasks', 'update', id.slice(0, 8), '--task-progress', '101'], noDbEnv)
      expect(r.exitCode).toBe(1)
      expect(r.stderr).toContain('--task-progress must be an integer 0-100.')
      r = await runCli(['tasks', 'view', id.slice(0, 8)], noDbEnv)
      expect(r.stdout).toContain('Task size estimate')
      expect(r.stdout).toContain('Task progress: 40%')
    } finally {
      db.prepare('UPDATE projects SET estimate_scale = NULL WHERE id = ?').run(projectId)
    }
  })

  test('tasks update: unknown status exits 1 with the CLI wording', async () => {
    const id = seed('PrefixBadStatus')
    const r = await runCli(['tasks', 'update', id.slice(0, 8), '--status', 'nonsense'], noDbEnv)
    expect(r.exitCode).toBe(1)
    expect(r.stderr.includes(`Unknown status "nonsense" for this task's project.`)).toBe(true)
  })

  test('tasks update <prefix> --parent <prefix> reparents', async () => {
    const parent = seed('PrefixParent')
    const child = seed('PrefixChild')
    const r = await runCli(
      ['tasks', 'update', child.slice(0, 8), '--parent', parent.slice(0, 8)],
      noDbEnv
    )
    expect(r.exitCode).toBe(0)
    const row = db.prepare('SELECT parent_id FROM tasks WHERE id = ?').get(child) as {
      parent_id: string
    }
    expect(row.parent_id).toBe(parent)
  })

  test('tasks update: unknown parent exits 1 naming the PARENT', async () => {
    const id = seed('PrefixBadParent')
    const r = await runCli(
      ['tasks', 'update', id.slice(0, 8), '--parent', 'no-such-parent'],
      noDbEnv
    )
    expect(r.exitCode).toBe(1)
    expect(r.stderr.includes('Parent task not found: no-such-parent')).toBe(true)
  })

  test('tasks update <prefix> --append-description appends to the stored text', async () => {
    const id = seed('PrefixAppend')
    db.prepare('UPDATE tasks SET description = ? WHERE id = ?').run('line one', id)
    const r = await runCli(
      ['tasks', 'update', id.slice(0, 8), '--append-description', 'line two'],
      noDbEnv
    )
    expect(r.exitCode).toBe(0)
    const row = db.prepare('SELECT description FROM tasks WHERE id = ?').get(id) as {
      description: string
    }
    expect(row.description).toBe('line one\nline two')
  })

  test('tasks archive <prefix>', async () => {
    const id = seed('PrefixArchive')
    const r = await runCli(['tasks', 'archive', id.slice(0, 8)], noDbEnv)
    expect(r.exitCode).toBe(0)
    expect(r.stdout.includes(`Archived: ${id.slice(0, 8)}  PrefixArchive`)).toBe(true)
    const row = db.prepare('SELECT archived_at FROM tasks WHERE id = ?').get(id) as {
      archived_at: string | null
    }
    expect(row.archived_at !== null).toBe(true)
  })

  test('tasks delete <prefix> still echoes id + title', async () => {
    const id = seed('PrefixDelete')
    const r = await runCli(['tasks', 'delete', id.slice(0, 8)], noDbEnv)
    expect(r.exitCode).toBe(0)
    expect(r.stdout.includes(`Deleted: ${id.slice(0, 8)}  PrefixDelete`)).toBe(true)
    const row = db.prepare('SELECT deleted_at FROM tasks WHERE id = ?').get(id) as {
      deleted_at: string | null
    }
    expect(row).toBeUndefined()
  })

  test('tasks open <prefix> broadcasts the FULL id', async () => {
    resetOpenSpies()
    const id = seed('PrefixOpen')
    const r = await runCli(['tasks', 'open', id.slice(0, 8)], noDbEnv)
    expect(r.exitCode).toBe(0)
    expect(openTaskBroadcasts.length).toBe(1)
    expect(openTaskBroadcasts[0].taskId).toBe(id)
  })

  test('ambiguous prefix exits 1 and lists the candidates', async () => {
    const a = seed('Amb A', `77777777-aaaa-${crypto.randomUUID().slice(14)}`)
    const b = seed('Amb B', `77777777-cccc-${crypto.randomUUID().slice(14)}`)
    const r = await runCli(['tasks', 'archive', '77777777'], noDbEnv)
    expect(r.exitCode).toBe(1)
    expect(r.stderr.includes('Ambiguous id prefix "77777777"')).toBe(true)
    expect(r.stderr.includes(a.slice(0, 8))).toBe(true)
    expect(r.stderr.includes(b.slice(0, 8))).toBe(true)
  })

  test('unknown prefix exits 1 naming what was searched for', async () => {
    const r = await runCli(['tasks', 'archive', 'deadbeef'], noDbEnv)
    expect(r.exitCode).toBe(1)
    expect(r.stderr.includes('Task not found: deadbeef')).toBe(true)
  })

  test('cleanup', () => {
    fs.rmSync(noDbRoot, { recursive: true, force: true })
    expect(true).toBe(true)
  })
})

/**
 * `slay tasks create` against a hub, with NO local database.
 *
 * It was the last command that could not: `openDb()` ran unconditionally on the
 * first line, so a remote hub died on "Database not found" before a flag was even
 * read. Project ref, status alias, template ref and the external-id dedupe all
 * moved into POST /api/tasks; the external id is now written BY the insert rather
 * than by a follow-up UPDATE behind the hub's back.
 */
describe.skipIf(!HAS_SLAY_BIN)('CLI tasks create works without a local database', () => {
  const noDbRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'slay-no-db-create-'))
  const noDbEnv = { SLAYZONE_ROOT: noDbRoot }

  const tplId = crypto.randomUUID()
  // Seeded when this suite starts (not at collection), as the old inline runner did, so
  // the earlier suites never see this template.
  beforeAll(() => {
    db.prepare(
      `INSERT INTO task_templates (id, project_id, name, agent_id, default_status, default_priority)
       VALUES (?, ?, ?, ?, ?, ?)`
    ).run(tplId, projectId, 'Hotfix', 'codex', 'in_progress', 2)
  })

  test('sanity: this root really has no database file', () => {
    expect(fs.existsSync(path.join(storageDirFor(noDbRoot), getDbName(false)))).toBe(false)
  })

  test('creates a task and prints the Created line with the project name', async () => {
    const r = await runCli(['tasks', 'create', 'NoDbCreate', '--project', 'CLIREST'], noDbEnv)
    expect(r.exitCode).toBe(0)
    const row = db.prepare('SELECT id, status FROM tasks WHERE title = ?').get('NoDbCreate') as {
      id: string
      status: string
    }
    expect(row).toBeTruthy()
    expect(r.stdout.trim()).toBe(
      `Created: ${row.id.slice(0, 8)}  NoDbCreate  [${row.status}]  CLIREST`
    )
  })

  test('--project matches a case-insensitive name substring', async () => {
    const r = await runCli(['tasks', 'create', 'NoDbSubstring', '--project', 'clire'], noDbEnv)
    expect(r.exitCode).toBe(0)
    const row = db.prepare('SELECT project_id FROM tasks WHERE title = ?').get('NoDbSubstring') as {
      project_id: string
    }
    expect(row.project_id).toBe(projectId)
  })

  test('--description --priority --due all forwarded', async () => {
    const r = await runCli(
      [
        'tasks',
        'create',
        'NoDbFull',
        '--project',
        'CLIREST',
        '--description',
        'the body',
        '--priority',
        '1',
        '--due',
        '2030-01-01'
      ],
      noDbEnv
    )
    expect(r.exitCode).toBe(0)
    const row = db
      .prepare('SELECT description, priority, due_date FROM tasks WHERE title = ?')
      .get('NoDbFull') as { description: string; priority: number; due_date: string }
    expect(row.description).toBe('the body')
    expect(row.priority).toBe(1)
    expect(row.due_date).toBe('2030-01-01')
  })

  test('--estimate is set on the project scale; off exits 1', async () => {
    let r = await runCli(
      ['tasks', 'create', 'NoDbEstOff', '--project', 'CLIREST', '--estimate', '3'],
      noDbEnv
    )
    expect(r.exitCode).toBe(1)
    expect(r.stderr).toContain('Estimates are off for this project')
    db.prepare("UPDATE projects SET estimate_scale = 'fibonacci' WHERE id = ?").run(projectId)
    try {
      r = await runCli(
        ['tasks', 'create', 'NoDbEst', '--project', 'CLIREST', '--estimate', '5'],
        noDbEnv
      )
      expect(r.exitCode).toBe(0)
      const row = db
        .prepare('SELECT task_size_estimate FROM tasks WHERE title = ?')
        .get('NoDbEst') as {
        task_size_estimate: number
      }
      expect(row.task_size_estimate).toBe(5)
    } finally {
      db.prepare('UPDATE projects SET estimate_scale = NULL WHERE id = ?').run(projectId)
    }
  })

  test('--status accepts a label alias (resolved by the hub)', async () => {
    const r = await runCli(
      ['tasks', 'create', 'NoDbStatus', '--project', 'CLIREST', '--status', 'In Progress'],
      noDbEnv
    )
    expect(r.exitCode).toBe(0)
    const row = db.prepare('SELECT status FROM tasks WHERE title = ?').get('NoDbStatus') as {
      status: string
    }
    expect(row.status).toBe('in_progress')
    expect(r.stdout.includes('[in_progress]')).toBe(true)
  })

  test('--status unknown exits 1 with the exact CLI wording', async () => {
    const r = await runCli(
      ['tasks', 'create', 'NoDbBadStatus', '--project', 'CLIREST', '--status', 'nonsense'],
      noDbEnv
    )
    expect(r.exitCode).toBe(1)
    expect(r.stderr.includes('Unknown status "nonsense" for project "CLIREST".')).toBe(true)
    const row = db.prepare('SELECT id FROM tasks WHERE title = ?').get('NoDbBadStatus')
    expect(row).toBe(undefined)
  })

  test('--priority out of range exits 1 with the exact CLI wording', async () => {
    const r = await runCli(
      ['tasks', 'create', 'NoDbBadPrio', '--project', 'CLIREST', '--priority', '9'],
      noDbEnv
    )
    expect(r.exitCode).toBe(1)
    expect(r.stderr.includes('Priority must be 1-5.')).toBe(true)
  })

  test('--template by NAME applies the template defaults', async () => {
    const r = await runCli(
      ['tasks', 'create', 'NoDbTpl', '--project', 'CLIREST', '--template', 'Hotfix'],
      noDbEnv
    )
    expect(r.exitCode).toBe(0)
    const row = db
      .prepare('SELECT status, priority, agent_id FROM tasks WHERE title = ?')
      .get('NoDbTpl') as { status: string; priority: number; agent_id: string }
    expect(row.status).toBe('in_progress')
    expect(row.priority).toBe(2)
    expect(row.agent_id).toBe('codex')
  })

  test('--template by id PREFIX applies the same template', async () => {
    const r = await runCli(
      ['tasks', 'create', 'NoDbTplPrefix', '--project', 'CLIREST', '--template', tplId.slice(0, 8)],
      noDbEnv
    )
    expect(r.exitCode).toBe(0)
    const row = db.prepare('SELECT priority FROM tasks WHERE title = ?').get('NoDbTplPrefix') as {
      priority: number
    }
    expect(row.priority).toBe(2)
  })

  test('--template unknown exits 1 with the exact CLI wording', async () => {
    const r = await runCli(
      ['tasks', 'create', 'NoDbNoTpl', '--project', 'CLIREST', '--template', 'no-such-template'],
      noDbEnv
    )
    expect(r.exitCode).toBe(1)
    expect(r.stderr.includes('Template not found: "no-such-template"')).toBe(true)
  })

  test('--external-id lands on the created row (no post-create UPDATE)', async () => {
    const r = await runCli(
      [
        'tasks',
        'create',
        'NoDbExt',
        '--project',
        'CLIREST',
        '--external-id',
        'GH-42',
        '--external-provider',
        'github'
      ],
      noDbEnv
    )
    expect(r.exitCode).toBe(0)
    expect(r.stdout.startsWith('Created:')).toBe(true)
    const row = db
      .prepare('SELECT external_id, external_provider FROM tasks WHERE title = ?')
      .get('NoDbExt') as { external_id: string; external_provider: string }
    expect(row.external_id).toBe('GH-42')
    expect(row.external_provider).toBe('github')
  })

  test('re-running the same --external-id prints Exists and creates nothing', async () => {
    const existing = db
      .prepare('SELECT id, status FROM tasks WHERE external_id = ?')
      .get('GH-42') as { id: string; status: string }
    const r = await runCli(
      [
        'tasks',
        'create',
        'A DIFFERENT TITLE',
        '--project',
        'CLIREST',
        '--external-id',
        'GH-42',
        '--external-provider',
        'github'
      ],
      noDbEnv
    )
    expect(r.exitCode).toBe(0)
    expect(r.stdout.trim()).toBe(
      `Exists: ${existing.id.slice(0, 8)}  NoDbExt  [${existing.status}]  CLIREST`
    )
    const count = db
      .prepare(`SELECT COUNT(*) AS n FROM tasks WHERE external_id = 'GH-42'`)
      .get() as { n: number }
    expect(count.n).toBe(1)
    expect(db.prepare('SELECT id FROM tasks WHERE title = ?').get('A DIFFERENT TITLE')).toBe(
      undefined
    )
  })

  test('unknown --project exits 1 with the CLI wording', async () => {
    const r = await runCli(
      ['tasks', 'create', 'NoDbNoProj', '--project', 'totally-not-a-project'],
      noDbEnv
    )
    expect(r.exitCode).toBe(1)
    expect(r.stderr.includes('No project matching "totally-not-a-project"')).toBe(true)
  })

  test('no --project and no $SLAYZONE_PROJECT_ID exits 1 before any network call', async () => {
    const r = await runCli(['tasks', 'create', 'NoDbNoArg'], {
      ...noDbEnv,
      SLAYZONE_PROJECT_ID: undefined,
      SLAYZONE_HUB_ADDRESS: '127.0.0.1:1'
    })
    expect(r.exitCode).toBe(1)
    expect(r.stderr.includes('No --project provided and $SLAYZONE_PROJECT_ID is not set.')).toBe(
      true
    )
  })

  test('cleanup', () => {
    fs.rmSync(noDbRoot, { recursive: true, force: true })
    expect(true).toBe(true)
  })
})

describe.skipIf(!HAS_SLAY_BIN)('CLI tasks open → REST /api/open-task', () => {
  // Create a task once to reuse across these tests.
  const openTaskId = crypto.randomUUID()
  // Seeded when this suite starts (not at collection), as the old inline runner did, so
  // the earlier suites never see this task.
  beforeAll(() => {
    const now = new Date().toISOString()
    db.prepare(
      `INSERT INTO tasks (id, project_id, title, status, priority, agent_id, provider_config, "order", created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?, ?)`
    ).run(openTaskId, projectId, 'OpenMe', 'todo', 3, 'claude-code', '{}', now, now)
  })

  test('default (no flag): broadcasts (id, false) + asks the renderer to raise', async () => {
    resetOpenSpies()
    const r = await runCli(['tasks', 'open', openTaskId.slice(0, 8)])
    expect(r.exitCode).toBe(0)
    expect(r.stdout.startsWith('Opening:')).toBe(true)
    expect(openTaskBroadcasts.length).toBe(1)
    expect(openTaskBroadcasts[0].taskId).toBe(openTaskId)
    expect(openTaskBroadcasts[0].background).toBe(false)
    expect(openTaskEvents).toEqual([{ taskId: openTaskId, background: false, raise: true }])
  })

  test('--background: broadcasts (id, true) + no raise', async () => {
    resetOpenSpies()
    const r = await runCli(['tasks', 'open', openTaskId.slice(0, 8), '--background'])
    expect(r.exitCode).toBe(0)
    expect(r.stdout.startsWith('Opening (bg):')).toBe(true)
    expect(openTaskBroadcasts.length).toBe(1)
    expect(openTaskBroadcasts[0].taskId).toBe(openTaskId)
    expect(openTaskBroadcasts[0].background).toBe(true)
    expect(openTaskEvents).toEqual([{ taskId: openTaskId, background: true, raise: false }])
  })
})

describe.skipIf(!HAS_SLAY_BIN)('CLI app-down path', () => {
  test('apiPost exits with helpful stderr when REST unreachable', async () => {
    // Reserved port 1 — connection refused immediately. An explicit
    // SLAYZONE_HUB_ADDRESS names a hub, so the failure reads as a hub connect
    // error (not the local-app one).
    const r = await runCli(['tasks', 'create', 'Lost', '--project', 'CLIREST'], {
      SLAYZONE_HUB_ADDRESS: '127.0.0.1:1'
    })
    expect(r.exitCode).toBe(1)
    expect(r.stderr.includes('Could not connect to SlayZone hub')).toBe(true)
  })

  // With no SLAYZONE_HUB_ADDRESS and no hub-target file (the runner's HOME is a
  // throwaway) the CLI probes ONE fixed loopback port for its channel and requires a
  // hub-shaped /health body serving this shell's SLAYZONE_ROOT. `settings.server_port`
  // is no longer part of this contract — the CLI reads no database at all.
  test('exits when no hub is configured and nothing hub-shaped answers the channel port', async () => {
    // A squatter that is emphatically NOT a hub: the hub-shape check must reject it,
    // not dial it.
    const close = await serveOnFixedPort((_req, res) => {
      res.writeHead(404, { 'content-type': 'text/plain' })
      res.end('not a hub')
    })
    let r: CliResult
    try {
      r = await runCli(['tasks', 'create', 'Lost2', '--project', 'CLIREST'], {
        SLAYZONE_HUB_ADDRESS: undefined
      })
    } finally {
      await close()
    }
    expect(r.exitCode).toBe(1)
    expect(r.stderr, r.stderr).toContain('server port not found')
    expect(db.prepare('SELECT id FROM tasks WHERE title = ?').get('Lost2')).toBe(undefined)
  })

  test('refuses a hub on the channel port that serves another root', async () => {
    const close = await serveOnFixedPort((_req, res) => {
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ ok: true, name: 'other', root: '/tmp/slz-not-this-root', pid: 1 }))
    })
    let r: CliResult
    try {
      r = await runCli(['tasks', 'create', 'Lost3', '--project', 'CLIREST'], {
        SLAYZONE_HUB_ADDRESS: undefined
      })
    } finally {
      await close()
    }
    expect(r.exitCode).toBe(1)
    expect(r.stderr, r.stderr).toContain('Refusing to act on the SlayZone app')
    expect(db.prepare('SELECT id FROM tasks WHERE title = ?').get('Lost3')).toBe(undefined)
  })

  test('acts on the hub its channel port serves when that hub serves this root', async () => {
    // The stand-in: this suite's own REST app behind a hub-shaped /health for the
    // root runCli hands the CLI.
    const close = await serveOnFixedPort((req, res) => {
      if (req.url === '/health') {
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end(JSON.stringify({ ok: true, name: 'stand-in', root: tmpDir, pid: 1 }))
        return
      }
      app(req, res)
    })
    let r: CliResult
    try {
      r = await runCli(['tasks', 'create', 'ViaFallback', '--project', 'CLIREST'], {
        SLAYZONE_HUB_ADDRESS: undefined
      })
    } finally {
      await close()
    }
    expect(r.exitCode, r.stderr).toBe(0)
    expect(db.prepare('SELECT title FROM tasks WHERE title = ?').get('ViaFallback')).toEqual({
      title: 'ViaFallback'
    })
  })
})

describe.skipIf(!HAS_SLAY_BIN)('CLI usage → desktop REST', () => {
  test('shows windows and provider errors, with filterable JSON', async () => {
    const now = Date.now()
    const codex = {
      provider: 'codex',
      label: 'Codex',
      windows: [
        {
          key: '5h',
          label: '5h',
          utilization: 42.2,
          resetsAt: new Date(now + 79 * 60_000).toISOString()
        }
      ],
      error: null,
      fetchedAt: now
    }
    const claude = {
      provider: 'claude',
      label: 'Claude',
      windows: [],
      error: 'Not logged in',
      fetchedAt: now
    }
    const desktop = express()
    desktop.get('/health', (_req, res) => {
      res.json({ ok: true, name: 'app', root: tmpDir, pid: process.pid })
    })
    registerRestApi(desktop, {
      db: slayDb,
      notifyRenderer: () => {},
      fetchProviderUsage: async () => [codex, claude]
    })
    const close = await serveOnFixedPort(desktop)
    try {
      // The ambient task target is the test's other server. Usage belongs to the desktop.
      const table = await runCli(['usage'])
      expect(table.exitCode, table.stderr).toBe(0)
      expect(table.stdout).toMatch(/PROVIDER\s+WINDOW\s+USED\s+RESETS IN/)
      expect(table.stdout).toMatch(/Codex\s+5h\s+42%\s+1h \d+m/)
      expect(table.stderr).toContain('Claude: Not logged in')

      const all = await runCli(['usage', '--json'])
      expect(all.exitCode, all.stderr).toBe(0)
      expect(JSON.parse(all.stdout)).toEqual([codex, claude])
      expect(all.stderr).toBe('')

      const filtered = await runCli(['usage', '--provider', 'Codex', '--json'])
      expect(filtered.exitCode, filtered.stderr).toBe(0)
      expect(JSON.parse(filtered.stdout)).toEqual([codex])

      const explicit = await runCli([
        '--hub',
        String(SIDECAR_FIXED_PORT.dev),
        'usage',
        '--provider',
        'claude-code',
        '--json'
      ])
      expect(explicit.exitCode, explicit.stderr).toBe(0)
      expect(JSON.parse(explicit.stdout)).toEqual([claude])

      const unknown = await runCli(['usage', '--provider', 'missing', '--json'])
      expect(unknown.exitCode).toBe(1)
      expect(unknown.stdout).toBe('')
      expect(unknown.stderr).toContain('No usage provider matched "missing"')
    } finally {
      await close()
    }
  })

  test('explains why a standalone hub cannot serve usage', async () => {
    const standalone = express()
    standalone.get('/health', (_req, res) => {
      res.json({ ok: true, name: 'standalone', root: tmpDir, pid: process.pid })
    })
    registerRestApi(standalone, { db: slayDb, notifyRenderer: () => {} })
    const close = await serveOnFixedPort(standalone)
    try {
      const result = await runCli(['usage'])
      expect(result.exitCode).toBe(1)
      expect(result.stderr).toContain('Provider usage requires the SlayZone desktop app')
    } finally {
      await close()
    }
  })
})

afterAll(async () => {
  await rest.close()
  db.close()
  fs.rmSync(tmpDir, { recursive: true, force: true })
})
