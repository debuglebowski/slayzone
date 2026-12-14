import { expect, test } from 'vitest'
import { slackRunChatMode } from './run-mode'

test('a Claude chat started from Slack runs in auto mode, whatever its starting mode', () => {
  for (const start of ['plan', 'ask', 'auto-accept', 'auto', 'bypass'])
    expect(slackRunChatMode('claude-chat', start)).toBe('auto')
})

test('a Codex chat keeps its starting mode, but never full access', () => {
  expect(slackRunChatMode('codex-chat', 'approval-required')).toBe('approval-required')
  expect(slackRunChatMode('codex-chat', 'auto-accept-edits')).toBe('auto-accept-edits')
  expect(slackRunChatMode('codex-chat', 'full-access')).toBe('auto-accept-edits')
})
