// @vitest-environment jsdom
// A socket that dropped catches its board up with what changed meanwhile
// (`task.loadBoardChanges`), not the whole board (MBs) — on a hub with board revisions.
// A hub without them (0.48.0) reloads the whole board as before.
import { afterEach, expect, it, vi } from 'vitest'
import { cleanup, renderHook, waitFor } from '@testing-library/react'
import type { Task } from '@slayzone/task-contracts'
import { createTrpcTest } from '@slayzone/transport/testing'

type Listener = { next: (s: { state: string }) => void }
/** A hub socket's connection state, as `watchReopen` reads it. */
function socketState() {
  let state = { state: 'pending' }
  const listeners = new Set<Listener>()
  return {
    get: () => state,
    subscribe: (l: Listener) => {
      listeners.add(l)
      return { unsubscribe: () => listeners.delete(l) }
    },
    set(next: string) {
      state = { state: next }
      for (const l of listeners) l.next(state)
    }
  }
}
const socket = socketState()
const remoteSocket = socketState()

vi.mock('@slayzone/transport/client', async (importOriginal) => {
  const real = await importOriginal<Record<string, unknown>>()
  return {
    ...real,
    electronBootstrap: { bootMark: () => undefined, dataReady: () => undefined },
    useFederationOrNull: () => fed
  }
})
let fed: unknown = null

const { useTasksData } = await import('./useTasksData')

const task = (id: string, title = id): Task =>
  ({ id, title, project_id: 'p', status: 'inbox', order: 0, created_at: '2026-01-01' }) as Task

function hubTest(opts: { revisions: boolean; prefix?: string }) {
  const p = opts.prefix ?? ''
  const calls = { board: 0, changes: [] as unknown[] }
  let emit: ((e: unknown) => void) | null = null
  const t = createTrpcTest({
    procedures: {
      'task.loadBoardData': () => {
        calls.board++
        return {
          tasks: [task(`${p}a`), task(`${p}b`)],
          projects: [],
          tags: [],
          taskTags: {},
          blockedTaskIds: [],
          archivedExcluded: true,
          ...(opts.revisions ? { epoch: 'e1', revision: 3 } : {})
        }
      },
      'task.loadBoardChanges': (input) => {
        calls.changes.push(input)
        return {
          epoch: 'e1',
          revision: 8,
          taskIds: [`${p}a`],
          parts: [],
          tasks: [task(`${p}a`, `${p}a2`)],
          taskTags: {},
          blockedTaskIds: [],
          nextTaskIds: { [`${p}a`]: `${p}b` }
        }
      },
      'task.loadBoardRows': () => ({
        tasks: [task(`${p}b`, `${p}b2`)],
        taskTags: {},
        blockedTaskIds: [],
        nextTaskIds: { [`${p}b`]: null }
      }),
      'projectGroups.list': () => [],
      'sharing.status': () => ({ enabled: false, userId: null }),
      'diagnostics.recordClientEvent': () => null
    },
    subscriptions: {
      'notify.onTasksChanged': (_input, send) => {
        emit = send
        return () => {
          emit = null
        }
      }
    }
  })
  return { t, calls, emit: (e: unknown) => emit?.(e) }
}

const reconnectOf = (s: ReturnType<typeof socketState>) => () => {
  s.set('connecting')
  s.set('pending')
}

function setup(opts: { revisions: boolean }) {
  const { t, calls, emit } = hubTest(opts)
  fed = {
    defaultHubId: 'local',
    hubs: [{ id: 'local', label: 'Local' }],
    resolve: (id: string) =>
      id === 'local'
        ? {
            ws: { client: t.trpcClient, wsClient: { connectionState: socket } },
            queryClient: t.queryClient
          }
        : null
  }
  const hook = renderHook(() => useTasksData(), { wrapper: t.wrapper })
  return { hook, calls, reconnect: reconnectOf(socket), emit }
}

/** The default hub plus a second (remote) one, each with its own socket and cache. */
function setupTwoHubs() {
  const local = hubTest({ revisions: true })
  const remote = hubTest({ revisions: true, prefix: 'r' })
  fed = {
    defaultHubId: 'local',
    hubs: [
      { id: 'local', label: 'Local' },
      { id: 'remote', label: 'Remote', url: 'wss://remote.example' }
    ],
    resolve: (id: string) =>
      id === 'local'
        ? {
            ws: { client: local.t.trpcClient, wsClient: { connectionState: socket } },
            queryClient: local.t.queryClient
          }
        : id === 'remote'
          ? {
              ws: { client: remote.t.trpcClient, wsClient: { connectionState: remoteSocket } },
              queryClient: remote.t.queryClient
            }
          : null
  }
  const hook = renderHook(() => useTasksData(), { wrapper: local.t.wrapper })
  return { hook, local, remote, reconnectRemote: reconnectOf(remoteSocket) }
}

afterEach(cleanup)

it('a reconnect asks for what changed since the board, and patches it in', async () => {
  const { hook, calls, reconnect } = setup({ revisions: true })
  await waitFor(() => expect(hook.result.current.tasks.map((t) => t.id)).toEqual(['a', 'b']))
  reconnect()
  await waitFor(() => expect(hook.result.current.tasks[0]?.title).toBe('a2'))
  expect(calls.changes).toEqual([
    { epoch: 'e1', sinceRevision: 3, rows: 'card', archived: 'exclude' }
  ])
  expect(calls.board).toBe(1)
  // The next catch-up starts where that one ended.
  reconnect()
  await waitFor(() => expect(calls.changes).toHaveLength(2))
  expect(calls.changes[1]).toMatchObject({ sinceRevision: 8 })
  expect(calls.board).toBe(1)
})

it('a live event advances the revision a later catch-up starts from', async () => {
  const { hook, calls, reconnect, emit } = setup({ revisions: true })
  await waitFor(() => expect(hook.result.current.tasks.map((t) => t.id)).toEqual(['a', 'b']))
  emit({ taskIds: ['b'], revision: 6 })
  await waitFor(() => expect(hook.result.current.tasks[1]?.title).toBe('b2'))
  reconnect()
  await waitFor(() => expect(calls.changes).toHaveLength(1))
  expect(calls.changes[0]).toMatchObject({ sinceRevision: 6 })
})

it('a hub without board revisions reloads the whole board on reconnect, as before', async () => {
  const { hook, calls, reconnect } = setup({ revisions: false })
  await waitFor(() => expect(hook.result.current.tasks).toHaveLength(2))
  reconnect()
  await waitFor(() => expect(calls.board).toBe(2))
  expect(calls.changes).toEqual([])
})

it("a remote hub's board is one cache entry in that hub's client, caught up by delta", async () => {
  const { hook, local, remote, reconnectRemote } = setupTwoHubs()
  const ids = () => hook.result.current.tasks.map((t) => t.id).sort()
  await waitFor(() => expect(ids()).toEqual(['a', 'b', 'ra', 'rb']))
  expect(remote.calls.board).toBe(1)
  const boards = remote.t.queryClient
    .getQueryCache()
    .findAll()
    .filter((q) => JSON.stringify(q.queryKey).includes('loadBoardData'))
  expect(boards).toHaveLength(1)
  reconnectRemote()
  await waitFor(() =>
    expect(hook.result.current.tasks.find((t) => t.id === 'ra')?.title).toBe('ra2')
  )
  expect(remote.calls.changes).toEqual([
    { epoch: 'e1', sinceRevision: 3, rows: 'card', archived: 'exclude' }
  ])
  expect(remote.calls.board).toBe(1)
  expect(local.calls.changes).toEqual([])
  // A live event on the remote hub advances where its next catch-up starts.
  remote.emit({ taskIds: ['rb'], revision: 11 })
  await waitFor(() =>
    expect(hook.result.current.tasks.find((t) => t.id === 'rb')?.title).toBe('rb2')
  )
  reconnectRemote()
  await waitFor(() => expect(remote.calls.changes).toHaveLength(2))
  expect(remote.calls.changes[1]).toMatchObject({ sinceRevision: 11 })
  expect(remote.calls.board).toBe(1)
})
