/**
 * Which Claude `can_use_tool` asks are its removal check (the `dangerousRemoval`
 * circuit breaker) — the only asks the terminal declines on its own after 2
 * minutes. Reasons are real ones from chat history and Claude Code 2.1.337.
 */
import { describe, expect, test } from 'vitest'
import { isClaudeRemovalCheck } from './claude-removal-check'

describe('isClaudeRemovalCheck', () => {
  test.each([
    [
      'safetyCheck',
      "Claude Code can't be sure it read this command the way the shell will, so it can't rule out a dangerous removal."
    ],
    [
      'safetyCheck',
      'Dangerous rm operation not ruled out — the shell may read this command differently than it was parsed'
    ],
    [
      'safetyCheck',
      'Dangerous rm operation on possibly-empty variable path: "$D/$id.zip" in `rm "$D/$id.zip"`'
    ],
    [
      'safetyCheck',
      'Dangerous rm operation on statically-unresolvable target: command substitution output'
    ],
    ['safetyCheck', 'Dangerous rmdir operation on critical path: /tmp'],
    [
      'safetyCheck',
      'Dangerous rm operation in a shell -c script, on a target built from a value known only when it runs'
    ],
    ['safetyCheck', 'This shell -c script runs rm and could not be checked'],
    ['safetyCheck', 'A permission rule denies a command in this shell -c script'],
    [
      'subcommandResults',
      "Dangerous rm operation on '*': Claude Code can't follow the directory changes in this command, so it can't tell which directory '*' is in."
    ]
  ])('%s: %s', (type, reason) => {
    expect(isClaudeRemovalCheck(type, reason)).toBe(true)
  })

  test.each([
    ['other', 'Contains brace with quote character (expansion obfuscation)'],
    ['other', "A variable in this command can't be checked before it runs"],
    ['subcommandResults', ''],
    ['hook', "This call's input holds your account email address"],
    ['rule', 'This command requires approval'],
    // The wording alone is not enough: only the CLI's own safety checks.
    ['other', 'Dangerous rm operation on statically-unresolvable target: x'],
    [undefined, "can't rule out a dangerous removal"],
    ['safetyCheck', undefined]
  ])('%s: %s → not a removal check', (type, reason) => {
    expect(isClaudeRemovalCheck(type, reason)).toBe(false)
  })
})
