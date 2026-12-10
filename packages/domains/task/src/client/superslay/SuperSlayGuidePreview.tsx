import { useEffect, useState, type ReactNode, type Ref } from 'react'
import {
  AlarmClock,
  ArrowUp,
  Asterisk,
  CheckCheck,
  ChevronDown,
  ChevronRight,
  CircleCheck,
  CircleDashed,
  CircleHelp,
  Cpu,
  Crown,
  Ellipsis,
  EllipsisVertical,
  FileCode,
  GitBranch,
  Globe,
  Hourglass,
  LoaderCircle,
  Paperclip,
  Pause,
  Power,
  Repeat,
  SignalHigh,
  Sword,
  Terminal,
  TriangleAlert,
  Wrench
} from 'lucide-react'
import type { SuperSlayCorner as Corner, WaitingTask } from '@slayzone/tabs-state'
import type { Task } from '@slayzone/task-contracts'
import { cn, useShortcutDisplay, useVisibleInterval } from '@slayzone/ui'
import { queueAges, type GuideReply } from './superSlayGuidePages'
import { SuperSlayCorner } from './SuperSlayCorner'
import { Dot, PANEL_TOGGLES, panelToggleClass, Stat } from './SuperSlayHeaderParts'
import { SuperSlayQueuePanel } from './SuperSlayQueuePanel'
import type { SuperSlayBoard } from './useSuperSlayData'

/*
 * The guide's preview: SuperSlay's screen, shrunk, with made-up tasks. The Queue panel
 * and the corner are SuperSlay's own; the task page is drawn after the real one. Each
 * loop step plays only what happens in it, and dims what it isn't about.
 */

/** The screen's own width; it is zoomed to fit the guide. */
const SCREEN_W = 1240

const PROJECTS = [
  { id: 'polder', name: 'Polder', color: 'rgb(59 130 246)' },
  { id: 'slayzone', name: 'SlayZone', color: 'rgb(115 157 118)' },
  { id: 'website', name: 'Website', color: 'rgb(236 72 153)' }
] as unknown as SuperSlayBoard['projects']

const task = (id: string, title: string, project: string): Task =>
  ({ id, title, project_id: project }) as unknown as Task

/** The queue, in the order the tasks came in; the first five wait from the start. */
const QUEUE: readonly Task[] = [
  task('t1', '🗃️ Migrate tenants table', 'polder'),
  task('t2', '🧪 Fix flaky tree DnD spec', 'slayzone'),
  task('t3', '💸 Rewrite pricing page copy', 'website'),
  task('t4', '⏰ Polish snooze dialog', 'slayzone'),
  task('t5', '🧾 Pick invoice PDF font', 'polder'),
  task('t8', '🧭 Bump the API version', 'slayzone'),
  task('t9', '↩️ Fix the login redirect', 'website'),
  task('t10', '📤 Add CSV export', 'polder'),
  task('t11', '✍️ Update the onboarding copy', 'website')
]
const RUNNING: readonly Task[] = [
  task('t6', '🔐 Map hub SSO roles', 'slayzone'),
  task('t7', '📝 Write 0.42 changelog', 'website')
]
/** Minutes between one task coming in and the next. */
const GAPS = [2, 3, 2, 1, 2, 1, 2, 1]
const STEADY_AGES = ['10m', '8m', '5m', '3m', '2m']

interface DemoPage {
  title: string
  project: string
  ask: string
  answer: ReactNode
  activities: number
  files: readonly (readonly [status: 'A' | 'M', path: string, added: number, removed: number])[]
  hunk: string
  lines: readonly (readonly ['a' | 'd' | 'c', string])[]
}

const code = (s: string): React.JSX.Element => (
  <code className="rounded bg-muted px-1 py-0.5 font-mono text-2xs">{s}</code>
)

const PAGES: Record<'t1' | 't2', DemoPage> = {
  t1: {
    title: '🗃️ Migrate tenants table',
    project: 'polder',
    ask: 'Add per-tenant billing plans to the tenants table.',
    answer: (
      <>
        I read the schema and the three services that touch {code('tenants')}. Two legacy columns
        are still there: {code('plan_code')} and {code('seats_legacy')}. Billing still reads{' '}
        {code('plan_code')} in one place.
      </>
    ),
    activities: 6,
    files: [
      ['A', 'db/migrations/0042_tenant_plans.sql', 9, 0],
      ['M', 'src/billing/plans.ts', 9, 3],
      ['M', 'src/tenants/model.ts', 4, 1]
    ],
    hunk: '@@ -0,0 +1,9 @@',
    lines: [
      ['a', 'CREATE TABLE tenant_plans ('],
      ['a', '  tenant_id  uuid NOT NULL REFERENCES tenants(id),'],
      ['a', '  plan_code  text NOT NULL,'],
      ['a', '  seats      int  NOT NULL DEFAULT 1,'],
      ['a', '  starts_at  timestamptz NOT NULL DEFAULT now()'],
      ['a', ');'],
      ['a', ''],
      ['a', 'CREATE INDEX tenant_plans_tenant_id'],
      ['a', '  ON tenant_plans (tenant_id);']
    ]
  },
  t2: {
    title: '🧪 Fix flaky tree DnD spec',
    project: 'slayzone',
    ask: 'Spec 97 is flaky on CI. Find out why.',
    answer: (
      <>
        Ran spec 97 thirty times: 5 failures, all at drag end. The drop lands before the row
        measures, so the indicator points at the old index.
      </>
    ),
    activities: 11,
    files: [
      ['M', 'src/tree/TreeView.tsx', 6, 2],
      ['M', 'e2e/core/97-tree-dnd.spec.ts', 3, 1]
    ],
    hunk: '@@ -212,7 +212,9 @@ function onDragEnd',
    lines: [
      ['c', 'function onDragEnd(e: DragEndEvent) {'],
      ['c', '  if (!e.over) return'],
      ['d', '  const to = startIndex.current'],
      ['a', '  const row = measureRow(e.over)'],
      ['a', '  const to = row ? row.index : startIndex.current'],
      ['c', '  moveTask(e.active.id, to)'],
      ['c', '  setDropIndicator(null)'],
      ['c', '}']
    ]
  }
}

const projectOf = (id: string): SuperSlayBoard['projects'][number] =>
  PROJECTS.find((p) => p.id === id) ?? PROJECTS[0]

/** The answer page's task, live: what you write, and what you did. */
export interface GuidePreviewAnswer {
  writing: boolean
  draft: string
  reply: GuideReply | null
  onDraft: (text: string) => void
  onWrite: () => void
  onDeal: (kind: 'acknowledge' | 'snooze') => void
  inputRef: Ref<HTMLTextAreaElement>
}

export type GuidePreviewStep = 'queue' | 'see' | 'answer' | 'slain'

/** Zoom the screen to its frame's width; its height fills the frame. */
function useFit(): {
  frame: (el: HTMLDivElement | null) => (() => void) | undefined
  zoom: number
  height: number
} {
  const [fit, setFit] = useState({ zoom: 0, height: 0 })
  const frame = (el: HTMLDivElement | null): (() => void) | undefined => {
    if (!el) return undefined
    const measure = (): void => {
      if (!el.clientWidth) return
      const zoom = el.clientWidth / SCREEN_W
      const height = el.clientHeight / zoom
      setFit((f) => (f.zoom === zoom && f.height === height ? f : { zoom, height }))
    }
    const ro = new ResizeObserver(measure)
    ro.observe(el)
    measure()
    return () => ro.disconnect()
  }
  return { frame, ...fit }
}

/**
 * The queue piling up: one more task every 750 ms, then a pause, then it starts over.
 * (The preview mounts afresh on each page, so it starts at one.)
 */
function usePile(on: boolean): number {
  const [pile, setPile] = useState({ n: 1, hold: 0 })
  useVisibleInterval(
    () =>
      setPile(({ n, hold }) =>
        n < QUEUE.length ? { n: n + 1, hold } : hold < 3 ? { n, hold: hold + 1 } : { n: 1, hold: 0 }
      ),
    750,
    { enabled: on }
  )
  return pile.n
}

type SlainBeat = 'answered' | 'cut' | 'next'
const BEATS: readonly (readonly [SlainBeat, number])[] = [
  ['answered', 1500],
  ['cut', 900],
  ['next', 2800]
]

/** Slain: answered, its row is cut, the next task opens; then again. */
function useSlain(on: boolean): SlainBeat {
  const [k, setK] = useState(0)
  useEffect(() => {
    if (!on) return
    let i = 0
    let t: ReturnType<typeof setTimeout>
    const step = (): void => {
      t = setTimeout(() => {
        i = (i + 1) % BEATS.length
        setK(i)
        step()
      }, BEATS[i][1])
    }
    step()
    return () => clearTimeout(t)
  }, [on])
  return BEATS[k][0]
}

const minutesOf = (age: string): number => (age === 'now' ? 0 : Number.parseInt(age, 10))

export function SuperSlayGuidePreview({
  step,
  corner,
  answer
}: {
  step: GuidePreviewStep
  corner: Corner
  /** The answer page's live task. */
  answer?: GuidePreviewAnswer
}): React.JSX.Element {
  const { frame, zoom, height } = useFit()
  const pile = usePile(step === 'queue')
  const beat = useSlain(step === 'slain')
  // Ages count from when the preview opened, as the Queue panel counts them.
  const [openedAt] = useState(() => Date.now())
  const queue = (n: number, ages: readonly string[], skip?: string): WaitingTask<Task>[] =>
    QUEUE.slice(0, n)
      .map((t, i) => ({
        task: t,
        reason: 'asks' as const,
        since: openedAt - minutesOf(ages[i]) * 60_000 - 15_000
      }))
      .filter((w) => w.task.id !== skip)

  const screen = (props: Omit<ScreenProps, 'corner'>): React.JSX.Element => (
    <Screen corner={corner} {...props} />
  )
  const reply = answer?.reply
  return (
    <div
      ref={frame}
      data-testid="superslay-guide-preview"
      data-step={step}
      className="relative min-h-0 flex-1 overflow-hidden rounded-[10px] bg-sidebar shadow-[0_0_0_1px_var(--border),0_16px_36px_-22px_rgb(0_0_0/.55)]"
    >
      {zoom > 0 && (
        <div className="absolute top-0 left-0" style={{ width: SCREEN_W, height, zoom }}>
          {step === 'queue' &&
            screen({
              page: 't1',
              queue: queue(pile, queueAges(pile, GAPS)),
              dim: 'task'
            })}
          {step === 'see' && screen({ page: 't1', queue: queue(5, STEADY_AGES), dim: 'around' })}
          {step === 'answer' &&
            answer &&
            screen({
              page: 't1',
              queue: queue(5, STEADY_AGES),
              dim: 'around',
              reply: reply?.kind === 'text' ? reply.text : undefined,
              dealt: reply && reply.kind !== 'text' ? reply.kind : undefined,
              live: answer
            })}
          {step === 'slain' && (
            <>
              <div
                className={cn(
                  'absolute inset-0 transition-opacity duration-450',
                  beat === 'next' && 'opacity-0'
                )}
              >
                {screen({
                  page: 't1',
                  queue: queue(5, STEADY_AGES),
                  dim: 'header',
                  reply: 'Move billing off plan_code, then drop both',
                  cut: beat !== 'answered',
                  slain: beat === 'answered' ? 7 : 8
                })}
              </div>
              <div
                className={cn(
                  'absolute inset-0 transition-opacity duration-450',
                  beat !== 'next' && 'opacity-0'
                )}
              >
                {screen({
                  page: 't2',
                  queue: queue(5, STEADY_AGES, 't1'),
                  dim: 'header',
                  slain: 8
                })}
              </div>
            </>
          )}
        </div>
      )}
      {answer && reply && reply.kind !== 'text' && (
        <div className="absolute bottom-10 left-1/2 -translate-x-1/2 animate-in rounded-lg bg-popover px-3 py-1.5 text-xs text-popover-foreground shadow-lg ring-1 ring-border fade-in slide-in-from-bottom-1">
          {reply.kind === 'acknowledge'
            ? 'Acknowledged — off your list'
            : 'Snoozed — back in 30 min'}
        </div>
      )}
    </div>
  )
}

interface ScreenProps {
  corner: Corner
  page: 't1' | 't2'
  queue: WaitingTask<Task>[]
  /** What the step isn't about: the task, everything around it, or the header. */
  dim: 'task' | 'around' | 'header'
  /** Your reply, sent: the agent works on. */
  reply?: string
  /** Acknowledged or snoozed. */
  dealt?: 'acknowledge' | 'snooze'
  /** The task's row cut from the queue (slain). */
  cut?: boolean
  slain?: number
  /** The answer page: the task's own controls work. */
  live?: GuidePreviewAnswer
}

const DIM = 'opacity-30 saturate-[.4]'
const FADE = 'transition-[opacity,filter] duration-450'

function Screen({
  corner,
  page,
  queue,
  dim,
  reply,
  dealt,
  cut,
  slain = 7,
  live
}: ScreenProps): React.JSX.Element {
  const p = PAGES[page]
  const project = projectOf(p.project)
  const writing = !!live?.writing
  const unfocusKeys = useShortcutDisplay('unfocus')
  return (
    <div
      data-superslay=""
      data-mode={writing ? 'task' : 'control'}
      style={{ '--superslay-glow': project.color } as React.CSSProperties}
      className="absolute inset-0 flex flex-col bg-sidebar text-foreground"
    >
      <header
        inert
        className={cn(
          'grid shrink-0 grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-4 px-4 pt-4 pb-3',
          FADE,
          dim === 'around' && DIM,
          dim === 'header' && 'opacity-45'
        )}
      >
        <div className="flex min-w-0 items-center gap-4">
          <SuperSlayCorner
            corner={corner}
            session={null}
            sessionMinutes={0}
            waiting={queue.length}
            slain={slain}
          />
          <span className="grid size-7 place-items-center rounded-md text-muted-foreground">
            <CircleHelp className="size-4" />
          </span>
        </div>
        <div className="flex items-center text-xs text-muted-foreground">
          <Stat icon={<Hourglass className="size-3.5" />} value="38:12" />
          <ChevronDown className="mr-0.5 ml-1 size-3" />
          <Dot />
          <Stat
            icon={<span className="block size-2 rounded-full bg-warning" />}
            value={queue.length}
            label="waiting"
          />
          <Dot />
          <Stat
            icon={<span className="block size-2 rounded-full bg-info" />}
            value={RUNNING.length}
            label="running"
          />
          <Dot />
          <Stat icon={<Sword className="size-3.5" />} value={slain} label="slain" />
          <Dot />
          <Stat icon={<CircleCheck className="size-3.5 text-success" />} value={3} label="done" />
        </div>
        <div className="flex min-w-0 items-center justify-end gap-1">
          {PANEL_TOGGLES.map(({ panel, icon }) => (
            <span key={panel} className={panelToggleClass(panel === 'queue' || panel === 'task')}>
              {icon}
            </span>
          ))}
          <Dot />
          <span
            data-superslay-keep=""
            className="inline-flex h-7 items-center gap-1.5 rounded-md border border-border bg-surface-1 pr-1.5 pl-2 text-xs"
          >
            {writing ? 'Back' : 'Exit'}
            <kbd className="inline-flex h-4 items-center rounded border border-border px-1 font-sans text-[10px] leading-none text-muted-foreground">
              {writing ? (unfocusKeys ?? '') : 'Esc'}
            </kbd>
          </span>
          <Dot />
          <span className="grid size-7 place-items-center rounded-md bg-surface-1 text-muted-foreground">
            <Ellipsis className="size-4" />
          </span>
        </div>
      </header>
      <div data-superslay-body="" className="relative flex min-h-0 flex-1 gap-2 px-4 pb-4">
        <div
          inert
          data-superslay-frame="queue"
          className={cn(
            'flex w-[300px] shrink-0 flex-col',
            FADE,
            dim === 'around' && DIM,
            dim === 'task' && '[&_[data-testid=superslay-queue-running]]:opacity-30',
            '[&_[data-testid^=superslay-queue-row-]]:animate-in [&_[data-testid^=superslay-queue-row-]]:fade-in [&_[data-testid^=superslay-queue-row-]]:slide-in-from-bottom-2 [&_[data-testid^=superslay-queue-row-]]:duration-400',
            '[&_[data-testid=superslay-queue-row-t1]]:transition-[opacity,translate] [&_[data-testid=superslay-queue-row-t1]]:duration-500',
            cut &&
              '[&_[data-testid=superslay-queue-row-t1]]:translate-x-10 [&_[data-testid=superslay-queue-row-t1]]:opacity-0'
          )}
        >
          <SuperSlayQueuePanel
            queue={queue}
            working={RUNNING}
            leftOut={[]}
            onLeaveOut={() => undefined}
            projects={PROJECTS}
            currentId={page}
            order="oldest"
            onOrder={() => undefined}
            onPick={() => undefined}
          />
        </div>
        <section
          data-superslay-frame="task"
          className={cn(
            'relative flex min-w-0 flex-1 flex-col overflow-hidden rounded-lg border-3 border-border bg-surface-0',
            FADE,
            dim === 'task' && DIM
          )}
        >
          <TaskHeader page={p} dealt={dealt} live={live} />
          <div inert={!live} className="flex min-h-0 flex-1 gap-2 p-4">
            <ChatPanel page={p} reply={reply} live={live} />
            <GitPanel page={p} />
          </div>
        </section>
      </div>
    </div>
  )
}

const HEADER_TOGGLES = [
  { icon: <Terminal className="size-4 text-agent" />, on: true },
  { icon: <Globe className="size-4" />, on: false },
  { icon: <FileCode className="size-4" />, on: false },
  { icon: <Paperclip className="size-4" />, on: false },
  { icon: <GitBranch className="size-4" />, on: true },
  { icon: <Cpu className="size-4" />, on: false }
]

function TaskHeader({
  page,
  dealt,
  live
}: {
  page: DemoPage
  dealt?: 'acknowledge' | 'snooze'
  live?: GuidePreviewAnswer
}): React.JSX.Element {
  const project = projectOf(page.project)
  const keyHint = (k: string): React.JSX.Element => (
    <kbd className="ml-1 inline-flex h-4 items-center rounded border border-current/25 px-1 font-sans text-[10px] leading-none opacity-70">
      {k}
    </kbd>
  )
  const deal =
    'flex h-7 shrink-0 items-center gap-1 rounded-md pr-1.5 pl-2 text-xs transition-colors'
  return (
    <header className="relative mx-4 mt-4 shrink-0">
      <div className="flex items-center justify-between gap-3">
        <div inert className="flex h-7 min-w-0 items-center gap-1.5">
          <CircleDashed className="mr-1.5 size-4 shrink-0 text-muted-foreground" />
          <span className="truncate text-[17px] leading-6 font-semibold">{page.title}</span>
          <span className="ml-1.5 inline-flex items-center gap-1.5 rounded-full border border-border px-2 py-0.5 text-[11px] leading-4 text-muted-foreground">
            <span
              className="size-2 shrink-0 rounded-[2px]"
              style={{ backgroundColor: project.color }}
            />
            {project.name}
          </span>
        </div>
        <div className="flex min-w-0 items-center gap-2">
          <div inert={!live} className="flex shrink-0 items-center gap-1">
            <button
              type="button"
              tabIndex={-1}
              data-testid="superslay-guide-acknowledge"
              onClick={() => live?.onDeal('acknowledge')}
              className={cn(
                deal,
                'bg-warning/10 text-warning hover:bg-warning/15',
                dealt === 'acknowledge' && 'ring-1 ring-current'
              )}
            >
              <CheckCheck className="size-3.5" />
              Acknowledge
              {keyHint('A')}
            </button>
            <button
              type="button"
              tabIndex={-1}
              data-testid="superslay-guide-snooze"
              onClick={() => live?.onDeal('snooze')}
              className={cn(
                deal,
                'bg-muted-foreground/10 text-muted-foreground hover:bg-muted-foreground/15 hover:text-foreground',
                dealt === 'snooze' && 'text-foreground ring-1 ring-current'
              )}
            >
              <AlarmClock className="size-3.5" />
              Snooze
              {keyHint('H')}
            </button>
          </div>
          <div inert className="flex items-center gap-1">
            <span className="mx-1.5 size-1 shrink-0 rounded-full bg-muted-foreground/60" />
            {HEADER_TOGGLES.map((t, i) => (
              <span key={i} className={panelToggleClass(t.on)}>
                {t.icon}
              </span>
            ))}
            <span className="mx-1.5 size-1 shrink-0 rounded-full bg-muted-foreground/60" />
            <span className="grid size-7 place-items-center rounded-md bg-surface-1 text-muted-foreground">
              <EllipsisVertical className="size-4" />
            </span>
          </div>
        </div>
      </div>
    </header>
  )
}

function ChatPanel({
  page,
  reply,
  live
}: {
  page: DemoPage
  reply?: string
  live?: GuidePreviewAnswer
}): React.JSX.Element {
  const userCard = (text: string): React.JSX.Element => (
    <div className="mb-5 flex flex-col items-end pt-2">
      <div className="max-w-[85%] rounded-lg bg-primary/10 px-3 py-2 text-sm whitespace-pre-wrap text-foreground">
        {text}
      </div>
    </div>
  )
  const writing = !!live?.writing
  return (
    <div className="flex min-w-0 flex-1 flex-col overflow-hidden rounded-lg border border-border bg-surface-1">
      <div
        inert
        className="flex h-10 shrink-0 items-center border-b border-border bg-surface-1 px-2"
      >
        <span className="flex h-7 items-center gap-1.5 rounded-md border border-border bg-tab-active px-2.5 text-sm">
          <Asterisk className="size-3.5 text-warning" />
          Claude Chat
          <ChevronDown className="size-3 text-muted-foreground" />
        </span>
        <span className="ml-auto flex items-center gap-2 text-muted-foreground">
          {[Repeat, Pause, Power, Ellipsis].map((Icon, i) => (
            <span key={i} className="grid size-7 place-items-center">
              <Icon className="size-3.5" />
            </span>
          ))}
        </span>
      </div>
      <div className="flex min-h-0 flex-1 flex-col bg-background px-10">
        <div inert className="flex min-h-0 flex-1 flex-col justify-end overflow-hidden pt-4">
          {userCard(page.ask)}
          <div className="mb-6 text-sm leading-relaxed">
            <p>{page.answer}</p>
            <span className="mt-3 flex w-fit items-center gap-2 rounded-lg border border-border bg-card/40 px-3 py-1.5 text-xs text-muted-foreground shadow-sm">
              <Wrench className="size-3" />
              <span className="font-medium text-foreground">Activities</span>
              {page.activities} items
              <ChevronRight className="size-3" />
            </span>
          </div>
          {reply && (
            <div className="animate-in fade-in slide-in-from-bottom-2">
              {userCard(reply)}
              <div className="mb-4 flex items-center gap-2 text-sm text-muted-foreground">
                <LoaderCircle className="size-3.5 animate-spin" />
                Working…
              </div>
            </div>
          )}
        </div>
        <div className="shrink-0 bg-background pt-4 pb-1">
          <div
            data-testid="superslay-guide-composer"
            onClick={() => live && !writing && live.onWrite()}
            className={cn(
              'relative rounded-2xl bg-muted/40 ring-1 ring-border/60 transition-shadow',
              live && 'cursor-text',
              writing && 'ring-2 ring-ring'
            )}
          >
            <div className="flex items-center gap-2 px-3 py-1.5">
              <Paperclip className="size-4 shrink-0 text-muted-foreground" />
              <textarea
                ref={live?.inputRef}
                rows={1}
                tabIndex={-1}
                readOnly={!writing}
                value={live?.draft ?? ''}
                onChange={(e) => live?.onDraft(e.target.value)}
                aria-label="Write to the agent"
                placeholder={live && !writing ? 'Press ⏎ to write' : 'Ask Claude anything…'}
                className="field-sizing-content min-w-0 flex-1 resize-none bg-transparent py-0.5 text-sm leading-normal outline-none placeholder:text-muted-foreground/60"
              />
              <span
                className={cn(
                  'grid size-8 shrink-0 place-items-center rounded-full',
                  live?.draft
                    ? 'bg-primary text-primary-foreground'
                    : 'bg-muted text-muted-foreground'
                )}
              >
                <ArrowUp className="size-4" />
              </span>
            </div>
          </div>
          <div
            inert
            className="mt-1.5 flex items-center gap-x-3 px-1 text-3xs whitespace-nowrap text-muted-foreground/60"
          >
            <span className="inline-flex items-center gap-1 text-warning">
              <TriangleAlert className="size-3" />
              Bypass
            </span>
            <span className="inline-flex items-center gap-1 text-agent">
              <Crown className="size-3" />
              Opus
            </span>
            <span className="inline-flex items-center gap-1 text-info">
              <SignalHigh className="size-3" />
              High
            </span>
            <span className="flex-1" />
            <span className="tabular-nums">13%</span>
          </div>
        </div>
      </div>
    </div>
  )
}

const STATUS_TONE = { A: 'text-success', M: 'text-warning' } as const

/** The task's Git panel on its Changes tab: the files, and the first one's diff. */
function GitPanel({ page }: { page: DemoPage }): React.JSX.Element {
  const tab = 'flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs font-medium'
  return (
    <div
      inert
      className="flex w-[400px] shrink-0 flex-col overflow-hidden rounded-lg border border-border bg-surface-1"
    >
      <div className="flex h-10 shrink-0 items-center gap-1 border-b border-border px-2">
        <span className={cn(tab, 'border-transparent bg-muted/40 text-muted-foreground')}>
          General
        </span>
        <span className={cn(tab, 'border-border bg-muted text-foreground shadow-sm')}>
          Changes{' '}
          <span className="text-[10px] leading-none text-foreground/70">{page.files.length}</span>
        </span>
        <span className={cn(tab, 'border-transparent bg-muted/40 text-muted-foreground')}>
          Pull request
        </span>
      </div>
      <div className="shrink-0 border-b border-border p-1.5">
        {page.files.map(([status, path, added, removed], i) => (
          <div
            key={path}
            className={cn(
              'flex h-[26px] items-center gap-2 rounded px-2 text-xs',
              i === 0 && 'bg-accent'
            )}
          >
            <span className={cn('w-3 shrink-0 text-center font-bold', STATUS_TONE[status])}>
              {status}
            </span>
            <span className="min-w-0 flex-1 truncate">{path}</span>
            <span className="shrink-0 space-x-1 text-[10px] tabular-nums">
              <span className="text-success">+{added}</span>
              {removed > 0 && <span className="text-destructive">-{removed}</span>}
            </span>
          </div>
        ))}
      </div>
      <div className="min-h-0 flex-1 overflow-hidden font-mono text-[11.5px] leading-[1.65]">
        <div className="px-3 pt-2 pb-1 font-sans text-xs font-medium">{page.files[0][1]}</div>
        <div className="bg-info/8 px-3 py-0.5 text-muted-foreground">{page.hunk}</div>
        {page.lines.map(([kind, text], i) => (
          <div
            key={i}
            className={cn(
              'flex gap-2 px-3 whitespace-pre',
              kind === 'a' && 'bg-success/13',
              kind === 'd' && 'bg-destructive/13',
              kind === 'c' && 'text-muted-foreground'
            )}
          >
            <span
              className={cn(
                'w-2 shrink-0',
                kind === 'a'
                  ? 'text-success'
                  : kind === 'd'
                    ? 'text-destructive'
                    : 'text-muted-foreground'
              )}
            >
              {kind === 'a' ? '+' : kind === 'd' ? '-' : ''}
            </span>
            <span className="truncate">{text || ' '}</span>
          </div>
        ))}
      </div>
    </div>
  )
}
