import { useEffect, useRef, useState } from 'react'
import { useQuery } from '@slayzone/transport/client/pane-queries'
import { CalendarClock, Coffee, Crosshair, RefreshCw, Settings, Swords } from 'lucide-react'
import {
  intervalsOf,
  meterSeries,
  type BreakStep,
  type DueBreak,
  type DueReason,
  type PickedBreak,
  type RestState
} from '@slayzone/rest'
import { useHubHasFeature } from '@slayzone/transport/client'
import { cn, Popover, PopoverContent, PopoverTrigger, toast, useNow } from '@slayzone/ui'
import { useTRPC } from '../trpc'
import { headerEvent, minutesLabel, openRestSettings } from './restLabels'
import { SlayModeTip } from './SlayModeTip'
import type { RestBreakOn, RestControls } from './useRest'

const MIN = 60_000
/** How far back the meter's graph goes. */
const GRAPH_MS = 8 * 60 * MIN

/** How far along to the next break, 0–1: the meter (Smart) or the clock (Pomodoro). */
export function restProgress(rest: RestControls, now: number): number {
  const { state, stateAt } = rest
  if (!state || state.rhythm === 'off' || rest.settings.rhythm === 'off') return 0
  if (state.level !== null) return state.level
  const work = rest.settings.pomodoro.workMinutes * MIN
  const left = untilBreak(state, stateAt, now)
  return left === null ? 0 : Math.min(1, Math.max(0, 1 - left / work))
}

/** Until the next break, counted on from when the hub computed it; null: not known. */
function untilBreak(state: RestState, stateAt: number | null, now: number): number | null {
  if (state.untilBreakMs === null || stateAt === null) return null
  return Math.max(0, state.untilBreakMs - (now - stateAt))
}

/** The rate limit bars' fill colors: the meter reads like them. */
function barColor(p: number): string {
  if (p >= 0.85) return 'bg-destructive'
  if (p >= 0.6) return 'bg-warning'
  return 'bg-success'
}

const REASONS: Record<DueReason, string> = {
  planned: 'Planned in your calendar',
  full: 'Your rest meter is full',
  clock: 'Your Pomodoro is up',
  'before-meeting': 'Before your meeting'
}

/** "in 12 min", "now". */
const inLabel = (ms: number): string => (ms < 30_000 ? 'now' : `in ${minutesLabel(ms / MIN)}`)

const EVENT_ICONS = { meeting: CalendarClock, focus: Crosshair, rest: Coffee } as const
const EVENT_KINDS = { meeting: 'Meeting', focus: 'Focus time', rest: 'Rest' } as const

/**
 * The calendar in Slay Mode's header: the meeting, focus time or rest going on, else
 * the next one soon (`headerEvent`). A meeting or rest within the warning minutes is
 * lit, and said once in a toast.
 */
export function NextEvent({ rest }: { rest: RestControls }): React.JSX.Element | null {
  const now = useNow(15_000)
  const { state } = rest
  const shown = headerEvent(state, now)
  const warn = !!state?.warn && !!shown && !shown.current && shown.event.id === state.next?.id
  const warned = useRef(new Set<string>())
  const warnKey = warn && shown ? `${shown.event.id}@${shown.event.start}` : null
  const warnText = warn && shown ? `${shown.event.title || 'An event'} ${shown.when}` : null
  useEffect(() => {
    if (!warnKey || !warnText || warned.current.has(warnKey)) return
    warned.current.add(warnKey)
    toast(warnText)
  }, [warnKey, warnText])
  if (!shown) return null
  const kind = shown.event.kind as keyof typeof EVENT_ICONS
  const Icon = EVENT_ICONS[kind]
  return (
    <SlayModeTip
      tip={`${EVENT_KINDS[kind]}${shown.current ? ' going on' : ' next'} in your calendar. Rest settings: what each event is`}
    >
      <button
        type="button"
        onClick={openRestSettings}
        data-testid="slay-mode-next-event"
        data-kind={kind}
        data-warn={warn}
        className={cn(
          'window-no-drag flex h-7 min-w-0 items-center gap-1.5 px-1 text-[11px] transition-colors hover:text-foreground',
          warn ? 'text-warning-foreground' : 'text-muted-foreground'
        )}
      >
        <Icon className="size-3.5 shrink-0" />
        <span className="min-w-0 truncate">{shown.event.title || 'Untitled'}</span>
        <span className="shrink-0 tabular-nums">· {shown.when}</span>
      </button>
    </SlayModeTip>
  )
}

/**
 * The rest meter, top left next to the rate limit bars and like them: Smart's meter, or
 * Pomodoro's time to the next break. A press shows today's meter and the next break.
 * Off: nothing.
 */
export function RestMeter({ rest }: { rest: RestControls }): React.JSX.Element | null {
  const now = useNow(1000)
  const [open, setOpen] = useState(false)
  const { state } = rest
  if (!state || state.rhythm === 'off' || rest.settings.rhythm === 'off') return null
  const p = restProgress(rest, now)
  const left = untilBreak(state, rest.stateAt, now)
  const smart = state.rhythm === 'smart'
  const label = smart
    ? `rest ${Math.round(p * 100)}%`
    : left === null
      ? 'break'
      : left <= 0
        ? 'break now'
        : `break ${inLabel(left)}`
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          data-testid="slay-mode-rest-meter"
          data-level={Math.round(p * 100)}
          aria-label={smart ? `Rest meter ${Math.round(p * 100)}%` : `Next break ${label}`}
          className="window-no-drag flex h-7 items-center px-1 text-muted-foreground transition-colors hover:text-foreground"
        >
          <span className="flex flex-col items-start gap-0.5">
            <span className="text-[10px] leading-none whitespace-nowrap">
              {smart ? '🔋' : '🍅'} {label}
            </span>
            <span className="h-1.5 w-12 overflow-hidden rounded-full bg-muted-foreground/35">
              <span
                className={cn('block h-full rounded-full transition-all', barColor(p))}
                style={{ width: `${Math.round(p * 100)}%` }}
              />
            </span>
          </span>
        </button>
      </PopoverTrigger>
      <PopoverContent
        align="start"
        className="w-72 space-y-3 p-3"
        data-testid="slay-mode-rest-popover"
      >
        <div className="flex items-center justify-between">
          <span className="text-xs font-medium">{smart ? '🔋 Rest meter' : '🍅 Pomodoro'}</span>
          <button
            type="button"
            onClick={() => {
              setOpen(false)
              openRestSettings()
            }}
            className="flex items-center gap-1 text-[11px] text-muted-foreground hover:text-foreground"
          >
            <Settings className="size-3" /> Rest settings
          </button>
        </div>
        {smart && open && <MeterGraph rest={rest} now={now} />}
        <div className="text-xs text-muted-foreground" data-testid="slay-mode-rest-next">
          {state.due
            ? state.due.held
              ? 'A break is due — held until your meeting ends'
              : `A break is due: ${REASONS[state.due.reason].toLowerCase()}`
            : left === null
              ? 'No break due today'
              : smart
                ? `Full ${inLabel(left)} if you keep slaying`
                : `Next break ${inLabel(left)}`}
        </div>
      </PopoverContent>
    </Popover>
  )
}

/** The meter over the last hours, from the log (the hub's), to now. */
function MeterGraph({ rest, now }: { rest: RestControls; now: number }): React.JSX.Element {
  const trpc = useTRPC()
  // From the hour, so the query stays the same while the popover is open.
  const since = Math.floor((now - GRAPH_MS) / (60 * MIN)) * 60 * MIN
  // A hub older than `rest.log` has none to read.
  const hubHasRest = useHubHasFeature('rest') === true
  const log = useQuery({
    ...trpc.rest.log.list.queryOptions({ since: since - GRAPH_MS }),
    enabled: hubHasRest
  })
  const W = 240
  const H = 56
  if (!log.data) return <div style={{ height: H }} />
  const series = meterSeries(
    { intervals: intervalsOf(log.data, now), events: [], levers: rest.settings.smart, now },
    since,
    now,
    5 * MIN
  )
  const x = (t: number): number => ((t - since) / (now - since)) * W
  const y = (level: number): number => H - 2 - level * (H - 4)
  const line = series.map((s) => `${x(s.t).toFixed(1)},${y(s.level).toFixed(1)}`).join(' ')
  return (
    <svg
      viewBox={`0 0 ${W} ${H}`}
      className="h-14 w-full text-primary"
      role="img"
      aria-label="Your rest meter over the last hours"
    >
      <line x1={0} x2={W} y1={y(1)} y2={y(1)} className="stroke-border" strokeDasharray="3 3" />
      <polygon points={`0,${H} ${line} ${W},${H}`} className="fill-primary/15" />
      <polyline points={line} fill="none" stroke="currentColor" strokeWidth={1.5} />
    </svg>
  )
}

/** The break to offer, and ⟳ swap: the hub's pick, then the others that fit, in turn. */
export interface BreakOffer {
  pick: PickedBreak | null
  swap: (() => void) | null
}

/** A new due break starts again from the hub's pick. */
export function useBreakOffer(due: DueBreak | null): BreakOffer {
  const options = due?.options ?? []
  const key = options.map((o) => o.break.id).join(' ')
  const [sel, setSel] = useState({ key: '', k: 0 })
  const k = sel.key === key ? sel.k : 0
  return {
    pick: options.length ? options[k % options.length] : null,
    swap: options.length > 1 ? () => setSel({ key, k: k + 1 }) : null
  }
}

const breakTitle = (pick: PickedBreak | null): string =>
  pick ? `${pick.break.icon} ${pick.break.name}` : '☕ Break'

/**
 * A break due, as a nudge: a pill in the corner. Start takes it, Later puts it off, ⟳
 * offers another that fits. Keep slaying; it waits.
 */
export function BreakPill({
  rest,
  due,
  offer,
  afterTask
}: {
  rest: RestControls
  due: DueBreak
  offer: BreakOffer
  /** Show as "after this task": the break screen comes when you move on. */
  afterTask: boolean
}): React.JSX.Element {
  const { pick, swap } = offer
  const minutes = pick?.minutes ?? due.budget.targetMinutes
  return (
    <div
      role="status"
      data-testid="slay-mode-break-pill"
      data-break={pick?.break.id ?? ''}
      className="absolute right-4 bottom-4 z-20 flex items-center gap-2 rounded-lg border border-success/40 bg-popover py-1.5 pr-1.5 pl-3 text-xs shadow-lg animate-in fade-in-0 slide-in-from-bottom-2"
    >
      <SlayModeTip tip={REASONS[due.reason]} side="top">
        <span className="whitespace-nowrap text-foreground">
          {breakTitle(pick)} · {minutesLabel(minutes)}
          {afterTask && <span className="text-muted-foreground"> · after this task</span>}
        </span>
      </SlayModeTip>
      {swap && (
        <SlayModeTip tip="Another break that fits" side="top">
          <button
            type="button"
            onClick={swap}
            aria-label="Another break"
            data-testid="slay-mode-break-swap"
            className="grid size-6 place-items-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground"
          >
            <RefreshCw className="size-3" />
          </button>
        </SlayModeTip>
      )}
      <SlayModeTip tip="Ask again in 10 minutes" side="top">
        <button
          type="button"
          onClick={() => rest.later(due, pick)}
          data-testid="slay-mode-break-later"
          className="inline-flex h-6 items-center rounded-md px-2 text-muted-foreground hover:bg-accent hover:text-foreground"
        >
          Later
        </button>
      </SlayModeTip>
      <button
        type="button"
        onClick={() => rest.startBreak(pick, due)}
        data-testid="slay-mode-break-start"
        className="inline-flex h-6 items-center rounded-md bg-success px-2 font-medium text-success-foreground hover:bg-success/90"
      >
        {afterTask ? 'Now' : 'Start'}
      </button>
    </div>
  )
}

/** A short two-note chime (the break's sound at its end). */
function chime(): void {
  try {
    const ctx = new AudioContext()
    const t = ctx.currentTime
    for (const [i, freq] of [660, 880].entries()) {
      const osc = ctx.createOscillator()
      const gain = ctx.createGain()
      osc.frequency.value = freq
      gain.gain.setValueAtTime(0.0001, t + i * 0.18)
      gain.gain.exponentialRampToValueAtTime(0.15, t + i * 0.18 + 0.02)
      gain.gain.exponentialRampToValueAtTime(0.0001, t + i * 0.18 + 0.6)
      osc.connect(gain).connect(ctx.destination)
      osc.start(t + i * 0.18)
      osc.stop(t + i * 0.18 + 0.65)
    }
    window.setTimeout(() => void ctx.close(), 1200)
  } catch {
    // No audio here: the screen still says the break is over.
  }
}

/** The step going on `seconds` into the break; -1: all done. */
function stepAt(steps: readonly BreakStep[], seconds: number): number {
  let left = seconds
  for (let i = 0; i < steps.length; i++) {
    left -= steps[i].seconds
    if (left < 0) return i
  }
  return -1
}

const clockText = (ms: number): string => {
  const s = Math.max(0, Math.ceil(ms / 1000))
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
}

/**
 * The break screen, over Slay Mode: the break, its timer, its steps (the one going on
 * lit), its sound at the end. Nothing closes by itself: "Back to slaying" (⏎ or Esc)
 * ends it whenever you like.
 */
export function BreakScreen({
  taking,
  onBack
}: {
  taking: RestBreakOn
  onBack: () => void
}): React.JSX.Element {
  const now = useNow(250)
  const total = taking.minutes * MIN
  const elapsed = now - taking.startedAt
  const over = elapsed >= total
  const def = taking.pick?.break ?? null
  useEffect(() => {
    if (!over || def?.sound === 'none') return
    chime()
  }, [over, def?.sound])
  const steps = def?.steps ?? []
  const current = stepAt(steps, elapsed / 1000)
  return (
    <div
      role="dialog"
      aria-label="Break"
      data-testid="slay-mode-break-screen"
      className="absolute inset-0 z-30 flex flex-col items-center justify-center gap-6 bg-sidebar/95 px-6 text-center backdrop-blur-sm animate-in fade-in-0"
    >
      <div className="text-5xl" aria-hidden>
        {def?.icon ?? '☕'}
      </div>
      <div className="flex flex-col gap-1">
        <div className="text-lg font-semibold text-foreground">{def?.name ?? 'Break'}</div>
        <div
          className={cn(
            'text-4xl font-light tabular-nums',
            over ? 'text-success' : 'text-foreground'
          )}
          data-testid="slay-mode-break-time"
        >
          {over ? 'Done' : clockText(total - elapsed)}
        </div>
      </div>
      {steps.length > 0 && (
        <ol className="flex max-w-sm flex-col gap-1.5 text-left text-sm">
          {steps.map((s, i) => (
            <li
              key={`${i}-${s.label}`}
              data-current={i === current ? '' : undefined}
              className={cn(
                'flex items-center gap-3 rounded-md px-3 py-1.5',
                i === current
                  ? 'bg-success/15 text-foreground'
                  : i < current || current === -1
                    ? 'text-muted-foreground line-through'
                    : 'text-muted-foreground'
              )}
            >
              <span className="w-10 shrink-0 text-xs tabular-nums">
                {minutesLabel(s.seconds / 60)}
              </span>
              {s.label}
            </li>
          ))}
        </ol>
      )}
      <button
        type="button"
        autoFocus
        onClick={onBack}
        data-testid="slay-mode-break-back"
        className="inline-flex h-9 items-center gap-2 rounded-md bg-primary px-4 text-sm font-medium text-primary-foreground hover:bg-primary/90"
      >
        <Swords className="size-4" />
        Back to slaying
        <kbd className="ml-1 rounded border border-primary-foreground/30 px-1 text-[10px] leading-4">
          ⏎
        </kbd>
      </button>
    </div>
  )
}
