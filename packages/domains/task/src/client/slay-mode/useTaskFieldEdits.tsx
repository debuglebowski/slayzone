import { useEffect, useRef, useState, type ReactNode } from 'react'
import { addDays, nextMonday, startOfDay } from 'date-fns'
import { CalendarClock, CircleDashed, Flag, Hash, Ruler } from 'lucide-react'
import { formatWeekdayDate, toLocalIsoDate } from '@slayzone/date-format'
import { estimateOptions, formatEstimate, type EstimateScale } from '@slayzone/projects-contracts'
import { priorityOptions, type Task } from '@slayzone/task-contracts'
import { parseSnoozeText } from '@slayzone/task-contracts/snooze-text'
import { TAG_PRESETS, type Tag } from '@slayzone/tags/shared'
import { toast, useStableCallback } from '@slayzone/ui'
import { getClientForTask, useTRPCClient } from '../trpc'
import type { TaskFieldEdit } from '../useTaskPageActions'
import type { TaskActionOptions } from './slayModePage'
import { TASK_EDIT_LABEL, type TaskChange, type TaskEditField } from './taskChange'
import { TaskFieldDialog, type TaskFieldOption } from './TaskFieldDialog'

export interface TaskFieldEditsInput {
  task: Task | null
  /** Shared choices are marked current only if every selected task has that value. */
  selection?: readonly Task[]
  active: boolean
  /** The project's statuses, in board order. */
  statusOptions: ReadonlyArray<{ value: string; label: string }>
  /** The project's estimate scale; null: estimates off (no Size). */
  estimateScale: EstimateScale | null
  tags: readonly Pick<Tag, 'id' | 'name'>[]
  taskTagIds: readonly string[]
  onTagCreated: (tag: Tag) => void
  editField: (edit: TaskFieldEdit, options?: TaskActionOptions) => Promise<TaskChange | null>
}

type FieldRun = (options?: TaskActionOptions) => Promise<TaskChange | null>

interface FieldRequest {
  resolve: (change: TaskChange | null) => void
  options?: TaskActionOptions
  initialTagIds: readonly string[]
  tagIds: string[]
  creatingTags: Map<string, Promise<string | null>>
}

const ICONS: Record<TaskEditField, ReactNode> = {
  priority: <Flag />,
  size: <Ruler />,
  status: <CircleDashed />,
  tags: <Hash />,
  due: <CalendarClock />
}

/** A due date (`YYYY-MM-DD`) as a local day. */
function dayOf(iso: string): Date {
  const [y, m, d] = iso.split('-').map(Number)
  return new Date(y ?? 1970, (m ?? 1) - 1, d ?? 1)
}

/** A field's value as the menu shows it beside its item; empty: unset. */
export function taskFieldValue(
  field: TaskEditField,
  task: Task,
  input: Pick<TaskFieldEditsInput, 'statusOptions' | 'estimateScale' | 'taskTagIds'>
): string {
  switch (field) {
    case 'priority':
      return priorityOptions.find((p) => p.value === task.priority)?.label ?? ''
    case 'size':
      return formatEstimate(input.estimateScale, task.task_size_estimate)
    case 'status':
      return input.statusOptions.find((s) => s.value === task.status)?.label ?? task.status
    case 'tags':
      return input.taskTagIds.length ? String(input.taskTagIds.length) : ''
    case 'due':
      return task.due_date ? formatWeekdayDate(dayOf(task.due_date)) : ''
  }
}

/**
 * Slay Mode's field edits (P X C # U): each opens its dialog (`TaskFieldDialog`) and
 * writes the pick through `editField`. `runs`: what each key runs — what it changed once
 * it landed, null when closed without a pick; absent: the field is not offered (Size
 * with estimates off). `dialog`: render it.
 */
export function useTaskFieldEdits(input: TaskFieldEditsInput): {
  runs: Partial<Record<TaskEditField, FieldRun>>
  dialog: ReactNode
} {
  const { task } = input
  const trpcClient = useTRPCClient()
  const [field, setField] = useState<TaskEditField | null>(null)
  // Tags: the set as you toggle it, written as the dialog closes.
  const [tagIds, setTagIds] = useState<string[]>([])
  const pending = useRef<FieldRequest | null>(null)

  const takeRequest = (): FieldRequest | null => {
    const request = pending.current
    pending.current = null
    return request
  }
  const cancel = useStableCallback(() => {
    takeRequest()?.resolve(null)
    setField(null)
  })
  useEffect(() => (input.active ? cancel : undefined), [input.active, task?.id, cancel])

  /** Opens `next`'s dialog: what it changed, once picked and landed (null: closed). */
  const openField = useStableCallback(
    (next: TaskEditField, options?: TaskActionOptions): Promise<TaskChange | null> =>
      new Promise((resolve) => {
        takeRequest()?.resolve(null)
        const tagIds = [...input.taskTagIds]
        pending.current = {
          resolve,
          options,
          initialTagIds: tagIds,
          tagIds,
          creatingTags: new Map()
        }
        setTagIds(tagIds)
        setField(next)
      })
  )

  /** A pick: its write, Slay Mode told what it changed. */
  const write = (edit: TaskFieldEdit): void => {
    const request = takeRequest()
    if (request)
      void input.editField(edit, request.options).then(request.resolve, () => request.resolve(null))
  }

  const close = (): void => {
    const request = takeRequest()
    setField(null)
    if (!request) return
    if (field !== 'tags') return request.resolve(null)
    // Esc can close immediately after Create. Include any tag still being created.
    void Promise.all(request.creatingTags.values())
      .then((created) =>
        input.editField(
          {
            field: 'tags',
            initial: request.initialTagIds,
            value: [...request.tagIds, ...created.filter((id) => id !== null)]
          },
          request.options
        )
      )
      .then(request.resolve, () => request.resolve(null))
  }

  if (!task || !input.active) return { runs: {}, dialog: null }
  const targets = input.selection ?? [task]

  const now = new Date()
  const today = startOfDay(now)
  const matches = (label: string, text: string): boolean =>
    !text.trim() || label.toLowerCase().includes(text.trim().toLowerCase())

  const optionsFor = (text: string): TaskFieldOption[] => {
    switch (field) {
      case 'priority':
        return priorityOptions
          .map((p) => ({
            id: String(p.value),
            label: p.label,
            numberKey: String(p.value),
            current: targets.every((t) => t.priority === p.value)
          }))
          .filter((o) => matches(o.label, text))
      case 'size': {
        const sizes = estimateOptions(input.estimateScale).map((o, i) => ({
          id: String(o.value),
          label: o.label,
          numberKey: i < 9 ? String(i + 1) : undefined,
          current: targets.every((t) => t.task_size_estimate === o.value)
        }))
        const clear = targets.some((t) => t.task_size_estimate != null)
          ? [{ id: 'clear', label: 'no size', numberKey: '0' }]
          : []
        return [...sizes, ...clear].filter((o) => matches(o.label, text))
      }
      case 'status':
        return input.statusOptions
          .map((s, i) => ({
            id: s.value,
            label: s.label,
            numberKey: i < 9 ? String(i + 1) : undefined,
            current: targets.every((t) => t.status === s.value)
          }))
          .filter((o) => matches(o.label, text))
      case 'tags': {
        const name = text.trim().replace(/^#/, '')
        const rows: TaskFieldOption[] = input.tags
          .filter((t) => matches(t.name, name))
          .map((t, i) => ({
            id: t.id,
            label: `#${t.name}`,
            numberKey: !name && i < 9 ? String(i + 1) : undefined,
            checked: tagIds.includes(t.id)
          }))
        const exists = input.tags.some((t) => t.name.toLowerCase() === name.toLowerCase())
        if (name && !exists) rows.push({ id: `create:${name}`, label: `Create #${name}` })
        return rows
      }
      case 'due': {
        const typed = parseSnoozeText(text, now)
        const day = (label: string, date: Date): TaskFieldOption => ({
          id: toLocalIsoDate(date),
          label,
          hint: formatWeekdayDate(date),
          current: targets.every((t) => t.due_date === toLocalIsoDate(date))
        })
        const presets = [
          day('today', today),
          day('tomorrow', addDays(today, 1)),
          day('next week', nextMonday(today)),
          day('in 2 weeks', addDays(today, 14))
        ].filter((o) => matches(o.label, text))
        const typedRow =
          typed && text.trim() && !presets.some((p) => p.id === toLocalIsoDate(typed))
            ? [day(text.trim(), typed)]
            : []
        const clear =
          targets.some((t) => t.due_date) && matches('clear due date', text)
            ? [
                {
                  id: 'clear',
                  label: 'clear due date',
                  hint: targets.length > 1 ? undefined : `was ${taskFieldValue('due', task, input)}`
                }
              ]
            : []
        return [...typedRow, ...presets, ...clear]
      }
      default:
        return []
    }
  }

  const createTag = (name: string): void => {
    const request = pending.current
    const preset = TAG_PRESETS[0]
    const key = name.toLowerCase()
    if (!request || !preset || request.creatingTags.has(key)) return
    const client = input.selection ? getClientForTask(task.id) : trpcClient
    const creation = client.tags.create
      .mutate({ name, color: preset.bg, textColor: preset.text, projectId: task.project_id })
      .then((tag) => {
        input.onTagCreated(tag)
        if (pending.current === request) {
          request.tagIds = [...request.tagIds, tag.id]
          setTagIds(request.tagIds)
        }
        return tag.id
      })
      .catch(() => {
        toast.error("Couldn't create the tag")
        return null
      })
      .finally(() => request.creatingTags.delete(key))
    request.creatingTags.set(key, creation)
  }

  const onPick = (id: string): void => {
    switch (field) {
      case 'priority': {
        const value = Number(id)
        const label = priorityOptions.find((p) => p.value === value)?.label ?? id
        if (targets.every((t) => t.priority === value)) return
        return write({ field: 'priority', value, label })
      }
      case 'size': {
        const value = id === 'clear' ? null : Number(id)
        if (targets.every((t) => value === (t.task_size_estimate ?? null))) return
        return write({
          field: 'size',
          value,
          label: value === null ? null : formatEstimate(input.estimateScale, value)
        })
      }
      case 'status': {
        if (targets.every((t) => t.status === id)) return
        const label = input.statusOptions.find((s) => s.value === id)?.label ?? id
        return write({ field: 'status', value: id, label })
      }
      case 'due': {
        const value = id === 'clear' ? null : id
        if (targets.every((t) => t.due_date === value)) return
        return write({
          field: 'due',
          value,
          label: value === null ? null : formatWeekdayDate(dayOf(value))
        })
      }
      case 'tags': {
        if (id.startsWith('create:')) return createTag(id.slice('create:'.length))
        const request = pending.current
        if (!request) return
        request.tagIds = request.tagIds.includes(id)
          ? request.tagIds.filter((tagId) => tagId !== id)
          : [...request.tagIds, id]
        setTagIds(request.tagIds)
      }
    }
  }

  const PLACEHOLDER: Record<TaskEditField, string> = {
    priority: 'Filter, or press 1–5',
    size: 'Filter, or press a number; 0 clears',
    status: 'Filter, or press a number',
    tags: 'Filter, or type a new tag',
    due: 'Try: friday, 3 days, aug 7'
  }

  const runs: Partial<Record<TaskEditField, FieldRun>> = {
    priority: (options) => openField('priority', options),
    status: (options) => openField('status', options),
    tags: (options) => openField('tags', options),
    due: (options) => openField('due', options),
    ...(input.estimateScale ? { size: (options) => openField('size', options) } : {})
  }

  const dialog = field && (
    <TaskFieldDialog
      key={field}
      open
      onClose={close}
      icon={ICONS[field]}
      title={TASK_EDIT_LABEL[field]}
      description={targets.length > 1 ? `${targets.length} tasks` : task.title}
      placeholder={PLACEHOLDER[field]}
      options={optionsFor}
      onPick={onPick}
      multi={field === 'tags'}
      numberKeys={field !== 'due'}
      preview={
        field === 'due'
          ? (text) => {
              if (!text) return null
              const typed = parseSnoozeText(text, now)
              return typed ? formatWeekdayDate(typed) : `no date in “${text}”`
            }
          : undefined
      }
      examples={field === 'due' ? 'friday · 3 days · aug 7 · next week' : undefined}
      testId={`slay-mode-field-${field}`}
    />
  )

  return { runs, dialog }
}
