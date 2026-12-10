import { expect, test } from 'vitest'
import { isAgentWaitingOn, isSessionBlocked, sessionBlocker } from './session-blocker'

test('sessionBlocker: a permission prompt, else a question; a question counts first', () => {
  const perm = { permission: { toolName: 'Bash', since: 1 } }
  expect(sessionBlocker(undefined)).toBeNull()
  expect(sessionBlocker({ waitingOn: { lastNotification: { type: 'idle_prompt', at: 1 } } })).toBe(
    null
  )
  expect(sessionBlocker({ waitingOn: perm })).toBe('permission')
  expect(sessionBlocker({ awaitingUser: true })).toBe('question')
  expect(sessionBlocker({ waitingOn: { elicitation: { since: 1 } } })).toBe('question')
  expect(sessionBlocker({ waitingOn: { subagents: ['a'] } })).toBe('question')
  expect(sessionBlocker({ awaitingUser: true, waitingOn: perm })).toBe('question')
})

test('nothing known, or nothing pending: not blocked', () => {
  expect(isSessionBlocked(undefined)).toBe(false)
  expect(isSessionBlocked({})).toBe(false)
  expect(isSessionBlocked({ awaitingUser: false })).toBe(false)
  expect(isSessionBlocked({ waitingOn: {} })).toBe(false)
  expect(isSessionBlocked({ waitingOn: { subagents: [] } })).toBe(false)
})

test('a last notification alone is not a blocker (idle_prompt is a finished turn)', () => {
  expect(
    isSessionBlocked({ waitingOn: { lastNotification: { type: 'idle_prompt', at: 1 } } })
  ).toBe(false)
})

test('a question, a permission prompt, an elicitation, or a waiting subagent blocks', () => {
  expect(isSessionBlocked({ awaitingUser: true })).toBe(true)
  expect(isSessionBlocked({ waitingOn: { permission: { toolName: 'Bash', since: 1 } } })).toBe(true)
  expect(isSessionBlocked({ waitingOn: { elicitation: { server: 'x', since: 1 } } })).toBe(true)
  expect(isSessionBlocked({ waitingOn: { subagents: ['agent-1'] } })).toBe(true)
})

test('isAgentWaitingOn: the wire shape of a relayed waitingOn', () => {
  expect(isAgentWaitingOn({})).toBe(true)
  expect(
    isAgentWaitingOn({
      permission: { toolName: null, since: 1 },
      elicitation: { since: 2 },
      subagents: ['a'],
      lastNotification: { type: null, at: 3 }
    })
  ).toBe(true)
  expect(isAgentWaitingOn({ elicitation: { server: 'linear', since: 2 } })).toBe(true)
  for (const bad of [
    null,
    'x',
    [],
    { permission: { toolName: 1, since: 1 } },
    { permission: { toolName: 'Bash' } },
    { elicitation: { server: 3, since: 1 } },
    { subagents: 'a' },
    { subagents: [1] },
    { lastNotification: { type: 'x' } }
  ])
    expect(isAgentWaitingOn(bad)).toBe(false)
})
