import { createContext, use, useEffect } from 'react'
import { useStableCallback } from '@slayzone/ui'
import type { TaskChange } from './taskChange'

export type { TaskChange, TaskChangePatch } from './taskChange'

/**
 * Between SuperSlay and the task page it shows: SuperSlay's header holds the task's
 * actions — Acknowledge (A), Snooze (H), Blocked (B), Done (D) — and they run the page's
 * own: its acknowledge, its snooze dialog, its blocked flag, its move to done. The page
 * registers each while it applies (its own Acknowledge and Snooze stay hidden while
 * SuperSlay holds the page); SuperSlay shows the button and runs it.
 */
export type SuperSlayPageAction = 'acknowledge' | 'snooze' | 'block' | 'done'

/** How SuperSlay runs an action. */
export interface TaskActionOptions {
  /**
   * Ask the user first (SuperSlay's confirm dialog); false: cancelled. The action asks
   * when nothing else does: Done not while the Complete dialog asks (it confirms itself).
   */
  confirm?: () => Promise<boolean>
}

/**
 * Running an action: what it changed once it landed, null when it changed nothing (a
 * dialog cancelled, a write that failed); nothing from an action that does not say.
 */
export type TaskActionRun = (options?: TaskActionOptions) => Promise<TaskChange | null> | void

export interface SuperSlayPageBridge {
  /** The page offers `action`; the undo, when it no longer does. */
  register: (action: SuperSlayPageAction, run: TaskActionRun) => () => void
  /**
   * The width (px) the page reads best at — told while its agent shows alone: the
   * spotlight's, which is full width otherwise. The undo, when it no longer says.
   */
  showWidth: (width: number) => () => void
}

/** Present only around the task page SuperSlay shows. */
export const SuperSlayPageContext = createContext<SuperSlayPageBridge | null>(null)

/**
 * A bridge; what runs a registered action (false: the page offers no such action); and
 * which actions the page offers now (`available`, a snapshot kept while nothing
 * changes) with `subscribe` to hear of changes — for `useSyncExternalStore`.
 */
export function createSuperSlayPageBridge(): {
  bridge: SuperSlayPageBridge
  /** What it changed (see `TaskActionRun`); false: the page offers no such action. */
  run: (
    action: SuperSlayPageAction,
    options?: TaskActionOptions
  ) => Promise<TaskChange | null> | false
  available: () => ReadonlySet<SuperSlayPageAction>
  /** The width the page reads best at; null: none told (full width). */
  width: () => number | null
  subscribe: (listener: () => void) => () => void
} {
  const actions = new Map<SuperSlayPageAction, TaskActionRun>()
  const listeners = new Set<() => void>()
  let snapshot: ReadonlySet<SuperSlayPageAction> = new Set()
  // The newest width told: a stale undo leaves it.
  let shownWidth: { width: number } | null = null
  const notify = (): void => {
    for (const listener of listeners) listener()
  }
  const changed = (): void => {
    snapshot = new Set(actions.keys())
    notify()
  }
  return {
    bridge: {
      register: (action, run) => {
        const had = actions.has(action)
        actions.set(action, run)
        if (!had) changed()
        return () => {
          if (actions.get(action) !== run) return
          actions.delete(action)
          changed()
        }
      },
      showWidth: (width) => {
        const told = { width }
        shownWidth = told
        notify()
        return () => {
          if (shownWidth !== told) return
          shownWidth = null
          notify()
        }
      }
    },
    run: (action, options) => {
      const run = actions.get(action)
      if (!run) return false
      return Promise.resolve(run(options)).then((change) => change ?? null)
    },
    available: () => snapshot,
    width: () => shownWidth?.width ?? null,
    subscribe: (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    }
  }
}

/** The page is the one SuperSlay shows: SuperSlay's header holds its task actions. */
export function useInSuperSlay(): boolean {
  return use(SuperSlayPageContext) !== null
}

/**
 * Outside SuperSlay, the same actions of the page that owns the task keys (its tab's):
 * what the keys run while every panel is unfocused (`unfocus/`, ⇧Esc).
 */
export const unfocusPage = createSuperSlayPageBridge()

/**
 * The page's `action`, offered while `run` is given: to SuperSlay when the page is
 * SuperSlay's, else to the unfocused keys while the page owns the task keys (`ownsKeys`).
 */
export function useSuperSlayPageAction(
  action: SuperSlayPageAction,
  run: TaskActionRun | null,
  ownsKeys: boolean
): void {
  const inSuperSlay = use(SuperSlayPageContext)
  const bridge = inSuperSlay ?? (ownsKeys ? unfocusPage.bridge : null)
  const press = useStableCallback(
    (options?: TaskActionOptions): Promise<TaskChange | null> | void => run?.(options)
  )
  const on = !!bridge && !!run
  useEffect(
    () => (on && bridge ? bridge.register(action, press) : undefined),
    [on, bridge, action, press]
  )
}

/**
 * How wide (px) an agent shown alone reads well — a chat's lines at a comfortable
 * length: the spotlight's (S) width for it.
 */
export const SUPERSLAY_READING_WIDTH = 1320

/**
 * The page SuperSlay shows tells it the width it reads best at (`width`, px); null: none
 * (the spotlight full width).
 */
export function useSuperSlayPageWidth(width: number | null): void {
  const bridge = use(SuperSlayPageContext)
  useEffect(() => (width === null ? undefined : bridge?.showWidth(width)), [bridge, width])
}
