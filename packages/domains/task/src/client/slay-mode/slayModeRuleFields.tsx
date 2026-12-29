import type { ReactNode } from 'react'
import {
  AppWindow,
  Ban,
  Bot,
  Box,
  CalendarClock,
  Clock,
  Contrast,
  GitFork,
  Hourglass,
  Lock,
  MessageCircle,
  MessageCircleQuestion,
  Network,
  Pin,
  SignalHigh,
  Sparkles,
  Tag,
  TriangleAlert,
  Type,
  Weight
} from 'lucide-react'
import {
  SLAY_MODE_CONDITION_FIELDS,
  SLAY_MODE_REASONS,
  SLAY_MODE_SORTS,
  SLAY_MODE_SORT_FIELDS,
  slayModeFieldKind,
  sortRule,
  type SlayModeConditionField,
  type SlayModeReason,
  type SlayModeSortField
} from '@slayzone/tabs-state'
import { priorityOptions } from '@slayzone/task-contracts'
import { useAgents } from '@slayzone/terminal'
import { buildStatusOptions, cn, PriorityIcon, TerminalProgressDot } from '@slayzone/ui'
import type { RuleField, RuleFields, SortField, SortFields, ValueOption } from '../rules'
import { SmartRuleHow } from './SmartRuleHow'
import type { SlayModeBoard } from './useSlayModeData'

/**
 * The fields of Slay Mode's rules (which tasks it takes, in what order) as the rule editors
 * draw them: Settings › Slay Mode, and a space's own rules (`SpaceSlayModeSettings`).
 */

const STATUS_OPTIONS = buildStatusOptions(null)

/** "Waiting at least …": the values offered, in minutes. */
const WAITED_OPTIONS: ValueOption[] = [
  ['5', '5 min'],
  ['15', '15 min'],
  ['30', '30 min'],
  ['60', '1 hour'],
  ['240', '4 hours'],
  ['1440', '1 day']
].map(([value, label]) => ({ value, label }))

const CONDITION_FIELDS: Record<SlayModeConditionField, RuleField> = {
  reason: { label: 'Waiting reason', icon: MessageCircle, kind: 'list', plural: 'reasons' },
  project: { label: 'Project', icon: Box, kind: 'list', plural: 'projects' },
  status: { label: 'Task status', icon: Contrast, kind: 'list', plural: 'statuses' },
  priority: { label: 'Priority', icon: SignalHigh, kind: 'list', plural: 'priorities' },
  tags: { label: 'Tags', icon: Tag, kind: 'list', plural: 'tags' },
  waited: { label: 'Waiting', icon: Hourglass, kind: 'number', numberOps: ['at least', 'under'] },
  controlled: {
    label: 'Orchestrated',
    icon: Network,
    kind: 'flag',
    flag: ['Is orchestrated', 'Is not orchestrated']
  },
  blocked: { label: 'Blocked', icon: Ban, kind: 'flag', flag: ['Is blocked', 'Is not blocked'] },
  subtask: {
    label: 'Sub-task',
    icon: GitFork,
    kind: 'flag',
    flag: ['Is a sub-task', 'Is not a sub-task']
  },
  pinned: { label: 'Pinned', icon: Pin, kind: 'flag', flag: ['Is pinned', 'Is not pinned'] },
  open: {
    label: 'Open in a tab',
    icon: AppWindow,
    kind: 'flag',
    flag: ['Is open in a tab', 'Is not open in a tab']
  }
}

export const SORT_LABELS: Record<SlayModeSortField, { label: string; icon: SortField['icon'] }> = {
  reason: { label: 'Waiting reason', icon: MessageCircle },
  project: { label: 'Project', icon: Box },
  status: { label: 'Task status', icon: Contrast },
  tags: { label: 'Tags', icon: Tag },
  agent: { label: 'Agent', icon: Bot },
  priority: { label: 'Priority', icon: SignalHigh },
  waited: { label: 'Time waiting', icon: Hourglass },
  due: { label: 'Due date', icon: CalendarClock },
  estimate: { label: 'Task size estimate', icon: Weight },
  activity: { label: 'Last activity', icon: Clock },
  created: { label: 'Created', icon: Sparkles },
  title: { label: 'Title', icon: Type },
  pinned: { label: 'Pinned', icon: Pin },
  open: { label: 'Open in a tab', icon: AppWindow },
  overdue: { label: 'Overdue', icon: TriangleAlert },
  controlled: { label: 'Orchestrated', icon: Network },
  subtask: { label: 'Sub-task', icon: GitFork },
  smart: { label: 'Smart', icon: Sparkles }
}

const SORT_FIELDS = Object.fromEntries(
  SLAY_MODE_SORT_FIELDS.map((f) => {
    const { kind, ...rest } = SLAY_MODE_SORTS[f]
    // Smart edits itself (`SmartRuleHow`).
    return [f, { ...SORT_LABELS[f], ...rest, kind: kind === 'smart' ? 'custom' : kind }]
  })
) as Record<SlayModeSortField, SortField>

export const dot = (color: string): ReactNode => (
  <span aria-hidden className="size-2 shrink-0 rounded-full" style={{ backgroundColor: color }} />
)

/** The mark a task carries elsewhere in the app (tab, sidebar) when it waits for `reason`. */
export function ReasonMark({ reason }: { reason: SlayModeReason }): React.JSX.Element {
  if (reason === 'asks') return <MessageCircleQuestion className="size-3.5 text-warning" />
  if (reason === 'permission') return <Lock className="size-3.5 text-warning" />
  // Finished: a stopped main agent (the idle dot); error, background: their own dot.
  return <TerminalProgressDot state={reason === 'finished' ? 'idle' : reason} noTooltip size={10} />
}

/** The rule editors' fields, their values read from the board. */
export function useSlayModeRuleFields(b: SlayModeBoard): {
  conditionFields: RuleFields<SlayModeConditionField>
  sortFields: SortFields<SlayModeSortField>
} {
  const { modes } = useAgents()
  const projects = [...b.projects].sort((x, y) =>
    x.name.localeCompare(y.name, undefined, { sensitivity: 'base', numeric: true })
  )
  const tags = b.tags ?? []
  const listOptions = (field: SlayModeConditionField | SlayModeSortField): ValueOption[] => {
    switch (field) {
      case 'reason':
        return SLAY_MODE_REASONS.map((r) => ({
          value: r.key,
          label: r.label,
          icon: <ReasonMark reason={r.key} />
        }))
      case 'project':
        return projects.map((p) => ({ value: p.id, label: p.name, icon: dot(p.color) }))
      case 'status':
        return STATUS_OPTIONS.map((o) => {
          const Icon = o.icon
          return {
            value: o.value,
            label: o.label,
            icon: <Icon className={cn('size-3.5', o.iconClass)} />
          }
        })
      case 'priority':
        return priorityOptions.map((p) => ({
          value: String(p.value),
          label: p.label,
          icon: <PriorityIcon priority={p.value} className="size-3.5" />
        }))
      case 'tags':
        return tags.map((t) => ({ value: t.id, label: t.name, icon: dot(t.color) }))
      case 'agent': {
        const ids = new Set([...modes.map((m) => m.id), ...b.tasks.map((t) => t.agent_id)])
        return [...ids].map((id) => ({
          value: id,
          label: modes.find((m) => m.id === id)?.label ?? id
        }))
      }
      case 'waited':
        return WAITED_OPTIONS
      default:
        return []
    }
  }

  const conditionFields: RuleFields<SlayModeConditionField> = {
    fields: CONDITION_FIELDS,
    order: SLAY_MODE_CONDITION_FIELDS,
    options: (f) => (slayModeFieldKind(f) === 'flag' ? [] : listOptions(f)),
    defaultNumber: () => '30',
    empty: { title: 'Every waiting task', hint: 'Add one to take only the tasks that match' },
    noOptions: (f) => (f === 'tags' ? 'No tags yet' : null)
  }
  const sortFields: SortFields<SlayModeSortField> = {
    fields: SORT_FIELDS,
    order: SLAY_MODE_SORT_FIELDS,
    options: listOptions,
    // A new rank rule ranks every value in its natural order; uncheck to narrow.
    newRule: (f) => sortRule(f, f === 'reason' ? [] : listOptions(f).map((o) => o.value)),
    customHow: (rule, onEdit) => <SmartRuleHow rule={rule} onEdit={onEdit} />
  }
  return { conditionFields, sortFields }
}
