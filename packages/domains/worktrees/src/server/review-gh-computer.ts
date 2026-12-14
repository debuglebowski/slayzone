/**
 * Which computer's `gh` reads the review inbox (account-level gh: my PRs across GitHub).
 *
 * The user may choose one (`reviews_gh_computer_id`, per user on each hub); else it is
 * automatic: the caller's default computer when its gh can answer, else another of the
 * caller's computers that can — and the answer says which one it fell back from, so the
 * sync bar can say so. A computer that cannot answer is never asked every poll:
 *   - `needs-update`: its SlayZone predates `gh.account` (learned once per connection);
 *   - `update-pending`: its old session host still runs work, only maintenance is served;
 *   - `signed-out`: its gh is not signed in to GitHub (gh-health.ts).
 *
 * @module worktrees/server/review-gh-computer
 */
import { registerAppCode } from '@slayzone/trpc-server'

export type GhComputerState = 'ok' | 'needs-update' | 'update-pending' | 'signed-out'

/** One of the caller's connected computers, and what is known of its gh. */
export interface GhAccountCandidate {
  id: string
  name: string
  /** The caller's default computer (the one a project without its own uses). */
  isDefault: boolean
  state: GhComputerState
}

/** The computer that was passed over: the default (or the chosen one, gone). */
export interface GhFallbackFrom {
  id: string
  /** Null: not connected (or not the caller's), so no name is known here. */
  name: string | null
  state: GhComputerState | 'offline'
}

export interface GhAccountPick {
  computer: GhAccountCandidate
  /** The user chose it (no fallback is ever made from a chosen, connected computer). */
  chosen: boolean
  fallbackFrom: GhFallbackFrom | null
}

export const GH_COMPUTER_UNAVAILABLE = 'GH_COMPUTER_UNAVAILABLE'

const WHY: Record<Exclude<GhComputerState, 'ok'>, string> = {
  'needs-update': 'needs a SlayZone update',
  'update-pending': "can't yet: its update is pending (stop its agents to finish it)",
  'signed-out': 'is not signed in to GitHub (`gh auth login`)'
}

/** Every connected computer of the caller's is known unable to read GitHub. */
export class GhComputerUnavailableError extends Error {
  readonly code = GH_COMPUTER_UNAVAILABLE
  constructor(candidates: readonly GhAccountCandidate[]) {
    super(
      `No computer can read GitHub: ${candidates
        .map((c) => `${c.name} ${c.state === 'ok' ? 'is available' : WHY[c.state]}`)
        .join('; ')}`
    )
    this.name = 'GhComputerUnavailableError'
  }
}

registerAppCode((cause) =>
  cause instanceof GhComputerUnavailableError ? GH_COMPUTER_UNAVAILABLE : undefined
)

const fallbackOf = (c: GhAccountCandidate): GhFallbackFrom => ({
  id: c.id,
  name: c.name,
  state: c.state
})

/**
 * The computer to ask, or null when the caller has none connected ("connect a
 * computer"). Throws {@link GhComputerUnavailableError} when none can answer.
 */
export function pickGhAccountComputer(
  candidates: readonly GhAccountCandidate[],
  chosenId: string | null
): GhAccountPick | null {
  if (candidates.length === 0) return null
  if (chosenId) {
    const chosen = candidates.find((c) => c.id === chosenId)
    if (chosen) return { computer: chosen, chosen: true, fallbackFrom: null }
  }
  const gone: GhFallbackFrom | null = chosenId
    ? { id: chosenId, name: null, state: 'offline' }
    : null
  const def = candidates.find((c) => c.isDefault) ?? null
  if (def?.state === 'ok') return { computer: def, chosen: false, fallbackFrom: gone }
  const capable = candidates.find((c) => c.state === 'ok')
  if (capable)
    return {
      computer: capable,
      chosen: false,
      fallbackFrom: gone ?? (def ? fallbackOf(def) : null)
    }
  // None can answer for sure. A signed-out one is still asked (one re-check now and
  // then, gh-health.ts): its refusal tells the user what to do.
  const signedOut =
    (def?.state === 'signed-out' ? def : null) ?? candidates.find((c) => c.state === 'signed-out')
  if (signedOut) return { computer: signedOut, chosen: false, fallbackFrom: gone }
  throw new GhComputerUnavailableError(candidates)
}
