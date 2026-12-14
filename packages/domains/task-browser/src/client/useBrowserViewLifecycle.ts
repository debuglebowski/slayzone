import { useState, useEffect, useEffectEvent, useRef } from 'react'
import { useHubId } from '@slayzone/transport/client'
import { isIsolatedPartition, LOCAL_BROWSER_PARTITION } from '../shared'
import { callBrowserHost, getBrowserHost } from './browser-host'
import { browserViewKeeper } from './browser-view-keeper'

interface DesktopHandoffPolicy {
  protocol: string
  hostScope?: string
}

interface UseBrowserViewLifecycleOpts {
  scope?: 'view' | 'launch'
  tabId: string
  taskId: string
  url: string
  partition?: string
  kind?: 'browser-tab' | 'web-panel'
  desktopHandoffPolicy?: DesktopHandoffPolicy | null
  /**
   * A browser tab that outlives this component: its view comes from, and goes back
   * to, the window's browser-view keeper (`browser-view-keeper.ts`) — parked, not
   * destroyed, when the panel unmounts. Without it the view lives and dies with the
   * component (web panels).
   */
  keep?: boolean
}

// Spawns (or takes back from the keeper) and tears down (or parks) the native web view
// on THIS device's browser host (never the hub). No host (web shell) → no view.
export function useBrowserViewLifecycle(opts: UseBrowserViewLifecycleOpts): {
  viewId: string | null
} {
  const {
    tabId,
    taskId,
    url,
    partition,
    kind,
    desktopHandoffPolicy,
    keep = false,
    scope = 'view'
  } = opts
  const hubId = useHubId()
  const [viewId, setViewId] = useState<string | null>(null)
  const mountedRef = useRef(true)
  const currentTabIdRef = useRef(tabId)
  // url/partition/kind/desktopHandoffPolicy are the view's initial values only:
  // read once per create (retries reuse the same snapshot), never a re-create.
  const readInitialViewOpts = useEffectEvent(() => ({
    url,
    partition,
    kind,
    desktopHandoffPolicy,
    keep,
    hubId
  }))

  useEffect(() => {
    mountedRef.current = true
    currentTabIdRef.current = tabId
    const initial = readInitialViewOpts()

    // A tab whose kept view hibernated reopens where it was, not where it was saved.
    const startUrl =
      (initial.keep ? browserViewKeeper.takeHibernatedUrl(taskId, tabId) : null) ?? initial.url
    let createdViewId: string | null = null
    let retryTimer: ReturnType<typeof setTimeout> | null = null
    const stillWanted = (): boolean => mountedRef.current && currentTabIdRef.current === tabId
    const letGo = (id: string): void => {
      if (initial.keep) browserViewKeeper.release(taskId, tabId, id)
      else callBrowserHost(`${scope}.destroy`, id)
    }

    // The tab's view, kept while no panel showed it: the same page, scroll, login and
    // typed text. Checked alive first — main may have dropped it (its per-task cap).
    const tryTakeKept = (host: NonNullable<ReturnType<typeof getBrowserHost>>): boolean => {
      const kept = initial.keep ? browserViewKeeper.take(taskId, tabId) : null
      if (!kept) return false
      host
        .call('view.getWebContentsId', kept)
        .then(
          (wcId) => wcId != null,
          () => false
        )
        .then((alive) => {
          if (!alive) {
            browserViewKeeper.forget(taskId, tabId, kept)
            if (stillWanted()) void tryCreate()
            return
          }
          if (!stillWanted()) {
            letGo(kept)
            return
          }
          createdViewId = kept
          setViewId(kept)
        })
      return true
    }

    const tryCreate = async (): Promise<void> => {
      if (!stillWanted()) return
      const host = getBrowserHost()
      if (!host) return
      if (tryTakeKept(host)) return

      // Promise chain, not try/catch: React Compiler can't lower value blocks
      // inside try. `.catch` after `.then` covers the same span the try did.
      const create =
        scope === 'launch'
          ? host.call('launch.create', tabId, startUrl)
          : host.call('view.create', {
              taskId,
              tabId,
              partition: initial.partition,
              url: startUrl || 'about:blank',
              bounds: { x: 0, y: 0, width: 1, height: 1 },
              kind: initial.kind,
              desktopHandoffPolicy: initial.desktopHandoffPolicy
            })
      return create
        .then((id) => {
          if (!id) {
            // Manager returned null (window not ready) — retry
            console.warn('[useBrowserViewLifecycle] createView returned null, retrying in 500ms')
            retryTimer = setTimeout(() => {
              if (mountedRef.current) void tryCreate()
            }, 500)
            return
          }

          if (initial.keep)
            browserViewKeeper.register(taskId, tabId, id, {
              hubId: initial.hubId,
              // No partition = main's default, the user's own browser.
              isolated: isIsolatedPartition(initial.partition ?? LOCAL_BROWSER_PARTITION)
            })
          if (!stillWanted()) {
            letGo(id)
            return
          }

          createdViewId = id
          setViewId(id)
        })
        .catch((err) => {
          console.error('[useBrowserViewLifecycle] createView failed:', err)
          // Retry on failure (e.g., main process not ready)
          retryTimer = setTimeout(() => {
            if (mountedRef.current) void tryCreate()
          }, 500)
        })
    }

    void tryCreate()

    return () => {
      mountedRef.current = false
      if (retryTimer) clearTimeout(retryTimer)
      if (createdViewId) letGo(createdViewId)
      setViewId(null)
    }
  }, [tabId, taskId, scope])

  return { viewId }
}
