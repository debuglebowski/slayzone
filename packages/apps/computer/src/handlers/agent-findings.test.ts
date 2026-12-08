/**
 * Hooks → task findings on the computer: a PR the agent opened with `gh pr create`.
 */
import { describe, expect, it } from 'vitest'
import type { ResolvedAgentHook } from '@slayzone/terminal-contracts'
import { findingsFromHook } from './agent-findings'

const bash = (command: string, stdout: string, over: Partial<ResolvedAgentHook> = {}) =>
  ({
    agentId: 'claude-code',
    mode: 'claude-code',
    hookEvent: 'PostToolUse',
    taskId: 'task-1',
    sessionId: 'sess-1',
    raw: { tool_name: 'Bash', tool_input: { command }, tool_response: { stdout, stderr: '' } },
    ...over
  }) as ResolvedAgentHook

describe('findingsFromHook', () => {
  it('gh pr create → a PR finding with its title', () => {
    expect(
      findingsFromHook(
        bash(
          'gh pr create --title "feat(agents): report nudge" --body "x"',
          'Creating pull request for feat/x into main in acme/app\n\nhttps://github.com/acme/app/pull/1423\n'
        )
      )
    ).toEqual([
      {
        kind: 'pr',
        source: 'hook',
        payload: {
          url: 'https://github.com/acme/app/pull/1423',
          number: 1423,
          repo: 'acme/app',
          title: 'feat(agents): report nudge'
        }
      }
    ])
  })

  it('reads the title from -t and a heredoc-free single-quoted form', () => {
    const [f] = findingsFromHook(
      bash("cd app && gh pr create -t 'Fix upload' -B main", 'https://github.com/a/b/pull/9')
    )
    expect(f.payload).toMatchObject({ number: 9, title: 'Fix upload' })
  })

  it('a string response works too', () => {
    const h = bash('gh pr create --fill', '')
    ;(h.raw as { tool_response: unknown }).tool_response = 'https://github.com/a/b/pull/5\n'
    expect(findingsFromHook(h)).toHaveLength(1)
  })

  it('nothing without a PR URL, from other commands, events, tools or agents', () => {
    expect(findingsFromHook(bash('gh pr create --fill', 'error: no commits'))).toEqual([])
    expect(findingsFromHook(bash('gh pr view 3', 'https://github.com/a/b/pull/3'))).toEqual([])
    expect(
      findingsFromHook(
        bash('gh pr create', 'https://github.com/a/b/pull/3', { hookEvent: 'PreToolUse' })
      )
    ).toEqual([])
    expect(
      findingsFromHook(bash('gh pr create', 'https://github.com/a/b/pull/3', { taskId: undefined }))
    ).toEqual([])
  })
})
