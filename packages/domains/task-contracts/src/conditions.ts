/**
 * Condition trees: conditions joined by "and" / "or" in groups ("Task status is any of
 * In progress, Review or Is pinned"), over some set of fields `F`. Shared by every rule
 * set that picks tasks: a sidebar Tasks block's (`@slayzone/tabs-state`
 * task-conditions.ts), Slay Mode's, and the Needs you rules (`needs-you-rules.ts`). The
 * tree shape, its parsing and the editor are one; each rule set has its own fields and
 * judges them itself (`treeMatches`).
 *
 * Pure.
 */

/**
 * A condition's operator. List: any of (`is`) / none of (`not`) the values. Flag: is /
 * is not. Number (a single value, e.g. Slay Mode's minutes waiting): at least (`gte`) /
 * under (`lt`).
 */
export type ConditionOp = 'is' | 'not' | 'gte' | 'lt'

/**
 * One condition over some set of fields `F`: a Tasks block's (`ConditionField`) or
 * another rule set's (Slay Mode's). The tree shape and the editor are shared.
 */
export interface ConditionOf<F extends string> {
  field: F
  op: ConditionOp
  /** List conditions: the values (priorities as "1"–"5"). Number: one value. Flags: empty. */
  values: string[]
}

export interface ConditionGroupOf<F extends string> {
  op: 'and' | 'or'
  items: ConditionNodeOf<F>[]
}

export type ConditionNodeOf<F extends string> = ConditionOf<F> | ConditionGroupOf<F>

export const isConditionGroup = <F extends string>(
  node: ConditionNodeOf<F>
): node is ConditionGroupOf<F> => 'items' in node

/**
 * Whether the tree holds, each condition judged by `leaf`. No conditions (an empty
 * group): it does.
 */
export function treeMatches<F extends string>(
  group: ConditionGroupOf<F>,
  leaf: (c: ConditionOf<F>) => boolean
): boolean {
  if (group.items.length === 0) return true
  const one = (n: ConditionNodeOf<F>): boolean =>
    isConditionGroup(n) ? treeMatches(n, leaf) : leaf(n)
  return group.op === 'and' ? group.items.every(one) : group.items.some(one)
}

/** The number of conditions in the tree, groups not counted. */
export function countConditions<F extends string>(group: ConditionGroupOf<F>): number {
  return group.items.reduce((n, it) => n + (isConditionGroup(it) ? countConditions(it) : 1), 0)
}

// ── Parsing ─────────────────────────────────────────────────────────────────────

const MAX_DEPTH = 4

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v)

const strings = (v: unknown): string[] =>
  Array.isArray(v) ? [...new Set(v.filter((x): x is string => typeof x === 'string'))] : []

/** How a rule set's saved conditions are checked (`parseConditionsOf`). */
export interface ConditionSpec<F extends string> {
  fields: readonly F[]
  /** What a field holds: values to pick from, a number, or nothing (a flag). */
  kind: (field: F) => 'list' | 'number' | 'flag'
  /**
   * A list field's saved values, checked (unknown ones dropped); absent: kept as saved.
   * `null` drops the whole condition.
   */
  values?: (field: F, values: string[]) => string[] | null
}

function parseNode<F extends string>(
  raw: unknown,
  depth: number,
  spec: ConditionSpec<F>
): ConditionNodeOf<F> | null {
  if (!isRecord(raw)) return null
  if (Array.isArray(raw.items)) {
    if (depth >= MAX_DEPTH) return null
    return parseGroupAt(raw, depth + 1, spec)
  }
  const field = raw.field
  if (typeof field !== 'string' || !(spec.fields as readonly string[]).includes(field)) return null
  const f = field as F
  const kind = spec.kind(f)
  if (kind === 'number') {
    const n = Array.isArray(raw.values) ? Number(raw.values[0]) : NaN
    if (!Number.isFinite(n) || n < 0) return null
    return { field: f, op: raw.op === 'lt' ? 'lt' : 'gte', values: [String(n)] }
  }
  const saved = kind === 'list' ? strings(raw.values) : []
  const values = kind === 'list' && spec.values ? spec.values(f, saved) : saved
  if (values === null) return null
  return { field: f, op: raw.op === 'not' ? 'not' : 'is', values }
}

function parseGroupAt<F extends string>(
  raw: Record<string, unknown>,
  depth: number,
  spec: ConditionSpec<F>
): ConditionGroupOf<F> {
  const items = Array.isArray(raw.items)
    ? raw.items
        .map((it) => parseNode(it, depth, spec))
        .filter((n): n is ConditionNodeOf<F> => n !== null)
    : []
  return { op: raw.op === 'or' ? 'or' : 'and', items }
}

/** Saved conditions of a rule set, checked: unknown fields and values dropped, nesting capped. */
export function parseConditionsOf<F extends string>(
  raw: unknown,
  spec: ConditionSpec<F>
): ConditionGroupOf<F> {
  return isRecord(raw) ? parseGroupAt(raw, 0, spec) : { op: 'and', items: [] }
}
