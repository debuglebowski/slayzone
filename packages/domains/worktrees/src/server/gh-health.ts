/**
 * Which computers' `gh` is known NOT to be signed in to GitHub — so background reads
 * (a task's PR poll, the review inbox, the hub's PR watcher) stop starting a `gh`
 * there that can only fail again.
 *
 * Learned from gh's own answers, per computer (`noteGhAnswer`, called for every gh
 * call the hub routes): a "not signed in" answer marks it; any call that works there
 * clears it. While marked, a background read is refused at once
 * ({@link GhNotSignedInError}, `GH_NOT_SIGNED_IN`) — except one re-check when one comes
 * due (5 min, doubling to 1 h), since a `gh auth login` on that machine is not
 * something the hub can see. An explicit action (Create PR, merge, …) is never refused
 * here: it always runs gh, and its success clears the mark. A reconnect forgets it.
 *
 * @module worktrees/server/gh-health
 */
import { registerAppCode } from '@slayzone/trpc-server'
import { GH_NOT_SIGNED_IN } from '../shared/gh-not-signed-in'

export { GH_NOT_SIGNED_IN }

/** A background gh read refused: that computer's gh is not signed in to GitHub. */
export class GhNotSignedInError extends Error {
  readonly code = GH_NOT_SIGNED_IN
  constructor(readonly computerName: string) {
    super(
      `GitHub CLI is not signed in on ${computerName} — run \`gh auth login\` there, then refresh`
    )
    this.name = 'GhNotSignedInError'
  }
}

export function isGhNotSignedInError(err: unknown): err is GhNotSignedInError {
  return err instanceof GhNotSignedInError
}

registerAppCode((cause) => (isGhNotSignedInError(cause) ? GH_NOT_SIGNED_IN : undefined))

/** gh's answers that mean "no GitHub credentials here" (none, or rejected). */
const SIGNED_OUT = [
  /gh auth login/i,
  /not logged in(to)? (to )?any (github )?hosts?/i,
  /HTTP 401/i,
  /bad credentials/i,
  /requires authentication/i
]

export function isGhSignedOutAnswer(stderr: string): boolean {
  return SIGNED_OUT.some((re) => re.test(stderr))
}

const FIRST_WAIT_MS = 5 * 60_000
const MAX_WAIT_MS = 60 * 60_000
/** A re-check that never reports back (the computer dropped) frees its slot after this. */
const PROBE_SLOT_MS = 2 * 60_000

interface SignedOut {
  /** The wait after the last signed-out answer. */
  waitMs: number
  /** When the next background read may go through (one re-check). */
  dueAt: number
  /** A re-check is in flight until then. */
  probeUntil: number
}

const signedOut = new Map<string, SignedOut>()

/** Record a gh answer from `computerId`: signed out marks it, any success clears it. */
export function noteGhAnswer(
  computerId: string,
  answer: { status: number | null; stderr: string },
  now = Date.now()
): void {
  if (answer.status === 0) {
    signedOut.delete(computerId)
    return
  }
  if (!isGhSignedOutAnswer(answer.stderr ?? '')) return
  const known = signedOut.get(computerId)
  const waitMs = known ? Math.min(known.waitMs * 2, MAX_WAIT_MS) : FIRST_WAIT_MS
  signedOut.set(computerId, { waitMs, dueAt: now + waitMs, probeUntil: 0 })
}

/**
 * Must a background gh read on `computerId` be refused now? False when gh there is not
 * known to be signed out, or a re-check is due (it then holds the one slot).
 */
export function ghSignedOutBlock(computerId: string, now = Date.now()): boolean {
  const known = signedOut.get(computerId)
  if (!known) return false
  if (now < known.dueAt || now < known.probeUntil) return true
  known.probeUntil = now + PROBE_SLOT_MS
  return false
}

/** Is `computerId`'s gh known signed out (for pickers and the account route; no slot taken)? */
export function isGhSignedOut(computerId: string): boolean {
  return signedOut.has(computerId)
}

/** Forget one computer (it reconnected: its gh may have changed), or every one. */
export function clearGhHealth(computerId?: string): void {
  if (computerId === undefined) signedOut.clear()
  else signedOut.delete(computerId)
}

/**
 * Run one routed gh call on `computer` with this memory: a `background` read (a poll,
 * the hub's watcher) is refused while its gh is known signed out, and refused with the
 * same typed error when gh answers "not signed in"; an explicit action always runs and
 * gets gh's own answer. Every answer updates the memory.
 */
export async function runGhChecked<T extends { status: number | null; stderr: string }>(
  computer: { id: string; name: () => Promise<string> },
  background: boolean,
  run: () => Promise<T>
): Promise<T> {
  if (background && ghSignedOutBlock(computer.id))
    throw new GhNotSignedInError(await computer.name())
  const res = await run()
  noteGhAnswer(computer.id, res)
  if (background && res.status !== 0 && isGhSignedOutAnswer(res.stderr ?? ''))
    throw new GhNotSignedInError(await computer.name())
  return res
}
