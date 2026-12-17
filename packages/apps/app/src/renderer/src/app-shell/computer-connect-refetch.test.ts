/**
 * Views backed by a computer (git panel, processes, AI config, turns, test panel,
 * usage, the file editor and workspace picker, terminal settings probes) answer
 * "connect a computer" until one is there — on the desktop, the seconds before the
 * local computer enrolls. When a computer connects they refetch, so nothing stays
 * stuck on that state; a disconnect refetches nothing. `onStatusChange` sends no
 * snapshot, so a connect that landed before the subscription started is caught by
 * refetching once it starts.
 */
import { describe, expect, it } from 'vitest'
import {
  COMPUTER_BACKED_KEYS,
  COMPUTER_BACKED_QUERIES,
  computerConnectRefetcher
} from './computer-connect-refetch'

function fakeClient() {
  const invalidated: unknown[] = []
  return {
    invalidated,
    client: {
      invalidateQueries: async (filter: unknown) => {
        invalidated.push(filter)
      }
    }
  }
}

describe('refetch on computer connect', () => {
  it('covers every view that refuses without a computer', () => {
    expect(COMPUTER_BACKED_QUERIES).toEqual(
      expect.arrayContaining([
        'worktrees',
        'processes',
        'aiConfig',
        'agentTurns',
        'testPanel',
        'usageAnalytics',
        'fileEditor',
        'workspace',
        'pty.testExecutionContext',
        'pty.agentsTest',
        // S1: the prompt sidebar and the sessions list read the computer's ledger.
        'agentPrompts',
        'agentSessions'
      ])
    )
    // S1: a task's worktree / custom folder (useTaskPath's own key, not a tRPC one):
    // an offline answer cached before the local computer enrolled must not stick.
    expect(COMPUTER_BACKED_KEYS).toContainEqual(['task-paths'])
    // S6: the worktree colours (useWorktreeColors' own key): a boot-time failure
    // must not leave them neutral until they age out.
    expect(COMPUTER_BACKED_KEYS).toContainEqual(['worktree-colors'])
  })

  it('a connect invalidates every computer-backed query', () => {
    const { client, invalidated } = fakeClient()
    const refetch = computerConnectRefetcher(client, (q) => [q])
    refetch.onData({ computerId: 'c1', connected: true })
    expect(invalidated).toEqual([
      ...COMPUTER_BACKED_QUERIES.map((q) => ({ queryKey: [q] })),
      ...COMPUTER_BACKED_KEYS.map((queryKey) => ({ queryKey }))
    ])
  })

  it('a disconnect refetches nothing', () => {
    const { client, invalidated } = fakeClient()
    computerConnectRefetcher(client, (q) => [q]).onData({ computerId: 'c1', connected: false })
    expect(invalidated).toEqual([])
  })

  it('waits for confirmed usability, then refetches without requiring reconnect', () => {
    const { client, invalidated } = fakeClient()
    const refetch = computerConnectRefetcher(client, (q) => [q])
    refetch.onData({ computerId: 'c1', connected: true, usable: false })
    expect(invalidated).toEqual([])
    refetch.onData({ computerId: 'c1', connected: true, usable: true })
    expect(invalidated).toHaveLength(COMPUTER_BACKED_QUERIES.length + COMPUTER_BACKED_KEYS.length)
  })

  it('the subscription starting refetches them too (a connect before it is never sent)', () => {
    const { client, invalidated } = fakeClient()
    computerConnectRefetcher(client, (q) => [q]).onStarted()
    expect(invalidated).toHaveLength(COMPUTER_BACKED_QUERIES.length + COMPUTER_BACKED_KEYS.length)
  })
})

describe('a resubscribe (the hub socket reopened)', () => {
  const ALL = COMPUTER_BACKED_QUERIES.length + COMPUTER_BACKED_KEYS.length
  const flush = () => new Promise((r) => setTimeout(r, 0))

  it('refetches nothing when the usable computers are the ones it knew', async () => {
    const { client, invalidated } = fakeClient()
    const refetch = computerConnectRefetcher(
      client,
      (q) => [q],
      async () => ['c1']
    )
    refetch.onStarted()
    await flush()
    expect(invalidated).toHaveLength(ALL)
    refetch.onStarted()
    await flush()
    expect(invalidated).toHaveLength(ALL)
  })

  it('refetches them all when a computer connected while it was away', async () => {
    const { client, invalidated } = fakeClient()
    let usable = ['c1']
    const refetch = computerConnectRefetcher(
      client,
      (q) => [q],
      async () => usable
    )
    refetch.onStarted()
    await flush()
    usable = ['c1', 'c2']
    refetch.onStarted()
    await flush()
    expect(invalidated).toHaveLength(2 * ALL)
  })

  it('knows the computers its events announced', async () => {
    const { client, invalidated } = fakeClient()
    let usable: string[] = []
    const refetch = computerConnectRefetcher(
      client,
      (q) => [q],
      async () => usable
    )
    refetch.onStarted()
    await flush()
    refetch.onData({ computerId: 'c1', connected: true })
    usable = ['c1']
    refetch.onStarted()
    await flush()
    expect(invalidated).toHaveLength(2 * ALL)
  })

  it('refetches them all when it cannot read which computers are usable', async () => {
    const { client, invalidated } = fakeClient()
    let fail = false
    const refetch = computerConnectRefetcher(
      client,
      (q) => [q],
      async () => (fail ? null : ['c1'])
    )
    refetch.onStarted()
    await flush()
    fail = true
    refetch.onStarted()
    await flush()
    expect(invalidated).toHaveLength(2 * ALL)
  })
})
