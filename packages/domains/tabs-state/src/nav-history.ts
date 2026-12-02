import { create } from 'zustand'
import { useTabStore, type ActiveView, type TabState } from './useTabStore'

/**
 * Back/forward through the places this window showed: a task, the Home tab (with
 * the view it showed), or a full-page view (leaderboard, usage, context). Panels
 * inside a task are not steps. Per window (each renderer has its own module) and in
 * memory only: a restart starts empty.
 *
 * Recorded by watching the tab store, so every way of getting somewhere (sidebar,
 * tab bar, search, shortcuts, links) counts without each one reporting it.
 */
export type NavLocation =
  | { kind: 'task'; taskId: string }
  | { kind: 'home'; viewId: string | null }
  | { kind: 'page'; page: Exclude<ActiveView, 'tabs'> }

export const NAV_HISTORY_LIMIT = 50

interface NavHistoryState {
  back: NavLocation[]
  forward: NavLocation[]
  canGoBack: boolean
  canGoForward: boolean
}

const EMPTY: NavHistoryState = { back: [], forward: [], canGoBack: false, canGoForward: false }

export const useNavHistory = create<NavHistoryState>()(() => EMPTY)

function setStacks(back: NavLocation[], forward: NavLocation[]): void {
  useNavHistory.setState({
    back,
    forward,
    canGoBack: back.length > 0,
    canGoForward: forward.length > 0
  })
}

export function currentLocation(s: TabState): NavLocation | null {
  if (s.activeView !== 'tabs') return { kind: 'page', page: s.activeView }
  const tab = s.tabs[s.activeTabIndex]
  if (!tab) return null
  if (tab.type === 'task') return { kind: 'task', taskId: tab.taskId }
  return { kind: 'home', viewId: s.activeViewId }
}

function sameLocation(a: NavLocation | null, b: NavLocation | null): boolean {
  if (!a || !b) return a === b
  if (a.kind === 'task' && b.kind === 'task') return a.taskId === b.taskId
  if (a.kind === 'home' && b.kind === 'home') return a.viewId === b.viewId
  if (a.kind === 'page' && b.kind === 'page') return a.page === b.page
  return false
}

/** Whether `loc` can still be shown: its task exists (open or on the board), its view wasn't deleted. */
function reachable(loc: NavLocation, s: TabState): boolean {
  if (loc.kind === 'task') {
    return (
      s.tabs.some((t) => t.type === 'task' && t.taskId === loc.taskId) ||
      s._taskLookup.tasks.some((t) => t.id === loc.taskId)
    )
  }
  if (loc.kind === 'home') return loc.viewId === null || s.views.some((v) => v.id === loc.viewId)
  return true
}

// True while back/forward moves the tab store, so that move isn't recorded as a new step.
let applying = false
// The direction of the window's last move; see lastSwitchDirection.
let lastDirection: 'back' | 'forward' | null = null

/**
 * Which way the window's last move went, for the view switch animation to slide in
 * from the side you came from. Back/forward steps go their own way; any other move
 * goes by the tab order: 'forward' to a tab right of the one you left, 'back' to
 * one left of it. Null when there is no order to go by: the tab you left was
 * closed, or either end is a full-page view.
 */
export function lastSwitchDirection(): 'back' | 'forward' | null {
  return lastDirection
}

function tabOrderDirection(prev: TabState, s: TabState): 'back' | 'forward' | null {
  if (prev.activeView !== 'tabs' || s.activeView !== 'tabs') return null
  const left = prev.tabs[prev.activeTabIndex]
  if (!left) return null
  const leftIndex = s.tabs.findIndex((t) =>
    t.type === 'task' ? left.type === 'task' && t.taskId === left.taskId : t.type === left.type
  )
  if (leftIndex === -1 || leftIndex === s.activeTabIndex) return null
  return s.activeTabIndex > leftIndex ? 'forward' : 'back'
}

function show(loc: NavLocation): void {
  const tabs = useTabStore.getState()
  applying = true
  try {
    if (loc.kind === 'task') tabs.openTask(loc.taskId)
    else if (loc.kind === 'home') tabs.openView(loc.viewId)
    else tabs.setActiveView(loc.page)
  } finally {
    applying = false
  }
}

function push(stack: NavLocation[], loc: NavLocation | null): NavLocation[] {
  if (!loc || sameLocation(stack.at(-1) ?? null, loc)) return stack
  const next = [...stack, loc]
  return next.length > NAV_HISTORY_LIMIT ? next.slice(next.length - NAV_HISTORY_LIMIT) : next
}

/**
 * Step one place back or forward: take the next entry off that stack and put where
 * the window is now on the other. Entries that can no longer be shown (deleted task
 * or view) are dropped on the way.
 */
function step(direction: 'back' | 'forward'): void {
  const s = useTabStore.getState()
  const here = currentLocation(s)
  const { back, forward } = useNavHistory.getState()
  const from = [...(direction === 'back' ? back : forward)]
  let to = direction === 'back' ? forward : back
  let target: NavLocation | undefined
  while ((target = from.pop())) {
    if (!sameLocation(target, here) && reachable(target, s)) break
  }
  if (target) to = push(to, here)
  if (direction === 'back') setStacks(from, to)
  else setStacks(to, from)
  if (target) {
    lastDirection = direction
    show(target)
  }
}

export function navigateBack(): void {
  step('back')
}

export function navigateForward(): void {
  step('forward')
}

/** Start recording this window's steps; returns the stop. Starts from an empty history. */
export function startNavHistory(): () => void {
  setStacks([], [])
  lastDirection = null
  return useTabStore.subscribe((s, prev) => {
    // Restoring saved tabs at boot is where the window starts, not a step.
    if (!s.isLoaded || !prev.isLoaded || applying) return
    const from = currentLocation(prev)
    if (sameLocation(from, currentLocation(s))) return
    lastDirection = tabOrderDirection(prev, s)
    setStacks(push(useNavHistory.getState().back, from), [])
  })
}
