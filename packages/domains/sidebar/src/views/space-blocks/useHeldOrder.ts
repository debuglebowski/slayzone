import { useState, type FocusEvent } from 'react'
import type { Task } from '@slayzone/task-contracts'
import type { TaskSection } from '../taskLists'
import { holdOrder } from '../taskLists'

/** Pointer / keyboard-focus handlers for the list's wrapper element. */
export interface HoldHandlers {
  onPointerEnter: () => void
  onPointerLeave: () => void
  onFocus: (e: FocusEvent<HTMLElement>) => void
  onBlur: (e: FocusEvent<HTMLElement>) => void
}

/**
 * Holds a list's order still while the user is in it: the pointer is over it or a row
 * has keyboard focus (`:focus-visible`; a row focused by a click doesn't hold). Rows
 * shown when the hold began keep their places; rows arriving during it follow them.
 * The list takes its own order once the user leaves.
 *
 * `sections`: the list as it would show now. `enabled`: false = never holds.
 * Returns the sections to show and the handlers for the list's wrapper.
 */
export function useHeldOrder(
  sections: TaskSection[],
  enabled: boolean
): { sections: TaskSection[]; handlers: HoldHandlers } {
  const [pointerIn, setPointerIn] = useState(false)
  const [keyboardIn, setKeyboardIn] = useState(false)
  const [heldIds, setHeldIds] = useState<readonly string[] | null>(null)

  const held = enabled && heldIds !== null
  const shown = held ? sections.map((s) => holdSection(s, heldIds)) : sections

  // The hold begins with the order shown at that moment and ends when neither the
  // pointer nor keyboard focus is in the list.
  const engage = (): void => {
    if (enabled && heldIds === null) setHeldIds(shown.flatMap((s) => s.tasks.map((t) => t.id)))
  }
  const update = (pointer: boolean, keyboard: boolean): void => {
    setPointerIn(pointer)
    setKeyboardIn(keyboard)
    if (pointer || keyboard) engage()
    else setHeldIds(null)
  }

  return {
    sections: shown,
    handlers: {
      onPointerEnter: () => update(true, keyboardIn),
      onPointerLeave: () => update(false, keyboardIn),
      onFocus: (e) => update(pointerIn, isKeyboardFocus(e.target)),
      onBlur: (e) => {
        const next = e.relatedTarget as Node | null
        if (next && e.currentTarget.contains(next)) return
        update(pointerIn, false)
      }
    }
  }
}

function holdSection(section: TaskSection, heldIds: readonly string[]): TaskSection {
  const tasks: Task[] = holdOrder(section.tasks, heldIds)
  return { ...section, tasks }
}

function isKeyboardFocus(el: EventTarget): boolean {
  try {
    return el instanceof Element && el.matches(':focus-visible')
  } catch {
    // An engine without :focus-visible: any focus counts.
    return true
  }
}
