/**
 * Hooks → agent reports on the computer: TodoWrite → changed todos, AskUserQuestion →
 * asks, and its result → answers keyed to the same tool call; permission prompts and
 * MCP elicitation → asks that close when the agent moves on.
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

  it('AskUserQuestion: an ask per question, then the answers by question', () => {
    const input = {
      questions: [
        {
          question: 'Re-record the snapshots, or pin SDK 26.1?',
          header: 'Snapshots',
          multiSelect: false,
          options: [
            { label: 'Re-record', description: 'Accept the new rendering' },
            { label: 'Pin 26.1' }
          ]
        }
      ]
    }
    const asks = reportsFromHook(
      hook('PreToolUse', { tool_name: 'AskUserQuestion', tool_use_id: 'tu-1', tool_input: input }),
      createHookReportsMemory()
    )
    expect(asks).toEqual([
      {
        type: 'ask',
        text: 'Re-record the snapshots, or pin SDK 26.1?',
        context: 'Snapshots',
        options: [
          { title: 'Re-record', description: 'Accept the new rendering' },
          { title: 'Pin 26.1' }
        ],
        payload: { source: 'hook', hookKey: 'sess-1:tu-1#0' }
      }
    ])
    const answers = reportsFromHook(
      hook('PostToolUse', {
        tool_name: 'AskUserQuestion',
        tool_use_id: 'tu-1',
        tool_input: input,
        tool_response: { answers: { 'Re-record the snapshots, or pin SDK 26.1?': 'Re-record' } }
      }),
      createHookReportsMemory()
    )
    expect(answers).toEqual([
      { type: 'answer', text: 'Re-record', payload: { source: 'hook', hookKey: 'sess-1:tu-1#0' } }
    ])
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
})

describe('native prompts', () => {
  const bash = {
    tool_name: 'Bash',
    tool_input: {
      command: 'rm -rf build && TOKEN=secret pnpm test',
      description: 'Clean and run the tests'
    }
  }
  const mine = { tabId: 'tab-1' }

  it('a permission prompt is an ask with the tool and its own description, never its input', () => {
    const memory = createHookReportsMemory()
    const [ask, ...rest] = reportsFromHook(hook('PermissionRequest', bash, mine), memory)
    expect(rest).toEqual([])
    expect(ask).toEqual({
      type: 'ask',
      text: 'Allow Bash?',
      context: 'Clean and run the tests',
      payload: {
        source: 'hook',
        hookKey: 'sess-1:permission:p1',
        tabId: 'tab-1',
        prompt: 'permission',
        tool: 'Bash'
      }
    })
    expect(JSON.stringify(ask)).not.toMatch(/rm -rf|secret|pnpm/)
    // Tools without a description of their own show none; MCP tools by name and server.
    expect(
      reportsFromHook(
        hook('PermissionRequest', {
          tool_name: 'Edit',
          tool_input: { file_path: '/etc/hosts', description: 'x' }
        }),
        createHookReportsMemory()
      )
    ).toEqual([expect.objectContaining({ text: 'Allow Edit?' })])
    expect(
      reportsFromHook(
        hook('PermissionRequest', { tool_name: 'mcp__github__create_issue', tool_input: {} }),
        createHookReportsMemory()
      )
    ).toEqual([expect.objectContaining({ text: 'Allow create_issue (github)?' })])
    expect(
      reportsFromHook(
        hook('PermissionRequest', { tool_name: 'ExitPlanMode', tool_input: { plan: '…' } }),
        createHookReportsMemory()
      )
    ).toEqual([expect.objectContaining({ text: 'Approve the plan?' })])
  })

  it('AskUserQuestion’s own prompt is its questions, not a permission ask', () => {
    expect(
      reportsFromHook(
        hook('PermissionRequest', { tool_name: 'AskUserQuestion', tool_input: {} }),
        createHookReportsMemory()
      )
    ).toEqual([])
  })

  it('one ask per dialog; it closes as Allowed once the tool ran', () => {
    const memory = createHookReportsMemory()
    reportsFromHook(hook('PermissionRequest', bash), memory)
    expect(reportsFromHook(hook('PermissionRequest', bash), memory)).toEqual([])
    // Claude's own "needs your permission" notice is the same dialog.
    expect(
      reportsFromHook(
        hook('Notification', { notification_type: 'permission_prompt', message: 'x' }),
        memory
      )
    ).toEqual([])
    expect(reportsFromHook(hook('PostToolUse', { tool_name: 'Bash' }), memory)).toEqual([
      {
        type: 'answer',
        text: 'Allowed',
        payload: { source: 'hook', hookKey: 'sess-1:permission:p1' }
      }
    ])
    // Closed once: nothing left to close.
    expect(reportsFromHook(hook('Stop', {}), memory)).toEqual([])
  })

  it('closes as Moved on when the agent goes on to anything else', () => {
    for (const [event, raw] of [
      ['UserPromptSubmit', {}],
      ['Stop', {}],
      ['PreToolUse', { tool_name: 'Read' }],
      ['PostToolUseFailure', { tool_name: 'Bash' }],
      ['Notification', { notification_type: 'idle_prompt' }],
      ['SessionEnd', {}]
    ] as const) {
      const memory = createHookReportsMemory()
      reportsFromHook(hook('PermissionRequest', bash), memory)
      expect(reportsFromHook(hook(event, raw), memory)).toEqual([
        expect.objectContaining({ type: 'answer', text: 'Moved on' })
      ])
    }
  })

  it('a helper agent’s hooks never close the main loop’s prompt, nor another session’s', () => {
    const memory = createHookReportsMemory()
    reportsFromHook(hook('PermissionRequest', bash), memory)
    expect(
      reportsFromHook(hook('PreToolUse', { tool_name: 'Read', agent_id: 'helper-1' }), memory)
    ).toEqual([])
    expect(
      reportsFromHook(hook('UserPromptSubmit', {}, { sessionId: 'other-session' }), memory)
    ).toEqual([])
    expect(reportsFromHook(hook('UserPromptSubmit', {}, { taskId: 'task-2' }), memory)).toEqual([])
    // A helper's own prompt closes with the helper.
    reportsFromHook(hook('PermissionRequest', { ...bash, agent_id: 'helper-1' }), memory)
    expect(
      reportsFromHook(hook('SubagentStop', { agent_id: 'helper-1' }), memory).map((r) => r.text)
    ).toEqual(['Moved on'])
    // The session ending closes the main loop's.
    expect(reportsFromHook(hook('SessionEnd', {}), memory).map((r) => r.text)).toEqual(['Moved on'])
  })

  it('MCP elicitation is an ask with the server’s message; its result answers it', () => {
    const memory = createHookReportsMemory()
    const elicit = {
      mcp_server_name: 'linear',
      message: 'Which team should own the issue?',
      elicitation_id: 'el-1',
      mode: 'form',
      url: 'https://example.com/?token=secret',
      requested_schema: { properties: { team: { type: 'string' } } }
    }
    const [ask] = reportsFromHook(hook('Elicitation', elicit, mine), memory)
    expect(ask).toEqual({
      type: 'ask',
      text: 'Which team should own the issue?',
      context: 'From the MCP server linear',
      payload: {
        source: 'hook',
        hookKey: 'sess-1:elicitation:el-1',
        tabId: 'tab-1',
        prompt: 'elicitation',
        server: 'linear'
      }
    })
    expect(JSON.stringify(ask)).not.toMatch(/secret|team"/)
    expect(
      reportsFromHook(
        hook('ElicitationResult', {
          mcp_server_name: 'linear',
          elicitation_id: 'el-1',
          action: 'decline',
          content: { team: 'Platform' }
        }),
        memory
      )
    ).toEqual([
      {
        type: 'answer',
        text: 'Declined',
        payload: { source: 'hook', hookKey: 'sess-1:elicitation:el-1' }
      }
    ])
    // Accepted the next time; the user's own form content never travels.
    reportsFromHook(hook('Elicitation', { ...elicit, elicitation_id: 'el-2' }), memory)
    const [accepted] = reportsFromHook(
      hook('ElicitationResult', { elicitation_id: 'el-2', action: 'accept', content: { a: 1 } }),
      memory
    )
    expect(accepted).toEqual(expect.objectContaining({ text: 'Accepted' }))
    expect(JSON.stringify(accepted)).not.toContain('"a"')
  })
})
