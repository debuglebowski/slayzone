/**
 * CLI → REST: `slay tasks snooze` (until a time, until other tasks reach a state, or
 * both) and `slay tasks unsnooze`. Spawns the bundled CLI (dist/slay.js) against an
 * in-process REST stack, with a root that holds no database (as triage-rest.test.ts).
 *
 * Run with: ELECTRON_RUN_AS_NODE=1 ./node_modules/.bin/electron node_modules/vitest/vitest.mjs run --config packages/shared/test-utils/vitest.harness.config.ts packages/apps/cli/test/snooze-rest.test.ts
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
import { registerSnoozeTaskRoutes } from '../../../apps/api/src/http/rest-api/tasks/snooze.js'
import { ipcMain } from '../../../shared/test-utils/mock-electron.js'

const SLAY_BIN = path.resolve(import.meta.dirname, '../dist/slay.js')
const HAS_SLAY_BIN = fs.existsSync(SLAY_BIN)
if (!HAS_SLAY_BIN) {
  console.error(`SKIP: dist/slay.js not built. Run \`pnpm --filter @slayzone/cli build\` first.`)
}

const hubRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'slay-snooze-hub-'))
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
  'SNOOZECLI',
  '#000',
  null
)

const app = express()
app.use(express.json())
const deps = { db: slayDb, taskBus: ipcMain, notifyRenderer: () => undefined }
registerCreateTaskRoute(app, deps as never)
registerSnoozeTaskRoutes(app, deps as never)
const rest = await mountRestApp(app)
const noDbRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'slay-snooze-nodb-'))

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
  db
    .prepare('SELECT snoozed_until, snooze_wake_on, needs_attention FROM tasks WHERE id = ?')
    .get(id) as {
    snoozed_until: string | null
    snooze_wake_on: string | null
    needs_attention: number
  }

async function create(title: string): Promise<string> {
  const r = await runCli(['tasks', 'create', title, '--project', projectId, '--status', 'todo'])
  expect(r.exitCode, r.stderr).toBe(0)
  return (db.prepare('SELECT id FROM tasks WHERE title = ?').get(title) as { id: string }).id
}

describe.skipIf(!HAS_SLAY_BIN)('slay tasks snooze / unsnooze', () => {
  test('--wait (repeatable) and --any; --until is the limit', async () => {
    const a = await create('Alpha')
    const c = await create('Gamma')
    const b = await create('Waits')
    const r = await runCli([
      'tasks',
      'snooze',
      b.slice(0, 8),
      '--wait',
      `${a.slice(0, 8)}=Done`,
      '--wait',
      `${c.slice(0, 8)}=stopped`,
      '--any',
      '--until',
      '+3d'
    ])
    expect(r.exitCode, r.stderr).toBe(0)
    expect(r.stdout).toContain('Snoozed')
    expect(JSON.parse(row(b).snooze_wake_on!)).toEqual({
      match: 'any',
      watches: [
        { taskId: a, state: { kind: 'status', status: 'done' } },
        { taskId: c, state: { kind: 'agent', agent: 'stopped' } }
      ]
    })
    expect(Date.parse(row(b).snoozed_until ?? '') - Date.now()).toBeGreaterThan(2.9 * 86_400_000)
  })

  test('unsnooze wakes it', async () => {
    const a = await create('Beta')
    const b = await create('Waits too')
    await runCli(['tasks', 'snooze', b.slice(0, 8), '--wait', `${a.slice(0, 8)}=completed`])
    const r = await runCli(['tasks', 'unsnooze', b.slice(0, 8)])
    expect(r.exitCode, r.stderr).toBe(0)
    expect(row(b)).toMatchObject({ snooze_wake_on: null, needs_attention: 1 })
  })

  test('nothing to wait for, or an unknown state: exit 1, saying why', async () => {
    const a = await create('Delta')
    const none = await runCli(['tasks', 'snooze', a.slice(0, 8)])
    expect(none.exitCode).toBe(1)
    expect(none.stderr).toContain('--until, --wait')
    const b = await create('Epsilon')
    const bad = await runCli([
      'tasks',
      'snooze',
      b.slice(0, 8),
      '--wait',
      `${a.slice(0, 8)}=dancing`
    ])
    expect(bad.exitCode).toBe(1)
    expect(bad.stderr).toContain('Unknown state "dancing"')
  })
})
