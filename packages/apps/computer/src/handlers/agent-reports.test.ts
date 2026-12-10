/**
 * Hooks → agent reports on the computer: TodoWrite → changed todos, and the agent's
 * last message at turn end → a `reply`. Asks are no longer derived from hooks.
 */
import { describe, expect, it } from 'vitest'
import type { AgentEvent, ResolvedAgentHook } from '@slayzone/terminal-contracts'
import { createHookReportsMemory, reportsFromChatEvent, reportsFromHook } from './agent-reports'

const hook = (
  hookEvent: string,
  raw: unknown,
  over: Partial<ResolvedAgentHook> = {}
): ResolvedAgentHook => ({
  agentId: 'claude-code',
  mode: 'claude-code',
  hookEvent,
  taskId: 'task-1',
  sessionId: 'sess-1',
  raw,
  ...over
})

describe('reportsFromHook', () => {
  it('TodoWrite: reports each item once per state change', () => {
    const memory = createHookReportsMemory()
    const list = (a: string, b: string) => ({
      tool_name: 'TodoWrite',
      tool_input: {
        todos: [
          { content: 'Unit tests', status: a, activeForm: 'Writing unit tests' },
          { content: 'E2E test', status: b }
        ]
      }
    })
    expect(reportsFromHook(hook('PreToolUse', list('in_progress', 'pending')), memory)).toEqual([
      {
        type: 'todo',
        text: 'Unit tests',
        item: 'Unit tests',
        state: 'doing',
        payload: { source: 'hook' }
      },
      {
        type: 'todo',
        text: 'E2E test',
        item: 'E2E test',
        state: 'open',
        payload: { source: 'hook' }
      }
    ])
    // Same list again: nothing new. One item done: only that one.
    expect(reportsFromHook(hook('PreToolUse', list('in_progress', 'pending')), memory)).toEqual([])
    expect(reportsFromHook(hook('PreToolUse', list('completed', 'pending')), memory)).toMatchObject(
      [{ item: 'Unit tests', state: 'done' }]
    )
    // Another task keeps its own list.
    expect(
      reportsFromHook(
        hook('PreToolUse', list('completed', 'pending'), { taskId: 'task-2' }),
        memory
      )
    ).toHaveLength(2)
  })

  it('ignores other tools, other agents and hooks without a task', () => {
    const memory = createHookReportsMemory()
    const todo = {
      tool_name: 'TodoWrite',
      tool_input: { todos: [{ content: 'x', status: 'pending' }] }
    }
    expect(reportsFromHook(hook('PreToolUse', { tool_name: 'Bash' }), memory)).toEqual([])
    expect(reportsFromHook(hook('PreToolUse', todo, { agentId: 'codex' }), memory)).toEqual([])
    expect(reportsFromHook(hook('PreToolUse', todo, { taskId: undefined }), memory)).toEqual([])
    expect(reportsFromHook(hook('PostToolUse', todo), memory)).toEqual([])
  })

  it('asks no longer come from hooks: questions, permission prompts, plans, elicitation', () => {
    const memory = createHookReportsMemory()
    const question = {
      tool_name: 'AskUserQuestion',
      tool_use_id: 'call-1',
      tool_input: { questions: [{ question: 'Pick one?', options: [{ label: 'A' }] }] },
      tool_response: { answers: { 'Pick one?': 'A' } }
    }
    expect(reportsFromHook(hook('PreToolUse', question), memory)).toEqual([])
    expect(reportsFromHook(hook('PostToolUse', question), memory)).toEqual([])
    expect(
      reportsFromHook(hook('PermissionRequest', { tool_name: 'Bash', tool_input: {} }), memory)
    ).toEqual([])
    expect(
      reportsFromHook(hook('PermissionRequest', { tool_name: 'ExitPlanMode' }), memory)
    ).toEqual([])
    expect(
      reportsFromHook(hook('Elicitation', { mcp_server_name: 'gh', message: 'Token?' }), memory)
    ).toEqual([])
    expect(reportsFromHook(hook('ElicitationResult', { action: 'accept' }), memory)).toEqual([])
  })
})

describe('reply at turn end', () => {
  const stop = (message: unknown, over: Partial<ResolvedAgentHook> = {}) =>
    hook('Stop', { hook_event_name: 'Stop', last_assistant_message: message }, over)
  const replyOf = (h: ResolvedAgentHook, memory = createHookReportsMemory()) =>
    reportsFromHook(h, memory)

  it('Claude Stop: the first line of the last message is the reply', () => {
    expect(replyOf(stop('Fixed the flaky test.\n\nDetails follow here.'))).toEqual([
      { type: 'reply', text: 'Fixed the flaky test.' }
    ])
  })

  it('Codex: its Stop hook and its notify agent-turn-complete both give a reply', () => {
    expect(replyOf(stop('Codex says hi', { agentId: 'codex', mode: 'codex' }))).toEqual([
      { type: 'reply', text: 'Codex says hi' }
    ])
    expect(
      replyOf(
        hook(
          'agent-turn-complete',
          { type: 'agent-turn-complete', 'last-assistant-message': 'Turn done' },
          { agentId: 'codex', mode: 'codex', sessionId: undefined }
        )
      )
    ).toEqual([{ type: 'reply', text: 'Turn done' }])
  })

  it('one Codex turn reported by both its Stop hook and notify gives one reply', () => {
    const memory = createHookReportsMemory()
    const codex = { agentId: 'codex' as const, mode: 'codex' }
    expect(replyOf(stop('Same text', codex), memory)).toHaveLength(1)
    expect(
      replyOf(hook('agent-turn-complete', { 'last-assistant-message': 'Same text' }, codex), memory)
    ).toEqual([])
    // A later turn of the same agent with another message still replies.
    expect(replyOf(stop('Other text', codex), memory)).toHaveLength(1)
  })

  it('the reply text is replyLine of the message (task-contracts)', () => {
    expect(replyOf(stop('\n\n## **Done**:   all   `tests` pass\nmore'))).toEqual([
      { type: 'reply', text: 'Done: all tests pass' }
    ])
    expect(replyOf(stop('> - *Shipped* the __fix__ for foo_bar'))).toEqual([
      { type: 'reply', text: 'Shipped the fix for foo_bar' }
    ])
  })

  it('clips to 300 characters', () => {
    const [r] = replyOf(stop('x'.repeat(500)))
    expect(r.text).toHaveLength(300)
    expect(r.text?.endsWith('…')).toBe(true)
  })

  it('no reply without a message, for a subagent, another agent, or no task', () => {
    expect(replyOf(stop(undefined))).toEqual([])
    expect(replyOf(stop('   \n  \n'))).toEqual([])
    expect(
      replyOf(hook('SubagentStop', { last_assistant_message: 'helper done', agent_id: 'a1' }))
    ).toEqual([])
    expect(
      replyOf(hook('Stop', { last_assistant_message: 'helper done', agent_id: 'a1' }))
    ).toEqual([])
    expect(replyOf(stop('hi', { agentId: 'gemini', mode: 'gemini' }))).toEqual([])
    expect(replyOf(stop('hi', { taskId: undefined }))).toEqual([])
  })
})

describe('reports from a chat agent’s stream (chat modes run no SlayZone hooks)', () => {
  const at = { taskId: 'task-1', tabId: 'tab-1' }
  const said = (text: string, over: Record<string, unknown> = {}) =>
    ({ kind: 'assistant-text', messageId: 'm', text, ...over }) as AgentEvent
  const result = (over: Record<string, unknown> = {}) =>
    ({
      kind: 'result',
      subtype: 'success',
      isError: false,
      durationMs: 1,
      durationApiMs: 1,
      numTurns: 1,
      totalCostUsd: 0,
      stopReason: null,
      terminalReason: null,
      text: null,
      modelUsage: {},
      usage: {
        inputTokens: 0,
        outputTokens: 0,
        cacheReadInputTokens: 0,
        cacheCreationInputTokens: 0
      },
      permissionDenials: [],
      ...over
    }) as AgentEvent
  const asked = (over: Record<string, unknown> = {}) =>
    ({ kind: 'user-message', id: 'u', text: 'go', ...over }) as AgentEvent
  const run = (events: AgentEvent[], memory = createHookReportsMemory(), where = at) =>
    events.flatMap((e) => reportsFromChatEvent(e, where, memory))

  it('Claude chat: the turn’s result text is the reply, as replyLine makes it', () => {
    expect(
      run([asked(), said('Looking.'), result({ text: '## **Fixed** the test.\nDetails' })])
    ).toEqual([{ type: 'reply', text: 'Fixed the test.' }])
  })

  it('Codex chat (its result has no text): the turn’s last main message is the reply', () => {
    expect(run([asked(), said('First'), said('Done: all green.\nmore'), result()])).toEqual([
      { type: 'reply', text: 'Done: all green.' }
    ])
  })

  it('a subagent’s message or result is never the task’s reply', () => {
    expect(
      run([
        asked(),
        said('Main says this'),
        said('helper text', { parentToolUseId: 't1' }),
        result({ parentToolUseId: 't1', text: 'helper done' }),
        result()
      ])
    ).toEqual([{ type: 'reply', text: 'Main says this' }])
  })

  it('no reply for a failed or interrupted turn, or a turn that said nothing', () => {
    expect(run([asked(), said('Partial'), result({ isError: true, subtype: 'error' })])).toEqual([])
    expect(run([asked(), said('Partial'), result({ subtype: 'interrupted' })])).toEqual([])
    expect(run([asked(), result()])).toEqual([])
  })

  it('a new turn starts from nothing: an earlier turn’s or replayed history’s text is not its reply', () => {
    const memory = createHookReportsMemory()
    // A resumed Codex thread replays its past before the first new turn.
    expect(run([asked({ history: true }), said('Old answer')], memory)).toEqual([])
    expect(run([asked(), result()], memory)).toEqual([])
    // A message taken into the running turn does not start a new one.
    expect(run([asked(), said('Kept'), asked({ joinsTurn: true }), result()], memory)).toEqual([
      { type: 'reply', text: 'Kept' }
    ])
  })

  it('tabs keep their own turn', () => {
    const memory = createHookReportsMemory()
    const other = { taskId: 'task-2', tabId: 'tab-2' }
    run([asked(), said('Tab one text')], memory)
    expect(run([asked(), said('Tab two text'), result()], memory, other)).toEqual([
      { type: 'reply', text: 'Tab two text' }
    ])
    expect(run([result()], memory)).toEqual([{ type: 'reply', text: 'Tab one text' }])
  })

  it('TodoWrite: changed todos, exactly as from the hook', () => {
    const memory = createHookReportsMemory()
    const write = (status: string) =>
      ({
        kind: 'tool-call',
        id: 'tw',
        name: 'TodoWrite',
        input: { todos: [{ content: 'Unit tests', status }] }
      }) as AgentEvent
    expect(run([write('in_progress')], memory)).toEqual([
      {
        type: 'todo',
        text: 'Unit tests',
        item: 'Unit tests',
        state: 'doing',
        payload: { source: 'hook' }
      }
    ])
    expect(run([write('in_progress')], memory)).toEqual([])
    expect(run([write('completed')], memory)).toMatchObject([{ state: 'done' }])
    expect(
      run([{ kind: 'tool-call', id: 'x', name: 'Bash', input: { command: 'ls' } } as AgentEvent])
    ).toEqual([])
  })
})
