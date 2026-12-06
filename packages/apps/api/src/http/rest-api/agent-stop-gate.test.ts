/**
 * The report-before-you-stop gate on the local path: POST /api/agent-hook answers a
 * Stop of an agent that has not reported since its turn began with a block decision
 * (as hook output, {@link AGENT_HOOK_OUTPUT_CONTENT_TYPE}), and the real notify.sh
 * hands exactly that to the agent on stdout.
 *
 * Run with: ELECTRON_RUN_AS_NODE=1 ./node_modules/.bin/electron node_modules/vitest/vitest.mjs run \
 *   --config packages/shared/test-utils/vitest.harness.config.ts packages/apps/api/src/http/rest-api/agent-stop-gate.test.ts
 */
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import express from 'express'
import { afterAll, beforeEach, describe, expect, test } from 'vitest'
import { addReport } from '@slayzone/task/server'
import {
  AGENT_HOOK_OUTPUT_CONTENT_TYPE,
  AGENT_REPORT_ENFORCEMENT_SETTING,
  REPORT_NUDGE_INTERVAL_MS,
  reportNudgeOutput,
  resolveAgentHook,
  STOP_REPORT_REASON
} from '@slayzone/terminal-contracts'
import { createTestHarness } from '../../../../../shared/test-utils/ipc-harness.js'
import { mountRestApp } from '../../../../../shared/test-utils/rest-harness.js'
import { registerAgentHookRoute, resetAgentHookStateForTest } from './agent-hook.js'
import { decideAgentNudge, decideAgentStop } from './agent-stop-gate.js'

const h = await createTestHarness()
const projectId = crypto.randomUUID()
const otherProjectId = crypto.randomUUID()
for (const [id, path] of [
  [projectId, '/tmp/stop-gate'],
  [otherProjectId, '/tmp/stop-gate-2']
])
  h.db
    .prepare('INSERT INTO projects (id, name, color, path) VALUES (?, ?, ?, ?)')
    .run(id, 'Proj', '#abc', path)

function seedTask(project = projectId): string {
  const id = crypto.randomUUID()
  h.db
    .prepare(
      'INSERT INTO tasks (id, project_id, title, status, priority, agent_id, provider_config) VALUES (?, ?, ?, ?, 3, ?, ?)'
    )
    .run(id, project, `gate-${id.slice(0, 6)}`, 'todo', 'claude-code', '{}')
  return id
}

/** The hub's `agent_report_enforcement` ('1' on, '0' off, null unset → the default, off). */
function setHubEnforcement(value: string | null): void {
  h.db.prepare('DELETE FROM settings WHERE key = ?').run(AGENT_REPORT_ENFORCEMENT_SETTING)
  if (value !== null)
    h.db
      .prepare('INSERT INTO settings (key, value) VALUES (?, ?)')
      .run(AGENT_REPORT_ENFORCEMENT_SETTING, value)
}

function setProjectEnforcement(project: string, value: string | null): void {
  h.db
    .prepare('DELETE FROM project_settings WHERE project_id = ? AND key = ?')
    .run(project, AGENT_REPORT_ENFORCEMENT_SETTING)
  if (value !== null)
    h.db
      .prepare('INSERT INTO project_settings (project_id, key, value) VALUES (?, ?, ?)')
      .run(project, AGENT_REPORT_ENFORCEMENT_SETTING, value)
}

// Every test below that expects a block or a nudge turns enforcement on itself.
beforeEach(() => setHubEnforcement('1'))

const app = express()
registerAgentHookRoute(app, { db: h.slayDb, notifyRenderer: () => {} })
const rest = await mountRestApp(app)

afterAll(async () => {
  await rest.close()
  h.cleanup()
})

/** The benign notify.sh envelope (`{ctx, raw, arg, agentId}`). */
function envelope(
  taskId: string | undefined,
  hookEvent: string,
  raw: Record<string, unknown> = {},
  agentId = 'claude-code'
) {
  return {
    ctx: taskId ? { v: 1, taskId, agentId } : {},
    raw: { hook_event_name: hookEvent, session_id: 'sess-1', ...raw },
    arg: null,
    agentId
  }
}

async function post(body: unknown): Promise<{ type: string; body: unknown }> {
  const res = await fetch(`${rest.url}/api/agent-hook`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body)
  })
  const text = await res.text()
  return { type: res.headers.get('content-type') ?? '', body: text ? JSON.parse(text) : null }
}

const isHookOutput = (type: string) => type.startsWith(AGENT_HOOK_OUTPUT_CONTENT_TYPE)

describe('POST /api/agent-hook: the Stop gate', () => {
  test('a Stop with no report since the turn began answers a block decision, once', async () => {
    const task = seedTask()
    await post(envelope(task, 'UserPromptSubmit', { prompt: 'do it' }))
    const stop = await post(envelope(task, 'Stop'))
    expect(isHookOutput(stop.type)).toBe(true)
    expect(stop.body).toEqual({ decision: 'block', reason: STOP_REPORT_REASON })
    // The agent continues because of the block: never blocked again.
    const again = await post(envelope(task, 'Stop', { stop_hook_active: true }))
    expect(isHookOutput(again.type)).toBe(false)
    expect(again.body).toEqual({ ok: true })
  })

  test('a turn-closing report since the turn began lets it stop', async () => {
    const task = seedTask()
    await post(envelope(task, 'UserPromptSubmit'))
    await addReport(h.slayDb, task, { type: 'note', text: 'Done' }, { type: 'agent', id: 'x' })
    const stop = await post(envelope(task, 'Stop'))
    expect(isHookOutput(stop.type)).toBe(false)
    expect(stop.body).toEqual({ ok: true })
  })

  test('a report from an earlier turn does not close the new one', async () => {
    const task = seedTask()
    await addReport(h.slayDb, task, { type: 'note', text: 'Old' }, { type: 'agent', id: 'x' })
    await new Promise((r) => setTimeout(r, 5))
    await post(envelope(task, 'UserPromptSubmit'))
    expect(isHookOutput((await post(envelope(task, 'Stop'))).type)).toBe(true)
  })

  test('never blocks an unknown turn, an unknown task, a non-task agent or other agents', async () => {
    const task = seedTask()
    // No UserPromptSubmit seen for this session (e.g. the sidecar restarted mid-turn).
    expect(isHookOutput((await post(envelope(task, 'Stop'))).type)).toBe(false)
    // A task id that names no task.
    const ghost = crypto.randomUUID()
    await post(envelope(ghost, 'UserPromptSubmit'))
    expect(isHookOutput((await post(envelope(ghost, 'Stop'))).type)).toBe(false)
    // Antigravity has no Stop-block contract.
    await post(envelope(task, 'PreInvocation', {}, 'antigravity'))
    expect(isHookOutput((await post(envelope(task, 'Stop', {}, 'antigravity'))).type)).toBe(false)
  })

  test('codex is gated like claude', async () => {
    const task = seedTask()
    await post(envelope(task, 'UserPromptSubmit', {}, 'codex'))
    const stop = await post(envelope(task, 'Stop', {}, 'codex'))
    expect(stop.body).toEqual({ decision: 'block', reason: STOP_REPORT_REASON })
  })

  test('off by default: no setting, or the hub turning it off, never blocks', async () => {
    for (const value of [null, '0']) {
      setHubEnforcement(value)
      const task = seedTask()
      await post(envelope(task, 'UserPromptSubmit'))
      const stop = await post(envelope(task, 'Stop'))
      expect(isHookOutput(stop.type)).toBe(false)
      expect(stop.body).toEqual({ ok: true })
    }
  })

  test("a project's own value wins over the hub's", async () => {
    setHubEnforcement('0')
    setProjectEnforcement(otherProjectId, '1')
    const on = seedTask(otherProjectId)
    await post(envelope(on, 'UserPromptSubmit'))
    expect(isHookOutput((await post(envelope(on, 'Stop'))).type)).toBe(true)
    setHubEnforcement('1')
    setProjectEnforcement(otherProjectId, '0')
    const off = seedTask(otherProjectId)
    await post(envelope(off, 'UserPromptSubmit'))
    expect(isHookOutput((await post(envelope(off, 'Stop'))).type)).toBe(false)
    setProjectEnforcement(otherProjectId, null)
  })
})

describe('POST /api/agent-hook: the mid-turn nudge', () => {
  const MIN = 60_000
  let now = Date.now()
  beforeEach(() => {
    now = Date.now()
    resetAgentHookStateForTest({ now: () => now })
  })
  afterAll(() => resetAgentHookStateForTest())

  const nudged = (r: { type: string; body: unknown }) =>
    isHookOutput(r.type) && JSON.stringify(r.body) === JSON.stringify(reportNudgeOutput())

  /** Backdate the task's reports so they sit `ageMs` before the test clock's now. */
  function ageReports(task: string, ageMs: number): void {
    h.db
      .prepare('UPDATE task_reports SET created_at = ? WHERE task_id = ?')
      .run(new Date(now - ageMs).toISOString(), task)
  }

  test('nudges once a turn has gone 10 minutes without a report, then once per 10 minutes', async () => {
    const task = seedTask()
    await post(envelope(task, 'UserPromptSubmit'))
    now += 9 * MIN
    const early = await post(envelope(task, 'PostToolUse', { tool_name: 'Bash' }))
    expect(isHookOutput(early.type)).toBe(false)
    expect(early.body).toEqual({ ok: true })
    now += 1 * MIN
    expect(nudged(await post(envelope(task, 'PostToolUse', { tool_name: 'Bash' })))).toBe(true)
    // Once per window per session.
    now += 1 * MIN
    expect(nudged(await post(envelope(task, 'PostToolUse')))).toBe(false)
    now += 9 * MIN
    expect(nudged(await post(envelope(task, 'PostToolUse')))).toBe(true)
  })

  test('codex is nudged with the same hook output', async () => {
    const task = seedTask()
    await post(envelope(task, 'UserPromptSubmit', {}, 'codex'))
    now += 11 * MIN
    expect(nudged(await post(envelope(task, 'PostToolUse', {}, 'codex')))).toBe(true)
  })

  test('a report within the last 10 minutes holds the nudge until 10 minutes after it', async () => {
    const task = seedTask()
    await post(envelope(task, 'UserPromptSubmit'))
    now += 15 * MIN
    await addReport(h.slayDb, task, { type: 'todo', text: 'Step' }, { type: 'agent', id: 'x' })
    ageReports(task, 3 * MIN)
    expect(nudged(await post(envelope(task, 'PostToolUse')))).toBe(false)
    now += 6 * MIN
    expect(nudged(await post(envelope(task, 'PostToolUse')))).toBe(false)
    now += 1 * MIN
    expect(nudged(await post(envelope(task, 'PostToolUse')))).toBe(true)
  })

  test('a user’s report does not count as the agent reporting', async () => {
    const task = seedTask()
    await post(envelope(task, 'UserPromptSubmit'))
    now += 11 * MIN
    await addReport(h.slayDb, task, { type: 'note', text: 'Hi' }, { type: 'user', id: null })
    ageReports(task, 1 * MIN)
    expect(nudged(await post(envelope(task, 'PostToolUse')))).toBe(true)
  })

  test('never nudges with the setting off, an unknown turn, or other agents', async () => {
    setHubEnforcement(null)
    const off = seedTask()
    await post(envelope(off, 'UserPromptSubmit'))
    now += 11 * MIN
    expect(nudged(await post(envelope(off, 'PostToolUse')))).toBe(false)
    setHubEnforcement('1')
    // No UserPromptSubmit seen for this session.
    const unknown = seedTask()
    expect(nudged(await post(envelope(unknown, 'PostToolUse')))).toBe(false)
    const agy = seedTask()
    await post(envelope(agy, 'PreInvocation', {}, 'antigravity'))
    now += 11 * MIN
    expect(nudged(await post(envelope(agy, 'PostToolUse', {}, 'antigravity')))).toBe(false)
  })
})

describe('decideAgentNudge', () => {
  const MIN = 60_000

  test('turn too young, unknown, warm or setting off: no nudge, with when to ask again', async () => {
    const task = seedTask()
    const hook = resolveAgentHook(envelope(task, 'PostToolUse'))!
    expect(await decideAgentNudge(hook, { db: h.slayDb }, null)).toEqual({
      output: null,
      recheckInMs: REPORT_NUDGE_INTERVAL_MS
    })
    expect(await decideAgentNudge(hook, { db: h.slayDb }, 4 * MIN)).toEqual({
      output: null,
      recheckInMs: 6 * MIN
    })
    expect(
      (await decideAgentNudge(hook, { db: h.slayDb }, 11 * MIN, { warmId: 'w1' })).output
    ).toBeNull()
    setHubEnforcement('0')
    expect(await decideAgentNudge(hook, { db: h.slayDb }, 11 * MIN)).toEqual({
      output: null,
      recheckInMs: REPORT_NUDGE_INTERVAL_MS
    })
    setHubEnforcement('1')
    expect(await decideAgentNudge(hook, { db: h.slayDb }, 11 * MIN)).toEqual({
      output: reportNudgeOutput(),
      recheckInMs: REPORT_NUDGE_INTERVAL_MS
    })
  })

  test('a database failure never nudges', async () => {
    const task = seedTask()
    const hook = resolveAgentHook(envelope(task, 'PostToolUse'))!
    const broken = {
      get: async () => {
        throw new Error('db down')
      }
    } as never
    expect((await decideAgentNudge(hook, { db: broken }, 11 * MIN)).output).toBeNull()
  })
})

describe('decideAgentStop', () => {
  test('no turn age or a warm agent: never a block', async () => {
    const task = seedTask()
    const stop = resolveAgentHook(envelope(task, 'Stop'))!
    expect(await decideAgentStop(stop, { db: h.slayDb }, null)).toBeNull()
    expect(await decideAgentStop(stop, { db: h.slayDb }, 1000, { warmId: 'w1' })).toBeNull()
    expect(await decideAgentStop(stop, { db: h.slayDb }, 1000)).toEqual({
      decision: 'block',
      reason: STOP_REPORT_REASON
    })
    setHubEnforcement(null)
    expect(await decideAgentStop(stop, { db: h.slayDb }, 1000)).toBeNull()
  })

  test('a database failure never blocks', async () => {
    const task = seedTask()
    const stop = resolveAgentHook(envelope(task, 'Stop'))!
    const broken = {
      get: async () => {
        throw new Error('db down')
      }
    } as never
    expect(await decideAgentStop(stop, { db: broken }, 1000)).toBeNull()
  })
})

describe('notify.sh → the real route', () => {
  const here = path.dirname(fileURLToPath(import.meta.url))
  const script = path.resolve(here, '../../../../../shared/hooks/src/notify.sh')

  /** Async: the route lives in this process, so a sync spawn would starve it. */
  async function runNotify(
    stdin: string,
    ctx: string
  ): Promise<{ status: number | null; stdout: string }> {
    const child = spawn('bash', [script], {
      env: {
        PATH: process.env.PATH ?? '',
        HOME: os.tmpdir(),
        SLAYZONE_AGENT_HOOK_URL: `${rest.url}/api/agent-hook`,
        SLAYZONE_AGENT_ID: 'claude-code',
        SLAYZONE_AGENT_HOOK_CONTEXT: ctx
      }
    })
    let stdout = ''
    child.stdout.on('data', (c: Buffer) => (stdout += c.toString()))
    child.stdin.end(stdin)
    const status = await new Promise<number | null>((r) => child.on('close', r))
    return { status, stdout }
  }

  test('prints the block for an unreported Stop, `{}` otherwise', async () => {
    if (process.platform === 'win32') return
    expect(fs.existsSync(script)).toBe(true)
    const task = seedTask()
    const ctx = JSON.stringify({ v: 1, taskId: task, agentId: 'claude-code' })
    const prompt = await runNotify(
      '{"hook_event_name":"UserPromptSubmit","session_id":"sh-1","prompt":"x"}',
      ctx
    )
    expect(prompt).toEqual({ status: 0, stdout: '{}\n' })
    const stop = await runNotify('{"hook_event_name":"Stop","session_id":"sh-1"}', ctx)
    expect(stop.status).toBe(0)
    expect(JSON.parse(stop.stdout)).toEqual({ decision: 'block', reason: STOP_REPORT_REASON })
    const continued = await runNotify(
      '{"hook_event_name":"Stop","session_id":"sh-1","stop_hook_active":true}',
      ctx
    )
    expect(continued).toEqual({ status: 0, stdout: '{}\n' })
  })
})
