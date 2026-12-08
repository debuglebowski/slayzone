/**
 * `slay report` and orchestration commands → REST, end to end through the built CLI:
 * report/list/answer (first answer wins), ask --wait, report wait --controlled,
 * tasks update --controlled-by (loops refused), subtask-add controlled by its agent.
 * Needs dist/slay.js (`pnpm --filter @slayzone/cli build`); skipped without it.
 * Run with: ELECTRON_RUN_AS_NODE=1 ./node_modules/.bin/electron node_modules/vitest/vitest.mjs run --config packages/shared/test-utils/vitest.harness.config.ts packages/apps/cli/test/report-rest.test.ts
 */
import * as fs from 'node:fs'
import * as path from 'node:path'
import * as os from 'node:os'
import { spawn } from 'node:child_process'
import express from 'express'
import Database from 'better-sqlite3'
import { describe, expect, test } from 'vitest'
import { createSlayzoneDbAdapter } from '../../../shared/test-utils/ipc-harness.js'
import { mountRestApp } from '../../../shared/test-utils/rest-harness.js'
import { DB_PRAGMAS } from '../../../shared/platform/src/index.js'
import { registerRestApi } from '../../../apps/api/src/http/rest-api/index.js'

const SLAY_BIN = path.resolve(import.meta.dirname, '../dist/slay.js')
const HAS_SLAY_BIN = fs.existsSync(SLAY_BIN)
if (!HAS_SLAY_BIN) console.error('SKIP: dist/slay.js not built.')

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'slay-cli-report-'))
const storageDir = path.join(tmpDir, 'storage')
fs.mkdirSync(storageDir, { recursive: true })
const db = new Database(path.join(storageDir, 'slayzone.dev.data.sqlite'))
for (const pragma of DB_PRAGMAS) db.pragma(pragma)
const mod = await import(
  path.resolve(import.meta.dirname, '../../../shared/db-migrations/src/migrations.ts')
)
mod.runMigrations(db)
const slayDb = createSlayzoneDbAdapter(db)

const projectId = crypto.randomUUID()
db.prepare('INSERT INTO projects (id, name, color, path) VALUES (?, ?, ?, ?)').run(
  projectId,
  'REPORTS',
  '#000',
  tmpDir
)
const task = (title: string): string => {
  const id = crypto.randomUUID()
  db.prepare(
    'INSERT INTO tasks (id, project_id, title, status, priority, "order") VALUES (?, ?, ?, ?, ?, ?)'
  ).run(id, projectId, title, 'todo', 3, 0)
  return id
}
const worker = task('Worker')
const orchestrator = task('Orchestrator')

const app = express()
app.use(express.json())
registerRestApi(app, { db: slayDb, notifyRenderer: () => {} })
const rest = await mountRestApp(app)

interface CliResult {
  exitCode: number | null
  stdout: string
  stderr: string
}
function runCli(args: string[], env: Record<string, string | undefined> = {}): Promise<CliResult> {
  return new Promise((resolve) => {
    const full: Record<string, string> = {
      ...(process.env as Record<string, string>),
      SLAYZONE_ROOT: tmpDir,
      SLAYZONE_DEV: '1',
      SLAYZONE_HUB_ADDRESS: `127.0.0.1:${rest.port}`
    }
    delete full.SLAYZONE_TASK_ID
    delete full.SLAYZONE_AGENT_ID
    for (const [k, v] of Object.entries(env)) {
      if (v === undefined) delete full[k]
      else full[k] = v
    }
    const p = spawn('node', [SLAY_BIN, ...args], { env: full, stdio: ['ignore', 'pipe', 'pipe'] })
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
const agentEnv = (taskId: string) => ({
  SLAYZONE_TASK_ID: taskId,
  SLAYZONE_AGENT_ID: 'claude-code'
})
const rowsOf = (taskId: string, type: string) =>
  db
    .prepare('SELECT * FROM task_reports WHERE task_id = ? AND type = ? ORDER BY created_at')
    .all(taskId, type) as {
    id: string
    text: string
    ref_id: string | null
    payload: string | null
    author_type: string
    author_id: string | null
  }[]
const controllerOf = (taskId: string) =>
  (
    db.prepare('SELECT controller_id FROM task_controls WHERE task_id = ?').get(taskId) as
      | { controller_id: string }
      | undefined
  )?.controller_id ?? null

describe.skipIf(!HAS_SLAY_BIN)('slay report', () => {
  let askId = ''

  test('note and ask from an agent: stored with the agent as author; ask prints its id', async () => {
    const note = await runCli(['report', 'note', 'Root', 'cause', 'found'], agentEnv(worker))
    expect(note.exitCode, note.stderr).toBe(0)
    expect(rowsOf(worker, 'note')[0]).toMatchObject({
      text: 'Root cause found',
      author_type: 'agent',
      author_id: 'claude-code'
    })
    const ask = await runCli(
      [
        'report',
        'ask',
        'Re-record or pin?',
        '--context',
        'Three snapshots fail.',
        '--option',
        'Re-record|Accept the new rendering',
        '--option',
        'Pin 26.1',
        '--artifact',
        'diff.png'
      ],
      agentEnv(worker)
    )
    expect(ask.exitCode, ask.stderr).toBe(0)
    askId = ask.stdout.trim()
    expect(askId).toBe(rowsOf(worker, 'ask')[0].id)
    expect(JSON.parse(rowsOf(worker, 'ask')[0].payload ?? '{}')).toEqual({
      context: 'Three snapshots fail.',
      options: [
        { title: 'Re-record', description: 'Accept the new rendering' },
        { title: 'Pin 26.1' }
      ],
      artifacts: ['diff.png']
    })
  })

  test('list --open shows the open ask; a human shell answers as the user; a second answer fails', async () => {
    const open = await runCli(['report', 'list', '--open', '--task', worker.slice(0, 8)])
    expect(open.stdout).toContain(`${askId}  Re-record or pin?`)
    const answer = await runCli([
      'report',
      'answer',
      'Re-record',
      '--ask',
      askId.slice(0, 8),
      '--task',
      worker
    ])
    expect(answer.exitCode, answer.stderr).toBe(0)
    // No agent runtime here: stored, not delivered.
    expect(answer.stdout).toMatch(/^Answered \(not delivered/)
    expect(rowsOf(worker, 'answer')[0]).toMatchObject({ ref_id: askId, author_type: 'user' })
    const again = await runCli(['report', 'answer', 'Pin', '--ask', askId, '--task', worker])
    expect(again.exitCode).not.toBe(0)
    expect(again.stderr).toMatch(/already answered/)
    expect((await runCli(['report', 'list', '--open', '--task', worker])).stdout).toContain(
      'No open asks.'
    )
  })

  test('bad input fails with the rule it broke', async () => {
    const r = await runCli(['report', 'note'], agentEnv(worker))
    expect(r.exitCode).not.toBe(0)
    expect(r.stderr).toMatch(/a note report needs text/)
  })

  test('ask --wait blocks until answered and prints the answer', async () => {
    const waiting = runCli(['report', 'ask', 'Ship now?', '--wait', '20'], agentEnv(worker))
    // Answer it once it exists.
    let id: string | undefined
    for (let i = 0; i < 50 && !id; i++) {
      await new Promise((r) => setTimeout(r, 200))
      id = rowsOf(worker, 'ask').find((a) => a.text === 'Ship now?')?.id
    }
    expect(id).toBeTruthy()
    await runCli(['report', 'answer', 'Yes, ship', '--ask', id!, '--task', worker])
    const r = await waiting
    expect(r.exitCode, r.stderr).toBe(0)
    expect(r.stdout.trim()).toBe('Yes, ship')
  })

  test('ask --wait times out with exit 2 and leaves the ask open', async () => {
    const r = await runCli(['report', 'ask', 'Anyone?', '--wait', '1'], agentEnv(worker))
    expect(r.exitCode).toBe(2)
    expect(r.stderr).toMatch(/stays open/)
  })
})

describe.skipIf(!HAS_SLAY_BIN)('orchestration commands', () => {
  test('tasks update --controlled-by links; a loop is refused; --no-controlled-by clears', async () => {
    const set = await runCli([
      'tasks',
      'update',
      worker,
      '--controlled-by',
      orchestrator.slice(0, 8)
    ])
    expect(set.exitCode, set.stderr).toBe(0)
    expect(set.stdout).toContain(`Controlled by ${orchestrator.slice(0, 8)}`)
    expect(controllerOf(worker)).toBe(orchestrator)
    const loop = await runCli(['tasks', 'update', orchestrator, '--controlled-by', worker])
    expect(loop.exitCode).not.toBe(0)
    expect(loop.stderr).toMatch(/loop/)
    const clear = await runCli(['tasks', 'update', worker, '--no-controlled-by'])
    expect(clear.stdout).toContain('Controlled by nobody')
    expect(controllerOf(worker)).toBeNull()
  })

  test('report wait --controlled: blocks until a controlled task reports, then prints it and --since', async () => {
    await runCli(['tasks', 'update', worker, '--controlled-by', orchestrator])
    const waiting = runCli(
      ['report', 'wait', '--controlled', '--timeout', '20'],
      agentEnv(orchestrator)
    )
    await new Promise((r) => setTimeout(r, 1500))
    await runCli(['report', 'note', 'Patch is in'], agentEnv(worker))
    const r = await waiting
    expect(r.exitCode, r.stderr).toBe(0)
    expect(r.stdout).toContain('Worker')
    expect(r.stdout).toContain('Patch is in')
    expect(r.stdout).toMatch(/--since \d{4}-\d\d-\d\dT/)
  })

  test('report wait --controlled times out with exit 2', async () => {
    const r = await runCli(
      ['report', 'wait', '--controlled', '--timeout', '1'],
      agentEnv(orchestrator)
    )
    expect(r.exitCode).toBe(2)
  })

  test('subtask-add by an agent in its own task makes it the orchestrator; a human shell or --no-control does not', async () => {
    const byAgent = await runCli(['tasks', 'subtask-add', 'Part one'], agentEnv(orchestrator))
    expect(byAgent.exitCode, byAgent.stderr).toBe(0)
    const id = (title: string) =>
      (db.prepare('SELECT id FROM tasks WHERE title = ?').get(title) as { id: string }).id
    expect(controllerOf(id('Part one'))).toBe(orchestrator)
    await runCli(['tasks', 'subtask-add', 'Part two', '--no-control'], agentEnv(orchestrator))
    expect(controllerOf(id('Part two'))).toBeNull()
    await runCli(['tasks', 'subtask-add', 'Part three', '--parent', orchestrator])
    expect(controllerOf(id('Part three'))).toBeNull()
  })
})
