/**
 * Client ↔ hub contract for asking about ONE `/trpc` socket (`trpc-socket-status`).
 *
 * WHY. A browser fires `message` only once a whole frame is in, so a socket busy
 * receiving a large answer (a board, a chat history) is indistinguishable, from the
 * app's side, from a dead one: its PONG waits behind the frame. Only the hub can tell:
 * whether it still has the socket, and whether this socket's PING reached it. Asking
 * whether the hub is up (`/health`, a separate connection) says nothing about this
 * socket, and cut healthy ones in the middle of a download.
 *
 * - Every app socket names itself with a random id ({@link SOCKET_ID_QUERY} on its url).
 *   The hub counts the frames it received on it; the app counts what it sent. A hub
 *   that received the frame the app's PING was sent as got the PING.
 * - `GET` {@link SOCKET_STATUS_PATH}`?sid=` answers {@link HubSocketStatus}, behind the
 *   hub's bearer gate: on a hub with login, only for a socket of the asking account;
 *   an unknown and someone else's socket get the same `{ known: false }`.
 *
 * Client-safe: no Node, no tRPC server imports (`@slayzone/trpc-server/socket-status`).
 *
 * @module trpc-server/socket-status
 */

/** Query parameter a client names its socket with. */
export const SOCKET_ID_QUERY = 'sid'

/** The hub route that answers for one socket. */
export const SOCKET_STATUS_PATH = '/api/trpc-sockets/status'

/** What the hub says of a socket. */
export type HubSocketStatus =
  | { known: false }
  | {
      known: true
      /** Frames the hub received on it (every frame: calls, PINGs, connection params). */
      received: number
      /** Since the hub last heard from it, in ms. */
      heardAgoMs: number
      /** Bytes the hub has queued to it and not yet handed to the network. */
      bufferedBytes: number
    }

/** A socket id: 22 base64url characters (128 random bits). Anything else is ignored. */
export function isSocketId(value: unknown): value is string {
  return typeof value === 'string' && /^[A-Za-z0-9_-]{22}$/.test(value)
}

/** Read a hub's answer; null for anything that is not one. */
export function parseHubSocketStatus(value: unknown): HubSocketStatus | null {
  if (typeof value !== 'object' || value === null) return null
  const v = value as Record<string, unknown>
  if (v.known === false) return { known: false }
  if (
    v.known === true &&
    typeof v.received === 'number' &&
    typeof v.heardAgoMs === 'number' &&
    typeof v.bufferedBytes === 'number'
  ) {
    return {
      known: true,
      received: v.received,
      heardAgoMs: v.heardAgoMs,
      bufferedBytes: v.bufferedBytes
    }
  }
  return null
}
