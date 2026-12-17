import { useState } from 'react'
import { useQuery } from '@slayzone/transport/client/pane-queries'
import { ArrowDown, ArrowUp, Pencil, Plus, Trash2, X } from 'lucide-react'
import {
  CALENDAR_KINDS,
  DEFAULT_CALENDAR_RULES,
  type CalendarCondition,
  type CalendarEventType,
  type CalendarKind,
  type CalendarRule
} from '@slayzone/rest'
import { useHubHasFeature } from '@slayzone/transport/client'
import { Button, Checkbox, Input, safeRandomUUID } from '@slayzone/ui'
import { useTRPC } from '../trpc'
import {
  CALENDAR_KIND_LABELS,
  EVENT_COLOR_LABELS,
  EVENT_TYPE_LABELS,
  RESPONSE_LABELS,
  ruleLabel
} from './restLabels'
import { Choice, IconAction, Section } from './SlayModeSettingsParts'

type Field = CalendarCondition['field']

const FIELD_OPTIONS: ReadonlyArray<{ key: Field; label: string }> = [
  { key: 'title', label: 'Title' },
  { key: 'type', label: 'Google type' },
  { key: 'calendar', label: 'Calendar' },
  { key: 'color', label: 'Color' },
  { key: 'attendees', label: 'Others invited' },
  { key: 'response', label: 'My answer' },
  { key: 'free', label: 'Shown as free' },
  { key: 'all-day', label: 'All day' }
]
const KIND_OPTIONS = CALENDAR_KINDS.map((k) => ({ key: k, label: CALENDAR_KIND_LABELS[k] }))
const TYPE_OPTIONS = (Object.keys(EVENT_TYPE_LABELS) as CalendarEventType[]).map((k) => ({
  key: k,
  label: EVENT_TYPE_LABELS[k]
}))
const COLOR_OPTIONS = Object.entries(EVENT_COLOR_LABELS).map(([key, label]) => ({ key, label }))
const TITLE_OP_OPTIONS = [
  { key: 'contains', label: 'contains' },
  { key: 'starts-with', label: 'starts with' },
  { key: 'is', label: 'is' }
] as const
const COUNT_OP_OPTIONS = [
  { key: 'at-least', label: 'at least' },
  { key: 'at-most', label: 'at most' }
] as const

/** A new condition on a field, ready to fill in. */
function blank(field: Field, calendars: ReadonlyArray<{ id: string }>): CalendarCondition {
  switch (field) {
    case 'title':
      return { field, op: 'contains', value: '' }
    case 'type':
      return { field, value: 'focusTime' }
    case 'calendar':
      return { field, value: calendars[0]?.id ?? '' }
    case 'color':
      return { field, value: '1' }
    case 'attendees':
      return { field, op: 'at-least', value: 1 }
    case 'response':
      return { field, values: ['declined'] }
    case 'free':
    case 'all-day':
      return { field }
  }
}

/** Whether a condition says something (an empty title would match every event). */
function complete(c: CalendarCondition): boolean {
  switch (c.field) {
    case 'title':
    case 'calendar':
    case 'color':
      return c.value.trim().length > 0
    case 'attendees':
      return Number.isInteger(c.value) && c.value >= 0
    case 'response':
      return c.values.length > 0
    default:
      return true
  }
}

/**
 * Settings › Rest › Calendar rules: what each calendar event is to Slay Mode, the first
 * rule that holds deciding; anything else is a meeting. Moved, edited, removed; a new
 * one; back to the defaults. Not there on a hub without the calendar.
 */
export function RestCalendarRules({
  rules,
  onChange
}: {
  rules: readonly CalendarRule[]
  onChange: (edit: (rules: CalendarRule[]) => CalendarRule[]) => void
}): React.JSX.Element | null {
  return useHubHasFeature('rest-calendar') === true ? (
    <RulesSection rules={rules} onChange={onChange} />
  ) : null
}

function RulesSection({
  rules,
  onChange
}: {
  rules: readonly CalendarRule[]
  onChange: (edit: (rules: CalendarRule[]) => CalendarRule[]) => void
}): React.JSX.Element {
  const trpc = useTRPC()
  const calendars = useQuery({ ...trpc.rest.calendar.calendars.queryOptions(), retry: false })
  const list = calendars.data ?? []
  const calendarName = (id: string): string => list.find((c) => c.id === id)?.name ?? id
  // The rule being edited, or a new one (saved into the list only by Save).
  const [editing, setEditing] = useState<string | null>(null)
  const [adding, setAdding] = useState<CalendarRule | null>(null)
  const move = (i: number, by: number): void =>
    onChange((rs) => {
      const j = i + by
      if (j < 0 || j >= rs.length) return rs
      const next = [...rs]
      ;[next[i], next[j]] = [next[j], next[i]]
      return next
    })
  const isDefault = JSON.stringify(rules) === JSON.stringify(DEFAULT_CALENDAR_RULES)

  return (
    <Section
      id="rest-calendar-rules"
      title="Calendar rules"
      tip="What a calendar event is to Slay Mode; the first rule that holds decides. Meeting: a warning before it, the meter fills slower, no break pills. Focus: no break pills. Rest: the meter empties, a break at its start. Off and Ignore: nothing. An event titled a break's calendar name is that break, planned."
      summary={`${rules.length} rule${rules.length === 1 ? '' : 's'}`}
      defaultOpen={false}
    >
      <div className="space-y-2 pb-1" data-testid="rest-calendar-rules">
        <ol>
          {rules.map((r, i) =>
            editing === r.id ? (
              <RuleForm
                key={r.id}
                value={r}
                calendars={list}
                onSave={(rule) => {
                  onChange((rs) => rs.map((x) => (x.id === r.id ? rule : x)))
                  setEditing(null)
                }}
                onCancel={() => setEditing(null)}
              />
            ) : (
              <li
                key={r.id}
                data-testid="rest-rule-row"
                data-rule-id={r.id}
                className="group flex min-h-9 items-center gap-2 rounded-md px-1.5 text-[13px] hover:bg-accent/50"
              >
                <span className="w-4 shrink-0 text-right text-xs tabular-nums text-muted-foreground">
                  {i + 1}
                </span>
                <span
                  className="min-w-0 flex-1 truncate"
                  title={ruleLabel(r.conditions, calendarName)}
                >
                  {ruleLabel(r.conditions, calendarName)}
                </span>
                <span className="shrink-0 text-xs text-muted-foreground">→</span>
                <span className="w-14 shrink-0 text-xs font-medium" data-testid="rest-rule-kind">
                  {CALENDAR_KIND_LABELS[r.kind]}
                </span>
                <span className="flex shrink-0 opacity-0 transition-opacity group-focus-within:opacity-100 group-hover:opacity-100">
                  <IconAction label="Move up" onClick={() => move(i, -1)}>
                    <ArrowUp className="size-3" />
                  </IconAction>
                  <IconAction label="Move down" onClick={() => move(i, 1)}>
                    <ArrowDown className="size-3" />
                  </IconAction>
                  <IconAction
                    label="Edit"
                    onClick={() => {
                      setAdding(null)
                      setEditing(r.id)
                    }}
                    testId="rest-rule-edit"
                  >
                    <Pencil className="size-3" />
                  </IconAction>
                  <IconAction
                    label="Remove"
                    onClick={() => onChange((rs) => rs.filter((x) => x.id !== r.id))}
                    testId="rest-rule-remove"
                  >
                    <Trash2 className="size-3" />
                  </IconAction>
                </span>
              </li>
            )
          )}
          {adding && (
            <RuleForm
              value={adding}
              calendars={list}
              onSave={(rule) => {
                onChange((rs) => [...rs, rule])
                setAdding(null)
              }}
              onCancel={() => setAdding(null)}
            />
          )}
          <li className="flex h-9 items-center gap-2 px-1.5 text-[13px] text-muted-foreground">
            <span className="w-4 shrink-0 text-right text-xs">∗</span>
            <span className="min-w-0 flex-1">anything else</span>
            <span className="shrink-0 text-xs">→</span>
            <span className="w-14 shrink-0 text-xs font-medium">Meeting</span>
            <span className="w-24 shrink-0" />
          </li>
        </ol>
        <div className="flex items-center gap-1.5">
          <Button
            size="sm"
            variant="outline"
            className="h-7 text-xs"
            data-testid="rest-rule-add"
            disabled={adding !== null}
            onClick={() => {
              setEditing(null)
              setAdding({
                id: safeRandomUUID(),
                conditions: [{ field: 'title', op: 'contains', value: '' }],
                kind: 'ignore'
              })
            }}
          >
            <Plus className="size-3" />
            New rule
          </Button>
          {!isDefault && (
            <Button
              size="sm"
              variant="ghost"
              className="h-7 text-xs text-muted-foreground"
              data-testid="rest-rule-reset"
              onClick={() => {
                setEditing(null)
                setAdding(null)
                onChange(() => DEFAULT_CALENDAR_RULES)
              }}
            >
              Back to the defaults
            </Button>
          )}
        </div>
      </div>
    </Section>
  )
}

/** One rule: its conditions (all must hold) and what the event then is. */
function RuleForm({
  value,
  calendars,
  onSave,
  onCancel
}: {
  value: CalendarRule
  calendars: ReadonlyArray<{ id: string; name: string }>
  onSave: (rule: CalendarRule) => void
  onCancel: () => void
}): React.JSX.Element {
  const [draft, setDraft] = useState(value)
  const setCondition = (i: number, c: CalendarCondition): void =>
    setDraft((d) => ({ ...d, conditions: d.conditions.map((x, j) => (j === i ? c : x)) }))
  const ok = draft.conditions.every(complete)
  return (
    <li
      data-testid="rest-rule-form"
      className="my-1 space-y-2 rounded-md border border-border bg-surface-1 p-2.5"
    >
      <div className="text-xs text-muted-foreground">
        When {draft.conditions.length > 1 ? 'all of these hold' : 'this holds'}:
      </div>
      {draft.conditions.length === 0 && (
        <p className="text-xs text-muted-foreground">Nothing: every event.</p>
      )}
      {draft.conditions.map((c, i) => (
        <ConditionRow
          // Conditions have no ids; a row is its place in the list.
          key={i}
          value={c}
          calendars={calendars}
          onChange={(next) => setCondition(i, next)}
          onRemove={() =>
            setDraft((d) => ({ ...d, conditions: d.conditions.filter((_, j) => j !== i) }))
          }
        />
      ))}
      <div className="flex items-center gap-2">
        <Button
          size="sm"
          variant="ghost"
          className="h-7 text-xs"
          data-testid="rest-rule-add-condition"
          onClick={() =>
            setDraft((d) => ({ ...d, conditions: [...d.conditions, blank('title', calendars)] }))
          }
        >
          <Plus className="size-3" />
          And
        </Button>
        <span className="min-w-0 flex-1" />
        <span className="text-xs text-muted-foreground">then it is</span>
        <Choice
          value={draft.kind}
          options={KIND_OPTIONS}
          onChange={(kind: CalendarKind) => setDraft((d) => ({ ...d, kind }))}
          testId="rest-rule-form-kind"
          className="w-28"
        />
      </div>
      <div className="flex justify-end gap-1.5 border-t border-border/50 pt-2">
        <Button size="sm" variant="ghost" className="h-7 text-xs" onClick={onCancel}>
          Cancel
        </Button>
        <Button
          size="sm"
          className="h-7 text-xs"
          disabled={!ok}
          data-testid="rest-rule-save"
          onClick={() =>
            onSave({
              ...draft,
              conditions: draft.conditions.map((c) =>
                c.field === 'title' ? { ...c, value: c.value.trim() } : c
              )
            })
          }
        >
          Save
        </Button>
      </div>
    </li>
  )
}

function ConditionRow({
  value: c,
  calendars,
  onChange,
  onRemove
}: {
  value: CalendarCondition
  calendars: ReadonlyArray<{ id: string; name: string }>
  onChange: (c: CalendarCondition) => void
  onRemove: () => void
}): React.JSX.Element {
  return (
    <div className="flex flex-wrap items-center gap-1.5" data-testid="rest-rule-condition">
      <Choice
        value={c.field}
        options={FIELD_OPTIONS}
        onChange={(field) => onChange(blank(field, calendars))}
        testId="rest-rule-field"
        className="w-36"
      />
      {c.field === 'title' && (
        <>
          <Choice
            value={c.op}
            options={TITLE_OP_OPTIONS}
            onChange={(op) => onChange({ ...c, op })}
            testId="rest-rule-op"
            className="w-28"
          />
          <Input
            value={c.value}
            onChange={(e) => onChange({ ...c, value: e.target.value })}
            placeholder="Slay: focus"
            maxLength={200}
            className="h-8 w-44 text-xs"
            data-testid="rest-rule-value"
          />
        </>
      )}
      {c.field === 'type' && (
        <Choice
          value={c.value}
          options={TYPE_OPTIONS}
          onChange={(value) => onChange({ ...c, value })}
          testId="rest-rule-type"
          className="w-40"
        />
      )}
      {c.field === 'calendar' &&
        (calendars.length ? (
          <Choice
            value={c.value || calendars[0].id}
            options={calendars.map((k) => ({ key: k.id, label: k.name }))}
            onChange={(value) => onChange({ ...c, value })}
            testId="rest-rule-calendar"
            className="w-44"
          />
        ) : (
          <Input
            value={c.value}
            onChange={(e) => onChange({ ...c, value: e.target.value })}
            placeholder="Calendar id"
            maxLength={300}
            className="h-8 w-44 text-xs"
            data-testid="rest-rule-calendar"
          />
        ))}
      {c.field === 'color' && (
        <Choice
          value={c.value}
          options={COLOR_OPTIONS}
          onChange={(value) => onChange({ ...c, value })}
          testId="rest-rule-color"
          className="w-32"
        />
      )}
      {c.field === 'attendees' && (
        <>
          <Choice
            value={c.op}
            options={COUNT_OP_OPTIONS}
            onChange={(op) => onChange({ ...c, op })}
            testId="rest-rule-op"
            className="w-28"
          />
          <Input
            type="number"
            min={0}
            max={999}
            value={c.value}
            onChange={(e) => {
              const n = Number.parseInt(e.target.value, 10)
              onChange({ ...c, value: Number.isFinite(n) ? Math.max(0, n) : 0 })
            }}
            className="h-8 w-20 text-xs"
            data-testid="rest-rule-value"
          />
        </>
      )}
      {c.field === 'response' && (
        <div className="flex flex-wrap gap-x-3 gap-y-1">
          {RESPONSE_LABELS.map(([r, label]) => (
            <label key={String(r)} className="flex items-center gap-1.5 text-xs">
              <Checkbox
                checked={c.values.includes(r)}
                onCheckedChange={(on) =>
                  onChange({
                    ...c,
                    values: on === true ? [...c.values, r] : c.values.filter((v) => v !== r)
                  })
                }
              />
              {label}
            </label>
          ))}
        </div>
      )}
      <span className="min-w-0 flex-1" />
      <button
        type="button"
        aria-label="Remove condition"
        onClick={onRemove}
        className="flex size-6 shrink-0 items-center justify-center rounded text-muted-foreground hover:bg-accent hover:text-foreground"
      >
        <X className="size-3" />
      </button>
    </div>
  )
}
