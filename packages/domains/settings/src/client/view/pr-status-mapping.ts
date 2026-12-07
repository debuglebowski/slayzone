/**
 * The PR → status mapping editor's pure model: which targets a phase may go to on a
 * board, and how a stored target shows there. The hub resolves a target the same way
 * (worktrees `resolvePrStatusTarget`): `stay`, `done` (the completed column), else a
 * column by id, label or slug.
 */
import { resolveColumns, resolveStatusId, type ColumnConfig } from '@slayzone/projects-contracts'
import {
  PR_PHASES,
  PR_TARGET_DONE,
  PR_TARGET_STAY,
  type PrPhase,
  type PrStatusMapping,
  type PrStatusTarget
} from '@slayzone/task-contracts'
import type { OverrideOption } from './ProjectOverrideRow'

/** How `target` shows on this board: the column it resolves to, else as stored. */
export function prTargetSelectValue(
  target: PrStatusTarget,
  columns: ColumnConfig[] | null | undefined
): string {
  if (target === PR_TARGET_STAY || target === PR_TARGET_DONE) return target
  return resolveStatusId(target, columns) ?? target
}

/**
 * Don't move, the done column, every column of the board (the default board when
 * none: hub-wide), then any target in `mapping` the board lacks — kept and marked,
 * so opening the editor never silently changes a value.
 */
export function prTargetOptions(
  columns: ColumnConfig[] | null | undefined,
  mapping: PrStatusMapping
): OverrideOption[] {
  const options: OverrideOption[] = [
    { value: PR_TARGET_STAY, label: "Don't move" },
    { value: PR_TARGET_DONE, label: 'Done column' },
    ...resolveColumns(columns).map((c) => ({ value: c.id, label: c.label }))
  ]
  for (const phase of PR_PHASES) {
    const value = prTargetSelectValue(mapping[phase], columns)
    if (!options.some((o) => o.value === value))
      options.push({ value, label: `${value} (not on this board)` })
  }
  return options
}

export function withPrTarget(
  mapping: PrStatusMapping,
  phase: PrPhase,
  target: PrStatusTarget
): PrStatusMapping {
  return { ...mapping, [phase]: target }
}
