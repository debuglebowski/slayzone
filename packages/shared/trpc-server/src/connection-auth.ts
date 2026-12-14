/**
 * What a hub says about a `/trpc` socket's sign-in, and how — the contract both sides
 * read (client-safe: no Node, no tRPC server imports;
 * `@slayzone/trpc-server/connection-auth`).
 *
 * A socket resolves its credential ONCE, when it opens (hub `trpc-socket-context.ts`).
 * On a hub that requires login it ends up as one of {@link ConnectionAuthState}, which
 * `hub.describe` reports as `auth` and every refused call carries as `data.appCode`:
 *
 * | state       | what happened                                   | refusal `appCode`      |
 * | ----------- | ----------------------------------------------- | ---------------------- |
 * | `signed-in` | the credential verified                         | —                      |
 * | `none`      | no credential was presented                     | {@link AUTH_REQUIRED}  |
 * | `refused`   | it was presented and is gone (expired, revoked) | {@link SIGNED_OUT}     |
 * | `pending`   | it could not be checked right now               | {@link AUTH_UNAVAILABLE} |
 *
 * An open signed-in socket whose session ends is refused with {@link SESSION_ENDED} and
 * closed with {@link SESSION_ENDED_CLOSE_CODE}; the client reconnects and is checked
 * afresh.
 *
 * A `refused` socket is closed with {@link SESSION_ENDED_CLOSE_CODE} right after its
 * first refused call — only when the client asked for it ({@link AUTH_CLOSE_PARAM}).
 * Older apps (≤ 0.47) reconnect at once after a close and re-send what they were
 * refused, so for them the hub keeps the socket open, as it always did.
 *
 * A `pending` socket is checked again by the hub (30 s, doubling to 15 min). Once its
 * credential verifies the hub asks that client to reconnect (tRPC's own `reconnect`
 * message, which every tRPC 11 client follows without dropping anything); once it is
 * found gone the socket becomes `refused`.
 *
 * @module trpc-server/connection-auth
 */

/** What a hub that requires login made of a socket's credential (`hub.describe` `auth`). */
export type ConnectionAuthState = 'signed-in' | 'none' | 'refused' | 'pending'

/** Close code for a socket whose session ended or was refused (application range). */
export const SESSION_ENDED_CLOSE_CODE = 4401

/**
 * `connectionParams` key a client sends (value `'1'`) to say it handles
 * {@link SESSION_ENDED_CLOSE_CODE} on a refused credential: it holds its calls until
 * signed in again instead of reconnecting and re-sending them.
 */
export const AUTH_CLOSE_PARAM = 'authClose'

/** `data.appCode`: the socket presented no credential; the hub requires one. */
export const AUTH_REQUIRED = 'AUTH_REQUIRED'
/** `data.appCode`: the socket's credential is gone (expired, signed out, revoked). */
export const SIGNED_OUT = 'SIGNED_OUT'
/** `data.appCode`: the socket's credential could not be checked yet; the hub retries. */
export const AUTH_UNAVAILABLE = 'AUTH_UNAVAILABLE'
/** `data.appCode`: the socket's session ended while it was open; it is being closed. */
export const SESSION_ENDED = 'SESSION_ENDED'

/** Every refusal code above: a call refused for sign-in, never run. */
export const SIGN_IN_REFUSALS: readonly string[] = [
  AUTH_REQUIRED,
  SIGNED_OUT,
  AUTH_UNAVAILABLE,
  SESSION_ENDED
]

/** The cause of a sign-in refusal; the error formatter turns its `code` into `data.appCode`. */
export class SignInRefusal extends Error {
  constructor(
    readonly code: string,
    message: string
  ) {
    super(message)
    this.name = 'SignInRefusal'
  }
}

/** The sign-in refusal code `cause` carries, or undefined (any module copy). */
export function signInRefusalCode(cause: unknown): string | undefined {
  if (!(cause instanceof Error) || cause.name !== 'SignInRefusal') return undefined
  const code = (cause as { code?: unknown }).code
  return typeof code === 'string' && SIGN_IN_REFUSALS.includes(code) ? code : undefined
}
