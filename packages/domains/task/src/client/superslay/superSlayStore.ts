import { useEffect, useSyncExternalStore } from 'react'
import {
  nextSuperSlayCorner,
  useTabStore,
  type SessionTally,
  type SuperSlayClock,
  type SuperSlayCorner
} from '@slayzone/tabs-state'
import type { SuperSlaySlide } from './superSlaySlide'
import type { SuperSlayVictory } from './superSlayVictoryRules'

/**
 * SuperSlay's state in this window (`@slayzone/tabs-state` `superslay.ts` has the rules):
 * whether it is open, the session it runs, the task it shows. Entering starts a new
 * session; leaving ends it. Whether it is open is the tab store's `superSlayOpen`, saved
 * with the view state: a launch or reload that finds it open opens SuperSlay again, with
 * a new session. Nothing else here is saved.
 */

export interface SuperSlaySession extends SuperSlayClock {
  /** The session's id: its history's (`superSlayHistory.ts`). */
  id: string
  /** What the session counted; null until the board is first seen. */
  tally: SessionTally | null
}

export interface SuperSlayState {
  /** A shell mounted SuperSlay (`SuperSlayHost`): the sidebar footer offers it. */
  available: boolean
  /** How many tasks SuperSlay would take you through now: the ⚡ badge. */
  queueCount: number
  /** ⚡ buttons on screen (`useSuperSlayButton`): the count reads the open asks while any is. */
  buttons: number
  /** Mirrors the tab store's `superSlayOpen`; change it with `openSuperSlay` / `closeSuperSlay`. */
  open: boolean
  session: SuperSlaySession | null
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
   * How the task shown came in (`superSlaySlideOf`): sliding the way the queue runs, or
   * not at all (entering, from or to nothing). Set with `currentId`.
   */
  slide: SuperSlaySlide | null
  /**
   * Where keys go: SuperSlay's single keys (control), or the task shown (task) — after
   * ⏎ or a click in it, until ⌃Esc or a click outside it.
   */
  mode: SuperSlayMode
  /**
   * Triage mode (I): walking the Inbox — tasks in triage, not yet accepted — one by one
   * instead of the queue. Off each time SuperSlay opens.
   */
  triaging: boolean
  /** The corner's look, a different one each time SuperSlay opens. */
  corner: SuperSlayCorner
  /**
   * Since when nothing is shown (epoch ms): set as the last task leaves, or entering
   * finds none — all slain's "Queue empty for".
   */
  emptySince: number
  /** The last time the last task in line was slain, and the look it played (`nextVictoryLook`). */
  victory: SuperSlayVictory | null
}

export type SuperSlayMode = 'control' | 'task'

let state: SuperSlayState = {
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
  corner: nextSuperSlayCorner(null),
  emptySince: 0,
  victory: null
}
const listeners = new Set<() => void>()
const subscribe = (listener: () => void): (() => void) => {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

/** Hear of every change of SuperSlay's state (outside React: `useSuperSlay`). */
export const subscribeSuperSlay = subscribe

export function getSuperSlayState(): SuperSlayState {
  return state
}

export function setSuperSlayState(
  patch: Partial<SuperSlayState> | ((s: SuperSlayState) => Partial<SuperSlayState>)
): void {
  const next = typeof patch === 'function' ? patch(state) : patch
  if (Object.entries(next).every(([k, v]) => state[k as keyof SuperSlayState] === v)) return
  state = { ...state, ...next }
  for (const l of listeners) l()
}

// Debug/e2e handle (mirrors window.__slayzone_layoutStore).
if (typeof window !== 'undefined') {
  ;(
    window as unknown as {
      __slayzone_superSlayStore?: { get: typeof getSuperSlayState; set: typeof setSuperSlayState }
    }
  ).__slayzone_superSlayStore = { get: getSuperSlayState, set: setSuperSlayState }
}

/** A slice of SuperSlay's state; re-renders when it changes (compare by `Object.is`). */
export function useSuperSlay<T>(select: (s: SuperSlayState) => T): T {
  return useSyncExternalStore(subscribe, () => select(state))
}

/** Enter SuperSlay: a new session, moving on after replies. */
export function openSuperSlay(): void {
  useTabStore.getState().setSuperSlayOpen(true)
}

/** Leave SuperSlay: its session ends. */
export function closeSuperSlay(): void {
  useTabStore.getState().setSuperSlayOpen(false)
}

/** Follow the saved flag: opened (by you, or a launch restoring it) starts a session. */
function mirrorOpen(open: boolean): void {
  if (open === state.open) return
  if (!open) return setSuperSlayState({ open: false, session: null })
  setSuperSlayState({
    open: true,
    following: true,
    mode: 'control',
    triaging: false,
    corner: nextSuperSlayCorner(state.corner),
    session: {
      id: crypto.randomUUID(),
      startedAt: Date.now(),
      extendedMs: 0,
      tally: null
    }
  })
}
mirrorOpen(useTabStore.getState().superSlayOpen)
useTabStore.subscribe((s) => s.superSlayOpen, mirrorOpen)

export function toggleSuperSlay(): void {
  if (state.open) closeSuperSlay()
  else openSuperSlay()
}

/**
 * A sidebar's ⚡ button: whether a shell offers SuperSlay, its count, whether it is
 * open. `shown`: the button is on screen — its count then includes the tasks waiting
 * for an answer to an ask, which SuperSlay reads only while a button shows or it is open.
 */
export function useSuperSlayButton(shown: boolean): {
  available: boolean
  count: number
  open: boolean
} {
  useEffect(() => {
    if (!shown) return
    setSuperSlayState((s) => ({ buttons: s.buttons + 1 }))
    return () => setSuperSlayState((s) => ({ buttons: s.buttons - 1 }))
  }, [shown])
  const available = useSuperSlay((s) => s.available)
  const count = useSuperSlay((s) => s.queueCount)
  const open = useSuperSlay((s) => s.open)
  return { available, count, open }
}
