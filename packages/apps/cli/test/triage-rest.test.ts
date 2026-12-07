/**
 * CLI → REST: `slay tasks triage` (list, accept, decline, duplicate, snooze) and
 * `slay tasks create --triage`. Spawns the bundled CLI (dist/slay.js) against an
 * in-process REST stack, with a root that holds no database (as done-init-rest.test.ts).
 *
 * Run with: ELECTRON_RUN_AS_NODE=1 ./node_modules/.bin/electron node_modules/vitest/vitest.mjs run --config packages/shared/test-utils/vitest.harness.config.ts packages/apps/cli/test/triage-rest.test.ts
 *
 * Pre-req: pnpm --filter @slayzone/cli build
 */
import * as fs from 'node:fs'
import * as path from 'node:path'
import * as os from 'node:os'
import { spawn } from 'node:child_process'
import express from 'express'
import Database from 'better-sqlite3'
import { describe, expect, test } from 'vitest'
import { createSlayzoneDbAdapter } from '../../../shared/test-utils/ipc-harness.js'
import { configureTaskRuntimeAdapters } from '../../../domains/task/src/server/ops/shared.js'
import { mountRestApp } from '../../../shared/test-utils/rest-harness.js'
import { DB_PRAGMAS } from '../../../shared/platform/src/index.js'
import { registerCreateTaskRoute } from '../../../apps/api/src/http/rest-api/tasks/create.js'
import { registerTriageTaskRoute } from '../../../apps/api/src/http/rest-api/tasks/triage.js'
import { registerListTasksRoute } from '../../../apps/api/src/http/rest-api/tasks/list.js'
import { ipcMain } from '../../../shared/test-utils/mock-electron.js'

const SLAY_BIN = path.resolve(import.meta.dirname, '../dist/slay.js')
const HAS_SLAY_BIN = fs.existsSync(SLAY_BIN)
if (!HAS_SLAY_BIN) {
  console.error(`SKIP: dist/slay.js not built. Run \`pnpm --filter @slayzone/cli build\` first.`)
}

const hubRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'slay-triage-hub-'))
const db = new Database(path.join(hubRoot, 'hub.sqlite'))
for (const pragma of DB_PRAGMAS) db.pragma(pragma)
const mod = await import(
  path.resolve(import.meta.dirname, '../../../shared/db-migrations/src/migrations.ts')
)
mod.runMigrations(db)
const slayDb = createSlayzoneDbAdapter(db)
configureTaskRuntimeAdapters({ getDataRoot: () => hubRoot })

const projectId = crypto.randomUUID()
db.prepare('INSERT INTO projects (id, name, color, path) VALUES (?, ?, ?, ?)').run(
  projectId,
  'TRIAGECLI',
  '#000',
  null
)

const app = express()
app.use(express.json())
const deps = { db: slayDb, taskBus: ipcMain, notifyRenderer: () => undefined }
registerCreateTaskRoute(app, deps as never)
registerTriageTaskRoute(app, deps as never)
registerListTasksRoute(app, deps as never)
const rest = await mountRestApp(app)
const noDbRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'slay-triage-nodb-'))

function runCli(
  args: string[]
): Promise<{ exitCode: number | null; stdout: string; stderr: string }> {
  return new Promise((resolve) => {
    const env: Record<string, string> = {
      ...(process.env as Record<string, string>),
      SLAYZONE_ROOT: noDbRoot,
      SLAYZONE_DEV: '1',
      SLAYZONE_HUB_ADDRESS: `127.0.0.1:${rest.port}`
    }
    delete env.SLAYZONE_TASK_ID
    delete env.SLAYZONE_PROJECT_ID
    const p = spawn('node', [SLAY_BIN, ...args], { env, stdio: ['ignore', 'pipe', 'pipe'] })
    let stdout = ''
    let stderr = ''
    p.stdout.on('data', (d) => (stdout += d.toString()))
    p.stderr.on('data', (d) => (stderr += d.toString()))
    p.on('close', (code) => resolve({ exitCode: code, stdout, stderr }))
  })
}

const row = (id: string) =>
  db.prepare('SELECT status, snoozed_until FROM tasks WHERE id = ?').get(id) as {
    status: string
    snoozed_until: string | null
  }

async function createInTriage(title: string): Promise<string> {
  const r = await runCli(['tasks', 'create', title, '--project', projectId, '--triage'])
  expect(r.exitCode, r.stderr).toBe(0)
  const id = db.prepare('SELECT id FROM tasks WHERE title = ?').get(title) as { id: string }
  return id.id
}

describe.skipIf(!HAS_SLAY_BIN)('slay tasks triage', () => {
  test('create --triage lands in triage; triage list shows it', async () => {
    const id = await createInTriage('Needs a look')
    expect(row(id).status).toBe('inbox')
    const r = await runCli(['tasks', 'triage', 'list'])
    expect(r.exitCode, r.stderr).toBe(0)
    expect(r.stdout).toContain('Needs a look')
    expect(r.stdout).toContain(id.slice(0, 8))
  })

  test('accept', async () => {
    const id = await createInTriage('Accept me')
    const r = await runCli(['tasks', 'triage', 'accept', id.slice(0, 8)])
    expect(r.exitCode, r.stderr).toBe(0)
    expect(r.stdout).toContain('Accepted')
    expect(row(id).status).toBe('backlog')
  })

  test('decline --reason', async () => {
    const id = await createInTriage('Decline me')
    const r = await runCli(['tasks', 'triage', 'decline', id.slice(0, 8), '--reason', 'No'])
    expect(r.exitCode, r.stderr).toBe(0)
    expect(row(id).status).toBe('canceled')
  })

  test('duplicate --of', async () => {
    const original = await createInTriage('Original one')
    const id = await createInTriage('Copy of it')
    const r = await runCli([
      'tasks',
      'triage',
      'duplicate',
      id.slice(0, 8),
      '--of',
      original.slice(0, 8)
    ])
    expect(r.exitCode, r.stderr).toBe(0)
    expect(row(id).status).toBe('canceled')
  })

  test('snooze --until (a date, or +N days)', async () => {
    const a = await createInTriage('Snooze date')
    const r1 = await runCli(['tasks', 'triage', 'snooze', a.slice(0, 8), '--until', '2099-01-02'])
    expect(r1.exitCode, r1.stderr).toBe(0)
    expect(row(a).snoozed_until?.startsWith('2099-01-02')).toBe(true)
    const b = await createInTriage('Snooze days')
    const r2 = await runCli(['tasks', 'triage', 'snooze', b.slice(0, 8), '--until', '+3d'])
    expect(r2.exitCode, r2.stderr).toBe(0)
    const until = Date.parse(row(b).snoozed_until ?? '')
    expect(until - Date.now()).toBeGreaterThan(2.9 * 86_400_000)
  })

  test('a task not in triage: the hub says why, exit 1', async () => {
    const id = await createInTriage('Twice')
    await runCli(['tasks', 'triage', 'accept', id.slice(0, 8)])
    const r = await runCli(['tasks', 'triage', 'accept', id.slice(0, 8)])
    expect(r.exitCode).toBe(1)
    expect(r.stderr).toContain('not in triage')
  })
})
