import { terminalOnThisDevice } from './terminal-on-this-device'

/** Where a task's work runs, as the sidebar marks it: this device, or anywhere else. */
export interface TaskComputerPlace {
  where: 'local' | 'remote'
  /** The computer's name; null when this caller's list does not show it. */
  name: string | null
  /** Known to be unable to take work right now (`usable` false). */
  offline: boolean
}

/** The fields of a `computers.list` row this reads. */
export interface PlaceComputerRow {
  id: string
  name: string
  usable?: boolean
  /** The hub's own co-located computer (absent on an older hub: treated as false). */
  onHubMachine?: boolean
}

/**
 * Local or remote for one task, from its hub's computer list — the same decision
 * `terminalOnThisDevice` takes from `resolveTaskComputer`, so the sidebar icon and
 * "is this terminal on my machine" never disagree. A null binding runs on the hub's
 * own computer. Null while the list is not in yet: no icon beats a wrong one.
 */
export function taskComputerPlace(input: {
  /** `workComputerId(task, project)`: the task's binding, else its project's computer. */
  computerId: string | null
  hubIsLocal: boolean
  /** This device's computer id on the task's hub (remote hubs), if it joined there. */
  myComputerIdOnHub: string | null
  computers: readonly PlaceComputerRow[] | undefined
}): TaskComputerPlace | null {
  if (!input.computers) return null
  const row =
    input.computerId === null
      ? input.computers.find((c) => c.onHubMachine === true)
      : input.computers.find((c) => c.id === input.computerId)
  const onHubMachine = input.computerId === null ? row !== undefined : row?.onHubMachine === true
  const local = terminalOnThisDevice({
    hubIsLocal: input.hubIsLocal,
    resolved: { computerId: input.computerId, onHubMachine },
    myComputerIdOnHub: input.myComputerIdOnHub
  })
  return {
    where: local ? 'local' : 'remote',
    name: row?.name ?? null,
    offline: row !== undefined && row.usable === false
  }
}
