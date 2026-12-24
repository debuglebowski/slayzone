import { isLoopbackAuthority } from '@slayzone/platform/hub-addr'

/**
 * The host starts the local hub itself (desktop: Electron main supervises it), so it
 * knows the moment a restarted one serves again. It tells the window, and a client
 * waiting out its reconnect backoff for that hub connects now.
 *
 * Without it the window waits out the backoff (up to 30s) for a hub that is up: calls
 * bring only one extra attempt per backoff step, and one made while the hub was still
 * starting used that up.
 */

/** The host's "the hub on this loopback port serves" events. Returns unsubscribe. */
export type LocalHubUpBridge = (listener: (port: number) => void) => () => void

let installed: LocalHubUpBridge | null = null

/** Install the host's events (desktop renderer: before the first hub client). */
export function setLocalHubUpBridge(bridge: LocalHubUpBridge | null): void {
  installed = bridge
}

/** Call `listener` whenever the host says the hub at `wsUrl` serves. Returns unsubscribe. */
export function watchLocalHubUp(wsUrl: string, listener: () => void): () => void {
  if (!installed) return () => undefined
  let port: string
  try {
    const { host, port: urlPort } = new URL(wsUrl)
    if (!isLoopbackAuthority(host)) return () => undefined
    port = urlPort
  } catch {
    return () => undefined
  }
  return installed((up) => {
    if (String(up) === port) listener()
  })
}
