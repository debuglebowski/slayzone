// @vitest-environment jsdom
// An event that says what of its tasks changed (`TasksChangedEvent.kinds`) costs only
// the reads that show it: an artifact, report or finding never re-reads the board row,
// and the reads across hubs refresh on the hub that sent it alone.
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

const acrossHubs = vi.hoisted(() => ({ calls: [] as unknown[] }))
vi.mock('@slayzone/task/client', async (importOriginal) => {
  const real = await importOriginal<Record<string, unknown>>()
  return {
    ...real,
    acrossHubsTasksChanged: (change?: unknown) => acrossHubs.calls.push(change ?? null)
  }
})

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
  const calls = { board: 0, changes: [] as unknown[], rows: 0, subscribed: [] as unknown[] }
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
      'task.loadBoardRows': () => {
        calls.rows++
        return {
          tasks: [task(`${p}b`, `${p}b2`)],
          taskTags: {},
          blockedTaskIds: [],
          nextTaskIds: { [`${p}b`]: null }
        }
      },
      'projectGroups.list': () => [],
      'sharing.status': () => ({ enabled: false, userId: null }),
      'diagnostics.recordClientEvent': () => null
    },
    subscriptions: {
      'notify.onTasksChanged': (input, send) => {
        calls.subscribed.push(input)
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

afterEach(() => {
  cleanup()
  acrossHubs.calls.length = 0
})

it('asks the hub for change kinds', async () => {
  const { calls } = setup({ revisions: true })
  await waitFor(() => expect(calls.subscribed).toHaveLength(1))
  expect(calls.subscribed[0]).toMatchObject({ changeKinds: true })
})

it("an event naming only a task's artifacts reads no board row; its revision still advances", async () => {
  const { hook, calls, emit, reconnect } = setup({ revisions: true })
  await waitFor(() => expect(hook.result.current.tasks.map((t) => t.id)).toEqual(['a', 'b']))
  emit({ taskIds: ['b'], kinds: ['artifacts'], revision: 5 })
  await waitFor(() => expect(acrossHubs.calls).toHaveLength(1))
  await new Promise((r) => setTimeout(r, 20))
  expect(calls.rows).toBe(0)
  expect(acrossHubs.calls[0]).toEqual({ hubId: 'local', taskIds: ['b'], kinds: ['artifacts'] })
  reconnect()
  await waitFor(() => expect(calls.changes).toHaveLength(1))
  expect(calls.changes[0]).toMatchObject({ sinceRevision: 5 })
})

it('an event naming the row (or no kinds: an older hub) patches the board row', async () => {
  const { hook, calls, emit } = setup({ revisions: true })
  await waitFor(() => expect(hook.result.current.tasks.map((t) => t.id)).toEqual(['a', 'b']))
  emit({ taskIds: ['b'], kinds: ['row'] })
  await waitFor(() => expect(calls.rows).toBe(1))
  emit({ taskIds: ['b'] })
  await waitFor(() => expect(calls.rows).toBe(2))
  expect(acrossHubs.calls[1]).toEqual({ hubId: 'local', taskIds: ['b'], kinds: null })
})

it("a remote hub's report event reads no row there and refreshes that hub's reads only", async () => {
  const { hook, remote, local } = setupTwoHubs()
  const ids = () => hook.result.current.tasks.map((t) => t.id).sort()
  await waitFor(() => expect(ids()).toEqual(['a', 'b', 'ra', 'rb']))
  remote.emit({ taskIds: ['rb'], kinds: ['reports'] })
  await waitFor(() => expect(acrossHubs.calls).toHaveLength(1))
  await new Promise((r) => setTimeout(r, 20))
  expect(remote.calls.rows).toBe(0)
  expect(local.calls.rows).toBe(0)
  expect(acrossHubs.calls[0]).toEqual({ hubId: 'remote', taskIds: ['rb'], kinds: ['reports'] })
})
