// @vitest-environment jsdom
// The PR tab never holds the panel on the gh install check: a linked PR the title
// chip already read shows on the first render, a branch PR is asked at once, and
// only a "gh not installed" answer replaces the panel.
import type React from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, renderHook, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import type { Task } from '@slayzone/task-contracts'
import type { GhPullRequest } from '../shared/types'

type Deferred<T> = { promise: Promise<T>; resolve: (v: T) => void }
function deferred<T>(): Deferred<T> {
  let resolve!: (v: T) => void
  const promise = new Promise<T>((res) => {
    resolve = res
  })
  return { promise, resolve }
}

const calls: string[] = []
let handlers: Record<string, (input: unknown) => Promise<unknown>> = {}
const procCache = new Map<string, object>()
const procs = new Proxy(
  {},
  {
    get: (_t, name: string) => {
      let p = procCache.get(name)
      if (!p) {
        p = {
          queryOptions: (input: unknown, opts?: object) => ({
            ...opts,
            queryKey: [name, input],
            queryFn: () => {
              calls.push(name)
              const h = handlers[name]
              if (!h) throw new Error(`unexpected read ${name}`)
              return h(input)
            }
          })
        }
        procCache.set(name, p)
      }
      return p
    }
  }
)
const trpc = { worktrees: procs }
vi.mock('./trpc', async () => (await import('./trpc.passthrough-mock')).trpcPassthroughMock())
vi.mock('@slayzone/transport/client', () => ({
  useHubId: () => null,
  useTRPC: () => trpc,
  useTRPCClient: () => ({})
}))
vi.mock('@slayzone/task/client/useTaskPath', () => ({
  useTaskPath: () => ({ state: 'ok', worktreePath: null, baseDir: null })
}))

const { usePullRequestTab } = await import('./usePullRequestTab')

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
const task = (over: Partial<Task> = {}) =>
  ({ id: 't1', pr_url: null, has_worktree: false, has_base_dir: false, ...over }) as Task

function setup(t: Task, qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })) {
  const wrapper = ({ children }: { children: React.ReactNode }) => (
    <QueryClientProvider client={qc}>{children}</QueryClientProvider>
  )
  return renderHook(
    () =>
      usePullRequestTab({
        task: t,
        projectPath: '/repo',
        visible: true,
        onUpdateTask: async () => t,
        onTaskUpdated: () => undefined
      }),
    { wrapper }
  )
}

afterEach(() => {
  cleanup()
  calls.length = 0
  handlers = {}
})

describe('usePullRequestTab: no gate before the PR', () => {
  it('a linked PR already read (the chip) is there on the first render, gh check pending', () => {
    const gh = deferred<boolean>()
    handlers = { checkGhInstalled: () => gh.promise, getPrByUrl: async () => pr }
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    qc.setQueryData(['getPrByUrl', { repoPath: '/repo', url: pr.url }], pr)
    const hook = setup(task({ pr_url: pr.url }), qc)
    expect(hook.result.current.pr?.number).toBe(42)
    expect(hook.result.current.loading).toBe(false)
  })

  it("a branch PR is asked at once, not after gh's install check", async () => {
    handlers = {
      checkGhInstalled: () => new Promise(() => {}),
      getCurrentBranch: async () => 'feature',
      getPrForCheckout: async () => pr
    }
    const hook = setup(task())
    await waitFor(() => expect(hook.result.current.pr?.number).toBe(42))
    expect(hook.result.current.ghInstalled).toBeNull()
  })

  it('a linked PR whose re-read fails keeps the last PR (no blink to the bare link)', async () => {
    let answer: GhPullRequest | null = pr
    handlers = { checkGhInstalled: async () => true, getPrByUrl: async () => answer }
    const hook = setup(task({ pr_url: pr.url }))
    await waitFor(() => expect(hook.result.current.pr?.number).toBe(42))
    answer = null
    await hook.result.current.refreshPr()
    expect(hook.result.current.pr?.number).toBe(42)
  })

  it('gh not installed is reported', async () => {
    handlers = { checkGhInstalled: async () => false, getPrByUrl: async () => null }
    const hook = setup(task({ pr_url: pr.url }))
    await waitFor(() => expect(hook.result.current.ghInstalled).toBe(false))
  })
})
