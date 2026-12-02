import { useEffect, useRef, useState } from 'react'
import { useTabStore, type Space } from '@slayzone/tabs-state'

/** Changes this close together are one step (typing a name, a quick run of toggles). */
const COALESCE_MS = 600
const MAX_STEPS = 100

interface History {
  past: Space[][]
  future: Space[][]
}

const EMPTY: History = { past: [], future: [] }

/**
 * Undo / redo for the space builder: every change to the spaces while it is open
 * (from the builder or anywhere else) is a step; undo and redo put the spaces back.
 */
export function useSpacesHistory(): {
  canUndo: boolean
  canRedo: boolean
  undo: () => void
  redo: () => void
} {
  const [history, setHistory] = useState<History>(EMPTY)
  // Set while undo/redo writes the spaces, so that write is not recorded as a step.
  const applying = useRef(false)
  const lastAt = useRef(0)

  useEffect(
    () =>
      useTabStore.subscribe(
        (s) => s.spaces,
        (_next, prev) => {
          if (applying.current) return
          const now = Date.now()
          const coalesce = now - lastAt.current < COALESCE_MS
          lastAt.current = now
          setHistory((h) => ({
            past: coalesce && h.past.length > 0 ? h.past : [...h.past, prev].slice(-MAX_STEPS),
            future: []
          }))
        }
      ),
    []
  )

  const restore = (spaces: Space[]): void => {
    applying.current = true
    useTabStore.getState().setSpaces(spaces)
    applying.current = false
    lastAt.current = 0
  }
  const undo = (): void => {
    const prev = history.past.at(-1)
    if (!prev) return
    const current = useTabStore.getState().spaces
    restore(prev)
    setHistory({ past: history.past.slice(0, -1), future: [current, ...history.future] })
  }
  const redo = (): void => {
    const next = history.future[0]
    if (!next) return
    const current = useTabStore.getState().spaces
    restore(next)
    setHistory({ past: [...history.past, current], future: history.future.slice(1) })
  }
  return {
    canUndo: history.past.length > 0,
    canRedo: history.future.length > 0,
    undo,
    redo
  }
}
