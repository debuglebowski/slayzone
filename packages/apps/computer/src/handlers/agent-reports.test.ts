/**
 * Hooks → agent reports on the computer: TodoWrite → changed todos, and the agent's
 * last message at turn end → a `reply`. Asks are no longer derived from hooks.
 */
import { describe, expect, it } from 'vitest'
import type { ResolvedAgentHook } from '@slayzone/terminal-contracts'
import { createHookReportsMemory, reportsFromHook } from './agent-reports'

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
