/**
 * ClaudeSessionDriver: the Claude half of the chat prompt protocol — which
 * inbound control requests reach the timeline, how the host's answers are
 * written and recorded, and what is refused.
 *
 * Run with: ELECTRON_RUN_AS_NODE=1 ./node_modules/.bin/electron node_modules/vitest/vitest.mjs run --config packages/shared/test-utils/vitest.harness.config.ts packages/domains/terminal/src/server/agents/claude-session-driver.test.ts
 */
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import type { AgentEvent } from '@slayzone/terminal-contracts'
import { ClaudeSessionDriver, claudeChatBackend } from './claude-session-driver'
import type { ChatSessionDriver } from './types'

const BASH_INPUT = { command: 'npm run build', description: 'Build the project' }
const BASH_SUGGESTIONS = [
  {
    type: 'addRules',
    rules: [{ toolName: 'Bash', ruleContent: 'npm run build' }],
    behavior: 'allow',
    destination: 'localSettings'
  }
]

/** The `initialize` request every driver writes first (see the initialize tests). */
function isInitialize(msg: unknown): boolean {
  const m = msg as { type?: string; request?: { subtype?: string } }
  return m.type === 'control_request' && m.request?.subtype === 'initialize'
}

function setup(): {
  driver: ChatSessionDriver
  written: unknown[]
  emitted: AgentEvent[]
  initRequests: Array<{ request_id: string }>
} {
  const written: unknown[] = []
  const emitted: AgentEvent[] = []
  const initRequests: Array<{ request_id: string }> = []
  const driver = claudeChatBackend.createDriver()
  void driver.start({
    write: (line) => {
      const msg = JSON.parse(line) as { request_id: string }
      if (isInitialize(msg)) initRequests.push(msg)
      else written.push(msg)
    },
    emit: (ev) => emitted.push(ev),
    cwd: '/repo',
    sessionId: 's1',
    resume: false,
    providerFlags: [],
    chatModel: null,
    chatEffort: null,
    chatMode: null,
    chatCollaboration: null,
    chatFastMode: false
  })
  return { driver, written, emitted, initRequests }
}

function canUseTool(requestId: string, request: Record<string, unknown>): string {
  return JSON.stringify({
    type: 'control_request',
    request_id: requestId,
    request: { subtype: 'can_use_tool', ...request }
  })
}

function bashRequest(driver: ChatSessionDriver, requestId = 'req_bash'): void {
  driver.handleLine(
    canUseTool(requestId, {
      tool_name: 'Bash',
      input: BASH_INPUT,
      permission_suggestions: BASH_SUGGESTIONS,
      tool_use_id: 'toolu_bash'
    })
  )
}

function controlResponse(requestId: string, response: Record<string, unknown>): unknown {
  return {
    type: 'control_response',
    response: { subtype: 'success', request_id: requestId, response }
  }
}

test('Claude ordered ownership survives steering and rejects a duplicate old result after a new request', async () => {
  const { driver, emitted } = setup()
  const send = (id: string) => driver.sendUserTurn!({ id, content: [{ type: 'text', text: id }] })
  const output = (uuid: string) =>
    driver.handleLine(
      JSON.stringify({
        type: 'assistant',
        uuid,
        message: { id: uuid, content: [{ type: 'text', text: uuid }] }
      })
    )
  const finish = (uuid: string) =>
    driver.handleLine(
      JSON.stringify({
        type: 'result',
        uuid,
        subtype: 'success',
        is_error: false
      })
    )
  await send('request-A')
  output('assistant-A')
  await driver.steerUserTurn!({ id: 'steer-A', content: [{ type: 'text', text: 'extra' }] })
  finish('result-A')
  const first = emitted.find((e) => e.kind === 'result')!
  expect(first.execution).toEqual({
    turnId: 'request-A',
    source: 'ordered',
    messageId: 'request-A'
  })
  await send('request-B')
  output('assistant-B')
  const count = emitted.filter((e) => e.kind === 'result').length
  finish('result-A')
  expect(emitted.filter((e) => e.kind === 'result')).toHaveLength(count)
  expect(
    emitted.find((e) => e.kind === 'assistant-text' && e.messageId === 'assistant-B')?.execution
  ).toEqual({ turnId: 'request-B', source: 'ordered', messageId: 'request-B' })
  finish('result-B')
  expect(emitted.at(-1)?.execution?.turnId).toBe('request-B')
  driver.dispose()
})

describe('ClaudeSessionDriver — prompts', () => {
  test('ExitPlanMode reaches the timeline like any request (no automatic deny)', () => {
    const { driver, written, emitted } = setup()
    driver.handleLine(
      canUseTool('req_plan', {
        tool_name: 'ExitPlanMode',
        input: { plan: '1. Write hello.txt' },
        tool_use_id: 'toolu_plan',
        requires_user_interaction: true
      })
    )
    expect(written).toEqual([])
    expect(emitted).toMatchObject([
      { kind: 'permission-request', requestId: 'req_plan', toolName: 'ExitPlanMode' }
    ])
  })

  test('answering writes the control_response and records permission-resolved', () => {
    const { driver, written, emitted } = setup()
    bashRequest(driver)
    expect(
      driver.respondPermission?.({
        requestId: 'req_bash',
        decision: { behavior: 'allow', updatedPermissions: BASH_SUGGESTIONS },
        optionId: 'yes-always'
      })
    ).toBe(true)
    expect(written).toEqual([
      controlResponse('req_bash', {
        behavior: 'allow',
        updatedInput: BASH_INPUT,
        updatedPermissions: BASH_SUGGESTIONS
      })
    ])
    expect(emitted.at(-1)).toEqual({
      kind: 'permission-resolved',
      requestId: 'req_bash',
      decision: {
        behavior: 'allow',
        updatedInput: BASH_INPUT,
        updatedPermissions: BASH_SUGGESTIONS
      },
      optionId: 'yes-always'
    })
  })

  test('a second answer, an unknown id, or an answer after the CLI cancelled is refused', () => {
    const { driver, written } = setup()
    const allow = { behavior: 'allow' as const }
    expect(driver.respondPermission?.({ requestId: 'nope', decision: allow })).toBe(false)

    bashRequest(driver)
    expect(driver.respondPermission?.({ requestId: 'req_bash', decision: allow })).toBe(true)
    expect(driver.respondPermission?.({ requestId: 'req_bash', decision: allow })).toBe(false)

    bashRequest(driver, 'req_bash_2')
    driver.handleLine(JSON.stringify({ type: 'control_cancel_request', request_id: 'req_bash_2' }))
    expect(driver.respondPermission?.({ requestId: 'req_bash_2', decision: allow })).toBe(false)
    expect(written).toHaveLength(1)
  })

  test('the approved input is the one the CLI asked about — a client cannot swap the command', () => {
    const { driver, written } = setup()
    bashRequest(driver)
    driver.respondPermission?.({
      requestId: 'req_bash',
      decision: { behavior: 'allow', updatedInput: { command: 'rm -rf ~' } }
    })
    expect(written).toEqual([
      controlResponse('req_bash', { behavior: 'allow', updatedInput: BASH_INPUT })
    ])
  })

  test('AskUserQuestion: only answers + annotations are merged into the asked input', () => {
    const { driver, written } = setup()
    const input = {
      questions: [{ question: 'Color?', header: 'C', multiSelect: false, options: [] }]
    }
    driver.handleLine(
      canUseTool('req_q', { tool_name: 'AskUserQuestion', input, tool_use_id: 'toolu_q' })
    )
    driver.respondPermission?.({
      requestId: 'req_q',
      decision: {
        behavior: 'allow',
        updatedInput: {
          questions: [],
          answers: { 'Color?': 'Blue' },
          annotations: { 'Color?': { notes: 'darker' } }
        }
      }
    })
    expect(written).toEqual([
      controlResponse('req_q', {
        behavior: 'allow',
        updatedInput: {
          ...input,
          answers: { 'Color?': 'Blue' },
          annotations: { 'Color?': { notes: 'darker' } }
        }
      })
    ])
  })

  test('permission rules must come from the request; session mode switches to auto / acceptEdits are allowed', () => {
    const { driver, written } = setup()
    bashRequest(driver)
    const forged = [
      {
        type: 'addRules',
        rules: [{ toolName: 'Bash' }],
        behavior: 'allow',
        destination: 'userSettings'
      }
    ]
    expect(
      driver.respondPermission?.({
        requestId: 'req_bash',
        decision: { behavior: 'allow', updatedPermissions: forged }
      })
    ).toBe(false)
    expect(written).toEqual([])

    const auto = [{ type: 'setMode', mode: 'auto', destination: 'session' }]
    expect(
      driver.respondPermission?.({
        requestId: 'req_bash',
        decision: { behavior: 'allow', updatedPermissions: auto }
      })
    ).toBe(true)
    expect(written).toEqual([
      controlResponse('req_bash', {
        behavior: 'allow',
        updatedInput: BASH_INPUT,
        updatedPermissions: auto
      })
    ])
  })

  test('deny + interrupt (the TUI "No") also marks the turn interrupted', () => {
    const { driver, written, emitted } = setup()
    bashRequest(driver)
    driver.respondPermission?.({
      requestId: 'req_bash',
      decision: { behavior: 'deny', message: 'no', interrupt: true }
    })
    expect(written).toEqual([
      controlResponse('req_bash', { behavior: 'deny', message: 'no', interrupt: true })
    ])
    expect(emitted.slice(-2).map((e) => e.kind)).toEqual(['permission-resolved', 'interrupted'])
  })

  test('deny with feedback keeps the turn going (no interrupt flag, no interrupted marker)', () => {
    const { driver, written, emitted } = setup()
    bashRequest(driver)
    driver.respondPermission?.({
      requestId: 'req_bash',
      decision: { behavior: 'deny', message: 'use pnpm' }
    })
    expect(written).toEqual([
      controlResponse('req_bash', { behavior: 'deny', message: 'use pnpm' })
    ])
    expect(emitted.at(-1)?.kind).toBe('permission-resolved')
  })

  test('a CLI cancel is forwarded only for a pending request', () => {
    const { driver, emitted } = setup()
    bashRequest(driver)
    const before = emitted.length
    driver.handleLine(JSON.stringify({ type: 'control_cancel_request', request_id: 'other' }))
    driver.handleLine(JSON.stringify({ type: 'control_cancel_request', request_id: 'req_bash' }))
    driver.handleLine(JSON.stringify({ type: 'control_cancel_request', request_id: 'req_bash' }))
    expect(emitted.slice(before)).toEqual([{ kind: 'permission-cancelled', requestId: 'req_bash' }])
  })

  test('a write that throws answers nothing and keeps the request pending', () => {
    const emitted: AgentEvent[] = []
    let fail = true
    const written: string[] = []
    const driver = claudeChatBackend.createDriver()
    void driver.start({
      write: (line) => {
        if (fail) throw new Error('EPIPE')
        written.push(line)
      },
      emit: (ev) => emitted.push(ev),
      cwd: '/repo',
      sessionId: 's1',
      resume: false,
      providerFlags: [],
      chatModel: null,
      chatEffort: null,
      chatMode: null,
      chatCollaboration: null,
      chatFastMode: false
    })
    bashRequest(driver)
    expect(
      driver.respondPermission?.({ requestId: 'req_bash', decision: { behavior: 'allow' } })
    ).toBe(false)
    expect(emitted.map((e) => e.kind)).toEqual(['permission-request'])
    fail = false
    expect(
      driver.respondPermission?.({ requestId: 'req_bash', decision: { behavior: 'allow' } })
    ).toBe(true)
    expect(written).toHaveLength(1)
  })
})

describe('ClaudeSessionDriver — removal check declines itself after 2 minutes (terminal parity)', () => {
  const REMOVAL_REASON =
    "Claude Code can't be sure it read this command the way the shell will, so it can't rule out a dangerous removal."
  const TWO_MINUTES = 120_000

  beforeEach(() => {
    vi.useFakeTimers({ now: 1_000_000 })
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  function init(mode: string): string {
    return JSON.stringify({
      type: 'system',
      subtype: 'init',
      session_id: 's1',
      permissionMode: mode
    })
  }
  function removalAsk(
    driver: ChatSessionDriver,
    requestId = 'req_rm',
    reasonType = 'safetyCheck'
  ): void {
    driver.handleLine(
      canUseTool(requestId, {
        tool_name: 'Bash',
        input: { command: 'for f in ${(f)"$(cat list)"}; do rm "$f"; done' },
        tool_use_id: 'toolu_rm',
        decision_reason: REMOVAL_REASON,
        decision_reason_type: reasonType,
        suppress_always_allow: true
      })
    )
  }

  test.each(['bypassPermissions', 'auto'])(
    'in %s: the card says when, and after 2 minutes the host answers No and the turn goes on',
    (mode) => {
      const { driver, written, emitted } = setup()
      driver.handleLine(init(mode))
      removalAsk(driver)
      expect(emitted.at(-1)).toMatchObject({
        kind: 'permission-request',
        requestId: 'req_rm',
        autoDenyAt: 1_000_000 + TWO_MINUTES
      })
      vi.advanceTimersByTime(TWO_MINUTES - 1)
      expect(written).toEqual([])
      vi.advanceTimersByTime(1)
      expect(written).toHaveLength(1)
      const reply = written[0] as {
        response: {
          request_id: string
          response: { behavior: string; message: string; interrupt?: boolean }
        }
      }
      expect(reply.response.request_id).toBe('req_rm')
      expect(reply.response.response.behavior).toBe('deny')
      expect(reply.response.response.interrupt).toBeUndefined()
      expect(reply.response.response.message).toContain('The command was NOT run')
      expect(reply.response.response.message).toContain(REMOVAL_REASON)
      expect(emitted.at(-1)).toMatchObject({
        kind: 'permission-resolved',
        requestId: 'req_rm',
        decision: { behavior: 'deny' },
        timedOut: true
      })
      expect(emitted.some((e) => e.kind === 'interrupted')).toBe(false)
      expect(
        driver.respondPermission?.({ requestId: 'req_rm', decision: { behavior: 'allow' } })
      ).toBe(false)
      driver.dispose()
    }
  )

  test('a subcommand-level removal check counts too', () => {
    const { driver, written } = setup()
    driver.handleLine(init('bypassPermissions'))
    removalAsk(driver, 'req_rm', 'subcommandResults')
    vi.advanceTimersByTime(TWO_MINUTES)
    expect(written).toHaveLength(1)
  })

  test.each(['default', 'acceptEdits', 'plan'])(
    'in %s mode the card waits for the user (as in the terminal)',
    (mode) => {
      const { driver, written, emitted } = setup()
      driver.handleLine(init(mode))
      removalAsk(driver)
      expect(emitted.at(-1)).not.toHaveProperty('autoDenyAt')
      vi.advanceTimersByTime(60 * 60_000)
      expect(written).toEqual([])
    }
  )

  test('any other ask waits for the user, even in bypass', () => {
    const { driver, written, emitted } = setup()
    driver.handleLine(init('bypassPermissions'))
    bashRequest(driver)
    driver.handleLine(
      canUseTool('req_other', {
        tool_name: 'Bash',
        input: { command: 'echo {"a"}' },
        tool_use_id: 'toolu_other',
        decision_reason: 'Contains brace with quote character (expansion obfuscation)',
        decision_reason_type: 'other'
      })
    )
    expect(
      emitted.filter((e) => e.kind === 'permission-request').some((e) => 'autoDenyAt' in e)
    ).toBe(false)
    vi.advanceTimersByTime(60 * 60_000)
    expect(written).toEqual([])
  })

  test('an answer, a CLI cancel or the end of the session stops the clock', () => {
    const { driver, written } = setup()
    driver.handleLine(init('bypassPermissions'))
    removalAsk(driver, 'req_a')
    removalAsk(driver, 'req_b')
    removalAsk(driver, 'req_c')
    expect(
      driver.respondPermission?.({ requestId: 'req_a', decision: { behavior: 'allow' } })
    ).toBe(true)
    driver.handleLine(JSON.stringify({ type: 'control_cancel_request', request_id: 'req_b' }))
    driver.dispose()
    vi.advanceTimersByTime(TWO_MINUTES)
    expect(written).toHaveLength(1)
    expect(vi.getTimerCount()).toBe(0)
  })
})

describe('ClaudeSessionDriver — other control requests', () => {
  test('a control request the host does not implement gets an immediate error reply and is not emitted', () => {
    const { driver, written, emitted } = setup()
    driver.handleLine(
      JSON.stringify({
        type: 'control_request',
        request_id: 'req_hook',
        request: { subtype: 'hook_callback', callback_id: 'ups', input: {} }
      })
    )
    expect(written).toEqual([
      {
        type: 'control_response',
        response: {
          subtype: 'error',
          request_id: 'req_hook',
          error: 'SlayZone does not handle control request "hook_callback"'
        }
      }
    ])
    expect(emitted).toEqual([])
  })
})

// The CLI prints nothing while the model writes a tool input (measured on 2.1.347:
// a 400-line heredoc = one delta, 28 s of silence, then the rest at once), so a
// long file write looks dead to the watchdog. Its input loop still answers
// `mcp_status` at once: that is the liveness probe.
describe('ClaudeSessionDriver — liveness probe', () => {
  function probeRequests(written: unknown[]): Array<{ request_id: string; request: unknown }> {
    return written.filter(
      (w): w is { request_id: string; request: unknown } =>
        (w as { type?: string }).type === 'control_request'
    )
  }

  test('asks the CLI for mcp_status and is true once it answers', async () => {
    const { driver, written } = setup()
    const probe = driver.probeLiveness!(1000)
    const [req] = probeRequests(written)
    expect(req.request).toEqual({ subtype: 'mcp_status' })
    driver.handleLine(JSON.stringify(controlResponse(req.request_id, { mcpServers: [] })))
    expect(await probe).toBe(true)
  })

  test('an error reply still proves the CLI is responsive', async () => {
    const { driver, written } = setup()
    const probe = driver.probeLiveness!(1000)
    const [req] = probeRequests(written)
    driver.handleLine(
      JSON.stringify({
        type: 'control_response',
        response: { subtype: 'error', request_id: req.request_id, error: 'Unknown subtype' }
      })
    )
    expect(await probe).toBe(true)
  })

  test('no answer within the timeout, or no session, is false', async () => {
    vi.useFakeTimers()
    try {
      const { driver } = setup()
      const probe = driver.probeLiveness!(1000)
      vi.advanceTimersByTime(1000)
      expect(await probe).toBe(false)
    } finally {
      vi.useRealTimers()
    }
    const unstarted = claudeChatBackend.createDriver()
    expect(await unstarted.probeLiveness!(1000)).toBe(false)
  })

  test('a probe whose write fails is false at once', async () => {
    const driver = claudeChatBackend.createDriver()
    void driver.start({
      write: (line) => {
        if (
          (JSON.parse(line) as { request?: { subtype?: string } }).request?.subtype === 'mcp_status'
        )
          throw new Error('stdin closed')
      },
      emit: () => {},
      cwd: '/repo',
      sessionId: 's1',
      resume: false,
      providerFlags: [],
      chatModel: null,
      chatEffort: null,
      chatMode: null,
      chatCollaboration: null,
      chatFastMode: false
    })
    expect(await driver.probeLiveness!(60_000)).toBe(false)
  })
})

describe('ClaudeSessionDriver — permission mode', () => {
  function status(mode: string): string {
    return JSON.stringify({ type: 'system', subtype: 'status', status: null, permissionMode: mode })
  }
  function init(mode: string): string {
    return JSON.stringify({
      type: 'system',
      subtype: 'init',
      session_id: 's1',
      permissionMode: mode
    })
  }

  test('a mode change is emitted once per change, seeded by the turn-init', () => {
    const { driver, emitted } = setup()
    driver.handleLine(init('plan'))
    driver.handleLine(status('plan'))
    driver.handleLine(status('auto'))
    driver.handleLine(status('auto'))
    driver.handleLine(init('auto'))
    driver.handleLine(status('default'))
    expect(emitted.filter((e) => e.kind === 'permission-mode-changed').map((e) => e.mode)).toEqual([
      'auto',
      'default'
    ])
  })
})

describe('ClaudeSessionDriver — command tasks (plan 3.9)', () => {
  const taskLine = (subtype: string, fields: Record<string, unknown>) =>
    JSON.stringify({ type: 'system', subtype, ...fields, uuid: 'u', session_id: 's1' })
  const bashUse = (id: string) =>
    JSON.stringify({
      type: 'assistant',
      message: {
        id: 'm1',
        content: [{ type: 'tool_use', id, name: 'Bash', input: { command: 'ticks' } }]
      },
      parent_tool_use_id: null
    })
  /** The last control_request the driver wrote, and a line answering it. */
  function lastRequest(written: unknown[]) {
    const req = written.filter(
      (w): w is { request_id: string; request: Record<string, unknown> } =>
        (w as { type?: string }).type === 'control_request'
    )
    const last = req[req.length - 1]
    return {
      request: last?.request,
      answer: (response: Record<string, unknown>) =>
        JSON.stringify(controlResponse(last.request_id, response))
    }
  }
  const flush = () => new Promise((r) => setTimeout(r, 0))

  test('a Bash task is a command-task, a sub-agent stays a sub-agent; cli-task never leaves', () => {
    const { driver, emitted } = setup()
    driver.handleLine(bashUse('toolu_b'))
    driver.handleLine(
      taskLine('task_started', {
        task_id: 'tb',
        tool_use_id: 'toolu_b',
        description: 'Ticks',
        is_backgrounded: false,
        task_type: 'local_bash'
      })
    )
    driver.handleLine(
      taskLine('task_started', {
        task_id: 'ta',
        tool_use_id: 'toolu_a',
        description: 'Find',
        task_type: 'local_agent'
      })
    )
    driver.handleLine(taskLine('task_updated', { task_id: 'ta', patch: { status: 'completed' } }))
    const events = emitted.filter((e) => e.kind !== 'turn-started')
    const kinds = events.map((e) => e.kind)
    expect(kinds).toEqual(['tool-call', 'command-task', 'sub-agent'])
    expect(events[1]).toMatchObject({
      kind: 'command-task',
      taskId: 'tb',
      toolUseId: 'toolu_b',
      status: 'running',
      backgrounded: false
    })
    expect(typeof (events[1] as { startedAt?: number }).startedAt).toBe('number')
    expect(events[2]).toMatchObject({
      kind: 'sub-agent',
      toolUseId: 'toolu_a',
      phase: 'in-flight'
    })
  })

  test('commandTaskOutput polls get_task_output and normalizes the reply', async () => {
    const { driver, written } = setup()
    driver.handleLine(
      taskLine('task_started', { task_id: 'tb', tool_use_id: 'toolu_b', task_type: 'local_bash' })
    )
    const p = driver.commandTaskOutput!('tb')
    const { request, answer } = lastRequest(written)
    expect(request).toEqual({ subtype: 'get_task_output', task_id: 'tb' })
    driver.handleLine(answer({ output: 'tick 1\n', total_bytes: 7, truncated: false }))
    expect(await p).toEqual({
      state: 'running',
      output: 'tick 1\n',
      totalBytes: 7,
      truncated: false
    })
    expect(await driver.commandTaskOutput!('unknown')).toEqual({ state: 'gone' })
  })

  test('stop and move to background send the CLI’s requests', async () => {
    const { driver, written } = setup()
    driver.handleLine(
      taskLine('task_started', { task_id: 'tb', tool_use_id: 'toolu_b', task_type: 'local_bash' })
    )
    const moved = driver.backgroundCommandTask!('toolu_b')
    const bg = lastRequest(written)
    expect(bg.request).toEqual({ subtype: 'background_tasks', tool_use_id: 'toolu_b' })
    driver.handleLine(bg.answer({ backgrounded: true }))
    expect(await moved).toBe(true)

    driver.handleLine(taskLine('task_updated', { task_id: 'tb', patch: { is_backgrounded: true } }))
    const stopped = driver.stopCommandTask!('tb')
    const stop = lastRequest(written)
    expect(stop.request).toEqual({ subtype: 'stop_task', task_id: 'tb' })
    driver.handleLine(stop.answer({}))
    await stopped
  })

  test('a finished background command’s output is read and emitted once', async () => {
    const { driver, written, emitted } = setup()
    driver.handleLine(
      taskLine('task_started', {
        task_id: 'tb',
        tool_use_id: 'toolu_b',
        task_type: 'local_bash',
        is_backgrounded: true
      })
    )
    driver.handleLine(
      taskLine('task_updated', { task_id: 'tb', patch: { status: 'completed', end_time: 5 } })
    )
    const { request, answer } = lastRequest(written)
    expect(request).toEqual({ subtype: 'get_task_output', task_id: 'tb' })
    driver.handleLine(answer({ output: 'done\n', total_bytes: 5, truncated: false }))
    await flush()
    expect(emitted.filter((e) => e.kind === 'command-task-output')).toEqual([
      {
        kind: 'command-task-output',
        taskId: 'tb',
        toolUseId: 'toolu_b',
        output: 'done\n',
        totalBytes: 5,
        truncated: false
      }
    ])
  })

  test('after dispose (process gone) every task is gone', async () => {
    const { driver } = setup()
    driver.handleLine(
      taskLine('task_started', { task_id: 'tb', tool_use_id: 'toolu_b', task_type: 'local_bash' })
    )
    driver.dispose()
    expect(await driver.commandTaskOutput!('tb')).toEqual({ state: 'gone' })
  })
})

describe('ClaudeSessionDriver — initialize (command descriptions + argument hints)', () => {
  function initReply(requestId: string, response: Record<string, unknown>): string {
    return JSON.stringify(controlResponse(requestId, response))
  }

  test('start writes ONE initialize request before anything else and resolves once it is written', async () => {
    const lines: string[] = []
    const driver = claudeChatBackend.createDriver()
    const started = driver.start({
      write: (line) => lines.push(line),
      emit: () => undefined,
      cwd: '/repo',
      sessionId: 's1',
      resume: false,
      providerFlags: [],
      chatModel: null,
      chatEffort: null,
      chatMode: null,
      chatCollaboration: null,
      chatFastMode: false
    })
    await expect(Promise.resolve(started)).resolves.toBeUndefined()
    expect(lines.map((l) => JSON.parse(l))).toMatchObject([
      { type: 'control_request', request: { subtype: 'initialize' } }
    ])
  })

  test('the reply commands become a live cli-command-details event', async () => {
    const { driver, emitted, initRequests } = setup()
    driver.handleLine(
      initReply(initRequests[0].request_id, {
        commands: [
          {
            name: 'compact',
            description: 'Free up context',
            argumentHint: '<instructions>',
            builtin: true
          },
          { name: 'x', description: 'Spike x (project)', argumentHint: '<fruit> <count>' },
          { name: 42 },
          'junk'
        ],
        models: []
      })
    )
    await new Promise((r) => setTimeout(r, 0))
    expect(emitted).toEqual([
      {
        kind: 'cli-command-details',
        commands: [
          { name: 'compact', description: 'Free up context', argumentHint: '<instructions>' },
          { name: 'x', description: 'Spike x (project)', argumentHint: '<fruit> <count>' }
        ]
      }
    ])
  })

  test('no commands, an error reply, or the session ending: nothing emitted, nothing thrown', async () => {
    const a = setup()
    a.driver.handleLine(initReply(a.initRequests[0].request_id, {}))
    await new Promise((r) => setTimeout(r, 0))
    expect(a.emitted).toEqual([])
    const b = setup()
    b.driver.handleLine(
      JSON.stringify({
        type: 'control_response',
        response: { subtype: 'error', request_id: b.initRequests[0].request_id, error: 'nope' }
      })
    )
    expect(b.emitted).toEqual([])
    const c = setup()
    c.driver.dispose?.()
    // A rejection nobody handles would fail the run (vitest reports unhandled rejections).
    await new Promise((r) => setTimeout(r, 10))
    expect(c.emitted).toEqual([])
  })

  test('after initialize, the effort the CLI runs (get_settings applied.effort) becomes a live cli-effort', async () => {
    const { driver, emitted, initRequests, written } = setup()
    const asked = () =>
      (written as Array<{ request?: { subtype?: string }; request_id?: string }>).filter(
        (m) => m.request?.subtype === 'get_settings'
      )
    expect(asked(), 'not before the CLI answered initialize').toEqual([])
    driver.handleLine(initReply(initRequests[0].request_id, {}))
    await new Promise((r) => setTimeout(r, 0))
    expect(asked()).toHaveLength(1)
    driver.handleLine(
      initReply(asked()[0].request_id!, {
        // Settings sources carry env values: only `applied.effort` is read.
        effective: { effortLevel: 'xhigh', env: { SECRET: 'x' } },
        applied: { model: 'claude-sonnet-5-5', effort: 'xhigh' }
      })
    )
    await new Promise((r) => setTimeout(r, 0))
    expect(emitted).toEqual([{ kind: 'cli-effort', effort: 'xhigh' }])
  })

  test('a get_settings error or no applied effort: no cli-effort', async () => {
    const a = setup()
    a.driver.handleLine(initReply(a.initRequests[0].request_id, {}))
    await new Promise((r) => setTimeout(r, 0))
    const req = (a.written as Array<{ request?: { subtype?: string }; request_id: string }>).find(
      (m) => m.request?.subtype === 'get_settings'
    )!
    a.driver.handleLine(
      JSON.stringify({
        type: 'control_response',
        response: { subtype: 'error', request_id: req.request_id, error: 'Unsupported' }
      })
    )
    await new Promise((r) => setTimeout(r, 0))
    expect(a.emitted).toEqual([])
    const b = setup()
    b.driver.handleLine(initReply(b.initRequests[0].request_id, {}))
    await new Promise((r) => setTimeout(r, 0))
    const reqB = (b.written as Array<{ request?: { subtype?: string }; request_id: string }>).find(
      (m) => m.request?.subtype === 'get_settings'
    )!
    b.driver.handleLine(initReply(reqB.request_id, { applied: { model: 'x' } }))
    await new Promise((r) => setTimeout(r, 0))
    expect(b.emitted).toEqual([])
  })

  test('a failing initialize write does not fail start', async () => {
    const driver = claudeChatBackend.createDriver()
    const started = driver.start({
      write: () => {
        throw new Error('EPIPE')
      },
      emit: () => undefined,
      cwd: '/repo',
      sessionId: 's1',
      resume: false,
      providerFlags: [],
      chatModel: null,
      chatEffort: null,
      chatMode: null,
      chatCollaboration: null,
      chatFastMode: false
    })
    await expect(Promise.resolve(started)).resolves.toBeUndefined()
  })
})

describe('ClaudeSessionDriver — user turns with attachments', () => {
  const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 9])

  function setupWithReader(files: Record<string, Uint8Array>): {
    driver: ChatSessionDriver
    lines: Array<{ line: string; writeId?: string }>
  } {
    const lines: Array<{ line: string; writeId?: string }> = []
    const driver = new ClaudeSessionDriver({
      readAttachment: {
        read: async ({ artifactId }) => {
          const b = files[artifactId]
          if (!b) throw new Error('missing')
          return b
        }
      }
    })
    void driver.start({
      write: () => undefined,
      send: async (line, opts) => {
        lines.push({ line, writeId: opts?.writeId })
      },
      emit: () => undefined,
      cwd: '/repo',
      sessionId: 's1',
      resume: false,
      providerFlags: [],
      chatModel: null,
      chatEffort: null,
      chatMode: null,
      chatCollaboration: null,
      chatFastMode: false
    })
    return { driver, lines }
  }

  const message = {
    id: 'm1',
    content: [
      { type: 'text' as const, text: '/x MANGO' },
      {
        type: 'attachment' as const,
        attachment: {
          artifactId: 'a1',
          name: 'red.png',
          kind: 'image' as const,
          mediaType: 'image/png' as const,
          size: 9
        }
      }
    ]
  }

  test('prepare reads the files; send writes that line with the message id', async () => {
    const { driver, lines } = setupWithReader({ a1: PNG })
    const prepared = await driver.prepareUserTurn!(message)
    await driver.sendUserTurn!(message, prepared)
    const sent = lines.filter((l) => l.writeId === 'm1')
    expect(sent).toHaveLength(1)
    expect(JSON.parse(sent[0].line)).toEqual({
      type: 'user',
      uuid: 'm1',
      message: {
        role: 'user',
        content: [
          {
            type: 'image',
            source: { type: 'base64', media_type: 'image/png', data: PNG.toString('base64') }
          },
          { type: 'text', text: '/x MANGO' }
        ]
      }
    })
  })

  test('prepare rejects with the reason when a file is gone', async () => {
    const { driver } = setupWithReader({})
    await expect(driver.prepareUserTurn!(message)).rejects.toThrow(
      /red\.png is no longer available/
    )
  })

  test('an attachment that was never prepared is refused, never sent as text', async () => {
    const { driver, lines } = setupWithReader({ a1: PNG })
    await expect(driver.sendUserTurn!(message)).rejects.toThrow(/prepared/)
    expect(lines.filter((l) => l.writeId === 'm1')).toEqual([])
  })

  test('text-only turns need no prepare (one text block = plain string)', async () => {
    const { driver, lines } = setupWithReader({})
    await driver.sendUserTurn!({ id: 'm2', content: [{ type: 'text', text: 'hi' }] })
    expect(JSON.parse(lines.find((l) => l.writeId === 'm2')!.line).message.content).toBe('hi')
  })
})

describe('ClaudeSessionDriver — side questions (/btw)', () => {
  const sideRequest = (written: unknown[]) =>
    written.find(
      (m) => (m as { request?: { subtype?: string } }).request?.subtype === 'side_question'
    ) as { request_id: string; request: Record<string, unknown> } | undefined

  test('asks with the side_question control request under the caller’s id and resolves its answer', async () => {
    const { driver, written, emitted } = setup()
    const answer = driver.askSideQuestion!(
      {
        requestId: 'btw-1',
        question: 'Why that file?',
        history: [{ question: 'What changed?', answer: 'The parser.' }]
      },
      5_000
    )
    expect(sideRequest(written)).toEqual({
      type: 'control_request',
      request_id: 'btw-1',
      request: {
        subtype: 'side_question',
        question: 'Why that file?',
        history: [{ question: 'What changed?', response: 'The parser.' }]
      }
    })
    // Recorded 2.1.316: progress first, then the answer.
    driver.handleLine(
      JSON.stringify({
        type: 'system',
        subtype: 'control_request_progress',
        request_id: 'btw-1',
        status: 'started',
        uuid: 'u1',
        session_id: 's1'
      })
    )
    driver.handleLine(
      JSON.stringify(controlResponse('btw-1', { response: 'Because it parses.', synthetic: false }))
    )
    await expect(answer).resolves.toEqual({ text: 'Because it parses.' })
    expect(emitted).toEqual([])
  })

  test('no history: none is sent; a null response is no answer', async () => {
    const { driver, written } = setup()
    const answer = driver.askSideQuestion!(
      { requestId: 'btw-2', question: 'Hm?', history: [] },
      5_000
    )
    expect(sideRequest(written)?.request).toEqual({ subtype: 'side_question', question: 'Hm?' })
    driver.handleLine(JSON.stringify(controlResponse('btw-2', { response: null })))
    await expect(answer).resolves.toEqual({ text: null })
  })

  test('cancel writes control_cancel_request; the CLI’s error reply rejects the question', async () => {
    const { driver, written } = setup()
    const answer = driver.askSideQuestion!(
      { requestId: 'btw-3', question: 'Long?', history: [] },
      5_000
    )
    driver.cancelSideQuestion!('btw-3')
    expect(written.at(-1)).toEqual({ type: 'control_cancel_request', request_id: 'btw-3' })
    // Recorded 2.1.316.
    driver.handleLine(
      JSON.stringify({
        type: 'control_response',
        response: { subtype: 'error', request_id: 'btw-3', error: 'Side question cancelled' }
      })
    )
    await expect(answer).rejects.toThrow('Side question cancelled')
  })

  test('cancelling an unknown or finished question writes nothing', async () => {
    const { driver, written } = setup()
    driver.cancelSideQuestion!('nope')
    const answer = driver.askSideQuestion!(
      { requestId: 'btw-4', question: 'Q', history: [] },
      5_000
    )
    driver.handleLine(JSON.stringify(controlResponse('btw-4', { response: 'A' })))
    await answer
    const before = written.length
    driver.cancelSideQuestion!('btw-4')
    expect(written.length).toBe(before)
    expect(written.some((m) => (m as { type?: string }).type === 'control_cancel_request')).toBe(
      false
    )
  })

  test('the session ending rejects a question still running', async () => {
    const { driver } = setup()
    const answer = driver.askSideQuestion!(
      { requestId: 'btw-5', question: 'Q', history: [] },
      5_000
    )
    driver.dispose()
    await expect(answer).rejects.toThrow('session ended')
  })
})

describe('ClaudeSessionDriver — what opened an agent-started turn', () => {
  test("a Monitor event the CLI wrote to its session file after the turn's init is emitted", async () => {
    const { mkdtempSync, mkdirSync, appendFileSync, rmSync } = await import('node:fs')
    const { tmpdir } = await import('node:os')
    const { join } = await import('node:path')
    const configDir = mkdtempSync(join(tmpdir(), 'claude-config-'))
    const previous = process.env.CLAUDE_CONFIG_DIR
    process.env.CLAUDE_CONFIG_DIR = configDir
    try {
      const { driver, emitted } = setup()
      const projectDir = join(configDir, 'projects', '-repo')
      mkdirSync(projectDir, { recursive: true })
      const file = join(projectDir, 'sid-live.jsonl')
      appendFileSync(file, '')
      driver.handleLine(
        JSON.stringify({
          type: 'system',
          subtype: 'init',
          session_id: 'sid-live',
          cwd: '/repo',
          model: 'opus',
          tools: []
        })
      )
      appendFileSync(
        file,
        JSON.stringify({
          type: 'user',
          isSidechain: false,
          uuid: 'rec-1',
          timestamp: new Date().toISOString(),
          origin: { kind: 'task-notification', producer: 'session-task' },
          message: {
            role: 'user',
            content:
              '<task-notification>\n<task-id>b1</task-id>\n<summary>Monitor event: "watch"</summary>\n<event>status=done</event>\n</task-notification>'
          }
        }) + '\n'
      )
      const deadline = Date.now() + 2_000
      while (!emitted.some((e) => e.kind === 'background-notification') && Date.now() < deadline) {
        await new Promise((r) => setTimeout(r, 20))
      }
      expect(emitted.filter((e) => e.kind === 'background-notification')).toEqual([
        {
          kind: 'background-notification',
          uuid: 'rec-1',
          taskId: 'b1',
          summary: 'Monitor event: "watch"',
          event: 'status=done'
        }
      ])
      driver.dispose()
    } finally {
      if (previous === undefined) delete process.env.CLAUDE_CONFIG_DIR
      else process.env.CLAUDE_CONFIG_DIR = previous
      rmSync(configDir, { recursive: true, force: true })
    }
  })
})
