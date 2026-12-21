import { useEffect, useSyncExternalStore } from 'react'
import {
  nextSlayModeCorner,
  useTabStore,
  type SessionTally,
  type SlayModeClock,
  type SlayModeCorner
} from '@slayzone/tabs-state'
import type { SlayModeSlide } from './slayModeSlide'
import type { SlayModeVictory } from './slayModeVictoryRules'

/**
 * Slay Mode's state in this window (`@slayzone/tabs-state` `slay-mode.ts` has the rules):
 * whether it is open, the session it runs, the task it shows. Entering starts a new
 * session; leaving ends it. Whether it is open is the tab store's `slayModeOpen`, saved
 * with the view state: a launch or reload that finds it open opens Slay Mode again, with
 * a new session. Nothing else here is saved.
 */

export interface SlayModeSession extends SlayModeClock {
  /** The session's id: its history's (`slayModeHistory.ts`). */
  id: string
  /** What the session counted; null until the board is first seen. */
  tally: SessionTally | null
}

export interface SlayModeState {
  /** A shell mounted Slay Mode (`SlayModeHost`): the sidebar footer offers it. */
  available: boolean
  /** How many tasks Slay Mode would take you through now: the ⚡ badge. */
  queueCount: number
  /** ⚡ buttons on screen (`useSlayModeButton`): the count reads the open asks while any is. */
  buttons: number
  /** Mirrors the tab store's `slayModeOpen`; change it with `openSlayMode` / `closeSlayMode`. */
  open: boolean
  session: SlayModeSession | null
  /** The task shown; null: none (all slain). */
  currentId: string | null
  /** Moving on after a reply; false once "Stay" was pressed, until you move yourself. */
  following: boolean
  /**
   * The task shown, once it was dealt with: you acted on its page (typed, pressed a
   * button), or it was answered elsewhere (`answeredElsewhere`). Leaving the queue then
   * is your doing (`shownFate`). Null again as another task shows.
   */
  touchedId: string | null
  /**
   * The task shown, once seen in the queue while shown; a task picked from outside it
   * (left out, not taken, running) stays put until it gets in (`shownFate`). Null again
   * as another task shows.
   */
  queuedId: string | null
  /** When the task shown was shown (epoch ms): an interaction after it is an answer. */
  shownAt: number
  /**
   * How the task shown came in (`slayModeSlideOf`): sliding the way the queue runs, or
   * not at all (entering, from or to nothing). Set with `currentId`.
   */
  slide: SlayModeSlide | null
  /**
   * Where keys go: Slay Mode's single keys (control), or the task shown (task) — after
   * ⏎ or a click in it, until ⌃Esc or a click outside it.
   */
  mode: SlayModeFocus
  /**
   * Triage mode (I): walking the Inbox — tasks in triage, not yet accepted — one by one
   * instead of the queue. Off each time Slay Mode opens.
   */
  triaging: boolean
  /** The task Triage mode shows (`SlayModeTriage`); null: none, or not triaging. */
  triageId: string | null
  /**
   * Refine mode (F): walking Todo, then Backlog, by priority (`SlayModeRefine`). `key`:
   * opened by you, open until you leave it; `auto`: opened by itself as every task was
   * running or slain, closed as one waits on you again. Null: off (each time Slay Mode
   * opens).
   */
  refining: 'key' | 'auto' | null
  /** The task Refine mode shows; null: none, or not refining. */
  refineId: string | null
  /** Tasks Refine set aside this session (its Not now), oldest first: walked last. */
  refineNotNow: readonly string[]
  /**
   * The empty queue (its `emptySince`) you left Refine on: it doesn't open by itself again
   * until the queue fills and empties anew.
   */
  refineLeftAt: number
  /**
   * A task to show as soon as it is on the board (`showInSlayMode`): one made while
   * Slay Mode is open (⌘⇧N). Null: none asked, or shown.
   */
  showRequest: string | null
  /** The corner's look, a different one each time Slay Mode opens. */
  corner: SlayModeCorner
  /**
   * Since when nothing is shown (epoch ms): set as the last task leaves, or entering
   * finds none — all slain's "Queue empty for".
   */
  emptySince: number
  /** The last time the last task in line was slain, and the look it played (`nextVictoryLook`). */
  victory: SlayModeVictory | null
  /**
   * Tasks put back this session (Not now, N), oldest first: each waits behind the other
   * tasks of its group (`slayModeQueue`). Clear not now (R) empties it; so does a new
   * session.
   */
  notNow: readonly string[]
}

export type SlayModeFocus = 'control' | 'task'

let state: SlayModeState = {
  available: false,
  queueCount: 0,
  buttons: 0,
  open: false,
  session: null,
  currentId: null,
  following: true,
  touchedId: null,
  queuedId: null,
  shownAt: 0,
  slide: null,
  mode: 'control',
  triaging: false,
  triageId: null,
  refining: null,
  refineId: null,
  refineNotNow: [],
  refineLeftAt: 0,
  showRequest: null,
  corner: nextSlayModeCorner(null),
  emptySince: 0,
  victory: null,
  notNow: []
}
const listeners = new Set<() => void>()
const subscribe = (listener: () => void): (() => void) => {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

/** Hear of every change of Slay Mode's state (outside React: `useSlayMode`). */
export const subscribeSlayMode = subscribe

export function getSlayModeState(): SlayModeState {
  return state
}

export function setSlayModeState(
  patch: Partial<SlayModeState> | ((s: SlayModeState) => Partial<SlayModeState>)
): void {
  const next = typeof patch === 'function' ? patch(state) : patch
  if (Object.entries(next).every(([k, v]) => state[k as keyof SlayModeState] === v)) return
  state = { ...state, ...next }
  for (const l of listeners) l()
}

// Debug/e2e handle (mirrors window.__slayzone_layoutStore).
if (typeof window !== 'undefined') {
  ;(
    window as unknown as {
      __slayzone_slayModeStore?: { get: typeof getSlayModeState; set: typeof setSlayModeState }
    }
  ).__slayzone_slayModeStore = { get: getSlayModeState, set: setSlayModeState }
}

/** A slice of Slay Mode's state; re-renders when it changes (compare by `Object.is`). */
export function useSlayMode<T>(select: (s: SlayModeState) => T): T {
  return useSyncExternalStore(subscribe, () => select(state))
}

/** Enter Slay Mode: a new session, moving on after replies. */
export function openSlayMode(): void {
  useTabStore.getState().setSlayModeOpen(true)
}

/** Leave Slay Mode: its session ends. */
export function closeSlayMode(): void {
  useTabStore.getState().setSlayModeOpen(false)
}

/** Follow the saved flag: opened (by you, or a launch restoring it) starts a session. */
function mirrorOpen(open: boolean): void {
  if (open === state.open) return
  if (!open) return setSlayModeState({ open: false, session: null, notNow: [], showRequest: null })
  setSlayModeState({
    open: true,
    following: true,
    mode: 'control',
    triaging: false,
    refining: null,
    refineNotNow: [],
    refineLeftAt: 0,
    notNow: [],
    corner: nextSlayModeCorner(state.corner),
    session: {
      id: crypto.randomUUID(),
      startedAt: Date.now(),
      extendedMs: 0,
      tally: null
    }
  })
}
mirrorOpen(useTabStore.getState().slayModeOpen)
useTabStore.subscribe((s) => s.slayModeOpen, mirrorOpen)

/**
 * The task Slay Mode shows now: Triage mode's while triaging, Refine mode's while
 * refining, else the queue's. Null: Slay Mode closed, or nothing shown (all slain).
 */
export function slayModeShownTaskId(s: SlayModeState = state): string | null {
  if (!s.open) return null
  return s.triaging ? s.triageId : s.refining ? s.refineId : s.currentId
}

/**
 * Show `taskId` in Slay Mode (out of Triage mode) once it is on the board, the way a
 * pick from the queue does: a task just made there (⌘⇧N). Closed: nothing.
 */
export function showInSlayMode(taskId: string): void {
  if (state.open) setSlayModeState({ showRequest: taskId })
}

/** Every task set aside (N) back in line (R). */
export function clearNotNow(): void {
  setSlayModeState({ notNow: [] })
}

/** Not now (N): move tasks behind those already set aside, keeping selection order. */
export function setNotNow(taskIds: string | readonly string[], back: boolean): void {
  setSlayModeState((s) => {
    const moving = new Set(typeof taskIds === 'string' ? [taskIds] : taskIds)
    const rest = s.notNow.filter((id) => !moving.has(id))
    const notNow = back ? [...rest, ...moving] : rest
    if (notNow.length === s.notNow.length && notNow.every((id, i) => s.notNow[i] === id)) return {}
    return { notNow }
  })
}

export function toggleSlayMode(): void {
  if (state.open) closeSlayMode()
  else openSlayMode()
}

/**
 * A sidebar's ⚡ button: whether a shell offers Slay Mode, its count, whether it is
 * open. `shown`: the button is on screen — its count then includes the tasks waiting
 * for an answer to an ask, which Slay Mode reads only while a button shows or it is open.
 */
export function useSlayModeButton(shown: boolean): {
  available: boolean
  count: number
  open: boolean
} {
  useEffect(() => {
    if (!shown) return
    setSlayModeState((s) => ({ buttons: s.buttons + 1 }))
    return () => setSlayModeState((s) => ({ buttons: s.buttons - 1 }))
  }, [shown])
  const available = useSlayMode((s) => s.available)
  const count = useSlayMode((s) => s.queueCount)
  const open = useSlayMode((s) => s.open)
  return { available, count, open }
}
