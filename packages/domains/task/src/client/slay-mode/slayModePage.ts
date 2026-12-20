import { createContext, use, useEffect } from 'react'
import { useStableCallback } from '@slayzone/ui'
import type { TaskChange, TaskEditField } from './taskChange'

export type { TaskChange, TaskChangePatch } from './taskChange'

/**
 * Between Slay Mode and the task page it shows: Slay Mode's header holds the task's
 * actions — Back to Todo (A), Snooze (H), Blocked (B), Done (D) — and they run the page's
 * own: its move back to Todo, its snooze dialog, its blocked flag, its move to done. The
 * page registers each while it applies (its own Back to Todo and Snooze stay hidden while
 * Slay Mode holds the page); Slay Mode shows the button and runs it.
 */
export type SlayModePageAction =
  | 'back-to-todo'
  | 'snooze'
  | 'block'
  | 'done'
  // The task's fields (P X C # U, its ⋯ menu): each opens its dialog (`useTaskFieldEdits`).
  | TaskEditField

/** The keys of the header's task actions. */
export const ACTION_KEYS: Record<string, SlayModePageAction> = {
  a: 'back-to-todo',
  h: 'snooze',
  b: 'block',
  d: 'done',
  // The task's fields: each its dialog.
  p: 'priority',
  x: 'size',
  c: 'status',
  '#': 'tags',
  u: 'due'
}

/** How Slay Mode runs an action. */
export interface TaskActionOptions {
  /**
   * Ask the user first (Slay Mode's confirm dialog); false: cancelled. The action asks
   * when nothing else does: Done not while the Complete dialog asks (it confirms itself).
   */
  confirm?: () => Promise<boolean>
}

/**
 * Running an action: what it changed once it landed, null when it changed nothing (a
 * dialog cancelled, a write that failed); nothing from an action that does not say.
 */
export type TaskActionRun = (options?: TaskActionOptions) => Promise<TaskChange | null> | void

export interface SlayModePageBridge {
  /** The page offers `action`; the undo, when it no longer does. */
  register: (action: SlayModePageAction, run: TaskActionRun) => () => void
  /**
   * The width (px) the page reads best at — told while its agent shows alone: the
   * spotlight's, which is full width otherwise. The undo, when it no longer says.
   */
  showWidth: (width: number) => () => void
}

/** Present only around the task page Slay Mode shows. */
export const SlayModePageContext = createContext<SlayModePageBridge | null>(null)

/**
 * A bridge; what runs a registered action (false: the page offers no such action); and
 * which actions the page offers now (`available`, a snapshot kept while nothing
 * changes) with `subscribe` to hear of changes — for `useSyncExternalStore`.
 */
export function createSlayModePageBridge(): {
  bridge: SlayModePageBridge
  /** What it changed (see `TaskActionRun`); false: the page offers no such action. */
  run: (
    action: SlayModePageAction,
    options?: TaskActionOptions
  ) => Promise<TaskChange | null> | false
  available: () => ReadonlySet<SlayModePageAction>
  /** The width the page reads best at; null: none told (full width). */
  width: () => number | null
  subscribe: (listener: () => void) => () => void
} {
  const actions = new Map<SlayModePageAction, TaskActionRun>()
  const listeners = new Set<() => void>()
  let snapshot: ReadonlySet<SlayModePageAction> = new Set()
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

/** The page is the one Slay Mode shows: Slay Mode's header holds its task actions. */
export function useInSlayMode(): boolean {
  return use(SlayModePageContext) !== null
}

/**
 * Outside Slay Mode, the same actions of the page that owns the task keys (its tab's):
 * what the keys run while every panel is unfocused (`unfocus/`, ⇧Esc).
 */
export const unfocusPage = createSlayModePageBridge()

/**
 * The page's `action`, offered while `run` is given: to Slay Mode when the page is
 * Slay Mode's, else to the unfocused keys while the page owns the task keys (`ownsKeys`).
 */
export function useSlayModePageAction(
  action: SlayModePageAction,
  run: TaskActionRun | null,
  ownsKeys: boolean
): void {
  const inSlayMode = use(SlayModePageContext)
  const bridge = inSlayMode ?? (ownsKeys ? unfocusPage.bridge : null)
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
export const SLAY_MODE_READING_WIDTH = 1320

/**
 * The page Slay Mode shows tells it the width it reads best at (`width`, px); null: none
 * (the spotlight full width).
 */
export function useSlayModePageWidth(width: number | null): void {
  const bridge = use(SlayModePageContext)
  useEffect(() => (width === null ? undefined : bridge?.showWidth(width)), [bridge, width])
}
