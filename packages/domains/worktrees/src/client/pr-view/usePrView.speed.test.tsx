// @vitest-environment jsdom
// The PR panel's reads never wait on each other: the detail shows as soon as its
// first-page read lands — not after the "behind base" compare, not after a big PR's
// further pages (asked only when the first read says it is incomplete). A prefetch
// fills the very keys the panel reads, so a prefetched panel shows with no fetch.
import type React from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, renderHook, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider, skipToken } from '@tanstack/react-query'
import type { GhPrDetailRead, GhPullRequest } from '../../shared/types'

type Deferred<T> = { promise: Promise<T>; resolve: (v: T) => void }
function deferred<T>(): Deferred<T> {
  let resolve!: (v: T) => void
  const promise = new Promise<T>((res) => {
    resolve = res
  })
  return { promise, resolve }
}

/** Every query call by procedure name; a test answers with `handlers`. */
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
                },
          mutationOptions: () => ({ mutationFn: async () => undefined })
        }
        procCache.set(name, p)
      }
      return p
    }
  }
)
const trpc = { worktrees: procs }
vi.mock('../trpc', async () => (await import('../trpc.passthrough-mock')).trpcPassthroughMock())
vi.mock('@slayzone/transport/client', () => ({
  useHubId: () => null,
  useTRPC: () => trpc,
  useTRPCClient: () => ({})
}))

const { usePrView, prefetchPrView } = await import('./usePrView')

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

const read = (over: Partial<GhPrDetailRead> = {}): GhPrDetailRead => ({
  ...pr,
  id: 'PR_42',
  headRefOid: 'ccc3333',
  additions: 1,
  deletions: 0,
  changedFiles: 1,
  mergeable: 'MERGEABLE',
  mergeStateStatus: 'CLEAN',
  autoMerge: null,
  labels: [],
  reviewers: [],
  checks: [],
  commits: [],
  threads: [],
  files: [{ path: 'a.ts', additions: 1, deletions: 0, viewed: 'UNVIEWED' }],
  viewerLogin: 'me',
  complete: true,
  ...over
})

function setup(qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })) {
  const wrapper = ({ children }: { children: React.ReactNode }) => (
    <QueryClientProvider client={qc}>{children}</QueryClientProvider>
  )
  const hook = renderHook(
    () =>
      usePrView({ pr, projectPath: '/repo', visible: true, onRefreshPr: async () => undefined }),
    { wrapper }
  )
  return { qc, hook }
}

const pagesOf = (name: string) =>
  calls.filter((c) => c.name === name).map((c) => (c.input as { pages?: string }).pages)

afterEach(() => {
  cleanup()
  calls.length = 0
  handlers = {}
})

describe('usePrView: nothing waits on anything else', () => {
  it('shows the detail before the behind-base compare answers, then fills it in', async () => {
    const behind = deferred<number | null>()
    handlers = {
      getPrDetail: async () => read(),
      getPrComments: async () => [],
      getPrBehindBy: () => behind.promise
    }
    const { hook } = setup()
    await waitFor(() => expect(hook.result.current.detail?.number).toBe(42))
    // All three asked at once, from the PR the panel was handed.
    expect(calls.map((c) => c.name).sort()).toEqual([
      'getPrBehindBy',
      'getPrComments',
      'getPrDetail'
    ])
    expect(calls.find((c) => c.name === 'getPrBehindBy')?.input).toMatchObject({
      prNumber: 42,
      headRefName: 'feature'
    })
    expect(hook.result.current.detail?.behindBy).toBeNull()
    await act(async () => behind.resolve(3))
    await waitFor(() => expect(hook.result.current.detail?.behindBy).toBe(3))
  })

  it('a fork head or a closed PR asks no compare', async () => {
    handlers = { getPrDetail: async () => read(), getPrComments: async () => [] }
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    const wrapper = ({ children }: { children: React.ReactNode }) => (
      <QueryClientProvider client={qc}>{children}</QueryClientProvider>
    )
    for (const over of [{ isCrossRepository: true }, { state: 'MERGED' as const }]) {
      const hook = renderHook(
        () =>
          usePrView({
            pr: { ...pr, ...over },
            projectPath: '/repo',
            visible: true,
            onRefreshPr: async () => undefined
          }),
        { wrapper }
      )
      await waitFor(() => expect(hook.result.current.detail?.number).toBe(42))
      hook.unmount()
    }
    expect(calls.some((c) => c.name === 'getPrBehindBy')).toBe(false)
  })

  it('a complete first read is the whole read: no second one', async () => {
    handlers = {
      getPrDetail: async () => read(),
      getPrComments: async () => [],
      getPrBehindBy: async () => 0
    }
    const { hook } = setup()
    await waitFor(() => expect(hook.result.current.detail?.number).toBe(42))
    expect(pagesOf('getPrDetail')).toEqual(['first'])
    expect(hook.result.current.partial).toBe(false)
  })

  it('an incomplete first read shows at once, marked partial, until the full read lands', async () => {
    const all = deferred<GhPrDetailRead>()
    const many = Array.from({ length: 150 }, (_, i) => ({
      path: `f${i}.ts`,
      additions: 1,
      deletions: 0,
      viewed: 'UNVIEWED' as const
    }))
    handlers = {
      getPrDetail: (input) =>
        (input as { pages?: string }).pages === 'first'
          ? Promise.resolve(read({ complete: false, files: many.slice(0, 100) }))
          : all.promise,
      getPrComments: async () => [],
      getPrBehindBy: async () => 0
    }
    const { hook } = setup()
    await waitFor(() => expect(hook.result.current.detail?.files).toHaveLength(100))
    expect(hook.result.current.partial).toBe(true)
    await waitFor(() => expect(pagesOf('getPrDetail')).toEqual(['first', 'all']))
    await act(async () => all.resolve(read({ files: many })))
    await waitFor(() => expect(hook.result.current.detail?.files).toHaveLength(150))
    expect(hook.result.current.partial).toBe(false)
  })

  it('a prefetched panel shows on its first render, with no fetch of its own', async () => {
    handlers = {
      getPrDetail: async () => read(),
      getPrComments: async () => [],
      getPrBehindBy: async () => 2
    }
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: 5_000 } } })
    prefetchPrView(qc, trpc as never, '/repo', pr)
    await waitFor(() => expect(calls).toHaveLength(3))
    calls.length = 0
    const { hook } = setup(qc)
    expect(hook.result.current.detail?.number).toBe(42)
    expect(hook.result.current.detail?.behindBy).toBe(2)
    expect(calls).toHaveLength(0)
  })
})
