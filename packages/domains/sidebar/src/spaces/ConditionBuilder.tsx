import type { ReactNode } from 'react'
import {
  Activity,
  AlarmClock,
  AppWindow,
  Ban,
  Bot,
  Box,
  CircleCheck,
  Contrast,
  Hourglass,
  Pin,
  SignalHigh,
  Tag
} from 'lucide-react'
import { buildStatusOptions, cn, PriorityIcon } from '@slayzone/ui'
import { PRIORITY_LABELS } from '@slayzone/tasks'
import {
  ACTIVE_PROJECTS,
  CONDITION_FIELDS,
  isListField,
  type ConditionField,
  type ConditionGroup
} from '@slayzone/tabs-state'
import type { Project } from '@slayzone/projects-contracts'
import {
  useConditionEditor as useRuleEditor,
  type ConditionEditor as RuleEditor,
  type RuleField,
  type RuleFields,
  type ValueOption
} from '@slayzone/task/client/rules'
import { AGENT_BUCKETS } from '../views/taskLists'

const STATUS_OPTIONS = buildStatusOptions(null)
const PRIORITIES = [1, 2, 3, 4, 5] as const

/**
 * A Tasks or Projects block's conditions, edited: the shared condition editor
 * (`@slayzone/task/client/rules`) over the block's fields (`CONDITION_FIELDS`).
 */

export { AddCondition, ConditionBuilder } from '@slayzone/task/client/rules'

const FIELDS: Record<ConditionField, RuleField> = {
  project: { label: 'Project', icon: Box, kind: 'list', plural: 'projects' },
  status: { label: 'Task status', icon: Contrast, kind: 'list', plural: 'statuses' },
  priority: { label: 'Priority', icon: SignalHigh, kind: 'list', plural: 'priorities' },
  tags: { label: 'Tags', icon: Tag, kind: 'list', plural: 'tags' },
  agent: { label: 'Agent status', icon: Bot, kind: 'list', plural: 'states' },
  done: { label: 'Done', icon: CircleCheck, kind: 'flag', flag: ['Is done', 'Is not done'] },
  pinned: { label: 'Pinned', icon: Pin, kind: 'flag', flag: ['Is pinned', 'Is not pinned'] },
  open: {
    label: 'Open in a tab',
    icon: AppWindow,
    kind: 'flag',
    flag: ['Is open in a tab', 'Is not open in a tab']
  },
  blocked: { label: 'Blocked', icon: Ban, kind: 'flag', flag: ['Is blocked', 'Is not blocked'] },
  snoozed: {
    label: 'Snoozed',
    icon: AlarmClock,
    kind: 'flag',
    flag: ['Is snoozed', 'Is not snoozed']
  },
  temporary: {
    label: 'Temporary',
    icon: Hourglass,
    kind: 'flag',
    flag: ['Is temporary', 'Is not temporary']
  },
  live: {
    label: 'Live agent',
    icon: Activity,
    kind: 'flag',
    flag: ['Has a live agent', 'Has no live agent']
  }
}

export interface ConditionData {
  projects: readonly Project[]
  tags: ReadonlyArray<{ id: string; name: string; color: string }>
}

export type ConditionEditor = RuleEditor<ConditionField>

const dot = (color: string): ReactNode => (
  <span aria-hidden className="size-2 shrink-0 rounded-full" style={{ backgroundColor: color }} />
)

function valueOptions(field: ConditionField, data: ConditionData): ValueOption[] {
  switch (field) {
    case 'project':
      return [
        { value: ACTIVE_PROJECTS, label: 'Active & starred' },
        ...[...data.projects]
          .sort((a, b) =>
            a.name.localeCompare(b.name, undefined, { sensitivity: 'base', numeric: true })
          )
          .map((p) => ({ value: p.id, label: p.name, icon: dot(p.color) }))
      ]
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
      return PRIORITIES.map((p) => ({
        value: String(p),
        label: PRIORITY_LABELS[p],
        icon: <PriorityIcon priority={p} className="size-3.5" />
      }))
    case 'tags':
      return data.tags.map((t) => ({ value: t.id, label: t.name, icon: dot(t.color) }))
    case 'agent':
      return AGENT_BUCKETS.map((b) => ({ value: b.key, label: b.label }))
    default:
      return []
  }
}

/** A Tasks block's fields, with the board's projects and tags as values. */
function blockRuleFields(data: ConditionData): RuleFields<ConditionField> {
  return {
    fields: FIELDS,
    order: CONDITION_FIELDS,
    options: (field) => (isListField(field) ? valueOptions(field, data) : []),
    empty: { title: 'Showing every task', hint: 'Add one to show only the tasks that match' },
    noOptions: (field) => (field === 'tags' ? 'No tags yet' : null)
  }
}

export function useConditionEditor(
  value: ConditionGroup,
  onChange: (next: ConditionGroup) => void,
  data: ConditionData
): ConditionEditor {
  return useRuleEditor(value, (edit) => onChange(edit(value)), blockRuleFields(data))
}
