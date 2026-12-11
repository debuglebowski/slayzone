import { getBrowserHost, type BrowserHostClient } from './browser-host'

/**
 * Keeps a task's browser tabs alive while no browser panel shows them.
 *
 * A tab's web view used to live exactly as long as its panel component: unmounting
 * the panel destroyed it. A task page leaves the window far more often than its tab
 * closes — SuperSlay moving on to the next task, a page moving between its tab and a
 * Portal or SuperSlay, explode mode, a hub reconnecting — and each time the page, its
 * login and what the user typed were lost, and the task's agent could no longer drive
 * its browser (`slay tasks browser`) until a panel showed it again.
 *
 * Now a panel only borrows a view: it TAKES the kept view of its (task, tab) when
 * there is one, and on unmount RELEASES it here, where it is parked off-window, still
 * live (main's `view.park`). `KeptBrowserRelays` answers `slay tasks browser` for the
 * parked tabs. A view dies only when its tab goes for good (`discard`: the tab closed
 * in its panel, its browser panel closed, its task tab closed) or to stay under the cap:
 * past `maxParked` parked views the least recently used one HIBERNATES — its view is
 * destroyed, its URL kept, and the next panel to show the tab opens it there.
 *
 * One keeper per window (renderer). Only browser tabs are kept, never web panels or
 * multi-device frames.
 */

export interface KeptTabMeta {
  /** The hub the task lives on: the relay answering for the parked tab talks to it. */
  hubId: string | null
  /** Its view lives in an isolated partition (see the relay's untrusted callers). */
  isolated: boolean
}

/** A task with parked tabs, as `KeptBrowserRelays` serves it. */
export interface KeptTask {
  taskId: string
  hubId: string | null
  tabs: ReadonlyArray<{ tabId: string; isolated: boolean }>
  activeTabId: string | null
}

export interface BrowserViewKeeper {
  /**
   * A panel mounting `(taskId, tabId)`: the parked view to show, now the panel's, or
   * null (create one). The caller checks it is still alive (`view.getWebContentsId`)
   * and calls `forget` when it is not.
   */
  take(taskId: string, tabId: string): string | null
  /** The view a panel created for `(taskId, tabId)`: it is the panel's until released. */
  register(taskId: string, tabId: string, viewId: string, meta: KeptTabMeta): void
  /** A taken view turned out dead (main destroyed it): drop it. */
  forget(taskId: string, tabId: string, viewId: string): void
  /** The panel showing `(taskId, tabId)` unmounted: park its view, or destroy it when doomed. */
  release(taskId: string, tabId: string, viewId: string): void
  /**
   * The tabs are gone for good (all of the task's when `tabIds` is omitted): a parked
   * view is destroyed now, one a panel still shows dies when that panel lets go.
   */
  discard(taskId: string, tabIds?: readonly string[]): void
  /** The URL a hibernated tab was at, once: the next view opens there. */
  takeHibernatedUrl(taskId: string, tabId: string): string | null
  /** The task's active browser tab (its panel's), for the relay answering while parked. */
  setActiveTab(taskId: string, tabId: string | null): void
  /** An agent used the task's parked browser: it is the last to hibernate. */
  touch(taskId: string): void
  /** Tasks with parked tabs. Stable identity between changes (useSyncExternalStore). */
  keptTasks(): readonly KeptTask[]
  subscribe(listener: () => void): () => void
}

/** Parked views a window keeps alive at most; past it the least recently used hibernate. */
export const MAX_PARKED_VIEWS = 8

interface Entry {
  taskId: string
  tabId: string
  viewId: string
  meta: KeptTabMeta
  state: 'held' | 'parked'
  /** Its tab is gone: the panel letting go destroys the view instead of parking it. */
  doomed: boolean
  usedAt: number
}

const keyOf = (taskId: string, tabId: string): string => `${taskId}\u0000${tabId}`

export function createBrowserViewKeeper(opts: {
  host: () => BrowserHostClient | null
  maxParked?: number
  now?: () => number
}): BrowserViewKeeper {
  const maxParked = opts.maxParked ?? MAX_PARKED_VIEWS
  const now = opts.now ?? Date.now
  const entries = new Map<string, Entry>()
  const hibernated = new Map<string, string>()
  const activeTabs = new Map<string, string | null>()
  const listeners = new Set<() => void>()
  let snapshot: readonly KeptTask[] = []
  // Strictly increasing, so the order of parks and uses is exact even within a ms.
  let clock = 0
  const tick = (): number => Math.max(now(), clock + 1)

  const call = (method: 'view.destroy' | 'view.park', viewId: string): void => {
    opts
      .host()
      ?.call(method, viewId)
      .catch((err: unknown) => console.warn(`[browser-keeper] ${method} failed:`, err))
  }

  const rebuild = (): void => {
    const byTask = new Map<string, KeptTask & { tabs: { tabId: string; isolated: boolean }[] }>()
    for (const e of entries.values()) {
      if (e.state !== 'parked') continue
      let task = byTask.get(e.taskId)
      if (!task) {
        task = {
          taskId: e.taskId,
          hubId: e.meta.hubId,
          tabs: [],
          activeTabId: activeTabs.get(e.taskId) ?? null
        }
        byTask.set(e.taskId, task)
      }
      task.tabs.push({ tabId: e.tabId, isolated: e.meta.isolated })
    }
    snapshot = [...byTask.values()]
    for (const l of listeners) l()
  }

  const destroy = (e: Entry): void => {
    const key = keyOf(e.taskId, e.tabId)
    // Only its own entry: a hibernating view's tab may have a new one by now.
    if (entries.get(key) === e) entries.delete(key)
    // Its registration only: a newer view of the tab registered itself already.
    if (!entries.has(key))
      opts
        .host()
        ?.call('tabs.unregister', e.taskId, e.tabId)
        .catch(() => {
          /* gone with the view anyway */
        })
    call('view.destroy', e.viewId)
  }

  /** Past the cap: the least recently used parked views go, their URLs kept. */
  const hibernateOverCap = (): void => {
    const parked = [...entries.values()].filter((e) => e.state === 'parked')
    if (parked.length <= maxParked) return
    parked.sort((a, b) => a.usedAt - b.usedAt)
    for (const e of parked.slice(0, parked.length - maxParked)) {
      // Off the books first: a panel mounting the tab meanwhile opens a fresh view.
      const key = keyOf(e.taskId, e.tabId)
      entries.delete(key)
      const host = opts.host()
      const done = (): void => destroy(e)
      if (!host) {
        done()
        continue
      }
      host
        .call('tabs.getUrl', e.taskId, e.tabId)
        .then((url) => {
          if (url && !entries.has(key)) hibernated.set(key, url)
        })
        .catch(() => {
          /* no URL: the tab opens where its panel last saved it */
        })
        .finally(done)
    }
  }

  /** The panel's tab registration ended with it: the parked view registers again. */
  const reRegister = (e: Entry): void => {
    const host = opts.host()
    if (!host) return
    const key = keyOf(e.taskId, e.tabId)
    host
      .call('view.getWebContentsId', e.viewId)
      .then(async (wcId) => {
        const cur = entries.get(key)
        if (wcId == null || cur !== e || cur.state !== 'parked') return
        await host.call('tabs.register', e.taskId, e.tabId, wcId)
        const active = activeTabs.get(e.taskId)
        if (active === e.tabId) await host.call('tabs.setActive', e.taskId, active)
      })
      .catch((err: unknown) => console.warn('[browser-keeper] re-register failed:', err))
  }

  return {
    take(taskId, tabId) {
      const e = entries.get(keyOf(taskId, tabId))
      if (!e || e.state !== 'parked') return null
      e.state = 'held'
      e.doomed = false
      e.usedAt = clock = tick()
      rebuild()
      return e.viewId
    },
    register(taskId, tabId, viewId, meta) {
      const key = keyOf(taskId, tabId)
      const prev = entries.get(key)
      // Two views for one tab (a second window showing it): the newer one is kept.
      if (prev && prev.viewId !== viewId && prev.state === 'parked') destroy(prev)
      hibernated.delete(key)
      entries.set(key, {
        taskId,
        tabId,
        viewId,
        meta,
        state: 'held',
        doomed: false,
        usedAt: (clock = tick())
      })
      if (prev?.state === 'parked') rebuild()
    },
    forget(taskId, tabId, viewId) {
      const key = keyOf(taskId, tabId)
      const e = entries.get(key)
      if (e?.viewId !== viewId) return
      entries.delete(key)
      if (e.state === 'parked') rebuild()
    },
    release(taskId, tabId, viewId) {
      const e = entries.get(keyOf(taskId, tabId))
      if (!e || e.viewId !== viewId) {
        // Not one this keeper holds (registered elsewhere, or already replaced).
        call('view.destroy', viewId)
        return
      }
      if (e.state === 'parked') return
      if (e.doomed) {
        destroy(e)
        return
      }
      e.state = 'parked'
      e.usedAt = clock = tick()
      call('view.park', viewId)
      reRegister(e)
      hibernateOverCap()
      rebuild()
    },
    discard(taskId, tabIds) {
      const wanted = tabIds ? new Set(tabIds) : null
      let changed = false
      for (const e of [...entries.values()]) {
        if (e.taskId !== taskId || (wanted && !wanted.has(e.tabId))) continue
        if (e.state === 'parked') {
          destroy(e)
          changed = true
        } else e.doomed = true
      }
      for (const key of [...hibernated.keys()]) {
        const [t, tab] = key.split('\u0000')
        if (t === taskId && (!wanted || wanted.has(tab))) hibernated.delete(key)
      }
      if (!tabIds) activeTabs.delete(taskId)
      if (changed) rebuild()
    },
    takeHibernatedUrl(taskId, tabId) {
      const key = keyOf(taskId, tabId)
      const url = hibernated.get(key) ?? null
      hibernated.delete(key)
      return url
    },
    setActiveTab(taskId, tabId) {
      if (activeTabs.get(taskId) === tabId) return
      activeTabs.set(taskId, tabId)
      if (snapshot.some((t) => t.taskId === taskId)) rebuild()
    },
    touch(taskId) {
      clock = tick()
      for (const e of entries.values()) if (e.taskId === taskId) e.usedAt = clock
    },
    keptTasks: () => snapshot,
    subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    }
  }
}

/** This window's keeper. */
export const browserViewKeeper: BrowserViewKeeper = createBrowserViewKeeper({
  host: getBrowserHost
})
