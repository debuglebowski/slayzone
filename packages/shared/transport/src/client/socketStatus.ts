import { type HubSocketStatus, SOCKET_ID_QUERY } from '@slayzone/trpc-server/socket-status'

/**
 * One hub socket's identity, and the way to ask its hub about it
 * (`@slayzone/trpc-server/socket-status`): the slow-call and wake checks
 * (`socketLiveness.ts`) judge THAT socket by what the hub says of it, never by whether
 * the hub as a whole answers.
 *
 * Every socket the runtime opens (`connectHandshake.ts`) gets a random id on its url and
 * a count of the frames it sent. The hub counts the frames it received on it; a PING sent
 * as frame N reached the hub once the hub received N.
 */

export type { HubSocketStatus }

export interface HubSocketStatusRequest {
  /** The hub's socket url (`ws(s)://…/trpc`). */
  wsUrl: string
  /** The federation's id for the hub; null for the boot client (the local hub). */
  hubId: string | null
  sid: string
}

/** Ask a hub about one of its sockets. Null when it cannot say (an older hub, unreachable). */
export type HubSocketProbe = (request: HubSocketStatusRequest) => Promise<HubSocketStatus | null>

let installedProbe: HubSocketProbe | null = null

/**
 * Install (or clear with null) the process-wide socket probe. The desktop asks through
 * main, which holds each hub's bearer; without one, a slow call never closes a socket.
 */
export function setHubSocketProbe(probe: HubSocketProbe | null): void {
  installedProbe = probe
}

export function getHubSocketProbe(): HubSocketProbe | null {
  return installedProbe
}

interface Identity {
  sid: string
  sent: number
}

const identities = new WeakMap<WebSocket, Identity>()

/** A fresh socket id: 128 random bits, base64url (22 characters). */
export function newSocketId(): string {
  const bytes = new Uint8Array(16)
  globalThis.crypto.getRandomValues(bytes)
  let binary = ''
  for (const b of bytes) binary += String.fromCharCode(b)
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

/** `url` naming its socket `sid`. */
export function withSocketId(url: string | URL, sid: string): string {
  const u = new URL(String(url))
  u.searchParams.set(SOCKET_ID_QUERY, sid)
  return u.toString()
}

/** Remember `ws` as socket `sid`, and count every frame it sends from now on. */
export function identifySocket(ws: WebSocket, sid: string): void {
  const identity: Identity = { sid, sent: 0 }
  identities.set(ws, identity)
  const send = ws.send.bind(ws)
  ws.send = (data) => {
    send(data)
    identity.sent++
  }
}

/** The id `ws` was opened with; undefined for a socket the runtime did not open. */
export function socketIdOf(ws: WebSocket): string | undefined {
  return identities.get(ws)?.sid
}

/** Frames `ws` sent so far; undefined for a socket the runtime did not open. */
export function framesSentOn(ws: WebSocket): number | undefined {
  return identities.get(ws)?.sent
}
