// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, render } from '@testing-library/react'
import { QueryClient, QueryClientProvider, QueryObserver } from '@tanstack/react-query'
import { createTrpcTest } from '@slayzone/transport/testing'
import {
  __resetTaskScopedQueriesForTest,
  dropTaskScopedQueries,
  refreshTaskScopedQueries,
  taskIdOfScopedQuery,
  useTaskScopedQueriesFreshOnReveal,
  useTaskScopedQueriesFreshOnTasksChanged
} from './taskScopedQueries'

// tRPC v11 query keys: [path segments, { input, type }].
const key = (path: string, input: Record<string, unknown>) => [
  path.split('.'),
  { input, type: 'query' }
]

function Pane({ taskId, visible }: { taskId: string; visible: boolean }) {
  useTaskScopedQueriesFreshOnReveal(taskId, visible)
  return null
}

/** A query with one live observer (as a mounted hook would hold), counting fetches. */
function observe(qc: QueryClient, queryKey: unknown[]) {
  const fn = vi.fn(async () => ['row'])
  const obs = new QueryObserver(qc, { queryKey, queryFn: fn })
  const unsub = obs.subscribe(() => undefined)
  return { fn, unsub }
}

const settle = () => act(() => new Promise((r) => setTimeout(r, 0)))

describe('taskScopedQueries', () => {
  afterEach(() => __resetTaskScopedQueriesForTest())

  it('identifies per-task queries by tRPC path + task input field', () => {
    expect(taskIdOfScopedQuery(key('tags.getForTask', { taskId: 't1' }))).toBe('t1')
    expect(taskIdOfScopedQuery(key('task.getSubTasks', { parentId: 'p1' }))).toBe('p1')
    expect(taskIdOfScopedQuery(key('artifacts.getByTask', { taskId: 't2' }))).toBe('t2')
    expect(taskIdOfScopedQuery(key('artifacts.foldersGetByTask', { taskId: 't3' }))).toBe('t3')
    expect(taskIdOfScopedQuery(key('task.get', { id: 't1' }))).toBe('t1')
    expect(taskIdOfScopedQuery(key('settings.get', { key: 'board' }))).toBeNull()
    expect(taskIdOfScopedQuery(key('settings.get', { key: 'x' }))).toBeNull()
    expect(taskIdOfScopedQuery(key('artifacts.linksByTask', { taskId: 't4' }))).toBe('t4')
  })

  it("refetches a task's linked entries when the task they belong to changes", async () => {
    const qc = new QueryClient()
    const queryKey = key('artifacts.linksByTask', { taskId: 'child' })
    const fn = vi.fn(async () => ({
      links: [{ source_task_id: 'parent' }],
      artifacts: [],
      folders: []
    }))
    const obs = new QueryObserver(qc, { queryKey, queryFn: fn })
    const unsub = obs.subscribe(() => undefined)
    await settle()
    fn.mockClear()
    await refreshTaskScopedQueries(qc, ['parent'])
    expect(fn).toHaveBeenCalledTimes(1)
    await refreshTaskScopedQueries(qc, ['unrelated'])
    expect(fn).toHaveBeenCalledTimes(1)
    unsub()
  })

  it('refetches only the queries showing what changed (`kinds`): 1 read, not 8', async () => {
    const qc = new QueryClient()
    const all = [
      observe(qc, key('task.get', { id: 'a' })),
      observe(qc, key('tags.getForTask', { taskId: 'a' })),
      observe(qc, key('task.getSubTasks', { parentId: 'a' })),
      observe(qc, key('artifacts.getByTask', { taskId: 'a' })),
      observe(qc, key('artifacts.foldersGetByTask', { taskId: 'a' })),
      observe(qc, key('artifacts.linksByTask', { taskId: 'a' })),
      observe(qc, key('reports.listForTask', { taskId: 'a' })),
      observe(qc, key('findings.listForTask', { taskId: 'a' }))
    ]
    await settle()
    const calls = (): number[] => all.map((o) => o.fn.mock.calls.length)
    const reset = (): void => all.forEach((o) => o.fn.mockClear())
    reset()
    await refreshTaskScopedQueries(qc, ['a'], ['reports'])
    expect(calls()).toEqual([0, 0, 0, 0, 0, 0, 1, 0])
    reset()
    await refreshTaskScopedQueries(qc, ['a'], ['row'])
    expect(calls()).toEqual([1, 0, 1, 0, 0, 0, 0, 0])
    reset()
    await refreshTaskScopedQueries(qc, ['a'], ['artifacts', 'findings'])
    expect(calls()).toEqual([0, 0, 0, 1, 1, 1, 0, 1])
    reset()
    await refreshTaskScopedQueries(qc, ['a'], ['tags'])
    expect(calls()).toEqual([0, 1, 0, 0, 0, 0, 0, 0])
    reset()
    // Unknown kinds (an older hub, a writer that cannot say): every one, as before.
    await refreshTaskScopedQueries(qc, ['a'], null)
    expect(calls()).toEqual([1, 1, 1, 1, 1, 1, 1, 1])
    reset()
    await refreshTaskScopedQueries(qc, ['a'])
    expect(calls()).toEqual([1, 1, 1, 1, 1, 1, 1, 1])
    for (const o of all) o.unsub()
  })

  it("refreshes a linked list on its source task's row change (titles), not its reports", async () => {
    const qc = new QueryClient()
    const fn = vi.fn(async () => ({
      links: [{ source_task_id: 'src' }],
      artifacts: [],
      folders: []
    }))
    const obs = new QueryObserver(qc, {
      queryKey: key('artifacts.linksByTask', { taskId: 'child' }),
      queryFn: fn
    })
    const unsub = obs.subscribe(() => undefined)
    await settle()
    fn.mockClear()
    await refreshTaskScopedQueries(qc, ['src'], ['reports'])
    expect(fn).not.toHaveBeenCalled()
    await refreshTaskScopedQueries(qc, ['src'], ['row'])
    expect(fn).toHaveBeenCalledTimes(1)
    unsub()
  })

  it('refetches only the named tasks', async () => {
    const qc = new QueryClient()
    const a = observe(qc, key('tags.getForTask', { taskId: 'a' }))
    const b = observe(qc, key('tags.getForTask', { taskId: 'b' }))
    await settle()
    a.fn.mockClear()
    b.fn.mockClear()
    await refreshTaskScopedQueries(qc, ['a'])
    expect(a.fn).toHaveBeenCalledTimes(1)
    expect(b.fn).not.toHaveBeenCalled()
    a.unsub()
    b.unsub()
  })

  it('defers a hidden tab until it is revealed, then refetches it once', async () => {
    const qc = new QueryClient()
    const sub = observe(qc, key('task.getSubTasks', { parentId: 'h' }))
    const vis = observe(qc, key('artifacts.getByTask', { taskId: 'v' }))
    const ui = render(
      <QueryClientProvider client={qc}>
        <Pane taskId="h" visible={false} />
        <Pane taskId="v" visible={true} />
      </QueryClientProvider>
    )
    await settle()
    sub.fn.mockClear()
    vis.fn.mockClear()

    await act(() => refreshTaskScopedQueries(qc, null))
    expect(vis.fn).toHaveBeenCalledTimes(1) // on screen → now
    expect(sub.fn).not.toHaveBeenCalled() // hidden → deferred
    expect(qc.getQueryState(key('task.getSubTasks', { parentId: 'h' }))?.isInvalidated).toBe(true)

    ui.rerender(
      <QueryClientProvider client={qc}>
        <Pane taskId="h" visible={true} />
        <Pane taskId="v" visible={true} />
      </QueryClientProvider>
    )
    await settle()
    expect(sub.fn).toHaveBeenCalledTimes(1) // revealed → fresh

    // Revealing again with nothing stale costs nothing.
    ui.rerender(
      <QueryClientProvider client={qc}>
        <Pane taskId="h" visible={false} />
        <Pane taskId="v" visible={true} />
      </QueryClientProvider>
    )
    ui.rerender(
      <QueryClientProvider client={qc}>
        <Pane taskId="h" visible={true} />
        <Pane taskId="v" visible={true} />
      </QueryClientProvider>
    )
    await settle()
    expect(sub.fn).toHaveBeenCalledTimes(1)
    sub.unsub()
    vis.unsub()
    ui.unmount()
  })
})

// A renderer without the app shell (a task's own window) gets no board refresh, so
// nothing refreshed its per-task queries: an artifact the CLI created never showed in
// that window's open Artifacts panel until Reload (e2e 146).
describe('dropTaskScopedQueries', () => {
  it("drops a closed tab's per-task queries, so a reopened tab loads them fresh", () => {
    const qc = new QueryClient()
    const own = key('task.get', { id: 't1' })
    const ownArtifacts = key('artifacts.getByTask', { taskId: 't1' })
    const other = key('task.get', { id: 't2' })
    const unscoped = key('settings.get', { key: 'x' })
    for (const k of [own, ownArtifacts, other, unscoped]) qc.setQueryData(k, ['row'])

    dropTaskScopedQueries(qc, 't1')

    expect(qc.getQueryData(own)).toBeUndefined()
    expect(qc.getQueryData(ownArtifacts)).toBeUndefined()
    expect(qc.getQueryData(other)).toEqual(['row'])
    expect(qc.getQueryData(unscoped)).toEqual(['row'])
  })

  it('keeps a query something still reads (the task shown elsewhere, e.g. a view panel)', async () => {
    const qc = new QueryClient()
    const own = key('task.get', { id: 't1' })
    const { unsub } = observe(qc, own)
    await settle()

    dropTaskScopedQueries(qc, 't1')

    expect(qc.getQueryData(own)).toEqual(['row'])
    unsub()
  })
})

describe('useTaskScopedQueriesFreshOnTasksChanged', () => {
  afterEach(() => __resetTaskScopedQueriesForTest())

  function Listener() {
    useTaskScopedQueriesFreshOnTasksChanged()
    return null
  }

  it("refetches this renderer's per-task queries on every tasks-changed event", async () => {
    let emit: ((data: unknown) => void) | null = null
    const trpc = createTrpcTest({
      subscriptions: {
        'notify.onTasksChanged': (_input, e) => {
          emit = e
          return () => {
            emit = null
          }
        }
      }
    })
    const artifacts = observe(trpc.queryClient, key('artifacts.getByTask', { taskId: 't1' }))
    const other = observe(trpc.queryClient, key('settings.get', { key: 'other' }))
    render(<Listener />, { wrapper: trpc.wrapper })
    await settle()
    expect(emit).not.toBeNull()
    artifacts.fn.mockClear()
    other.fn.mockClear()

    // Unknown scope (a CLI/REST write), then one that names an unrelated task: the
    // window cannot tell a child of its task from any other, so both refresh it.
    await act(async () => emit?.(undefined))
    await settle()
    expect(artifacts.fn).toHaveBeenCalledTimes(1)
    await act(async () => emit?.({ taskIds: ['someone-else'] }))
    await settle()
    expect(artifacts.fn).toHaveBeenCalledTimes(2)
    expect(other.fn, 'only per-task queries').not.toHaveBeenCalled()
    artifacts.unsub()
    other.unsub()
  })

  it('an event naming only off-row kinds refreshes just those queries of its tasks', async () => {
    let emit: ((data: unknown) => void) | null = null
    let input: unknown = null
    const trpc = createTrpcTest({
      subscriptions: {
        'notify.onTasksChanged': (i, e) => {
          input = i
          emit = e
          return () => {
            emit = null
          }
        }
      }
    })
    const row = observe(trpc.queryClient, key('task.get', { id: 't1' }))
    const artifacts = observe(trpc.queryClient, key('artifacts.getByTask', { taskId: 't1' }))
    render(<Listener />, { wrapper: trpc.wrapper })
    await settle()
    expect(input).toEqual({ changeKinds: true })
    row.fn.mockClear()
    artifacts.fn.mockClear()
    await act(async () => emit?.({ taskIds: ['t1'], kinds: ['artifacts'] }))
    await settle()
    expect(artifacts.fn).toHaveBeenCalledTimes(1)
    expect(row.fn).not.toHaveBeenCalled()
    await act(async () => emit?.({ taskIds: ['other'], kinds: ['reports'] }))
    await settle()
    expect(artifacts.fn).toHaveBeenCalledTimes(1)
    row.unsub()
    artifacts.unsub()
  })
})
