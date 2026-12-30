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

const BASE64URL = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_'

function encodeBase64Url(bytes: Uint8Array): string {
  let out = ''
  for (let i = 0; i < bytes.length; i += 3) {
    const b0 = bytes[i]!
    const has1 = i + 1 < bytes.length
    const has2 = i + 2 < bytes.length
    const b1 = has1 ? bytes[i + 1]! : 0
    const b2 = has2 ? bytes[i + 2]! : 0
    out += BASE64URL[b0 >> 2]!
    out += BASE64URL[((b0 & 3) << 4) | (b1 >> 4)]!
    if (has1) out += BASE64URL[((b1 & 15) << 2) | (b2 >> 6)]!
    if (has2) out += BASE64URL[b2 & 63]!
  }
  return out
}

/** A fresh socket id: 128 random bits, base64url (22 characters). */
export function newSocketId(): string {
  const bytes = new Uint8Array(16)
  const c = (globalThis as { crypto?: { getRandomValues?: (arr: Uint8Array) => Uint8Array } }).crypto
  if (typeof c?.getRandomValues === 'function') {
    c.getRandomValues(bytes)
  } else {
    for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256)
  }
  return encodeBase64Url(bytes)
}

/** `url` naming its socket `sid`. */
export function withSocketId(url: string | URL, sid: string): string {
  const raw = String(url)
  const hashAt = raw.indexOf('#')
  const base = hashAt === -1 ? raw : raw.slice(0, hashAt)
  const hash = hashAt === -1 ? '' : raw.slice(hashAt)
  const qAt = base.indexOf('?')
  const encoded = `${SOCKET_ID_QUERY}=${encodeURIComponent(sid)}`
  if (qAt === -1) return `${base}?${encoded}${hash}`
  const path = base.slice(0, qAt)
  const parts = base
    .slice(qAt + 1)
    .split('&')
    .filter(
      (part) =>
        part.length > 0 && part !== SOCKET_ID_QUERY && !part.startsWith(`${SOCKET_ID_QUERY}=`)
    )
  parts.push(encoded)
  return `${path}?${parts.join('&')}${hash}`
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
