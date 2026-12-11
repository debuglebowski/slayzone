/**
 * `slay report` and orchestration commands → REST, end to end through the built CLI:
 * report note/list, removed types pointing to their replacement, agent wait
 * --controlled, tasks update --controlled-by (loops refused), subtask-add controlled by
 * its agent.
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
import { recordAgentState } from '../../../domains/task/src/server/agent-states.js'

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
  test('note from an agent: stored with the agent as author; list prints it', async () => {
    const note = await runCli(['report', 'note', 'Root', 'cause', 'found'], agentEnv(worker))
    expect(note.exitCode, note.stderr).toBe(0)
    expect(rowsOf(worker, 'note')[0]).toMatchObject({
      text: 'Root cause found',
      author_type: 'agent',
      author_id: 'claude-code'
    })
    const list = await runCli(['report', 'list', '--task', worker.slice(0, 8)])
    expect(list.stdout).toMatch(/note\s+Root cause found\s+\[agent:claude-code\]/)
  })

  test('a note needs text', async () => {
    const r = await runCli(['report', 'note'], agentEnv(worker))
    expect(r.exitCode).not.toBe(0)
    expect(r.stderr).toMatch(/Usage: slay report note/)
  })

  test('each removed type exits 1 with one line naming its replacement; nothing stored', async () => {
    for (const [args, hint] of [
      [['report', 'done', 'Ready'], /slay tasks update --status review/],
      [['report', 'blocked', 'CI'], /slay tasks blockers --add/],
      [['report', 'ask', 'Pin?', '--option', 'Yes'], /ask in your own session/],
      [['report', 'answer', 'Yes', '--ask', 'abc'], /slay agent send/],
      [['report', 'forward', '--ask', 'abc'], /slay agent send/],
      [['report', 'todo', 'Step', '--id', 's', '--state', 'done'], /TodoWrite/],
      [['report', 'wait', '--controlled'], /slay agent wait --controlled/]
    ] as const) {
      const r = await runCli([...args], agentEnv(worker))
      expect(r.exitCode, args.join(' ')).toBe(1)
      expect(r.stderr.trim().split('\n')).toHaveLength(1)
      expect(r.stderr).toMatch(hint)
    }
    for (const type of ['done', 'blocked', 'ask', 'answer', 'todo'])
      expect(rowsOf(worker, type)).toEqual([])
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

  test("agent wait --controlled: blocks until a controlled task's turn ends, prints it and --since", async () => {
    await runCli(['tasks', 'update', worker, '--controlled-by', orchestrator])
    const waiting = runCli(
      ['agent', 'wait', '--controlled', '--timeout', '20000'],
      agentEnv(orchestrator)
    )
    await new Promise((r) => setTimeout(r, 1500))
    const now = Date.now()
    await recordAgentState(slayDb, `${worker}:${worker}`, 'running', new Date(now).toISOString())
    await recordAgentState(slayDb, `${worker}:${worker}`, 'idle', new Date(now + 1).toISOString())
    const r = await waiting
    expect(r.exitCode, r.stderr).toBe(0)
    expect(r.stdout).toContain(`Worker (${worker.slice(0, 8)}): turn ended`)
    const since = r.stdout.match(/--since (\S+)/)?.[1]
    expect(since).toBe(new Date(now + 1).toISOString())
    // From that cursor, nothing new: exit 2.
    const next = await runCli(
      ['agent', 'wait', '--controlled', '--since', since!, '--timeout', '1000'],
      agentEnv(orchestrator)
    )
    expect(next.exitCode).toBe(2)
    expect(next.stderr).toContain(`--since ${since}`)
  })

  test('agent wait --controlled in a task that controls none fails saying how to link one', async () => {
    const r = await runCli(['agent', 'wait', '--controlled', '--timeout', '1000'], agentEnv(worker))
    expect(r.exitCode).toBe(1)
    expect(r.stderr).toMatch(/controls no tasks/)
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
