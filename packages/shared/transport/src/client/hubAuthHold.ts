import { TRPCClientError, type TRPCLink } from '@trpc/client'
import type { AnyTRPCRouter } from '@trpc/server'
import { observable, type Unsubscribable } from '@trpc/server/observable'
import { VERSION_EXEMPT_PATH } from '@slayzone/trpc-server/api-version'
import {
  AUTH_UNAVAILABLE,
  type ConnectionAuthState,
  SESSION_ENDED_CLOSE_CODE,
  SIGN_IN_REFUSALS,
  SIGNED_OUT
} from '@slayzone/trpc-server/connection-auth'

/**
 * What a hub connection's calls do about sign-in (`hubAuthHold`):
 *
 * - `open`: calls go to the hub.
 * - `checking`: a call was refused for sign-in, or the hub closed the socket with
 *   {@link SESSION_ENDED_CLOSE_CODE}; calls wait while `hub.describe` says why.
 * - `verifying`: the hub could not check this socket's sign-in yet (its identity
 *   provider is unreachable); it re-checks and asks the app to reconnect once it
 *   verifies. Calls wait.
 * - `signed-out`: the hub holds no sign-in for this socket (expired, revoked, never
 *   made). Calls wait until the user signs in again: the new token reaches the socket
 *   (`getOrCreateHubClient`), the next socket's `hub.describe` says signed in.
 */
export type HubSignInState = 'open' | 'checking' | 'verifying' | 'signed-out'

/** The fields of a `hub.describe` answer read here; older hubs send fewer. */
type DescribeAnswer = {
  authRequired?: boolean
  auth?: ConnectionAuthState | null
  scopes?: readonly string[] | null
}

/**
 * What a `hub.describe` answer says the socket's calls should do. A hub that reports
 * `auth` says it outright; for an older one, `authRequired` with no `scopes` means it
 * resolved no account for the socket (a hub too old for `scopes` is never signed out).
 */
export function signInStateOf(answer: unknown): Exclude<HubSignInState, 'checking'> {
  if (!answer || typeof answer !== 'object') return 'open'
  const d = answer as DescribeAnswer
  if (d.auth === 'pending') return 'verifying'
  if (d.auth === 'refused' || d.auth === 'none') return 'signed-out'
  if (d.auth === 'signed-in' || d.auth === null) return 'open'
  return d.authRequired === true && 'scopes' in d && d.scopes === null ? 'signed-out' : 'open'
}

/**
 * Was this call refused for sign-in? `data.appCode` names the reason on hubs that send
 * one (`@slayzone/trpc-server/connection-auth`); an older hub's UNAUTHORIZED carries
 * none and can only mean that.
 */
export function isSignInRefusal(err: unknown): boolean {
  const data = (err as Partial<TRPCClientError<AnyTRPCRouter>> | null)?.data as
    | { code?: unknown; appCode?: unknown }
    | undefined
  if (data?.code !== 'UNAUTHORIZED') return false
  return typeof data.appCode !== 'string' || SIGN_IN_REFUSALS.includes(data.appCode)
}

/**
 * How often one call is sent again after a sign-in refusal while the hub says it is
 * signed in (a refusal racing a sign-in). A call that delivers anything starts over.
 */
export const MAX_SIGN_IN_RESENDS = 2

/**
 * Operation context key (`query(input, { context: { [FAIL_WHILE_SIGNED_OUT]: true } })`):
 * this call fails at once while the hub's calls are held, and is not sent again after a
 * sign-in refusal. For a poller that must not wait on one hub (a reconcile across hubs
 * that would otherwise never finish); it skips that hub this round.
 */
export const FAIL_WHILE_SIGNED_OUT = 'failWhileSignedOut'

/** The error a {@link FAIL_WHILE_SIGNED_OUT} call gets instead of waiting. */
function heldError(state: HubSignInState): TRPCClientError<AnyTRPCRouter> {
  const verifying = state === 'verifying'
  return TRPCClientError.from({
    error: {
      code: -32001,
      message: verifying
        ? 'hub could not check the sign-in yet; retrying'
        : 'signed out of this hub; sign in again',
      data: {
        code: 'UNAUTHORIZED',
        httpStatus: 401,
        appCode: verifying ? AUTH_UNAVAILABLE : SIGNED_OUT
      }
    }
  })
}

export interface HubAuthHold {
  /** The link that holds this hub's calls (all but `hub.describe`) while not `open`. */
  link: TRPCLink<AnyTRPCRouter>
  state(): HubSignInState
  subscribe(onChange: () => void): () => void
  /** A socket became the one serving calls (tRPC `onActive`): ask what the hub made of it. */
  onActive(): void
  /** A socket closed; {@link SESSION_ENDED_CLOSE_CODE} means its sign-in ended. */
  onClose(code: number | undefined): void
  /**
   * Ask `hub.describe` and take its answer. Shared while one is in flight; a new
   * socket starts a new one. Rejects when the hub cannot be asked.
   */
  check(): Promise<unknown>
  /** Every `hub.describe` answer the hold takes, as it takes it. */
  subscribeAnswers(onAnswer: (answer: unknown) => void): () => void
}

export interface HubAuthHoldOptions {
  /** Ask the hub `hub.describe` over the socket serving calls now. */
  describe: () => Promise<unknown>
}

/**
 * Keeps a hub connection's calls away from a hub that would refuse them for sign-in,
 * and sends them once it would not.
 *
 * The hub resolves a socket's sign-in once, when it opens (`trpc-socket-context.ts`),
 * so the answer can only change on a new socket: each is asked `hub.describe` as it
 * becomes the one serving calls. A call refused for sign-in anyway (an older hub, a
 * session that ended while open) holds the calls and asks too. A call refused that
 * way is sent again once the hub says signed in — queries, mutations and
 * subscriptions alike, at most {@link MAX_SIGN_IN_RESENDS} times in a row.
 *
 * Nothing is held when the hub cannot be asked: the hub's own gate stays the
 * boundary, the hold only saves calls it would refuse.
 */
export function createHubAuthHold(opts: HubAuthHoldOptions): HubAuthHold {
  let state: HubSignInState = 'open'
  const listeners = new Set<() => void>()
  const answerListeners = new Set<(answer: unknown) => void>()
  /** Calls waiting for `open`. */
  const waiting = new Set<() => void>()
  // Bumped by every new socket: an answer asked before it says nothing about it.
  let generation = 0
  let inFlight: { generation: number; answer: Promise<unknown> } | null = null

  const setState = (next: HubSignInState): void => {
    if (next === state) return
    state = next
    for (const listener of [...listeners]) listener()
    if (state !== 'open') return
    for (const resume of [...waiting]) {
      waiting.delete(resume)
      resume()
    }
  }

  const describeOnce = (): Promise<unknown> => {
    try {
      return opts.describe()
    } catch (err) {
      return Promise.reject(err)
    }
  }

  const ask = (): Promise<unknown> => {
    if (inFlight && inFlight.generation === generation) return inFlight.answer
    const asked = generation
    // Forgotten before the answer is taken: a call it releases may be refused again,
    // and that refusal must ask afresh.
    const settle = (): void => {
      if (inFlight === entry) inFlight = null
    }
    let entry: { generation: number; answer: Promise<unknown> } | null = null
    const answer = describeOnce().then(
      (d) => {
        settle()
        if (asked === generation) {
          setState(signInStateOf(d))
          for (const listener of [...answerListeners]) listener(d)
        }
        return d
      },
      (err: unknown) => {
        settle()
        // Unknown is not signed out: calls go and the hub decides.
        if (asked === generation && state === 'checking') setState('open')
        throw err
      }
    )
    entry = { generation: asked, answer }
    inFlight = entry
    return answer
  }

  /** Something says this socket may be signed out: hold calls and ask. */
  const suspect = (): void => {
    if (state === 'open') setState('checking')
    ask().catch(() => undefined)
  }

  const link: TRPCLink<AnyTRPCRouter> =
    () =>
    ({ op, next }) =>
      observable((observer) => {
        if (op.path === VERSION_EXEMPT_PATH) return next(op).subscribe(observer)
        const noWait = op.context[FAIL_WHILE_SIGNED_OUT] === true
        let resends = 0
        let current: Unsubscribable | null = null
        let resume: (() => void) | null = null
        // A held call ends when its caller gives up, like one on the socket (tRPC's
        // wsLink completes an aborted call).
        const onAbort = (): void => {
          if (!resume) return
          waiting.delete(resume)
          resume = null
          observer.complete()
        }
        op.signal?.addEventListener('abort', onAbort, { once: true })
        const send = (): void => {
          if (state !== 'open') {
            if (noWait) return observer.error(heldError(state))
            if (op.signal?.aborted) return observer.complete()
            resume = send
            waiting.add(send)
            return
          }
          resume = null
          current = next(op).subscribe({
            next: (value) => {
              resends = 0
              observer.next(value)
            },
            complete: () => observer.complete(),
            error: (err) => {
              if (!isSignInRefusal(err)) return observer.error(err)
              if (noWait || resends >= MAX_SIGN_IN_RESENDS) {
                if (noWait) suspect()
                observer.error(err)
                return
              }
              resends++
              current = null
              suspect()
              send()
            }
          })
        }
        send()
        return () => {
          op.signal?.removeEventListener('abort', onAbort)
          if (resume) waiting.delete(resume)
          current?.unsubscribe()
        }
      })

  return {
    link,
    state: () => state,
    subscribe: (onChange) => {
      listeners.add(onChange)
      return () => listeners.delete(onChange)
    },
    onActive: () => {
      generation++
      ask().catch(() => undefined)
    },
    onClose: (code) => {
      if (code === SESSION_ENDED_CLOSE_CODE) suspect()
    },
    check: ask,
    subscribeAnswers: (onAnswer) => {
      answerListeners.add(onAnswer)
      return () => answerListeners.delete(onAnswer)
    }
  }
}
