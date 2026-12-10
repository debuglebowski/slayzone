import { useEffect, useSyncExternalStore } from 'react'
import {
  nextSuperSlayCorner,
  type SessionTally,
  type SuperSlayClock,
  type SuperSlayCorner
} from '@slayzone/tabs-state'

/**
 * SuperSlay's state in this window (`@slayzone/tabs-state` `superslay.ts` has the rules):
 * whether it is open, the session it runs, the task it shows. Entering starts a new
 * session; leaving ends it. Nothing here is persisted: a reload leaves SuperSlay.
 */

export interface SuperSlaySession extends SuperSlayClock {
  /** Time ran out: the "Session over" card asks what next (When time is up: Ask me). */
  ended: boolean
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
  open: boolean
  session: SuperSlaySession | null
  /** The task shown; null: none (all slain). */
  currentId: string | null
  /** Moving on after a reply; false once "Stay" was pressed, until you move yourself. */
  following: boolean
  /**
   * The task shown, once you acted on its page (typed, pressed a button): leaving the
   * queue then is your doing (`shownFate`). Null again as another task shows.
   */
  touchedId: string | null
  /**
   * Where keys go: SuperSlay's single keys (control), or the task shown (task) — after
   * ⏎ or a click in it, until ⌃Esc or a click outside it.
   */
  mode: SuperSlayMode
  /** The corner's look, a different one each time SuperSlay opens. */
  corner: SuperSlayCorner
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
  mode: 'control',
  corner: nextSuperSlayCorner(null)
}
const listeners = new Set<() => void>()
const subscribe = (listener: () => void): (() => void) => {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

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
export function openSuperSlay(now = Date.now()): void {
  if (state.open) return
  setSuperSlayState({
    open: true,
    following: true,
    mode: 'control',
    corner: nextSuperSlayCorner(state.corner),
    session: { startedAt: now, extendedMs: 0, ended: false, tally: null }
  })
}

/** Leave SuperSlay: its session ends. */
export function closeSuperSlay(): void {
  if (!state.open) return
  setSuperSlayState({ open: false, session: null })
}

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
