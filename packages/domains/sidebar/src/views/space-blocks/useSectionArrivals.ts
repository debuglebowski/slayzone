import { type RefObject, useEffect, useRef } from 'react'
import { flashElement } from '@slayzone/ui'
import { useTabStore, type TasksArrivals } from '@slayzone/tabs-state'
import type { TaskSection } from '../taskLists'
import { type Arrival, placeSectionArrivals, trackArrivals } from '../arrivals'

const NO_ARRIVALS = undefined

/**
 * A Tasks block's sections with the tasks that arrived in them placed as `mode` says
 * (`place`), and every arrival's row glowing as it comes in (`track`).
 *
 * The block's arrivals live in the tab store (`taskSectionArrivals`), so a reload keeps
 * an arrival where it was. Tracking runs after each render that changed what a section
 * holds: a task new to a section is stamped then and its row flashes (`flashElement`).
 * `track` false (the builder's preview): read only, nothing stamped, nothing glows.
 * `root`: the element holding the block's rows (an arrival's row is found in it).
 */
export function useSectionArrivals(
  blockId: string,
  sections: TaskSection[],
  options: { place: boolean; track: boolean; mode: TasksArrivals },
  root: RefObject<HTMLElement | null>
): TaskSection[] {
  const { place, track, mode } = options
  const stored = useTabStore((s) => s.taskSectionArrivals[blockId] ?? NO_ARRIVALS)
  const membership = sections.map((s) => `${s.key}:${s.tasks.map((t) => t.id).join(',')}`).join('|')
  const sectionsRef = useRef(sections)
  useEffect(() => {
    sectionsRef.current = sections
  })

  useEffect(() => {
    if (!track) return
    const store = useTabStore.getState()
    const { next, arrived, changed } = trackArrivals(
      store.taskSectionArrivals[blockId],
      sectionsRef.current,
      Date.now()
    )
    if (changed) store.setTaskSectionArrivals(blockId, next)
    if (arrived.length > 0 && root.current) flashArrivals(root.current, arrived)
  }, [blockId, membership, track, root])

  return place ? placeSectionArrivals(sections, stored, mode) : sections
}

/** Glow on each arrived row (its visible surface) under `root`. */
function flashArrivals(root: HTMLElement, arrived: readonly Arrival[]): void {
  for (const { sectionKey, taskId } of arrived) {
    const row = root.querySelector<HTMLElement>(
      `[data-group-key="${CSS.escape(sectionKey)}"] [data-task-id="${CSS.escape(taskId)}"]`
    )
    if (!row) continue
    flashElement(row.querySelector<HTMLElement>('[data-task-row-surface]') ?? row)
  }
}
