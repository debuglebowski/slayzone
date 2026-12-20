import {
  getColumnById,
  getStatusByCategory,
  isTerminalStatus,
  type ColumnConfig
} from '@slayzone/workflow'
import type { TaskAutomationConfig } from './types'

/**
 * A project's "When Agent starts working" (`TaskAutomationConfig`): a real turn of a
 * task's agent moves the task to `on_terminal_active`, from the columns `move_from`
 * names (absent: every column but Done and Canceled). The hub applies it
 * (`createTaskAutomation`, @slayzone/projects/server).
 */

/** A new project's: agents starting work move their task to its first started column. */
export function defaultTaskAutomationConfig(
  columns: ColumnConfig[] | null | undefined
): TaskAutomationConfig | null {
  const started = getStatusByCategory('started', columns)
  return started ? { on_terminal_active: started, on_terminal_idle: null } : null
}

/** Where an agent starting work moves a task in `status`; null: it stays. */
export function autoMoveTarget(
  config: TaskAutomationConfig | null | undefined,
  status: string,
  columns: ColumnConfig[] | null | undefined
): string | null {
  const target = config?.on_terminal_active
  if (!target || target === status || !getColumnById(target, columns)) return null
  // Never out of Done or Canceled: an explicit close wins.
  if (isTerminalStatus(status, columns)) return null
  if (config.move_from && !config.move_from.includes(status)) return null
  return target
}
