/**
 * Hooks → task findings on the computer: a PR the agent opened with `gh pr create`.
 */
import { describe, expect, it } from 'vitest'
import type { ResolvedAgentHook } from '@slayzone/terminal-contracts'
import {
  branchSwitchFromHook,
  createBranchMemory,
  createWorktreeMemory,
  findingsFromHook,
  urlsFromHook,
  worktreesFromHook
} from './agent-findings'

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

describe('branchSwitchFromHook', () => {
  const prompt = (over: Partial<ResolvedAgentHook> = {}) =>
    ({
      agentId: 'claude-code',
      mode: 'claude-code',
      hookEvent: 'UserPromptSubmit',
      taskId: 'task-1',
      sessionId: 'sess-1',
      cwd: '/p',
      raw: {},
      ...over
    }) as ResolvedAgentHook
  const reader = (branches: string[]) => {
    const seq = [...branches]
    return async () => ({ current: seq.shift() ?? null, previous: null })
  }

  it('a git switch that changed the branch since the turn began → a finding', async () => {
    const memory = createBranchMemory()
    const read = reader(['main', 'feat/x'])
    expect(await branchSwitchFromHook(prompt(), memory, read)).toEqual([])
    expect(
      await branchSwitchFromHook(bash('git checkout -b feat/x', '', { cwd: '/p' }), memory, read)
    ).toEqual([
      {
        kind: 'branch_switch',
        source: 'hook',
        payload: { branch: 'feat/x', from: 'main', folder: '/p' }
      }
    ])
  })

  it('no finding when the branch did not change, or for other commands', async () => {
    const memory = createBranchMemory()
    const read = reader(['main', 'main'])
    await branchSwitchFromHook(prompt(), memory, read)
    expect(
      await branchSwitchFromHook(bash('git checkout -- a.txt', '', { cwd: '/p' }), memory, read)
    ).toEqual([])
    expect(await branchSwitchFromHook(bash('ls', '', { cwd: '/p' }), memory, reader([]))).toEqual(
      []
    )
  })

  it('a switch with no branch seen before falls back to git’s previous branch', async () => {
    const memory = createBranchMemory()
    const read = async () => ({ current: 'feat/y', previous: 'main' })
    expect(
      await branchSwitchFromHook(bash('git switch -c feat/y', '', { cwd: '/p' }), memory, read)
    ).toEqual([
      {
        kind: 'branch_switch',
        source: 'hook',
        payload: { branch: 'feat/y', from: 'main', folder: '/p' }
      }
    ])
  })

  it('a detached HEAD is no branch switch', async () => {
    const memory = createBranchMemory()
    const read = async () => ({ current: 'HEAD', previous: 'main' })
    expect(
      await branchSwitchFromHook(bash('git checkout abc123', '', { cwd: '/p' }), memory, read)
    ).toEqual([])
  })
})

describe('worktreesFromHook', () => {
  const prompt = () =>
    ({
      agentId: 'claude-code',
      mode: 'claude-code',
      hookEvent: 'UserPromptSubmit',
      taskId: 'task-1',
      sessionId: 'sess-1',
      cwd: '/p',
      raw: {}
    }) as ResolvedAgentHook
  const main = { path: '/p', branch: 'main', isMain: true }
  const lister = (...lists: { path: string; branch?: string; isMain?: boolean }[][]) => {
    const seq = [...lists]
    return async () => seq.shift() ?? null
  }
  const none = async () => ({})

  it('a worktree the agent added since the turn began → a finding with its parent', async () => {
    const memory = createWorktreeMemory()
    const list = lister([main], [main, { path: '/wt/x', branch: 'x' }])
    expect(await worktreesFromHook(prompt(), memory, list, none)).toEqual([])
    expect(
      await worktreesFromHook(
        bash('git worktree add ../wt/x -b x', '', { cwd: '/p' }),
        memory,
        list,
        none
      )
    ).toEqual([
      {
        kind: 'worktree',
        source: 'hook',
        payload: { path: '/wt/x', branch: 'x', parent: 'main' }
      }
    ])
  })

  it('skips agent-tool worktrees and ones a task already links', async () => {
    const memory = createWorktreeMemory()
    const list = lister(
      [main],
      [
        main,
        { path: '/p/.claude/worktrees/agent-a1b2', branch: 'worktree-agent-a1b2' },
        { path: '/wt/linked', branch: 'l' }
      ]
    )
    await worktreesFromHook(prompt(), memory, list, none)
    expect(
      await worktreesFromHook(
        bash('git worktree add ../wt/linked', '', { cwd: '/p' }),
        memory,
        list,
        async () => ({
          '/wt/linked': 'other-task'
        })
      )
    ).toEqual([])
  })

  it('EnterWorktree (Claude’s own worktree tool) counts too; other tools do not', async () => {
    const memory = createWorktreeMemory()
    const list = lister(
      [main],
      [main, { path: '/p/.claude/worktrees/fix', branch: 'worktree-fix' }]
    )
    await worktreesFromHook(prompt(), memory, list, none)
    const enter = {
      ...bash('', ''),
      cwd: '/p',
      raw: { tool_name: 'EnterWorktree', tool_input: { name: 'fix' } }
    } as ResolvedAgentHook
    expect(await worktreesFromHook(enter, memory, list, none)).toHaveLength(1)
    expect(await worktreesFromHook(bash('ls', '', { cwd: '/p' }), memory, lister(), none)).toEqual(
      []
    )
  })

  it('without a list from the turn start: only worktrees the command names', async () => {
    const memory = createWorktreeMemory()
    const list = lister([main, { path: '/wt/old', branch: 'o' }, { path: '/wt/new', branch: 'n' }])
    expect(
      await worktreesFromHook(
        bash('git worktree add /wt/new', '', { cwd: '/p' }),
        memory,
        list,
        none
      )
    ).toEqual([
      {
        kind: 'worktree',
        source: 'hook',
        payload: { path: '/wt/new', branch: 'n', parent: 'main' }
      }
    ])
  })
})

describe('urlsFromHook', () => {
  const stop = (message: unknown, over: Partial<ResolvedAgentHook> = {}) =>
    ({
      agentId: 'claude-code',
      mode: 'claude-code',
      hookEvent: 'Stop',
      taskId: 'task-1',
      raw: { last_assistant_message: message },
      ...over
    }) as ResolvedAgentHook

  it('the last message: every link, classified', () => {
    expect(
      urlsFromHook(
        stop(
          'Running on http://localhost:5173. Fixes https://github.com/acme/app/issues/4, docs: https://react.dev/learn.'
        )
      ).map((f) => f.kind === 'url' && f.payload)
    ).toEqual([
      { url: 'http://localhost:5173', category: 'local' },
      { url: 'https://github.com/acme/app/issues/4', category: 'issue' },
      { url: 'https://react.dev/learn', category: 'other' }
    ])
  })

  it("Codex's turn-complete message too", () => {
    expect(
      urlsFromHook(
        stop(undefined, {
          agentId: 'codex',
          hookEvent: 'agent-turn-complete',
          raw: { 'last-assistant-message': 'See https://linear.app/acme/issue/ENG-1' }
        })
      )
    ).toHaveLength(1)
  })

  it('Bash output: local, issue and PR links only', () => {
    expect(
      urlsFromHook(
        bash(
          'gh issue create -t x',
          'https://github.com/acme/app/issues/9\nnpm notice https://docs.npmjs.com/cli\nLocal: http://127.0.0.1:3000/'
        )
      ).map((f) => f.kind === 'url' && f.payload.url)
    ).toEqual(['https://github.com/acme/app/issues/9', 'http://127.0.0.1:3000'])
  })

  it('leaves out the PR the agent opened, and hooks without a task', () => {
    expect(
      urlsFromHook(stop('Opened https://github.com/acme/app/pull/3'), [
        'https://github.com/acme/app/pull/3'
      ])
    ).toEqual([])
    expect(urlsFromHook(stop('https://x.dev', { taskId: undefined }))).toEqual([])
    expect(urlsFromHook(stop(42))).toEqual([])
  })
})
