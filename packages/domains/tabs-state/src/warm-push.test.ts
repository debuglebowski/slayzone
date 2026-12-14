/**
 * The window's warm-pool report to each hub (`pty.warmSetProjectTabCounts`). Pushed
 * only when what a hub would hear changes: a push on every task-list refetch cost a
 * remote hub ~2,100 refused warm spawns a day (2026-12-14).
 */
import { describe, expect, test } from 'vitest'
import { computeWarmFocus, createWarmPusher } from './warm-push.js'
import type { TaskLookupTask } from './useTabStore.js'

type State = { type: 'state'; state: 'idle' | 'connecting' | 'pending'; error: unknown }

/** A socket state stream like @trpc/client's (`pending` = open). */
function fakeSocket() {
  let current: State = { type: 'state', state: 'pending', error: null }
  const observers = new Set<(s: State) => void>()
  return {
    connectionState: {
      get: () => current,
      subscribe(o: { next: (s: State) => void }) {
        observers.add(o.next)
        o.next(current)
        return { unsubscribe: () => observers.delete(o.next) }
      }
    },
    close: () => undefined,
    set(state: State['state']) {
      current = { type: 'state', state, error: null }
      for (const next of observers) next(current)
    }
  }
}

/** A hub client whose `hub.describe` reports `scopes`; records every warm push. */
function fakeHub(scopes: string[] | null = null) {
  const pushed: Array<{ counts: Record<string, number>; focusedProjectId?: string }> = []
  let fail = false
  const client = {
    hub: { describe: { query: async () => ({ scopes }) } },
    pty: {
      warmSetProjectTabCounts: {
        mutate: async (input: { counts: Record<string, number>; focusedProjectId?: string }) => {
          if (fail) throw new Error('hub down')
          pushed.push(input)
        }
      }
    }
  }
  return {
    client: client as never,
    pushed,
    failNext() {
      fail = true
      return () => {
        fail = false
      }
    }
  }
}

const counts = (entries: Array<[string | undefined, Record<string, number>]>) => new Map(entries)

function pusherFor(
  local: ReturnType<typeof fakeHub>,
  hubs: Record<string, ReturnType<typeof fakeHub>> = {},
  sockets = new Map<unknown, ReturnType<typeof fakeSocket>>()
) {
  let reconnects = 0
  const pusher = createWarmPusher({
    defaultClient: () => local.client,
    hubClientOf: (id) => hubs[id]?.client ?? null,
    socketOf: (client) => sockets.get(client) ?? null,
    onReconnect: () => {
      reconnects++
    }
  })
  return { pusher, reconnects: () => reconnects }
}

describe('createWarmPusher', () => {
  test('the same counts again (a task-list refetch) are not pushed again', async () => {
    const local = fakeHub()
    const { pusher } = pusherFor(local)
    await pusher.push(counts([[undefined, { pA: 1 }]]), null)
    await pusher.push(counts([[undefined, { pA: 1 }]]), null)
    expect(local.pushed).toEqual([{ counts: { pA: 1 } }])
    await pusher.push(counts([[undefined, { pA: 2 }]]), null)
    expect(local.pushed.length).toBe(2)
  })

  test('focus rides along; a new focus is pushed, losing it (Home) keeps the last', async () => {
    const local = fakeHub()
    const { pusher } = pusherFor(local)
    await pusher.push(counts([[undefined, { pA: 1, pB: 1 }]]), {
      hubId: undefined,
      projectId: 'pA'
    })
    await pusher.push(counts([[undefined, { pA: 1, pB: 1 }]]), {
      hubId: undefined,
      projectId: 'pB'
    })
    await pusher.push(counts([[undefined, { pA: 1, pB: 1 }]]), null)
    expect(local.pushed).toEqual([
      { counts: { pA: 1, pB: 1 }, focusedProjectId: 'pA' },
      { counts: { pA: 1, pB: 1 }, focusedProjectId: 'pB' }
    ])
  })

  test('the focus goes only to the hub owning the focused project', async () => {
    const local = fakeHub()
    const h2 = fakeHub()
    const { pusher } = pusherFor(local, { h2 })
    await pusher.push(
      counts([
        [undefined, { pA: 1 }],
        ['h2', { pB: 1 }]
      ]),
      { hubId: 'h2', projectId: 'pB' }
    )
    expect(local.pushed).toEqual([{ counts: { pA: 1 } }])
    expect(h2.pushed).toEqual([{ counts: { pB: 1 }, focusedProjectId: 'pB' }])
  })

  test('a failed push is sent again next time, even unchanged', async () => {
    const local = fakeHub()
    const { pusher } = pusherFor(local)
    const recover = local.failNext()
    await pusher.push(counts([[undefined, { pA: 1 }]]), null)
    recover()
    await pusher.push(counts([[undefined, { pA: 1 }]]), null)
    expect(local.pushed).toEqual([{ counts: { pA: 1 } }])
  })

  test('a hub whose socket reconnects (it may have restarted) gets the snapshot again', async () => {
    const local = fakeHub()
    const socket = fakeSocket()
    const { pusher, reconnects } = pusherFor(local, {}, new Map([[local.client, socket]]))
    await pusher.push(counts([[undefined, { pA: 1 }]]), { hubId: undefined, projectId: 'pA' })
    socket.set('connecting')
    expect(reconnects()).toBe(0)
    socket.set('pending')
    expect(reconnects()).toBe(1)
    await pusher.push(counts([[undefined, { pA: 1 }]]), null)
    expect(local.pushed).toEqual([
      { counts: { pA: 1 }, focusedProjectId: 'pA' },
      { counts: { pA: 1 }, focusedProjectId: 'pA' }
    ])
  })

  test('a hub whose last task tab closed is told so (an empty snapshot), once', async () => {
    const local = fakeHub()
    const h2 = fakeHub()
    const { pusher } = pusherFor(local, { h2 })
    await pusher.push(
      counts([
        [undefined, { pA: 1 }],
        ['h2', { pB: 1 }]
      ]),
      null
    )
    await pusher.push(counts([[undefined, { pA: 1 }]]), null)
    await pusher.push(counts([[undefined, { pA: 1 }]]), null)
    expect(h2.pushed).toEqual([{ counts: { pB: 1 } }, { counts: {} }])
  })

  // #164: a web session (read+tasks+agent) cannot call this — the scope gate refused
  // every push and logged an `authz.denied` line for it. Skip a hub that would refuse.
  test('a hub whose credential may not drive the warm pool is not pushed to', async () => {
    const local = fakeHub(null)
    const web = fakeHub(['read', 'tasks', 'agent'])
    const { pusher } = pusherFor(local, { h2: web })
    await pusher.push(
      counts([
        [undefined, { pA: 1 }],
        ['h2', { pB: 1 }]
      ]),
      null
    )
    expect(local.pushed).toEqual([{ counts: { pA: 1 } }])
    expect(web.pushed.length).toBe(0)
  })

  test('no open task tabs: the default hub is cleared unless it would refuse', async () => {
    const full = fakeHub(['full'])
    await pusherFor(full).pusher.push(new Map(), null)
    expect(full.pushed).toEqual([{ counts: {} }])
    const web = fakeHub(['read', 'tasks', 'agent'])
    await pusherFor(web).pusher.push(new Map(), null)
    expect(web.pushed.length).toBe(0)
  })
})

describe('computeWarmFocus', () => {
  const lookup = {
    tasks: [
      { id: 't1', project_id: 'pA' },
      { id: 't2', project_id: 'pB' }
    ] as TaskLookupTask[],
    projects: [{ id: 'pB', hubId: 'h2' }] as never
  }
  const tabs = [
    { type: 'home' as const },
    { type: 'task' as const, taskId: 't1', title: '1' },
    { type: 'task' as const, taskId: 't2', title: '2' }
  ]

  test('the active task tab’s project, with its hub', () => {
    expect(computeWarmFocus(tabs, 1, 'tabs', lookup)).toEqual({ hubId: undefined, projectId: 'pA' })
    expect(computeWarmFocus(tabs, 2, 'tabs', lookup)).toEqual({ hubId: 'h2', projectId: 'pB' })
  })

  test('none on Home, on a full page, or for a task not in the lookup yet', () => {
    expect(computeWarmFocus(tabs, 0, 'tabs', lookup)).toBeNull()
    expect(computeWarmFocus(tabs, 1, 'usage-analytics', lookup)).toBeNull()
    expect(computeWarmFocus(tabs, 1, 'tabs', { tasks: [], projects: [] })).toBeNull()
  })
})
