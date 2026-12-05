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
import { afterAll, describe, expect, test } from 'vitest'
import { addReport } from '@slayzone/task/server'
import {
  AGENT_HOOK_OUTPUT_CONTENT_TYPE,
  resolveAgentHook,
  STOP_REPORT_REASON
} from '@slayzone/terminal-contracts'
import { createTestHarness } from '../../../../../shared/test-utils/ipc-harness.js'
import { mountRestApp } from '../../../../../shared/test-utils/rest-harness.js'
import { registerAgentHookRoute } from './agent-hook.js'
import { decideAgentStop } from './agent-stop-gate.js'

const h = await createTestHarness()
const projectId = crypto.randomUUID()
h.db
  .prepare('INSERT INTO projects (id, name, color, path) VALUES (?, ?, ?, ?)')
  .run(projectId, 'Proj', '#abc', '/tmp/stop-gate')

function seedTask(): string {
  const id = crypto.randomUUID()
  h.db
    .prepare(
      'INSERT INTO tasks (id, project_id, title, status, priority, agent_id, provider_config) VALUES (?, ?, ?, ?, 3, ?, ?)'
    )
    .run(id, projectId, `gate-${id.slice(0, 6)}`, 'todo', 'claude-code', '{}')
  return id
}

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
