/**
 * How the terminal-state store (`useTerminalStateStore`) hears the hubs.
 *
 * - {@link wireTerminalStatePushes}: every connected hub's pty pushes (state change,
 *   exit, background jobs, waiting-on, hibernated) — a remote task's agent lives on
 *   its hub, so the default hub's pushes alone left remote dots to a poll. Follows
 *   the hub client registry: a hub added is subscribed, a hub gone (or its client
 *   replaced) dropped.
 * - {@link startTerminalSelfHeal}: when to read every hub's session list again
 *   (`reconcile`) besides a stream's (re)start and an exit — the window shown again,
 *   a focus (throttled), and once a minute while the window is visible (a push the
 *   hub never sent).
 */
import type {
  AgentWaitingOn,
  BackgroundWorkPush,
  TerminalState
} from '@slayzone/terminal-contracts'

type Unsubscribable = { unsubscribe: () => void }
type Stream<T> = {
  subscribe: (
    input: undefined,
    opts: { onData: (data: T) => void; onStarted?: () => void }
  ) => Unsubscribable
}

/** The part of a hub's client the pushes need. */
export type PtyPushClient = {
  pty: {
    onStateChange: Stream<{ sessionId: string; newState: string }>
    onExit: Stream<{ sessionId: string }>
    onBackgroundJobs: Stream<{ sessionId: string } & BackgroundWorkPush>
    onWaitingOn: Stream<{
      sessionId: string
      waitingOn?: AgentWaitingOn
      awaitingUser?: boolean
    }>
    onHibernated: Stream<{ sessionId: string }>
  }
}

/** The store actions the pushes land in. */
export type TerminalPushTarget = {
  applyStateChange: (sessionId: string, state: TerminalState) => void
  applyExit: (sessionId: string) => void
  applyBackgroundJobs: (sessionId: string, push: BackgroundWorkPush) => void
  applyWaiting: (
    sessionId: string,
    waiting: { waitingOn?: AgentWaitingOn; awaitingUser?: boolean }
  ) => void
  applyHibernated: (sessionId: string) => void
}

export function wireTerminalStatePushes<C extends PtyPushClient>(opts: {
  hubs: () => ReadonlyArray<{ id: string; client: C }>
  onHubsChanged: (listener: () => void) => () => void
  store: () => TerminalPushTarget
  /** Read every hub's session list again (one at a time; the caller dedupes). */
  reconcile: () => void
  /** Whether the hub pushes waits (`pty.onWaitingOn`); false when it cannot say. */
  hasWaitingOn: (client: C) => Promise<boolean>
}): () => void {
  const wired = new Map<string, { client: C; stop: () => void }>()

  const wire = (client: C): (() => void) => {
    let stopped = false
    const subs: Unsubscribable[] = []
    let waiting: Unsubscribable | null = null
    // Asked again at each (re)start: a hub that could not answer at first (down) is
    // not taken for one without waits for good.
    const wireWaiting = (): void => {
      if (waiting) return
      void opts.hasWaitingOn(client).then(
        (has) => {
          if (stopped || waiting || !has) return
          waiting = client.pty.onWaitingOn.subscribe(undefined, {
            onData: ({ sessionId, waitingOn, awaitingUser }) =>
              opts.store().applyWaiting(sessionId, { waitingOn, awaitingUser })
          })
        },
        () => undefined
      )
    }
    subs.push(
      client.pty.onStateChange.subscribe(undefined, {
        // A (re)start — a reconnect drops the changes pushed meanwhile — re-reads
        // the authoritative lists.
        onStarted: () => {
          opts.reconcile()
          wireWaiting()
        },
        onData: ({ sessionId, newState }) =>
          opts.store().applyStateChange(sessionId, newState as TerminalState)
      }),
      client.pty.onExit.subscribe(undefined, {
        onData: ({ sessionId }) => {
          opts.store().applyExit(sessionId)
          opts.reconcile()
        }
      }),
      client.pty.onBackgroundJobs.subscribe(undefined, {
        onData: ({ sessionId, ...push }) => opts.store().applyBackgroundJobs(sessionId, push)
      }),
      client.pty.onHibernated.subscribe(undefined, {
        onData: ({ sessionId }) => opts.store().applyHibernated(sessionId)
      })
    )
    wireWaiting()
    return () => {
      stopped = true
      for (const s of subs) s.unsubscribe()
      waiting?.unsubscribe()
    }
  }

  const follow = (): void => {
    const now = new Map(opts.hubs().map((h) => [h.id, h.client]))
    for (const [id, w] of wired) {
      if (now.get(id) === w.client) continue
      w.stop()
      wired.delete(id)
    }
    for (const [id, client] of now)
      if (!wired.has(id)) wired.set(id, { client, stop: wire(client) })
  }

  follow()
  const unfollow = opts.onHubsChanged(follow)
  return () => {
    unfollow()
    for (const w of wired.values()) w.stop()
    wired.clear()
  }
}

/** The backstop read while the window is visible. */
export const SELF_HEAL_EVERY_MS = 60_000
/** A focus reads the lists at most this often (switching windows fires many). */
export const FOCUS_HEAL_MIN_GAP_MS = 10_000

export function startTerminalSelfHeal(opts: {
  reconcile: () => void
  doc: Pick<Document, 'visibilityState' | 'addEventListener' | 'removeEventListener'>
  win: Pick<Window, 'addEventListener' | 'removeEventListener'>
}): () => void {
  const { doc, win, reconcile } = opts
  let timer: ReturnType<typeof setInterval> | null = null
  let lastFocusAt = Number.NEGATIVE_INFINITY
  const arm = (): void => {
    if (timer) clearInterval(timer)
    timer = null
    if (doc.visibilityState !== 'visible') return
    // eslint-disable-next-line no-restricted-syntax -- module-scope self-heal, gated on visibility by hand.
    timer = setInterval(reconcile, SELF_HEAL_EVERY_MS)
  }
  const onVisibility = (): void => {
    arm()
    if (doc.visibilityState === 'visible') reconcile()
  }
  const onFocus = (): void => {
    const now = Date.now()
    if (now - lastFocusAt < FOCUS_HEAL_MIN_GAP_MS) return
    lastFocusAt = now
    reconcile()
  }
  arm()
  doc.addEventListener('visibilitychange', onVisibility)
  win.addEventListener('focus', onFocus)
  return () => {
    if (timer) clearInterval(timer)
    doc.removeEventListener('visibilitychange', onVisibility)
    win.removeEventListener('focus', onFocus)
  }
}
