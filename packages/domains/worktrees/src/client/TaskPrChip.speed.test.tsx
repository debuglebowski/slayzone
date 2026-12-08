// @vitest-environment jsdom
// The title chip lives in every open task tab, hidden ones too. It polls its PR
// only while its tab is on screen, catches up at once when the tab is revealed,
// and — on screen, Pull request panel closed — warms the panel's reads so opening
// the panel shows the PR without a wait.
import type React from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, renderHook } from '@testing-library/react'
import { QueryClient, QueryClientProvider, skipToken } from '@tanstack/react-query'
import type { Task } from '@slayzone/task-contracts'
import type { GhPullRequest } from '../shared/types'

const calls: Array<{ name: string; input: unknown }> = []
let handlers: Record<string, (input: unknown) => Promise<unknown>> = {}
const procCache = new Map<string, object>()
const procs = new Proxy(
  {},
  {
    get: (_t, name: string) => {
      let p = procCache.get(name)
      if (!p) {
        p = {
          queryOptions: (input: unknown, opts?: object) =>
            input === skipToken
              ? { ...opts, queryKey: [name, 'skip'], queryFn: skipToken }
              : {
                  ...opts,
                  queryKey: [name, input],
                  queryFn: () => {
                    calls.push({ name, input })
                    const h = handlers[name]
                    if (!h) throw new Error(`unexpected read ${name}`)
                    return h(input)
                  }
                }
        }
        procCache.set(name, p)
      }
      return p
    }
  }
)
const trpc = { worktrees: procs }
let hasPrDetail: boolean | undefined = true
vi.mock('./useHubFeature', () => ({
  useHubFeature: (feature: string) => (feature === 'pr-detail' ? hasPrDetail : undefined)
}))
vi.mock('./trpc', async () => (await import('./trpc.passthrough-mock')).trpcPassthroughMock())
vi.mock('@slayzone/transport/client', () => ({
  useHubId: () => null,
  useTRPC: () => trpc,
  useTRPCClient: () => ({})
}))
vi.mock('@slayzone/file-editor/client/workspace-target', () => ({
  WorkspaceTargetProvider: ({ children }: { children: React.ReactNode }) => children,
  useWorkspaceTarget: () => ({})
}))
vi.mock('@slayzone/task/client/useTaskPath', () => ({
  useTaskPath: () => ({ state: 'ok', worktreePath: null, baseDir: null })
}))

const { useTaskPr } = await import('./TaskPrChip')

const pr: GhPullRequest = {
  number: 42,
  title: 'Add thing',
  body: '',
  url: 'https://github.com/o/r/pull/42',
  state: 'OPEN',
  headRefName: 'feature',
  baseRefName: 'main',
  isCrossRepository: false,
  isDraft: false,
  author: 'alice',
  createdAt: '2026-12-01T08:00:00Z',
  reviewDecision: '',
  statusCheckRollup: ''
}
const linkedTask = { id: 't1', pr_url: pr.url, has_worktree: false, has_base_dir: false } as Task

function setup(initial: { visible: boolean; active?: boolean }) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: 5_000 } } })
  const wrapper = ({ children }: { children: React.ReactNode }) => (
    <QueryClientProvider client={qc}>{children}</QueryClientProvider>
  )
  return renderHook(
    ({ visible, active }: { visible: boolean; active?: boolean }) =>
      useTaskPr(linkedTask, '/repo', visible, active ?? false),
    { wrapper, initialProps: initial }
  )
}

const count = (name: string) => calls.filter((c) => c.name === name).length
const tick = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)))

beforeEach(() => {
  hasPrDetail = true
  vi.useFakeTimers()
  handlers = {
    getPrByUrl: async () => pr,
    hasGithubRemote: async () => true,
    getPrDetail: async () => ({}),
    getPrComments: async () => [],
    getPrBehindBy: async () => 0
  }
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
  calls.length = 0
})

describe('TaskPrChip: polls only on screen', () => {
  it('a hidden tab reads its PR once, then not again', async () => {
    setup({ visible: false })
    await tick(0)
    expect(count('getPrByUrl')).toBe(1)
    await tick(95_000)
    expect(count('getPrByUrl')).toBe(1)
  })

  it('an on-screen tab re-reads every 30s', async () => {
    setup({ visible: true, active: true })
    await tick(0)
    await tick(61_000)
    expect(count('getPrByUrl')).toBe(3)
  })

  it('revealed after going stale while hidden: re-read at once', async () => {
    const hook = setup({ visible: false })
    await tick(0)
    await tick(40_000)
    expect(count('getPrByUrl')).toBe(1)
    hook.rerender({ visible: true, active: true })
    await tick(0)
    expect(count('getPrByUrl')).toBe(2)
  })
})

describe('TaskPrChip: warms the Pull request panel', () => {
  it('on screen with the panel closed: the panel reads are prefetched', async () => {
    setup({ visible: true })
    await tick(0)
    expect(count('getPrDetail')).toBe(0)
    await tick(1_000)
    expect(calls.find((c) => c.name === 'getPrDetail')?.input).toMatchObject({
      prNumber: 42,
      pages: 'first'
    })
    expect(count('getPrComments')).toBe(1)
    expect(count('getPrBehindBy')).toBe(1)
  })

  it('hidden, or the panel already open: no prefetch', async () => {
    const hidden = setup({ visible: false })
    await tick(2_000)
    hidden.unmount()
    setup({ visible: true, active: true })
    await tick(2_000)
    expect(count('getPrDetail')).toBe(0)
  })

  it("a hub without the panel's reads ('pr-detail'): no prefetch, and none while it is asked", async () => {
    for (const answer of [false, undefined]) {
      hasPrDetail = answer
      const h = setup({ visible: true })
      await tick(2_000)
      h.unmount()
    }
    expect(count('getPrDetail')).toBe(0)
    expect(count('getPrBehindBy')).toBe(0)
    expect(count('getPrByUrl')).toBeGreaterThan(0)
  })
})
