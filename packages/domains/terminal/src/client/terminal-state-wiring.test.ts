// The terminal-state store hears every connected hub's pty pushes (a remote task's
// agent lives on its hub), so its dots need no 15s poll of every hub's session list:
// the list is read when a hub's stream (re)starts, on an exit, when the window shows
// again or gains focus (throttled), and once a minute while it is visible.
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import {
  startTerminalSelfHeal,
  wireTerminalStatePushes,
  type PtyPushClient
} from './terminal-state-wiring'

type Opts = { onData: (d: unknown) => void; onStarted?: () => void }
function fakeHub(id: string, waitingOn = true) {
  const subs: Record<string, Opts[]> = {}
  const stream = (name: string) => ({
    subscribe: (_input: undefined, opts: Opts) => {
      ;(subs[name] ??= []).push(opts)
      return {
        unsubscribe: () => {
          subs[name] = subs[name].filter((o) => o !== opts)
        }
      }
    }
  })
  return {
    id,
    waitingOn,
    subs,
    client: {
      pty: {
        onStateChange: stream('onStateChange'),
        onExit: stream('onExit'),
        onBackgroundJobs: stream('onBackgroundJobs'),
        onWaitingOn: stream('onWaitingOn'),
        onHibernated: stream('onHibernated')
      }
    }
  }
}
type FakeHub = ReturnType<typeof fakeHub>

function harness(initial: FakeHub[]) {
  let hubs = initial
  const listeners = new Set<() => void>()
  const store = {
    applyStateChange: vi.fn(),
    applyExit: vi.fn(),
    applyBackgroundJobs: vi.fn(),
    applyWaiting: vi.fn(),
    applyHibernated: vi.fn()
  }
  const reconcile = vi.fn()
  const stop = wireTerminalStatePushes<PtyPushClient>({
    hubs: () => hubs as unknown as Array<{ id: string; client: PtyPushClient }>,
    onHubsChanged: (l) => {
      listeners.add(l)
      return () => listeners.delete(l)
    },
    store: () => store,
    reconcile,
    hasWaitingOn: async (client) =>
      initial.concat(hubs).find((h) => (h.client as unknown) === client)!.waitingOn
  })
  return {
    store,
    reconcile,
    stop,
    setHubs(next: FakeHub[]) {
      hubs = next
      for (const l of listeners) l()
    }
  }
}

const count = (h: FakeHub, name: string) => h.subs[name]?.length ?? 0

it("subscribes every hub's pushes, and a remote hub's push reaches the store", async () => {
  const local = fakeHub('local')
  const remote = fakeHub('remote', false)
  const t = harness([local, remote])
  await vi.waitFor(() => expect(count(local, 'onWaitingOn')).toBe(1))
  for (const h of [local, remote])
    for (const name of ['onStateChange', 'onExit', 'onBackgroundJobs', 'onHibernated'])
      expect(count(h, name)).toBe(1)
  // An older hub without `pty.onWaitingOn` is never asked for it.
  expect(count(remote, 'onWaitingOn')).toBe(0)
  remote.subs.onStateChange[0].onData({ sessionId: 'r:r', newState: 'running' })
  expect(t.store.applyStateChange).toHaveBeenCalledWith('r:r', 'running')
  remote.subs.onExit[0].onData({ sessionId: 'r:r' })
  expect(t.store.applyExit).toHaveBeenCalledWith('r:r')
  expect(t.reconcile).toHaveBeenCalledTimes(1)
  t.stop()
  expect(count(local, 'onStateChange') + count(remote, 'onStateChange')).toBe(0)
})

it('a (re)started stream reads the session lists again', () => {
  const local = fakeHub('local')
  const t = harness([local])
  local.subs.onStateChange[0].onStarted?.()
  local.subs.onStateChange[0].onStarted?.()
  expect(t.reconcile).toHaveBeenCalledTimes(2)
})

it('follows the hub registry: a new hub is subscribed, a gone one dropped', () => {
  const local = fakeHub('local')
  const remote = fakeHub('remote')
  const t = harness([local])
  t.setHubs([local, remote])
  expect(count(remote, 'onStateChange')).toBe(1)
  expect(count(local, 'onStateChange')).toBe(1)
  t.setHubs([remote])
  expect(count(local, 'onStateChange')).toBe(0)
  expect(count(remote, 'onStateChange')).toBe(1)
})

function fakeWindow() {
  const doc = new EventTarget() as EventTarget & { visibilityState: DocumentVisibilityState }
  doc.visibilityState = 'visible'
  const win = new EventTarget()
  return { doc, win }
}

beforeEach(() => vi.useFakeTimers())
afterEach(() => vi.useRealTimers())

it('reads the lists once a minute while visible, never while hidden', () => {
  const { doc, win } = fakeWindow()
  const reconcile = vi.fn()
  const stop = startTerminalSelfHeal({ reconcile, doc, win })
  vi.advanceTimersByTime(5 * 60_000)
  expect(reconcile).toHaveBeenCalledTimes(5)
  doc.visibilityState = 'hidden'
  doc.dispatchEvent(new Event('visibilitychange'))
  vi.advanceTimersByTime(10 * 60_000)
  expect(reconcile).toHaveBeenCalledTimes(5)
  // Shown again: read at once.
  doc.visibilityState = 'visible'
  doc.dispatchEvent(new Event('visibilitychange'))
  expect(reconcile).toHaveBeenCalledTimes(6)
  stop()
  vi.advanceTimersByTime(5 * 60_000)
  expect(reconcile).toHaveBeenCalledTimes(6)
})

it('a focus reads the lists, at most once per 10s', () => {
  const { doc, win } = fakeWindow()
  const reconcile = vi.fn()
  startTerminalSelfHeal({ reconcile, doc, win })
  win.dispatchEvent(new Event('focus'))
  win.dispatchEvent(new Event('focus'))
  vi.advanceTimersByTime(5_000)
  win.dispatchEvent(new Event('focus'))
  expect(reconcile).toHaveBeenCalledTimes(1)
  vi.advanceTimersByTime(6_000)
  win.dispatchEvent(new Event('focus'))
  expect(reconcile).toHaveBeenCalledTimes(2)
})
