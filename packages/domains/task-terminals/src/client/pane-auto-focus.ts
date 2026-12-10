import { createContext, useContext } from 'react'

/**
 * Whether a task's panes take focus by themselves: a terminal or chat as its page shows
 * or attaches, a new question or prompt as it comes. True (the default) in a task's
 * tab. A host that keeps the keys itself until you go into the task (SuperSlay) gives
 * false; it focuses the pane when you do. A focus you ask for (a click, a split, a
 * request) never waits on it.
 */
export const PaneAutoFocusContext = createContext(true)

/**
 * Whether the panes may take focus by themselves now. Read it when the trigger fires (a
 * show, an attach, a new question) through `useEffectEvent`, never as a trigger itself:
 * the host turning it on focuses nothing.
 */
export function usePaneAutoFocus(): boolean {
  return useContext(PaneAutoFocusContext)
}
