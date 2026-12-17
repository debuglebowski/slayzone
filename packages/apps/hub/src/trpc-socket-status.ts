/**
 * What the hub says of ONE `/trpc` socket: `GET /api/trpc-sockets/status?sid=` answers
 * whether it has the socket, how many frames it received on it, since when it heard
 * nothing, and what it still has queued to it (`@slayzone/trpc-server/socket-status`).
 *
 * WHY. An app waiting on a slow call cannot tell a dead socket from one busy receiving
 * a large frame (a browser fires `message` only once a whole frame is in). Asking
 * whether the hub is up — over another connection — cut healthy sockets mid-download,
 * then their replacements, in a loop. Asked about the socket itself, the hub can say
 * "I have it and got its PING": the app keeps it.
 *
 * WHO MAY ASK. The route is under `/api`, behind the bearer gate (rest-auth.ts). On a hub
 * with login it answers only for a socket signed in as the asking account; an unknown
 * socket and anyone else's get the same `{ known: false }`, so it tells nothing about
 * other sockets. A hub with login off (the desktop's own, loopback) answers whoever its
 * loopback rules already let through.
 *
 * Cheap: a counter and a timestamp per socket, kept until it closes.
 *
 * @module hub/trpc-socket-status
 */
import type { IncomingMessage, ServerResponse } from 'node:http'
import {
  type HubSocketStatus,
  isSocketId,
  SOCKET_ID_QUERY,
  SOCKET_STATUS_PATH
} from '@slayzone/trpc-server/socket-status'

/** The part of a `ws` WebSocket this needs. */
export interface StatusSocket {
  readonly readyState: number
  readonly bufferedAmount: number
  on(event: 'message' | 'close', listener: () => void): unknown
}

/** Who asks: on a hub with login, the verified account (null: none). */
export interface StatusAsker {
  authRequired: boolean
  userId: string | null
}

interface Entry<S> {
  socket: S
  received: number
  heardAt: number
}

const OPEN = 1
const UNKNOWN: HubSocketStatus = { known: false }

export interface TrpcSocketStatus<S extends StatusSocket> {
  /** Watch a socket that just connected, named by `sid` on its upgrade url. */
  track(socket: S, url: string | undefined): void
  status(sid: string, asker: StatusAsker): HubSocketStatus
  /** Answer {@link SOCKET_STATUS_PATH}; false for any other path. */
  handle(req: IncomingMessage, res: ServerResponse, asker: StatusAsker): boolean
  /** Sockets tracked now. */
  size(): number
}

export function createTrpcSocketStatus<S extends StatusSocket>(opts: {
  /** The account a socket is signed in as (trpc-connections.ts `userOf`); null: none. */
  ownerOf: (socket: S) => string | null
  now?: () => number
}): TrpcSocketStatus<S> {
  const now = opts.now ?? Date.now
  const bySid = new Map<string, Entry<S>>()

  function sidOf(url: string | undefined): string | null {
    if (!url) return null
    try {
      const sid = new URL(url, 'http://hub').searchParams.get(SOCKET_ID_QUERY)
      return isSocketId(sid) ? sid : null
    } catch {
      return null
    }
  }

  function status(sid: string, asker: StatusAsker): HubSocketStatus {
    const entry = bySid.get(sid)
    if (!entry || entry.socket.readyState !== OPEN) return UNKNOWN
    if (asker.authRequired && (!asker.userId || opts.ownerOf(entry.socket) !== asker.userId))
      return UNKNOWN
    return {
      known: true,
      received: entry.received,
      heardAgoMs: Math.max(0, now() - entry.heardAt),
      bufferedBytes: entry.socket.bufferedAmount
    }
  }

  return {
    track(socket, url) {
      const sid = sidOf(url)
      if (!sid) return
      // The first socket of an id keeps it while open: a second cannot take it over.
      if (bySid.get(sid)?.socket.readyState === OPEN) return
      const entry: Entry<S> = { socket, received: 0, heardAt: now() }
      bySid.set(sid, entry)
      socket.on('message', () => {
        entry.received++
        entry.heardAt = now()
      })
      socket.on('close', () => {
        if (bySid.get(sid) === entry) bySid.delete(sid)
      })
    },
    status,
    handle(req, res, asker) {
      const url = new URL(req.url ?? '/', 'http://hub')
      if (url.pathname !== SOCKET_STATUS_PATH) return false
      if (req.method !== 'GET') {
        res.writeHead(405, { 'content-type': 'application/json', allow: 'GET' })
        res.end(JSON.stringify({ error: 'Method not allowed' }))
        return true
      }
      const sid = url.searchParams.get(SOCKET_ID_QUERY)
      const answer = isSocketId(sid) ? status(sid, asker) : UNKNOWN
      res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' })
      res.end(JSON.stringify(answer))
      return true
    },
    size: () => bySid.size
  }
}
