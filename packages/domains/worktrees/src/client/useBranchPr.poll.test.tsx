// @vitest-environment jsdom
// The task PR poll (fake timers): re-reads every 30 s while the task is shown and the
// window focused; stops while the window is in the background and catches up on
// focus; after a failure it waits twice as long per failure in a row; when the hub
// says gh is not signed in on that computer, the timer stops until a change.
import type React from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, renderHook } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import type { Task } from '@slayzone/task-contracts'

let prAnswer: () => Promise<unknown> = async () => null
const calls: string[] = []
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
              if (name === 'getCurrentBranch') return Promise.resolve('feature')
              return prAnswer()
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

const { useBranchPr } = await import('./useBranchPr')

const task = { id: 't1', pr_url: null, has_worktree: false, has_base_dir: false } as Task
const prReads = () => calls.filter((c) => c === 'getPrForCheckout').length

let focused = true
function setFocus(next: boolean) {
  focused = next
  window.dispatchEvent(new Event(next ? 'focus' : 'blur'))
}

function setup() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const wrapper = ({ children }: { children: React.ReactNode }) => (
    <QueryClientProvider client={qc}>{children}</QueryClientProvider>
  )
  return renderHook(() => useBranchPr({ task, projectPath: '/repo', enabled: true }), { wrapper })
}

async function advance(ms: number) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms)
  })
}

beforeEach(() => {
  vi.useFakeTimers()
  calls.length = 0
  focused = true
  vi.spyOn(document, 'hasFocus').mockImplementation(() => focused)
  prAnswer = async () => null
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe('useBranchPr polling', () => {
  it('re-reads every 30 s while the window is focused', async () => {
    setup()
    await advance(0)
    expect(prReads()).toBe(1)
    await advance(30_000)
    expect(prReads()).toBe(2)
  })

  it('stops while the window is in the background, catches up on focus', async () => {
    setup()
    await advance(0)
    expect(prReads()).toBe(1)
    act(() => setFocus(false))
    await advance(5 * 60_000)
    expect(prReads()).toBe(1)
    act(() => setFocus(true))
    await advance(0)
    expect(prReads()).toBe(2)
  })

  it('backs off after failures in a row', async () => {
    prAnswer = async () => {
      throw new Error('network down')
    }
    setup()
    await advance(0)
    expect(prReads()).toBe(1)
    await advance(30_000)
    expect(prReads()).toBe(1) // 1 failure → 60 s
    await advance(30_000)
    expect(prReads()).toBe(2) // 2 failures → 120 s
    await advance(119_000)
    expect(prReads()).toBe(2)
    await advance(1_000)
    expect(prReads()).toBe(3)
  })

  it('stops the timer when gh is not signed in on the computer', async () => {
    prAnswer = async () => {
      throw Object.assign(new Error('not signed in'), { data: { appCode: 'GH_NOT_SIGNED_IN' } })
    }
    setup()
    await advance(0)
    expect(prReads()).toBe(1)
    await advance(60 * 60_000)
    expect(prReads()).toBe(1)
  })
})
