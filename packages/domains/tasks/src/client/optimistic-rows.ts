import type { Dispatch, SetStateAction } from 'react'
import type { GroupKey } from './FilterState'

/**
 * Pure pieces of the board's optimistic edits (`useTasksData`): a change is laid
 * over the rows as per-row field values, and taken off again by laying the values
 * it replaced back over them. Undoing field by field (instead of swapping in a
 * whole-array snapshot) keeps any unrelated edit that landed in between.
 */

/** Field values per row id. */
export type RowEdits<T> = Map<string, Partial<T>>

interface Row {
  id: string
}

/**
 * `rows` with `edits` written over the rows they name. When `replaced` is given it
 * receives, per edited row, the values the edit overwrote. The same array comes
 * back when no row is named.
 */
export function applyRowEdits<T extends Row>(
  rows: T[],
  edits: RowEdits<T>,
  replaced?: RowEdits<T>
): T[] {
  if (edits.size === 0) return rows
  let touched = false
  const out = rows.map((row) => {
    const edit = edits.get(row.id)
    if (edit === undefined) return row
    touched = true
    if (replaced) {
      const old: Partial<T> = {}
      for (const field of Object.keys(edit) as Array<keyof T>) old[field] = row[field]
      replaced.set(row.id, old)
    }
    return { ...row, ...edit }
  })
  return touched ? out : rows
}

/**
 * Lay `edits` over a state array now; the returned function lays the overwritten
 * values back. Both go through updater functions, so they queue in order behind
 * (and keep) whatever else was set meanwhile.
 */
export function overlayRows<T extends Row>(
  setRows: Dispatch<SetStateAction<T[]>>,
  edits: RowEdits<T>
): () => void {
  const replaced: RowEdits<T> = new Map()
  setRows((rows) => applyRowEdits(rows, edits, replaced))
  return () => setRows((rows) => applyRowEdits(rows, replaced))
}

/** `{ [field]: position }` for each id, in list order (a later duplicate wins). */
export function rankEdits<T>(ids: readonly string[], field: keyof T): RowEdits<T> {
  const edits: RowEdits<T> = new Map()
  ids.forEach((id, position) => {
    edits.set(id, { [field]: position } as Partial<T>)
  })
  return edits
}

/** Add `values` to the edit of every id in `ids`, keeping what it already sets. */
export function addToEdits<T>(
  edits: RowEdits<T>,
  ids: readonly string[],
  values: Partial<T>
): void {
  for (const id of ids) edits.set(id, { ...edits.get(id), ...values })
}

/**
 * The rows `leadingIds` names, in that order, then every other row in its current
 * order. Ids without a row, and repeats, are skipped.
 */
export function arrangeRows<T extends Row>(rows: T[], leadingIds: readonly string[]): T[] {
  const byId = new Map(rows.map((row) => [row.id, row]))
  const lead: T[] = []
  for (const id of leadingIds) {
    const row = byId.get(id)
    if (row === undefined) continue
    lead.push(row)
    byId.delete(id)
  }
  return [...lead, ...rows.filter((row) => byId.has(row.id))]
}

/** What dropping a task into a board column sets on it. */
export type ColumnValue = { status: string } | { priority: number }

/**
 * The value a board column stands for. Only status and priority columns (`p1`…)
 * take drops; any other grouping (due date, none, activity) has none.
 */
export function columnValueOf(groupBy: GroupKey, columnId: string): ColumnValue | null {
  if (groupBy === 'status') return { status: columnId }
  if (groupBy !== 'priority') return null
  const digits = /^p(\d+)$/.exec(columnId)?.[1]
  return digits === undefined ? null : { priority: Number(digits) }
}

interface ColumnTask {
  id: string
  project_id: string
  status: string
  priority: number
  order: number
}

const inColumn = (task: ColumnTask, value: ColumnValue): boolean =>
  'status' in value ? task.status === value.status : task.priority === value.priority

/**
 * A project's column, as ids, after dropping `incoming` at `index`: its other tasks
 * in manual (`order`) order with `incoming` spliced in at the index (clamped).
 */
export function columnAfterDrop(
  tasks: readonly ColumnTask[],
  projectId: string,
  value: ColumnValue,
  incoming: readonly string[],
  index: number
): string[] {
  const moving = new Set(incoming)
  const others = tasks
    .filter((t) => t.project_id === projectId && !moving.has(t.id) && inColumn(t, value))
    .sort((a, b) => a.order - b.order)
    .map((t) => t.id)
  const at = Math.min(Math.max(index, 0), others.length)
  others.splice(at, 0, ...incoming)
  return others
}
