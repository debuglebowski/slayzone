import { use, type ReactNode } from 'react'
import {
  Box,
  Columns3,
  GitFork,
  MessageCircleQuestion,
  Network,
  RotateCcw,
  SignalHigh,
  Tag
} from 'lucide-react'
import { CATEGORY_META } from '@slayzone/projects/client'
import { viewTaskFacts } from '@slayzone/tabs-state'
import {
  defaultNeedsYouRules,
  NEEDS_YOU_RULE_FIELDS,
  needsYouRuleKind,
  parseNeedsYouRules,
  priorityOptions,
  type NeedsYouRuleField,
  type NeedsYouRulesInput
} from '@slayzone/task-contracts'
import { useBlockedTaskIds, useTerminalStateStore } from '@slayzone/terminal'
import { Button, PriorityIcon, useNow } from '@slayzone/ui'
import { DEFAULT_COLUMNS, WORKFLOW_CATEGORIES } from '@slayzone/workflow'
import {
  AddCondition,
  ConditionBuilder,
  useConditionEditor,
  type RuleField,
  type RuleFields,
  type ValueOption
} from '../rules'
import { ViewBoardContext, type ViewBoard } from '../views/ViewContext'
import { useNeedsYouRules, useNeedsYouRulesSetting } from './useNeedsYouRules'

const FIELD_LABELS: Record<NeedsYouRuleField, Omit<RuleField, 'kind'>> = {
  column: { label: 'Column kind', icon: Columns3, plural: 'kinds' },
  project: { label: 'Project', icon: Box, plural: 'projects' },
  priority: { label: 'Priority', icon: SignalHigh, plural: 'priorities' },
  tags: { label: 'Tags', icon: Tag, plural: 'tags' },
  orchestrated: {
    label: 'Orchestrated',
    icon: Network,
    flag: ['Is orchestrated', 'Is not orchestrated']
  },
  subtask: { label: 'Sub-task', icon: GitFork, flag: ['Is a sub-task', 'Is not a sub-task'] },
  asks: {
    label: 'Agent asks',
    icon: MessageCircleQuestion,
    flag: ['An agent asks you', 'No agent asks you']
  }
}

/** Each field as the condition editor shows it; what it holds is the rules' own (`needsYouRuleKind`). */
const FIELDS = Object.fromEntries(
  NEEDS_YOU_RULE_FIELDS.map((f) => [f, { ...FIELD_LABELS[f], kind: needsYouRuleKind(f) }])
) as Record<NeedsYouRuleField, RuleField>

/**
 * The column kinds, each named with the default columns of its kind ("Started (In
 * Progress, Review)"): a project's own columns count by the kind they are.
 */
const COLUMN_OPTIONS: ValueOption[] = WORKFLOW_CATEGORIES.map((kind) => {
  const { label, icon: Icon } = CATEGORY_META[kind]
  const columns = DEFAULT_COLUMNS.filter((c) => c.category === kind && c.label !== label)
  return {
    value: kind,
    label: columns.length > 0 ? `${label} (${columns.map((c) => c.label).join(', ')})` : label,
    icon: <Icon className="size-3.5 text-muted-foreground" />
  }
})

const PRIORITY_OPTIONS: ValueOption[] = priorityOptions.map((p) => ({
  value: String(p.value),
  label: p.label,
  icon: <PriorityIcon priority={p.value} className="size-3.5" />
}))

/** The default rules as saved (parsed the way the saved ones are, so they compare). */
const DEFAULT_RULES_JSON = JSON.stringify(parseNeedsYouRules(defaultNeedsYouRules()))

const dot = (color: string | undefined): ReactNode => (
  <span
    aria-hidden
    className="size-2 shrink-0 rounded-full"
    style={{ backgroundColor: color ?? 'var(--muted-foreground)' }}
  />
)

/**
 * How many tasks of the board stand in Needs you now (the agent group by the rules,
 * `viewTaskFacts`; the app badge counts the same): by the rules as they are edited and
 * every agent's state. Re-renders only when the number changes.
 */
function useNeedsYouCount(board: ViewBoard | null, needsYou: NeedsYouRulesInput): number {
  const blocked = useBlockedTaskIds()
  // A snooze running out moves a task in; a minute is fine enough.
  const now = useNow(60_000)
  return useTerminalStateStore((s) => {
    if (!board) return 0
    const facts = viewTaskFacts(
      { ...board, needsYou },
      (taskId, tabId = taskId) => s.byId[`${taskId}:${tabId}`],
      (taskId) => blocked.has(taskId),
      now
    )
    let n = 0
    for (const f of facts.values()) if (f.needsYou) n++
    return n
  })
}

/**
 * Settings › Needs you (Workflow): the user's Needs you rules — which tasks with a
 * stopped agent (or an agent asking) count as needing you, for the sidebar, the app
 * badge, Slay Mode, the phone and Slack alike — edited with the rules' condition editor,
 * saved at once; beside them how many tasks match now. The board (projects, tags, tasks
 * to count) comes from the composing app (`ViewBoardContext`); absent: no count.
 */
export function NeedsYouSettingsPage(): React.JSX.Element {
  const board = use(ViewBoardContext)
  const { rules, save, update } = useNeedsYouRulesSetting()
  const matching = useNeedsYouCount(board, useNeedsYouRules())

  const projects = [...(board?.projects ?? [])].sort((x, y) =>
    x.name.localeCompare(y.name, undefined, { sensitivity: 'base', numeric: true })
  )
  const tags = board?.tags ?? []
  const options = (field: NeedsYouRuleField): ValueOption[] => {
    switch (field) {
      case 'column':
        return COLUMN_OPTIONS
      case 'project':
        return projects.map((p) => ({ value: p.id, label: p.name, icon: dot(p.color) }))
      case 'priority':
        return PRIORITY_OPTIONS
      case 'tags':
        return tags.map((t) => ({ value: t.id, label: t.name, icon: dot(t.color) }))
      default:
        return []
    }
  }
  const fields: RuleFields<NeedsYouRuleField> = {
    fields: FIELDS,
    order: NEEDS_YOU_RULE_FIELDS,
    options,
    empty: { title: 'Every task', hint: 'Add one to choose which tasks can need you' },
    noOptions: (f) => (f === 'tags' ? 'No tags yet' : f === 'project' ? 'No projects' : null)
  }
  const editor = useConditionEditor(rules, update, fields)
  const isDefault = JSON.stringify(rules) === DEFAULT_RULES_JSON

  return (
    <div className="space-y-6" data-testid="needs-you-settings-page">
      <div className="space-y-1">
        <h3 className="text-base font-semibold">Needs you</h3>
        <p className="max-w-[80%] text-sm text-muted-foreground" style={{ textWrap: 'balance' }}>
          A task needs you when it matches these rules and its agent isn't working. A done task
          never does.
        </p>
      </div>

      <div
        className="max-w-[32rem] rounded-xl border border-border bg-card px-4 py-3.5"
        data-testid="needs-you-settings-card"
      >
        <div className="mb-1.5 flex h-6 items-center justify-between gap-3">
          <span className="text-sm font-semibold">Rules</span>
          {board && (
            <span
              className="text-xs whitespace-nowrap text-muted-foreground tabular-nums"
              data-testid="needs-you-settings-count"
            >
              {matching === 1 ? '1 task matches now' : `${matching} tasks match now`}
            </span>
          )}
        </div>

        <ConditionBuilder editor={editor} />

        <div className="flex items-center justify-between gap-3 pt-1">
          {rules.items.length > 0 ? <AddCondition editor={editor} /> : <span />}
          <Button
            size="sm"
            variant="ghost"
            className="h-6 gap-1 px-1.5 text-xs text-muted-foreground"
            disabled={isDefault}
            onClick={() => save(defaultNeedsYouRules())}
            data-testid="needs-you-settings-reset"
          >
            <RotateCcw className="size-3" />
            Reset to default
          </Button>
        </div>
      </div>
    </div>
  )
}
