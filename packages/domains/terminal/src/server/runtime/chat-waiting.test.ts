import { describe, expect, test } from 'vitest'
import type { AgentEvent } from '@slayzone/terminal-contracts'
import { chatWaitingOf, pendingPromptOf, sameChatWaiting, type PendingPrompt } from './chat-waiting'

type Request = Extract<AgentEvent, { kind: 'permission-request' }>
const request = (over: Partial<Request> = {}): Request => ({
  kind: 'permission-request',
  requestId: 'r1',
  toolName: 'Bash',
  toolUseId: 't1',
  input: {},
  ...over
})

describe('pendingPromptOf', () => {
  test('a main-loop tool prompt', () => {
    expect(pendingPromptOf(request(), 10)).toEqual({
      kind: 'permission',
      toolName: 'Bash',
      since: 10
    })
  })
  test("a claude subagent's prompt (agentId)", () => {
    expect(pendingPromptOf(request({ agentId: 'a1' }), 10)).toEqual({
      kind: 'permission',
      toolName: 'Bash',
      since: 10,
      subagent: 'a1'
    })
  })
  test("a codex sub-agent thread's prompt (parentToolUseId)", () => {
    expect(pendingPromptOf({ ...request(), parentToolUseId: 'call_9' }, 10)?.subagent).toBe(
      'call_9'
    )
  })
  test('a codex MCP elicitation', () => {
    expect(
      pendingPromptOf(
        request({ toolName: 'mcpServer/elicitation/request', mcpServer: { name: 'linear' } }),
        10
      )
    ).toEqual({ kind: 'elicitation', server: 'linear', since: 10 })
  })
})

describe('chatWaitingOf', () => {
  const prompts = new Map<string, PendingPrompt>([
    ['p1', { kind: 'permission', toolName: 'Bash', since: 5 }],
    ['p2', { kind: 'permission', toolName: 'AskUserQuestion', since: 7 }],
    ['e1', { kind: 'elicitation', server: 'linear', since: 6 }],
    ['s1', { kind: 'permission', toolName: 'Edit', since: 8, subagent: 'a1' }],
    ['s2', { kind: 'permission', toolName: 'Bash', since: 9, subagent: 'a1' }],
    ['s3', { kind: 'permission', toolName: 'Bash', since: 9, subagent: 'a2' }]
  ])

  test('nothing pending: not waiting', () => {
    expect(chatWaitingOf([], prompts)).toEqual({ awaitingUser: false })
  })
  test('a main-loop prompt: awaiting the user, on the oldest prompt', () => {
    expect(chatWaitingOf(['p2', 'p1'], prompts)).toEqual({
      awaitingUser: true,
      waitingOn: { permission: { toolName: 'Bash', since: 5 } }
    })
  })
  test('a main-loop elicitation', () => {
    expect(chatWaitingOf(['e1'], prompts)).toEqual({
      awaitingUser: true,
      waitingOn: { elicitation: { server: 'linear', since: 6 } }
    })
  })
  test('subagent prompts: the waiting subagents, once each, main loop not blocked', () => {
    expect(chatWaitingOf(['s1', 's2', 's3'], prompts)).toEqual({
      awaitingUser: false,
      waitingOn: { subagents: ['a1', 'a2'] }
    })
  })
  test('a pending id with no recorded prompt still reads as the main loop blocked', () => {
    expect(chatWaitingOf(['unknown'], prompts)).toEqual({ awaitingUser: true })
  })
  test('sameChatWaiting compares the published facts', () => {
    expect(sameChatWaiting(chatWaitingOf(['p1'], prompts), chatWaitingOf(['p1'], prompts))).toBe(
      true
    )
    expect(sameChatWaiting(chatWaitingOf(['p1'], prompts), chatWaitingOf([], prompts))).toBe(false)
  })
})
