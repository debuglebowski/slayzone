import { createContext, use, useEffect } from 'react'
import { useStableCallback } from '@slayzone/ui'

/**
 * Between SuperSlay and the task page it shows: the page's own Acknowledge and Snooze
 * buttons are what SuperSlay's A and H keys press. The page registers them while they
 * show (and shows their keys on them); SuperSlay runs them.
 */
export type SuperSlayPageAction = 'acknowledge' | 'snooze'

export const SUPERSLAY_PAGE_KEYS: Record<SuperSlayPageAction, string> = {
  acknowledge: 'A',
  snooze: 'H'
}

export interface SuperSlayPageBridge {
  /** The page's button for `action` shows; the undo, when it goes. */
  register: (action: SuperSlayPageAction, run: () => void) => () => void
}

/** Present only around the task page SuperSlay shows. */
export const SuperSlayPageContext = createContext<SuperSlayPageBridge | null>(null)

/** A bridge and what runs a registered action (false: the page shows no such button). */
export function createSuperSlayPageBridge(): {
  bridge: SuperSlayPageBridge
  run: (action: SuperSlayPageAction) => boolean
} {
  const actions = new Map<SuperSlayPageAction, () => void>()
  return {
    bridge: {
      register: (action, run) => {
        actions.set(action, run)
        return () => {
          if (actions.get(action) === run) actions.delete(action)
        }
      }
    },
    run: (action) => {
      const run = actions.get(action)
      run?.()
      return !!run
    }
  }
}

/**
 * The page's button for `action`: registered with SuperSlay while `run` is given (the
 * button shows) and the page is SuperSlay's. Returns the key to show on the button.
 */
export function useSuperSlayPageAction(
  action: SuperSlayPageAction,
  run: (() => void) | null
): string | undefined {
  const bridge = use(SuperSlayPageContext)
  const press = useStableCallback((): void => run?.())
  const on = !!bridge && !!run
  useEffect(
    () => (on && bridge ? bridge.register(action, press) : undefined),
    [on, bridge, action, press]
  )
  return on ? SUPERSLAY_PAGE_KEYS[action] : undefined
}
