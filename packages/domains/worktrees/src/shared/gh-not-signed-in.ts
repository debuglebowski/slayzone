/**
 * The stable code (tRPC `data.appCode`) of a background gh read the hub refused
 * because that computer's `gh` is not signed in to GitHub (server: `gh-health`).
 * A client tells it apart from a real failure: it stops its timer polling until
 * something changes, instead of backing off and asking again.
 */
export const GH_NOT_SIGNED_IN = 'GH_NOT_SIGNED_IN'

/** Whether `err` (a tRPC client error) is the hub's "gh is not signed in" refusal. */
export function isGhNotSignedInAnswer(err: unknown): boolean {
  if (typeof err !== 'object' || err === null) return false
  const data = (err as { data?: { appCode?: unknown } | null }).data
  return data?.appCode === GH_NOT_SIGNED_IN
}
