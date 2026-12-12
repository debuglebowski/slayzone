/**
 * CLI → REST: `slay tasks snooze` (until a time) and `slay tasks unsnooze`. Spawns the bundled CLI (dist/slay.js) against an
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
  db.prepare('SELECT snoozed_until, needs_attention FROM tasks WHERE id = ?').get(id) as {
    snoozed_until: string | null
    needs_attention: number
  }

async function create(title: string): Promise<string> {
  const r = await runCli(['tasks', 'create', title, '--project', projectId, '--status', 'todo'])
  expect(r.exitCode, r.stderr).toBe(0)
  return (db.prepare('SELECT id FROM tasks WHERE title = ?').get(title) as { id: string }).id
}

describe.skipIf(!HAS_SLAY_BIN)('slay tasks snooze / unsnooze', () => {
  test('--until: snoozed until then', async () => {
    const b = await create('Snoozes')
    const r = await runCli(['tasks', 'snooze', b.slice(0, 8), '--until', '+3d'])
    expect(r.exitCode, r.stderr).toBe(0)
    expect(r.stdout).toContain('Snoozed')
    expect(Date.parse(row(b).snoozed_until ?? '') - Date.now()).toBeGreaterThan(2.9 * 86_400_000)
  })

  test('--until typed like the Snooze dialog: "tomorrow morning" is tomorrow 08:00', async () => {
    const b = await create('Snoozes typed')
    const r = await runCli(['tasks', 'snooze', b.slice(0, 8), '--until', 'tomorrow morning'])
    expect(r.exitCode, r.stderr).toBe(0)
    const now = new Date()
    const tomorrow8 = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 8)
    expect(row(b).snoozed_until).toBe(tomorrow8.toISOString())
  })

  test('--until refused: a past time, text with no time (exit 1, nothing snoozed)', async () => {
    const b = await create('Not snoozed')
    const past = await runCli(['tasks', 'snooze', b.slice(0, 8), '--until', '2020-01-01'])
    expect(past.exitCode).toBe(1)
    expect(past.stderr).toContain('has passed')
    const none = await runCli(['tasks', 'snooze', b.slice(0, 8), '--until', 'banana'])
    expect(none.exitCode).toBe(1)
    expect(none.stderr).toContain('No time in --until "banana"')
    expect(none.stderr).toContain('fri 9')
    expect(row(b).snoozed_until).toBeNull()
  })

  test('unsnooze wakes it', async () => {
    const b = await create('Snoozes too')
    await runCli(['tasks', 'snooze', b.slice(0, 8), '--until', '+1d'])
    const r = await runCli(['tasks', 'unsnooze', b.slice(0, 8)])
    expect(r.exitCode, r.stderr).toBe(0)
    expect(row(b)).toMatchObject({ snoozed_until: null, needs_attention: 1 })
  })

  test('no time: exit 1, pointing to blockers for waiting on tasks', async () => {
    const a = await create('Delta')
    const none = await runCli(['tasks', 'snooze', a.slice(0, 8)])
    expect(none.exitCode).toBe(1)
    expect(none.stderr).toContain('--until')
    expect(none.stderr).toContain('slay tasks blockers')
  })
})
