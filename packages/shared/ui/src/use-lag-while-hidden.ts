import { startTransition, useEffect, useState } from 'react'

const IDLE_TIMEOUT_MS = 500

function whenIdle(cb: () => void): () => void {
  if (typeof window.requestIdleCallback === 'function') {
    const id = window.requestIdleCallback(cb, { timeout: IDLE_TIMEOUT_MS })
    return () => window.cancelIdleCallback(id)
  }
  const id = setTimeout(cb, 0)
  return () => clearTimeout(id)
}

/**
 * `value` while shown. While hidden, the value lags: a change reaches the caller only
 * once the browser is idle, in its own transition — never in the commits that carry the
 * change. `useDeferredValue` is not enough: its pass is batched with every other
 * deferred update, so a hidden home board re-rendering for a newly selected project
 * landed in the same commit that showed the newly active tab (the tabs' deferred index).
 */
export function useLagWhileHidden<T>(value: T, shown: boolean): T {
  const [lagged, setLagged] = useState(() => value)
  // Wrapped: `value` may be a function (a render callback), never an updater.
  // Shown: track the live value, so hiding again starts from the newest one.
  if (shown && lagged !== value) setLagged(() => value)
  const behind = !shown && lagged !== value
  useEffect(() => {
    if (!behind) return
    return whenIdle(() => startTransition(() => setLagged(() => value)))
  }, [behind, value])
  return shown ? value : lagged
}
