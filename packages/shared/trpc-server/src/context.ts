import type { SlayzoneDb } from '@slayzone/platform'
import type { IncomingMessage } from 'node:http'
import type { Scope } from './scope'

/**
 * An account's role on the hub — the `role` column of the hub-auth `user` row
 * (`@slayzone/hub-auth`'s `HubRole`, mirrored structurally: this package has no
 * hub-auth dependency). Carried on every principal; nothing enforces it yet.
 */
export type PrincipalRole = 'admin' | 'user'

/**
 * What every procedure's context carries from the host. An INTERFACE, so a package
 * that owns a host-wired dependency adds it by module augmentation instead of this
 * package importing that domain:
 *
 *   declare module '@slayzone/trpc-server' {
 *     interface TrpcServerDeps { automationEngine?: AutomationEngineLike }
 *   }
 *
 * (`@slayzone/automations/server`'s `automation-engine-context.ts` does exactly this.)
 */
export interface TrpcServerDeps {
  db: SlayzoneDb
  dataRoot: string
}

export type TrpcContext = TrpcServerDeps & {
  req?: IncomingMessage
  /** Per-WebSocket-connection window id, parsed from `?windowId=N` query.
   *  Used by task-windows panel ownership + primary-active tracking. May be
   *  null on standalone server connections (CLI, agents). */
  windowId?: number | null
  /** Multi-hub auth: the authenticated principal for this connection, or null
   *  when the hub does not enforce auth (local loopback — the default). Attached
   *  in the hub's createContext from a bearer token in tRPC connectionParams.
   *
   *  `scopes` is what the scope gate in `trpc.ts` reads. Every principal
   *  resolved via `verifySession` (the desktop app, the CLI, a co-located
   *  `slay` using the bootstrap-owner token) carries `['full']`, which the gate
   *  treats as "skip the check" — so this addition is byte-identical for every
   *  client that exists today. A narrower array (e.g. `['read', 'tasks',
   *  'agent']`) is what a scoped web session will carry once one exists.
   *
   *  `role` is read from the account row when the connection is verified, for
   *  both credential classes. */
  principal?: {
    userId: string
    role: PrincipalRole
    orgId?: string | null
    scopes: readonly Scope[]
  } | null
  /**
   * Whether {@link principal} still stands, checked SYNCHRONOUSLY from persisted state
   * (never a network call) before every operation and every subscription output of the
   * connection (`livenessGate`, trpc.ts). Set by the hub on an authenticated socket: the
   * persisted IdP-role mode/epoch/config, revocation and evidence age (hub-auth
   * `idpSessionLiveNow`). Absent: always live (unchanged behaviour).
   */
  principalLive?: () => boolean
  /**
   * Why {@link principal} is null although the socket presented a credential (the hub,
   * login on): `refused` — it is gone (expired, signed out, revoked); `unavailable` — it
   * could not be checked yet. Absent: no credential, or one that verified.
   */
  connectionAuth?: 'refused' | 'unavailable'
  /**
   * Called when a call was refused because the socket's presented credential was
   * refused (`connectionAuth: 'refused'`): the hub closes such a socket for a client that
   * asked for it (`@slayzone/trpc-server/connection-auth`). Absent: nothing happens.
   */
  onAuthRefused?: () => void
  /**
   * Bytes queued on this connection's socket, not yet sent (`ws.bufferedAmount`). Set
   * by the hub on a WebSocket connection; a stream that may drop what its client can
   * fill back (`pty.onData` with `gapFill`) holds while it is high. Absent: unknown,
   * nothing is held.
   */
  outboundBytes?: () => number
}

export type TrpcContextFactory = (req?: IncomingMessage) => TrpcContext
