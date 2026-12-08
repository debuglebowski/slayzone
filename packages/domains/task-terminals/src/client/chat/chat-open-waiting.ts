/**
 * A Retry the user asked for: `asked` from the click (the availability check runs
 * first), `loading` while the load it started runs; over when that load ends.
 */
export type OpenRetry = 'asked' | 'loading' | null

/** The Retry's next phase, given whether a load runs now. */
export function advanceOpenRetry(retry: OpenRetry, hydrating: boolean): OpenRetry {
  if (retry === 'asked') return hydrating ? 'loading' : 'asked'
  if (retry === 'loading') return hydrating ? 'loading' : null
  return null
}

/**
 * Whether a failed open waits instead of showing the failure (`ChatOpenFailure`'s
 * `reconnecting`): `hub` while the hub socket is down (the chat reopens by itself
 * once it is back), `reopen` while the user's Retry runs.
 *
 * A reload nobody asked for (an availability poll, a recovery signal) leaves the
 * failure and its Retry on screen: a chat the hub keeps refusing would otherwise
 * flip to "Reopening chat…" on every background attempt and never show why.
 */
export function chatOpenWaiting(opts: {
  openError: string | null
  hubReconnecting: boolean
  retry: OpenRetry
}): 'hub' | 'reopen' | null {
  if (!opts.openError) return null
  if (opts.hubReconnecting) return 'hub'
  return opts.retry ? 'reopen' : null
}
