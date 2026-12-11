import { useState, type ReactNode } from 'react'
import { Footprints, Pencil, Plus, Trash2, X } from 'lucide-react'
import {
  BREAK_SUGGESTIONS,
  DEFAULT_BREAKS,
  parseBreak,
  REST_LIMITS,
  simulateRest,
  type BreakDef,
  type ClassifiedEvent,
  type DueReason,
  type RestRhythm,
  type RestSettings
} from '@slayzone/rest'
import { Button, cn, Input, SegmentedControl, Switch } from '@slayzone/ui'
import { Choice, IconAction, Line, Section, Tip } from './SuperSlaySettingsParts'
import { RestCalendarRules } from './RestCalendarRules'
import { RestCalendarSection } from './RestCalendarSection'
import { useCalendarEvents } from './useCalendarEvents'
import {
  BEFORE_MEETING_OPTIONS,
  clockLabel,
  minutesLabel,
  rangeLabel,
  RHYTHM_LABELS,
  SHOW_OPTIONS
} from './restLabels'
import { useSuperSlaySettings } from './useSuperSlaySettings'

type Range = { min: number; max: number }

const RHYTHMS: ReadonlyArray<readonly [RestRhythm, string]> = [
  ['off', RHYTHM_LABELS.off],
  ['pomodoro', RHYTHM_LABELS.pomodoro],
  ['smart', RHYTHM_LABELS.smart]
]

const MEETING_SPEEDS = [
  { key: '1', label: 'Full speed' },
  { key: '0.5', label: 'Half speed' },
  { key: '0.25', label: 'Quarter speed' },
  { key: '0', label: 'Not at all' }
] as const

const WARN_OPTIONS = [0, 5, 10, 15].map((m) => ({
  key: String(m),
  label: m ? `${m} min before` : 'Never'
}))

/**
 * Settings › Rest: SuperSlay's breaks. The rhythm (Off, Pomodoro, Smart) and its levers,
 * how a due break shows, and the user's breaks; beside them an afternoon as the
 * settings run it.
 */
export function RestSettingsPage(): React.JSX.Element {
  const { settings, update } = useSuperSlaySettings()
  const rest = settings.rest
  const setRest = (edit: (r: RestSettings) => Partial<RestSettings>): void =>
    update((s) => ({ rest: { ...s.rest, ...edit(s.rest) } }))
  const p = rest.pomodoro
  const sm = rest.smart

  return (
    <div className="space-y-6" data-testid="rest-settings-page">
      <div className="space-y-1">
        <h3 className="text-base font-semibold">Rest</h3>
        <p className="max-w-[80%] text-sm text-muted-foreground" style={{ textWrap: 'balance' }}>
          When SuperSlay suggests a break, and which one. It never stops you: a break shows, you
          decide.
        </p>
      </div>

      <div className="@container">
        <div className="grid items-start gap-6 @min-[54rem]:grid-cols-[minmax(0,32rem)_minmax(0,1fr)]">
          <div className="rounded-xl border border-border bg-card py-3.5 pr-4 pl-6">
            <Section
              id="rest-rhythm"
              title="Rhythm"
              tip="Pomodoro: a break after a fixed time. Smart: a rest meter fills while you slay and empties while you rest; a break when it is full."
              summary={RHYTHM_LABELS[rest.rhythm]}
            >
              <div className="py-1.5">
                <SegmentedControl
                  label="Rhythm"
                  value={rest.rhythm}
                  options={RHYTHMS}
                  onChange={(rhythm) => setRest(() => ({ rhythm }))}
                  fill
                  testIdPrefix="rest-rhythm"
                />
              </div>
              {rest.rhythm === 'off' && (
                <p className="py-2 text-xs text-muted-foreground">
                  No breaks. SuperSlay runs until you exit.
                </p>
              )}
              {rest.rhythm === 'pomodoro' && (
                <>
                  <Line label="Work">
                    <NumberField
                      value={p.workMinutes}
                      range={REST_LIMITS.workMinutes}
                      onChange={(v) =>
                        setRest((r) => ({ pomodoro: { ...r.pomodoro, workMinutes: v } }))
                      }
                      testId="rest-work"
                    />
                  </Line>
                  <Line label="Short break">
                    <NumberField
                      value={p.shortBreakMinutes}
                      range={REST_LIMITS.shortBreakMinutes}
                      onChange={(v) =>
                        setRest((r) => ({ pomodoro: { ...r.pomodoro, shortBreakMinutes: v } }))
                      }
                      testId="rest-short"
                    />
                  </Line>
                  <Line label="Long break">
                    <NumberField
                      value={p.longBreakMinutes}
                      range={REST_LIMITS.longBreakMinutes}
                      onChange={(v) =>
                        setRest((r) => ({ pomodoro: { ...r.pomodoro, longBreakMinutes: v } }))
                      }
                      testId="rest-long"
                    />
                  </Line>
                  <Line label="Long break every">
                    <NumberField
                      value={p.longEvery}
                      range={REST_LIMITS.longEvery}
                      unit="breaks"
                      onChange={(v) =>
                        setRest((r) => ({ pomodoro: { ...r.pomodoro, longEvery: v } }))
                      }
                      testId="rest-long-every"
                    />
                  </Line>
                </>
              )}
              {rest.rhythm === 'smart' && (
                <>
                  <Line label="Meter full after">
                    <NumberField
                      value={sm.fullAfterMinutes}
                      range={REST_LIMITS.fullAfterMinutes}
                      onChange={(v) =>
                        setRest((r) => ({ smart: { ...r.smart, fullAfterMinutes: v } }))
                      }
                      testId="rest-full-after"
                    />
                  </Line>
                  <Line label="Meetings fill it at">
                    <Choice
                      value={String(sm.meetingSpeed)}
                      options={
                        MEETING_SPEEDS.some((o) => o.key === String(sm.meetingSpeed))
                          ? MEETING_SPEEDS
                          : [
                              ...MEETING_SPEEDS,
                              {
                                key: String(sm.meetingSpeed),
                                label: `${Math.round(sm.meetingSpeed * 100)}%`
                              }
                            ]
                      }
                      onChange={(v) =>
                        setRest((r) => ({ smart: { ...r.smart, meetingSpeed: Number(v) } }))
                      }
                      testId="rest-meeting-speed"
                    />
                  </Line>
                  <Line label="Away after">
                    <NumberField
                      value={sm.awayAfterMinutes}
                      range={REST_LIMITS.awayAfterMinutes}
                      onChange={(v) =>
                        setRest((r) => ({ smart: { ...r.smart, awayAfterMinutes: v } }))
                      }
                      testId="rest-away-after"
                    />
                  </Line>
                </>
              )}
            </Section>

            {rest.rhythm !== 'off' && (
              <Section
                id="rest-due"
                title="When a break is due"
                tip="How a due break shows. Never during a meeting: it waits until the meeting ends. Back to slaying is always one key away."
                summary={SHOW_OPTIONS.find((o) => o.key === rest.show)?.label}
                defaultOpen={false}
              >
                <Line label="Show it as">
                  <Choice
                    value={rest.show}
                    options={SHOW_OPTIONS}
                    onChange={(show) => setRest(() => ({ show }))}
                    testId="rest-show"
                  />
                </Line>
                <Line label="A break before a meeting">
                  <Choice
                    value={rest.breakBeforeMeeting}
                    options={BEFORE_MEETING_OPTIONS}
                    onChange={(breakBeforeMeeting) => setRest(() => ({ breakBeforeMeeting }))}
                    testId="rest-before-meeting"
                  />
                </Line>
                <Line label="Say a meeting is coming">
                  <Choice
                    value={String(rest.warnMinutes)}
                    options={WARN_OPTIONS}
                    onChange={(v) => setRest(() => ({ warnMinutes: Number(v) }))}
                    testId="rest-warn"
                  />
                </Line>
              </Section>
            )}

            <RestCalendarSection />
            <RestCalendarRules
              rules={rest.calendarRules}
              onChange={(edit) => setRest((r) => ({ calendarRules: edit(r.calendarRules) }))}
            />

            <Section
              id="rest-breaks"
              title="Your breaks"
              tip="The breaks SuperSlay picks from: one that fits the time there is, a different one from last time, one that moves you after two hours still. A calendar event titled a break's calendar name is that break, planned."
              summary={`${rest.breaks.filter((b) => b.enabled).length} of ${rest.breaks.length} on`}
            >
              <BreaksEditor
                breaks={rest.breaks}
                onChange={(edit) => setRest((r) => ({ breaks: edit(r.breaks) }))}
              />
            </Section>
          </div>

          <RestPreview rest={rest} />
        </div>
      </div>
    </div>
  )
}

/** A number typed in, kept inside its range; saved when you leave the field or press Enter. */
function NumberField({
  value,
  range,
  onChange,
  unit = 'min',
  step = 1,
  testId,
  className
}: {
  value: number
  range: Range
  onChange: (value: number) => void
  unit?: string
  step?: number | 'any'
  testId?: string
  className?: string
}): React.JSX.Element {
  const shown = String(Math.round(value * 100) / 100)
  const commit = (el: HTMLInputElement): void => {
    const n = Number(el.value)
    if (el.value.trim() === '' || !Number.isFinite(n) || el.value === shown) {
      el.value = shown
      return
    }
    const next = Math.min(range.max, Math.max(range.min, step === 1 ? Math.round(n) : n))
    el.value = String(Math.round(next * 100) / 100)
    if (next !== value) onChange(next)
  }
  return (
    <span className={cn('flex items-center gap-1.5', className)}>
      <Input
        key={shown}
        type="number"
        defaultValue={shown}
        min={range.min}
        max={range.max}
        step={step}
        onBlur={(e) => commit(e.currentTarget)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') e.currentTarget.blur()
        }}
        data-testid={testId}
        className="h-7 w-16 px-2 text-right text-xs tabular-nums md:text-xs"
      />
      <span className="w-10 text-xs text-muted-foreground">{unit}</span>
    </span>
  )
}

// ── Your breaks ─────────────────────────────────────────────────────────────────

const newBreak = (): BreakDef => ({
  id: `break-${Date.now().toString(36)}`,
  name: 'New break',
  icon: '⏸️',
  calendarName: null,
  minMinutes: 5,
  maxMinutes: 10,
  preferredMinutes: 5,
  movesYou: false,
  steps: [],
  hours: null,
  sound: 'chime',
  enabled: true
})

/** The user's breaks: each switched on or off, edited, removed; a new one, or a suggestion. */
function BreaksEditor({
  breaks,
  onChange
}: {
  breaks: readonly BreakDef[]
  onChange: (edit: (breaks: BreakDef[]) => BreakDef[]) => void
}): React.JSX.Element {
  const [editing, setEditing] = useState<string | null>(null)
  const ideas = [...DEFAULT_BREAKS, ...BREAK_SUGGESTIONS].filter(
    (s) => !breaks.some((b) => b.id === s.id)
  )
  const patch = (id: string, change: Partial<BreakDef>): void =>
    onChange((list) => list.map((b) => (b.id === id ? (parseBreak({ ...b, ...change }) ?? b) : b)))

  return (
    <div className="space-y-2 pb-1" data-testid="rest-breaks">
      {breaks.length === 0 && (
        <p className="text-xs text-muted-foreground">
          No breaks: a due break is a plain timer. Add one, or pick a suggestion.
        </p>
      )}
      <div>
        {breaks.map((b) =>
          editing === b.id ? (
            <BreakForm
              key={b.id}
              value={b}
              onPatch={(change) => patch(b.id, change)}
              onDone={() => setEditing(null)}
            />
          ) : (
            <div
              key={b.id}
              data-testid="rest-break-row"
              data-break-id={b.id}
              className={cn(
                'group flex h-9 items-center gap-2.5 rounded-md px-1.5 text-[13px] hover:bg-accent/50',
                !b.enabled && 'text-muted-foreground'
              )}
            >
              <span className="w-5 shrink-0 text-center">{b.icon}</span>
              <span className="min-w-0 truncate">{b.name}</span>
              {b.movesYou && (
                <Tip tip="Moves you">
                  <Footprints className="size-3 shrink-0 text-muted-foreground" />
                </Tip>
              )}
              <span className="shrink-0 text-xs tabular-nums text-muted-foreground">
                {rangeLabel(b.minMinutes, b.maxMinutes)}
              </span>
              <span className="min-w-0 flex-1" />
              {b.calendarName && (
                <Tip tip="A calendar event with this title is this break, planned">
                  <span className="min-w-0 truncate rounded bg-muted px-1.5 py-0.5 text-[11px] text-muted-foreground">
                    {b.calendarName}
                  </span>
                </Tip>
              )}
              <IconAction label="Edit" onClick={() => setEditing(b.id)} testId="rest-break-edit">
                <Pencil className="size-3" />
              </IconAction>
              <IconAction
                label="Remove"
                onClick={() => onChange((list) => list.filter((x) => x.id !== b.id))}
                testId="rest-break-remove"
              >
                <Trash2 className="size-3" />
              </IconAction>
              <Switch
                checked={b.enabled}
                onCheckedChange={(enabled) => patch(b.id, { enabled })}
                aria-label={`${b.name} on`}
                data-testid="rest-break-enabled"
              />
            </div>
          )
        )}
      </div>
      <div className="flex flex-wrap items-center gap-1.5">
        <Button
          size="sm"
          variant="outline"
          className="h-7 text-xs"
          data-testid="rest-break-add"
          onClick={() => {
            const b = newBreak()
            onChange((list) => [...list, b])
            setEditing(b.id)
          }}
        >
          <Plus className="size-3" />
          New break
        </Button>
        {ideas.map((s) => (
          <button
            key={s.id}
            type="button"
            data-testid="rest-break-suggestion"
            data-break-id={s.id}
            onClick={() => onChange((list) => [...list, s])}
            className="flex h-7 items-center gap-1 rounded-full border border-dashed border-border px-2.5 text-xs text-muted-foreground hover:border-solid hover:bg-accent hover:text-foreground"
          >
            <Plus className="size-3" />
            {s.icon} {s.name}
          </button>
        ))}
      </div>
    </div>
  )
}

/** One break, every part of it editable. */
function BreakForm({
  value: b,
  onPatch,
  onDone
}: {
  value: BreakDef
  onPatch: (change: Partial<BreakDef>) => void
  onDone: () => void
}): React.JSX.Element {
  const lengths = REST_LIMITS.breakMinutes
  return (
    <div
      className="my-1.5 space-y-1 rounded-lg border border-border bg-surface-1 p-3"
      data-testid="rest-break-form"
      data-break-id={b.id}
    >
      <div className="flex items-center gap-2 pb-1">
        <Input
          key={`icon-${b.icon}`}
          defaultValue={b.icon}
          aria-label="Icon"
          onBlur={(e) =>
            e.currentTarget.value !== b.icon && onPatch({ icon: e.currentTarget.value })
          }
          className="h-8 w-12 px-1 text-center"
        />
        <Input
          key={`name-${b.name}`}
          defaultValue={b.name}
          aria-label="Name"
          data-testid="rest-break-name"
          onBlur={(e) => {
            const name = e.currentTarget.value.trim()
            if (name && name !== b.name) onPatch({ name })
            else e.currentTarget.value = b.name
          }}
          className="h-8 flex-1"
        />
        <Button size="sm" className="h-8 text-xs" onClick={onDone} data-testid="rest-break-done">
          Done
        </Button>
      </div>
      <Line label="Calendar name">
        <Input
          key={`cal-${b.calendarName}`}
          defaultValue={b.calendarName ?? ''}
          placeholder="None"
          aria-label="Calendar name"
          data-testid="rest-break-calendar-name"
          onBlur={(e) => {
            const v = e.currentTarget.value.trim() || null
            if (v !== b.calendarName) onPatch({ calendarName: v })
          }}
          className="h-7 w-48 text-xs md:text-xs"
        />
      </Line>
      <Line label="Shortest">
        <NumberField
          value={b.minMinutes}
          range={lengths}
          step="any"
          onChange={(minMinutes) => onPatch({ minMinutes })}
          testId="rest-break-min"
        />
      </Line>
      <Line label="Best">
        <NumberField
          value={b.preferredMinutes}
          range={lengths}
          step="any"
          onChange={(preferredMinutes) => onPatch({ preferredMinutes })}
          testId="rest-break-preferred"
        />
      </Line>
      <Line label="Longest">
        <NumberField
          value={b.maxMinutes}
          range={lengths}
          step="any"
          onChange={(maxMinutes) => onPatch({ maxMinutes })}
          testId="rest-break-max"
        />
      </Line>
      <Line label="Moves you">
        <Switch checked={b.movesYou} onCheckedChange={(movesYou) => onPatch({ movesYou })} />
      </Line>
      <Line label="Only between">
        <span className="flex items-center gap-2">
          {b.hours && (
            <>
              <TimeField
                minute={b.hours.from}
                onChange={(from) => b.hours && onPatch({ hours: { ...b.hours, from } })}
              />
              <span className="text-xs text-muted-foreground">–</span>
              <TimeField
                minute={b.hours.to}
                onChange={(to) => b.hours && onPatch({ hours: { ...b.hours, to } })}
              />
            </>
          )}
          <Switch
            checked={!!b.hours}
            aria-label="Only between set hours"
            onCheckedChange={(on) => onPatch({ hours: on ? { from: 9 * 60, to: 17 * 60 } : null })}
          />
        </span>
      </Line>
      <Line label="Sound when it ends">
        <Choice
          value={b.sound}
          options={[
            { key: 'chime', label: 'Chime' },
            { key: 'none', label: 'None' }
          ]}
          onChange={(sound) => onPatch({ sound })}
          testId="rest-break-sound"
        />
      </Line>
      <StepsEditor value={b.steps} onChange={(steps) => onPatch({ steps })} />
    </div>
  )
}

/** A time of day typed in (minutes after midnight). */
function TimeField({
  minute,
  onChange
}: {
  minute: number
  onChange: (minute: number) => void
}): React.JSX.Element {
  return (
    <Input
      key={minute}
      type="time"
      defaultValue={clockLabel(minute)}
      onBlur={(e) => {
        const [h, m] = e.currentTarget.value.split(':').map(Number)
        const next = h * 60 + m
        if (Number.isFinite(next) && next !== minute) onChange(next)
      }}
      className="h-7 w-24 px-2 text-xs md:text-xs"
    />
  )
}

/** A break's guided steps: what to do, for how long. None: just a timer. */
function StepsEditor({
  value,
  onChange
}: {
  value: BreakDef['steps']
  onChange: (steps: BreakDef['steps']) => void
}): React.JSX.Element {
  return (
    <div className="pt-1">
      <div className="flex min-h-9 items-center justify-between">
        <span className="text-sm">Guided steps</span>
        <Button
          size="sm"
          variant="ghost"
          className="h-7 text-xs"
          onClick={() => onChange([...value, { label: 'Next step', seconds: 30 }])}
          data-testid="rest-step-add"
        >
          <Plus className="size-3" />
          Step
        </Button>
      </div>
      {value.length === 0 ? (
        <p className="text-xs text-muted-foreground">None: just a timer.</p>
      ) : (
        <ol className="space-y-1">
          {value.map((step, i) => (
            <li key={i} className="flex items-center gap-2">
              <span className="w-4 text-right text-xs tabular-nums text-muted-foreground">
                {i + 1}
              </span>
              <Input
                key={`label-${step.label}`}
                defaultValue={step.label}
                aria-label={`Step ${i + 1}`}
                onBlur={(e) => {
                  const label = e.currentTarget.value.trim()
                  if (label && label !== step.label)
                    onChange(value.map((s, k) => (k === i ? { ...s, label } : s)))
                  else e.currentTarget.value = step.label
                }}
                className="h-7 flex-1 text-xs md:text-xs"
              />
              <NumberField
                value={step.seconds}
                range={REST_LIMITS.stepSeconds}
                unit="s"
                className="[&>span:last-child]:w-3"
                onChange={(seconds) =>
                  onChange(value.map((s, k) => (k === i ? { ...s, seconds } : s)))
                }
              />
              <IconAction
                label="Remove step"
                onClick={() => onChange(value.filter((_, k) => k !== i))}
              >
                <X className="size-3" />
              </IconAction>
            </li>
          ))}
        </ol>
      )}
    </div>
  )
}

// ── Preview ─────────────────────────────────────────────────────────────────────

const MIN = 60_000
/**
 * The afternoon shown: 13:00 to 18:00 — today's, with its events, when the calendar has
 * any then; else a fixed day with a meeting 15:00–15:30.
 */
const START_MINUTE = 13 * 60
const SPAN_MINUTES = 5 * 60
const SAMPLE_FROM = Date.UTC(2026, 0, 5, 13)
const SAMPLE_MEETING: ClassifiedEvent = {
  id: 'preview-meeting',
  title: 'Team sync',
  start: SAMPLE_FROM + 120 * MIN,
  end: SAMPLE_FROM + 150 * MIN,
  type: 'default',
  calendarId: 'primary',
  color: null,
  attendees: 4,
  response: 'accepted',
  free: false,
  allDay: false,
  kind: 'meeting',
  breakId: null
}

const REASONS: Record<DueReason, string> = {
  full: 'meter full',
  clock: 'time up',
  'before-meeting': 'before the meeting',
  planned: 'planned'
}

/** An event's look in the preview, by what it is (the rules). */
const EVENT_BLOCK: Record<ClassifiedEvent['kind'], string> = {
  meeting: 'bg-info/25 text-foreground',
  focus: 'bg-agent/20 text-foreground',
  rest: 'bg-success/25 text-foreground',
  off: 'bg-muted text-muted-foreground',
  ignore: 'hidden'
}

/** Today, 13:00 on the user's clock. */
const todayAfternoon = (): number => new Date().setHours(START_MINUTE / 60, 0, 0, 0)

/** An afternoon as the settings run it: the calendar, slaying and breaks, the meter. */
function RestPreview({ rest }: { rest: RestSettings }): React.JSX.Element {
  const today = todayAfternoon()
  const real = useCalendarEvents(today, today + SPAN_MINUTES * MIN, rest).filter(
    (e) => !e.allDay && e.kind !== 'off'
  )
  const live = real.length > 0
  const from = live ? today : SAMPLE_FROM
  const to = from + SPAN_MINUTES * MIN
  const events = live ? real : [SAMPLE_MEETING]
  const pct = (t: number): string => `${((Math.max(t, from) - from) / (to - from)) * 100}%`
  const width = (a: number, b: number): string =>
    `${((Math.min(b, to) - Math.max(a, from)) / (to - from)) * 100}%`
  const timeOf = (t: number): string => clockLabel(START_MINUTE + (t - from) / MIN)
  const sim = simulateRest({
    settings: rest,
    events,
    from: from,
    to: to,
    localMinuteAtFrom: START_MINUTE
  })
  const byId = new Map(rest.breaks.map((b) => [b.id, b]))
  const graph = sim.series.every((s) => s.level === null)
    ? null
    : sim.series
        .map((s, i) => {
          const x = ((s.t - from) / (to - from)) * 300
          const y = 48 - (s.level ?? 0) * 44
          return `${i ? 'L' : 'M'}${x.toFixed(1)},${y.toFixed(1)}`
        })
        .join(' ')

  return (
    <div
      className="sticky top-4 space-y-3 rounded-xl border border-border bg-card px-4 py-3.5"
      data-testid="rest-preview"
    >
      <div className="flex items-center justify-between gap-3">
        <span className="text-sm font-semibold" data-testid="rest-preview-title">
          {live ? 'This afternoon' : 'An afternoon'}
        </span>
        <span className="text-xs text-muted-foreground">
          {sim.breaks.length === 0
            ? 'No breaks'
            : `${sim.breaks.length} break${sim.breaks.length === 1 ? '' : 's'}`}
        </span>
      </div>

      <div className="space-y-1.5">
        <Row label="Calendar">
          {events.map((e) => (
            <div
              key={`${e.calendarId}:${e.id}`}
              data-testid="rest-preview-event"
              data-kind={e.kind}
              title={e.title}
              className={cn(
                'absolute inset-y-0 flex items-center overflow-hidden rounded px-1.5 text-[10px] whitespace-nowrap',
                EVENT_BLOCK[e.kind]
              )}
              style={{ left: pct(e.start), width: width(e.start, e.end) }}
            >
              {e.title}
            </div>
          ))}
        </Row>
        <Row label="SuperSlay">
          {sim.intervals.map((s) =>
            s.kind === 'slaying' && s.end !== null ? (
              <div
                key={`s${s.start}`}
                className="absolute inset-y-1 rounded-sm bg-primary/50"
                style={{ left: pct(s.start), width: width(s.start, s.end) }}
              />
            ) : null
          )}
          {sim.breaks.map((b) => (
            <Tip
              key={`b${b.start}`}
              tip={`${timeOf(b.start)} ${byId.get(b.breakId ?? '')?.name ?? 'Break'}, ${minutesLabel((b.end - b.start) / MIN)} (${REASONS[b.reason]})`}
            >
              <div
                data-testid="rest-preview-break"
                className="absolute inset-y-0 min-w-1 rounded-sm bg-success"
                style={{ left: pct(b.start), width: width(b.start, Math.min(b.end, to)) }}
              />
            </Tip>
          ))}
        </Row>
        {graph && (
          <Row label={rest.rhythm === 'smart' ? 'Meter' : 'Clock'}>
            <svg
              viewBox="0 0 300 50"
              preserveAspectRatio="none"
              className="absolute inset-0 h-full w-full text-primary"
              aria-hidden
            >
              <path d={`${graph} L300,48 L0,48 Z`} fill="currentColor" opacity={0.15} />
              <path
                d={graph}
                fill="none"
                stroke="currentColor"
                strokeWidth={1.5}
                vectorEffect="non-scaling-stroke"
              />
            </svg>
          </Row>
        )}
        <div className="flex pl-20 text-[10px] text-muted-foreground tabular-nums">
          {[0, 1, 2, 3, 4, 5].map((h) => (
            <span key={h} className="flex-1 first:-ml-3 last:flex-none">
              {clockLabel(START_MINUTE + h * 60)}
            </span>
          ))}
        </div>
      </div>

      {sim.breaks.length > 0 && (
        <ul className="space-y-0.5 border-t border-border/50 pt-2 text-xs">
          {sim.breaks.map((b) => {
            const def = byId.get(b.breakId ?? '')
            return (
              <li key={b.start} className="flex items-center gap-2">
                <span className="w-10 tabular-nums text-muted-foreground">{timeOf(b.start)}</span>
                <span className="w-5 text-center">{def?.icon ?? '⏸️'}</span>
                <span className="min-w-0 flex-1 truncate">{def?.name ?? 'Break'}</span>
                <span className="tabular-nums text-muted-foreground">
                  {minutesLabel((b.end - b.start) / MIN)}
                </span>
                <span className="w-28 text-right text-muted-foreground">{REASONS[b.reason]}</span>
              </li>
            )
          })}
        </ul>
      )}
    </div>
  )
}

function Row({ label, children }: { label: string; children: ReactNode }): React.JSX.Element {
  return (
    <div className="flex items-center gap-2">
      <span className="w-18 shrink-0 text-[11px] text-muted-foreground">{label}</span>
      <div className="relative h-6 flex-1 rounded bg-muted/50">{children}</div>
    </div>
  )
}
