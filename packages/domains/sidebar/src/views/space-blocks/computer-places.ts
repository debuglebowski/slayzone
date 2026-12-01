import { useMemo } from 'react'
import type { Project } from '@slayzone/projects-contracts'
import type { Task } from '@slayzone/task-contracts'
import { useTaskComputerPlaces } from '@slayzone/task/client/useTaskComputerPlaces'
import type { TaskComputerPlace } from '@slayzone/task/client/task-computer-place'

const NO_TASKS: Task[] = []
const NO_COMPUTER_PLACES: ReadonlyMap<string, TaskComputerPlace> = new Map()

/**
 * Laptop/cloud per task for a block's rows: read only while the block shows it, and
 * drawn only when at least one task runs remotely — with everything on this device
 * the icon would say nothing.
 */
export function useShownComputerPlaces(
  show: boolean,
  tasks: readonly Task[],
  projects: readonly Project[]
): ReadonlyMap<string, TaskComputerPlace> {
  const all = useTaskComputerPlaces(show ? tasks : NO_TASKS, projects)
  return useMemo(
    () => ([...all.values()].some((p) => p.where === 'remote') ? all : NO_COMPUTER_PLACES),
    [all]
  )
}
