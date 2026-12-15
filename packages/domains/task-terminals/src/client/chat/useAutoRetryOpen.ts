import { useEffect, useRef } from 'react'
import { useStableCallback } from '@slayzone/ui'

const FIRST_MS = 5_000
const MAX_MS = 60_000

/**
 * A chat that failed to open tries again by itself while it is shown: after 5 s,
 * then twice as long each time, at most every 60 s. 2026-12-15: every open timed out
 * while the computer was busy; once it was free, each failed tab stayed failed until
 * the user pressed Retry. The failure and its Retry stay on screen meanwhile
 * (`chatOpenWaiting`). A new failure after an open starts again at 5 s.
 */
export function useAutoRetryOpen(opts: {
  active: boolean
  failed: boolean
  /** A load runs: its outcome decides; no timer meanwhile. */
  loading: boolean
  retry: () => void
}): void {
  const { active, failed, loading } = opts
  const retry = useStableCallback(opts.retry)
  const attempts = useRef(0)
  useEffect(() => {
    if (!failed) {
      attempts.current = 0
      return
    }
    if (!active || loading) return
    const delay = Math.min(FIRST_MS * 2 ** attempts.current, MAX_MS)
    const timer = setTimeout(() => {
      attempts.current++
      retry()
    }, delay)
    return () => clearTimeout(timer)
  }, [active, failed, loading, retry])
}
