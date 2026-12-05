import { processSuspendClock, type SuspendClock } from '@slayzone/platform/suspend-clock'

/**
 * Something that tells its listener the host woke from sleep or its network came
 * back — the moments a hub socket may have died unannounced and a reconnect loop
 * may be waiting for nothing (runtime.ts). Returns unsubscribe.
 */
export type HostResumeSource = (listener: () => void) => () => void

/**
 * A wake is a freeze of this process (the suspend clock: its ticker ran late by
 * more than a sleep's worth). The network returning is the window's `online` event
 * where there is one (renderer, web shell). Both are cheap to over-report: a
 * listener checks sockets with one PING each, and only a loop already failing
 * reschedules.
 */
export function createHostResumeSource(deps: {
  clock: () => Pick<SuspendClock, 'onResume'>
  network: EventTarget | null
}): HostResumeSource {
  return (listener) => {
    const stopClock = deps.clock().onResume(() => listener())
    const onOnline = (): void => listener()
    deps.network?.addEventListener('online', onOnline)
    return () => {
      stopClock()
      deps.network?.removeEventListener('online', onOnline)
    }
  }
}

/** This process's suspend clock, plus `online` on the global scope when it has one. */
export const watchHostResume: HostResumeSource = createHostResumeSource({
  clock: processSuspendClock,
  network:
    typeof (globalThis as Partial<EventTarget>).addEventListener === 'function'
      ? (globalThis as unknown as EventTarget)
      : null
})
