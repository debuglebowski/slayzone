import {
  WORKFLOW_CATEGORIES,
  getColumnById,
  type ColumnConfig,
  type WorkflowCategory
} from '@slayzone/workflow'
import {
  parseConditionsOf,
  treeMatches,
  type ConditionGroupOf,
  type ConditionOf,
  type ConditionSpec
} from './conditions'
import type { Task } from './types'

/**
 * The Needs you rules: which tasks can need you. One set for the whole app, a per-user
 * setting ({@link NEEDS_YOU_RULES_SETTING}); the sidebar's Needs you, the app badge,
 * Slay Mode, the phone and Slack all read it through the shared agent group
 * (`agentGroup`, agent-group.ts).
 *
 * A task the rules hold for needs you when its main agent is not working (stopped, or
 * none at all), and — with the rules' `asks` condition — when an agent of it asks you
 * something. The rules are judged twice per task ({@link needsYouScope}): as it would
 * stand with its agent stopped, and with an agent asking; the agent group picks the one
 * that applies. A done task never needs you, whatever the rules say.
 *
 * Fields: `column` — the kind of the task's column (`WorkflowCategory`: triage,
 * backlog, unstarted, started, completed, canceled; custom columns count by their kind),
 * `project`, `priority` ("1"–"5"), `tags` (any of / none of the values; no values: no
 * constraint), and the flags `orchestrated` (another task orchestrates it), `subtask`,
 * `asks` (an agent of it asks you something). No agent-group field: the rules decide
 * that group, so they can't read it.
 *
 * Default ({@link defaultNeedsYouRules}): a started column (In progress, Review), or an
 * agent asking — a task in Todo whose agent stopped is Idle; one whose agent asks still
 * needs you.
 */
export const NEEDS_YOU_RULE_FIELDS = [
  'column',
  'project',
  'priority',
  'tags',
  'orchestrated',
  'subtask',
  'asks'
] as const
export type NeedsYouRuleField = (typeof NEEDS_YOU_RULE_FIELDS)[number]
export type NeedsYouRule = ConditionOf<NeedsYouRuleField>
export type NeedsYouRules = ConditionGroupOf<NeedsYouRuleField>

/** The per-user setting the rules are kept in (JSON; unset: the default). */
export const NEEDS_YOU_RULES_SETTING = 'needs_you_rules'

export function needsYouRuleKind(field: NeedsYouRuleField): 'list' | 'flag' {
  switch (field) {
    case 'column':
    case 'project':
    case 'priority':
    case 'tags':
      return 'list'
    default:
      return 'flag'
  }
}

/** The rules nobody changed: a started column, or an agent asking. */
export function defaultNeedsYouRules(): NeedsYouRules {
  return {
    op: 'or',
    items: [
      { field: 'column', op: 'is', values: ['started'] },
      { field: 'asks', op: 'is', values: [] }
    ]
  }
}

const NEEDS_YOU_RULES_SPEC: ConditionSpec<NeedsYouRuleField> = {
  fields: NEEDS_YOU_RULE_FIELDS,
  kind: needsYouRuleKind,
  values: (field, values) => {
    if (field === 'column')
      return values.filter((v) => (WORKFLOW_CATEGORIES as readonly string[]).includes(v))
    if (field === 'priority') return values.filter((v) => /^[1-5]$/.test(v))
    return values
  }
}

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v)

/**
 * The saved rules (the setting's JSON, or the value parsed), checked: unknown fields and
 * values dropped, nesting capped. Unset or unreadable: the default. A set saved empty
 * stays empty (every task).
 */
export function parseNeedsYouRules(raw: unknown): NeedsYouRules {
  let value = raw
  if (typeof raw === 'string') {
    try {
      value = JSON.parse(raw)
    } catch {
      return defaultNeedsYouRules()
    }
  }
  if (!isRecord(value) || !Array.isArray(value.items)) return defaultNeedsYouRules()
  return parseConditionsOf(value, NEEDS_YOU_RULES_SPEC)
}

/** What the rules read of a task. */
export interface NeedsYouFacts {
  /** The kind of its column (null: a status its project doesn't have). */
  column: WorkflowCategory | null
  projectId: string
  priority: number
  tagIds: readonly string[]
  /** Another task orchestrates it. */
  orchestrated: boolean
  subtask: boolean
}

/**
 * Whether the rules hold for a task: with its main agent stopped (or none), and with an
 * agent of it asking you something.
 */
export interface NeedsYouScope {
  stopped: boolean
  asking: boolean
}

/** No task: what a done, snoozed or (for a stop) blocked task stands in. */
export const OUT_OF_NEEDS_YOU: NeedsYouScope = { stopped: false, asking: false }

function ruleHolds(rule: NeedsYouRule, facts: NeedsYouFacts, asks: boolean): boolean {
  if (needsYouRuleKind(rule.field) === 'flag') {
    const set =
      rule.field === 'orchestrated'
        ? facts.orchestrated
        : rule.field === 'subtask'
          ? facts.subtask
          : asks
    return rule.op === 'not' ? !set : set
  }
  if (rule.values.length === 0) return true
  const mine: readonly string[] =
    rule.field === 'column'
      ? facts.column
        ? [facts.column]
        : []
      : rule.field === 'project'
        ? [facts.projectId]
        : rule.field === 'priority'
          ? [String(facts.priority)]
          : facts.tagIds
  const any = rule.values.some((v) => mine.includes(v))
  return rule.op === 'not' ? !any : any
}

/** Whether the rules hold for a task with these facts, stopped and asking. */
export function needsYouScope(rules: NeedsYouRules, facts: NeedsYouFacts): NeedsYouScope {
  return {
    stopped: treeMatches(rules, (r) => ruleHolds(r, facts, false)),
    asking: treeMatches(rules, (r) => ruleHolds(r, facts, true))
  }
}

/** Whether the rules name `field` anywhere (`orchestrated`: who orchestrates whom must be read). */
export function rulesUse(rules: NeedsYouRules, field: NeedsYouRuleField): boolean {
  return rules.items.some((it) => ('items' in it ? rulesUse(it, field) : it.field === field))
}

export const usesOrchestrated = (rules: NeedsYouRules): boolean => rulesUse(rules, 'orchestrated')

/** The kind of the column `status` is, by its project's columns (null: none such). */
export function columnKindOf(
  status: string,
  columns: ColumnConfig[] | null | undefined
): WorkflowCategory | null {
  return getColumnById(status, columns)?.category ?? null
}

/**
 * Where the rules and what they read about tasks come from, on one surface: the rules,
 * each project's columns, each task's tags, who orchestrates whom.
 */
export interface NeedsYouContext {
  rules: NeedsYouRules
  /** A project's columns (null / undefined: the default ones). */
  columnsOf: (projectId: string) => ColumnConfig[] | null | undefined
  tagsOf: (taskId: string) => readonly string[]
  isOrchestrated: (taskId: string) => boolean
}

const NO_TAGS: readonly string[] = []

/**
 * The default rules, the default columns (or `columnsOf`), no tags, nothing orchestrated:
 * for a surface that knows nothing more yet.
 */
export function defaultNeedsYouContext(
  columnsOf: NeedsYouContext['columnsOf'] = () => null
): NeedsYouContext {
  return {
    rules: defaultNeedsYouRules(),
    columnsOf,
    tagsOf: () => NO_TAGS,
    isOrchestrated: () => false
  }
}

/**
 * What a surface adds to the board it has (columns, tags) to judge the rules: the rules
 * themselves and who orchestrates whom. Absent: the default rules, nothing orchestrated.
 */
export interface NeedsYouRulesInput {
  rules: NeedsYouRules
  isOrchestrated: (taskId: string) => boolean
}

/** A {@link NeedsYouContext} from `input` and the board's own columns and tags. */
export function boardNeedsYouContext(
  input: NeedsYouRulesInput | null | undefined,
  columnsOf: NeedsYouContext['columnsOf'],
  tagsOf: NeedsYouContext['tagsOf'] = () => NO_TAGS
): NeedsYouContext {
  return {
    rules: input?.rules ?? defaultNeedsYouRules(),
    columnsOf,
    tagsOf,
    isOrchestrated: input?.isOrchestrated ?? (() => false)
  }
}

/** The task fields the rules read. */
export type NeedsYouScopeTask = Pick<
  Task,
  'id' | 'project_id' | 'status' | 'priority' | 'parent_id'
>

/** {@link needsYouScope} for a task row, its facts read through `ctx`. */
export function taskNeedsYouScope(task: NeedsYouScopeTask, ctx: NeedsYouContext): NeedsYouScope {
  return needsYouScope(ctx.rules, {
    column: columnKindOf(task.status, ctx.columnsOf(task.project_id)),
    projectId: task.project_id,
    priority: task.priority,
    tagIds: ctx.tagsOf(task.id),
    orchestrated: ctx.isOrchestrated(task.id),
    subtask: !!task.parent_id
  })
}
