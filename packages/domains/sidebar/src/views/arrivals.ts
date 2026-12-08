import type { Task } from '@slayzone/task-contracts'
import type { TasksArrivals } from '@slayzone/tabs-state'
import { PINNED_GROUP_KEY } from './treeGrouping'
import { type TaskSection, WAITING_BUCKETS } from './taskLists'

/**
 * When each task arrived in each section of a Tasks block: section key → task id →
 * epoch ms. 0: it was already there when the block began tracking (it keeps its
 * manual place).
 */
export type SectionArrivals = Record<string, Record<string, number>>

/** A task that just entered a section. */
export interface Arrival {
  sectionKey: string
  taskId: string
}

/**
 * The block's arrivals after it shows `sections` at `now`. A task new to a section
 * arrives now; one that left it is forgotten (it arrives again when it comes back).
 * `prev` undefined: the block was never tracked, so nothing arrived — every task shown
 * was already there. `changed`: `next` differs from `prev` (worth saving).
 */
export function trackArrivals(
  prev: SectionArrivals | undefined,
  sections: readonly Pick<TaskSection, 'key' | 'tasks'>[],
  now: number
): { next: SectionArrivals; arrived: Arrival[]; changed: boolean } {
  const next: SectionArrivals = {}
  const arrived: Arrival[] = []
  let changed = prev === undefined
  for (const s of sections) {
    if (s.tasks.length === 0) continue
    const before = prev?.[s.key]
    const stamps: Record<string, number> = {}
    for (const t of s.tasks) {
      const at = before?.[t.id]
      if (at !== undefined) stamps[t.id] = at
      else if (prev === undefined) stamps[t.id] = 0
      else {
        stamps[t.id] = now
        arrived.push({ sectionKey: s.key, taskId: t.id })
        changed = true
      }
    }
    if (before && Object.keys(before).length !== s.tasks.length) changed = true
    if (!before && prev !== undefined) changed = true
    next[s.key] = stamps
  }
  if (prev && Object.keys(prev).some((key) => !(key in next))) changed = true
  return { next, arrived, changed }
}

/**
 * `tasks` (in their manual order) with the ones that arrived (`stamps` > 0) placed as
 * `mode` says: above the rest newest first, below it newest last, or left in place. A
 * task the block hasn't stamped yet has just arrived. `stamps` undefined: the block is
 * not tracked, nothing moves.
 */
export function placeArrivals(
  tasks: readonly Task[],
  stamps: Readonly<Record<string, number>> | undefined,
  mode: TasksArrivals
): Task[] {
  if (!stamps || mode === 'in-place') return [...tasks]
  const at = (t: Task): number => stamps[t.id] ?? Number.POSITIVE_INFINITY
  const settled = tasks.filter((t) => at(t) === 0)
  const arrived = tasks.filter((t) => at(t) !== 0).sort((a, b) => at(a) - at(b))
  return mode === 'top' ? [...arrived.reverse(), ...settled] : [...settled, ...arrived]
}

/**
 * Every section with its arrivals placed (`placeArrivals`), but the pinned one (its
 * order is the pin order) and Needs you / Idle (placed by when the task started waiting
 * on you, `sectionsForBlock`).
 */
export function placeSectionArrivals(
  sections: readonly TaskSection[],
  arrivals: SectionArrivals | undefined,
  mode: TasksArrivals
): TaskSection[] {
  return sections.map((s) =>
    s.key === PINNED_GROUP_KEY || WAITING_BUCKETS.has(s.key)
      ? s
      : {
          ...s,
          tasks: placeArrivals(s.tasks, arrivals ? (arrivals[s.key] ?? {}) : undefined, mode)
        }
  )
}
