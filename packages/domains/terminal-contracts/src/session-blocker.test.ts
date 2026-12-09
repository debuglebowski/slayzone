import { expect, test } from 'vitest'
import { isSessionBlocked } from './session-blocker'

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
