import { processSuspendClock, type SuspendClock } from '@slayzone/platform/suspend-clock'

/**
 * What came back: the host woke from sleep (`wake`), or its network returned
 * (`network`). A wake may have killed a hub socket unannounced, so the runtime
 * checks the open socket; the network returning only nudges a reconnect loop.
 */
export type HostResumeKind = 'wake' | 'network'

/**
 * Something that tells its listener the host woke or its network came back — the
 * moments a hub socket may have died unannounced and a reconnect loop may be waiting
 * for nothing (runtime.ts). Returns unsubscribe.
 */
export type HostResumeSource = (listener: (kind: HostResumeKind) => void) => () => void

/** The host's own wake events (desktop: Electron `powerMonitor` resume/unlock via IPC). */
export type HostWakeBridge = (listener: () => void) => () => void

/**
 * Ticker fallback, used only where the host has no wake events (web shell, mobile):
 * a freeze of this process this long is a wake. A hidden window's timers run about
 * once a minute (Chromium intensive throttling), so there it takes more than that.
 */
export const WAKE_FREEZE_VISIBLE_MS = 10_000
export const WAKE_FREEZE_HIDDEN_MS = 75_000

/**
 * A wake comes from the host's wake events when it has them; otherwise from the
 * suspend clock (its ticker ran late by more than the thresholds above). The network
 * returning is the window's `online` event where there is one (renderer, web shell).
 * Both are cheap to over-report: a wake checks the socket with one PING, and only a
 * loop already failing reschedules.
 */
export function createHostResumeSource(deps: {
  clock: () => Pick<SuspendClock, 'onResume'>
  network: EventTarget | null
  /** Read at each subscription: the host's wake events, or null for the ticker. */
  hostWake?: () => HostWakeBridge | null
  hidden?: () => boolean
}): HostResumeSource {
  return (listener) => {
    const bridge = deps.hostWake?.() ?? null
    const stopWake = bridge
      ? bridge(() => listener('wake'))
      : deps.clock().onResume(({ frozenMs }) => {
          const threshold = deps.hidden?.() ? WAKE_FREEZE_HIDDEN_MS : WAKE_FREEZE_VISIBLE_MS
          if (frozenMs >= threshold) listener('wake')
        })
    const onOnline = (): void => listener('network')
    deps.network?.addEventListener('online', onOnline)
    return () => {
      stopWake()
      deps.network?.removeEventListener('online', onOnline)
    }
  }
}

let installedHostWake: HostWakeBridge | null = null

/**
 * Install the host's wake events (desktop renderer: before the first hub client).
 * A client created earlier keeps the ticker fallback.
 */
export function setHostWakeBridge(bridge: HostWakeBridge | null): void {
  installedHostWake = bridge
}

/** The host's wake events if installed, else this process's suspend clock; plus `online`. */
export const watchHostResume: HostResumeSource = createHostResumeSource({
  clock: processSuspendClock,
  network:
    typeof (globalThis as Partial<EventTarget>).addEventListener === 'function'
      ? (globalThis as unknown as EventTarget)
      : null,
  hostWake: () => installedHostWake,
  hidden: () =>
    typeof document !== 'undefined' && (document as { hidden?: boolean }).hidden === true
})
