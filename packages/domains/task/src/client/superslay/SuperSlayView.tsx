import { useEffect, useState, type ReactNode } from 'react'
import {
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  CircleCheck,
  Ellipsis,
  ExternalLink,
  FastForward,
  Hourglass,
  LogOut,
  Settings,
  Sword,
  Swords
} from 'lucide-react'
import { getFirstCompletedStatus } from '@slayzone/projects-contracts'
import {
  nextInQueue,
  prevInQueue,
  sessionLeftMs,
  shownFate,
  startTally,
  SUPERSLAY_ADVANCES,
  SUPERSLAY_COUNTDOWN_MS,
  SUPERSLAY_ORDERS,
  superSlayProjectIds,
  tallySession,
  useTabStore,
  waitedOrder,
  withWaitedOrder,
  type SuperSlayAdvance,
  type SuperSlayOrder,
  type SuperSlaySettings
} from '@slayzone/tabs-state'
import type { Task } from '@slayzone/task-contracts'
import {
  cn,
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuTrigger,
  isModalDialogOpen,
  isTextEntryElement,
  matchesShortcut,
  toast,
  useNow,
  useShortcutDisplay,
  useShortcutStore,
  useStableCallback
} from '@slayzone/ui'
import { confirmTaskCompletion } from '../completeOpenSubtasks'
import {
  requestTaskPage,
  TASK_TAB_PLACE,
  TaskPageElsewhere,
  useTaskPagePlace
} from '../taskPagePlace'
import { useClaimTaskKeys } from '../taskKeysOwner'
import { getClientForTask } from '../trpc'
import { ViewTaskPage } from '../views/viewInjected'
import { SuperSlayTimeline } from './SuperSlayTimeline'
import {
  closeSuperSlay,
  getSuperSlayState,
  setSuperSlayState,
  useSuperSlay,
  type SuperSlaySession
} from './superSlayStore'
import type { SuperSlayBoard, SuperSlayData } from './useSuperSlayData'
import type { SuperSlaySettingsPatch } from './useSuperSlaySettings'

/** Where SuperSlay shows a task's page (taskPagePlace.ts): one place per window. */
const PLACE = { id: 'superslay', label: 'SuperSlay' }

/**
 * A Radix dialog, menu, select or popover is open, or Settings covers SuperSlay: Esc and
 * SuperSlay's keys belong to them.
 */
function somethingAbove(): boolean {
  return !!document.querySelector(
    '[data-testid="settings-view"], [role="dialog"][data-state="open"], ' +
      '[role="alertdialog"][data-state="open"], ' +
      '[data-radix-popper-content-wrapper]:has([role="menu"], [role="listbox"], [role="dialog"])'
  )
}

/** Esc there is theirs: a terminal (it interrupts the agent), an editor, a text field. */
function keyBelongsToFocus(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false
  return (
    isTextEntryElement(target) ||
    !!target.closest('.xterm, [contenteditable="true"], .cm-editor, [data-panel-id="editor"]')
  )
}

/** 1:05:09, 24:53 — never below zero. */
function clockText(ms: number): string {
  const total = Math.max(0, Math.ceil(ms / 1000))
  const h = Math.floor(total / 3600)
  const m = Math.floor((total % 3600) / 60)
  const s = total % 60
  const ss = String(s).padStart(2, '0')
  return h ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`
}

/** What, pressed on a task's page, is acting on it (answering an ask, sending). */
const ACTING =
  'button, a[href], input, select, [role="button"], [role="option"], [role="menuitem"], [role="radio"], [role="checkbox"]'

/** Leave SuperSlay and show `taskId` in its tab. */
function openInTab(taskId: string): void {
  requestTaskPage(taskId, TASK_TAB_PLACE.id)
  useTabStore.getState().openTask(taskId)
  closeSuperSlay()
}

function openSuperSlaySettings(): void {
  window.dispatchEvent(
    new CustomEvent('open-settings', { detail: { kind: 'prefs', page: 'superslay' } })
  )
}

export interface SuperSlayViewProps {
  board: SuperSlayBoard
  data: SuperSlayData
  settings: SuperSlaySettings
  update: (patch: SuperSlaySettingsPatch) => void
  /** A task SuperSlay changed (marked done), for the board to show at once. */
  onTaskUpdated?: (task: Task) => void
}

/**
 * SuperSlay, open: the window taken over by the tasks waiting on you, one whole task page
 * at a time (the Portal panel's page), the Timeline beside it. Answer the task and it is
 * slain; SuperSlay moves on as "After you reply" says. Esc (outside a terminal or field)
 * or Exit leaves; "Open task" (⌘O) leaves to the task's tab.
 */
export function SuperSlayView({
  board,
  data,
  settings,
  update,
  onTaskUpdated
}: SuperSlayViewProps): React.JSX.Element {
  const currentId = useSuperSlay((s) => s.currentId)
  const following = useSuperSlay((s) => s.following)
  const session = useSuperSlay((s) => s.session)
  const queueIds = data.queue.map((w) => w.task.id)
  const current = currentId ? (board.tasks.find((t) => t.id === currentId) ?? null) : null
  const nextId = nextInQueue(queueIds, currentId)
  const prevId = prevInQueue(queueIds, currentId)
  // The task keys are the shown page's, not those of the tab under SuperSlay.
  useClaimTaskKeys(PLACE.id)
  // "After 3 s": the task left the queue and SuperSlay moves on unless you stay.
  const [countdown, setCountdown] = useState<{ from: string } | null>(null)

  const goTo = useStableCallback((taskId: string | null): void => {
    setCountdown(null)
    if (taskId) requestTaskPage(taskId, PLACE.id)
    setSuperSlayState({ currentId: taskId, following: true, touchedId: null })
  })
  // You acted on the shown task's page: its leaving the queue now is your doing.
  const touch = useStableCallback((): void => {
    const { currentId: id } = getSuperSlayState()
    if (id) setSuperSlayState({ touchedId: id })
  })

  // Entering (the view mounts as SuperSlay opens): the task shown last time when it
  // still waits, else the first in line.
  const start = useStableCallback((): void => {
    const { currentId: last } = getSuperSlayState()
    goTo(last && queueIds.includes(last) ? last : (queueIds[0] ?? null))
  })
  useEffect(() => start(), [start])

  // Moving on, after every change: the task shown is dealt with (`shownFate`: you
  // answered it, it is done, or it no longer fits the settings), or nothing is shown
  // (or the task shown is gone) and a task waits.
  const step = useStableCallback((): void => {
    const { currentId: id, following: follow, touchedId } = getSuperSlayState()
    const fate =
      id && board.tasks.some((t) => t.id === id)
        ? shownFate({
            inQueue: queueIds.includes(id),
            waiting: data.waiting.some((w) => w.task.id === id),
            closed: data.closed(id),
            touched: touchedId === id
          })
        : null
    if (countdown && (countdown.from !== id || fate !== 'moves-on' || !follow)) setCountdown(null)
    if (!follow) return
    if (!id || !fate) {
      if (queueIds[0] || id) goTo(queueIds[0] ?? null)
      return
    }
    if (fate !== 'moves-on' || settings.advance === 'manual') return
    if (!queueIds[0]) setSuperSlayState({ currentId: null })
    else if (settings.advance === 'instant') goTo(queueIds[0])
    else if (!countdown) setCountdown({ from: id })
  })
  useEffect(() => step())

  const fire = useStableCallback(() => goTo(nextInQueue(queueIds, null)))
  // The page's own Close (its completed screen): on to the next task.
  const closeCurrent = useStableCallback(() =>
    goTo(nextInQueue(queueIds, getSuperSlayState().currentId))
  )
  useEffect(() => {
    if (!countdown) return
    const timer = window.setTimeout(fire, SUPERSLAY_COUNTDOWN_MS)
    return () => window.clearTimeout(timer)
  }, [countdown, fire])

  // The session's count of slain and done tasks, after every change of the board.
  useEffect(() => {
    const { session: s, currentId: id, touchedId } = getSuperSlayState()
    if (!s) return
    const snapshot = data.snapshot()
    const untouched = id !== touchedId ? id : null
    const tally = s.tally ? tallySession(s.tally, snapshot, untouched) : startTally(snapshot)
    if (tally !== s.tally) setSuperSlayState({ session: { ...s, tally } })
  })

  const markDone = useStableCallback((task: Task): void => {
    const columns = board.projects.find((p) => p.id === task.project_id)?.columns_config
    const status = getFirstCompletedStatus(columns) ?? 'done'
    const client = getClientForTask(task.id)
    void confirmTaskCompletion([
      {
        taskId: task.id,
        status,
        title: task.title,
        pinned: task.pinned,
        pinOrder: task.pin_order,
        columns,
        client
      }
    ])
      .then(async (gate) => {
        if (!gate.proceed) return
        const updated = await client.task.update.mutate({ id: task.id, status })
        onTaskUpdated?.(updated as Task)
        void gate.afterComplete()
      })
      .catch(() => toast.error("Couldn't mark the task done"))
  })

  // Esc (not in a terminal or field), ⌘[ ⌘] ⌘O: ahead of the task underneath and its tab.
  const onKey = useStableCallback((e: KeyboardEvent): void => {
    if (somethingAbove() || isModalDialogOpen(e)) return
    const { isRecording, getKeys } = useShortcutStore.getState()
    if (isRecording) return
    let act: (() => void) | null = null
    if (e.key === 'Escape' && !e.metaKey && !e.ctrlKey && !e.altKey && !e.shiftKey) {
      if (keyBelongsToFocus(e.target)) return
      act = closeSuperSlay
    } else if (matchesShortcut(e, getKeys('superslay-prev'))) {
      act = () => prevId && goTo(prevId)
    } else if (matchesShortcut(e, getKeys('superslay-next'))) {
      act = () => nextId && goTo(nextId)
    } else if (matchesShortcut(e, getKeys('superslay-open-task'))) {
      act = () => currentId && openInTab(currentId)
    }
    if (!act) return
    e.preventDefault()
    e.stopPropagation()
    act()
  })
  useEffect(() => {
    window.addEventListener('keydown', onKey, { capture: true })
    return () => window.removeEventListener('keydown', onKey, { capture: true })
  }, [onKey])

  const ended = !!session?.ended
  const tally = session?.tally

  return (
    <div
      role="region"
      aria-label="SuperSlay"
      data-testid="superslay"
      className="absolute inset-0 z-20 flex flex-col bg-sidebar text-foreground"
    >
      <header
        // Starts at the window's left edge: the app hides the macOS window buttons while SuperSlay is open.
        className="window-drag-region grid shrink-0 grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-4 px-4 pt-4 pb-3"
      >
        <span className="truncate text-2xl leading-8 font-bold" data-testid="superslay-title">
          SuperSlay
        </span>
        <div
          className="window-no-drag flex items-center text-xs text-muted-foreground"
          data-testid="superslay-stats"
        >
          {session && settings.sessionMinutes > 0 && (
            <>
              <SessionClock session={session} settings={settings} />
              <Dot />
            </>
          )}
          <Stat
            icon={<span className="block size-2 rounded-full bg-warning" />}
            value={queueIds.length}
            label="waiting"
            testId="superslay-waiting"
          />
          <Dot />
          <Stat
            icon={<Sword className="size-3.5" />}
            value={tally?.slain ?? 0}
            label="slain"
            testId="superslay-slain"
          />
          <Dot />
          <Stat
            icon={<CircleCheck className="size-3.5 text-success" />}
            value={tally?.done ?? 0}
            label="done"
            testId="superslay-done"
          />
        </div>
        <div className="window-no-drag flex min-w-0 items-center justify-end gap-1">
          <AdvanceMenu
            advance={settings.advance}
            following={following}
            onPick={(advance) => {
              update({ advance })
              setSuperSlayState({ following: true })
            }}
          />
          <Dot />
          <button
            type="button"
            onClick={closeSuperSlay}
            data-testid="superslay-exit"
            className="inline-flex h-7 shrink-0 items-center gap-1.5 rounded-md border border-border bg-surface-1 pr-1.5 pl-2 text-xs text-foreground transition-colors hover:bg-accent"
          >
            Exit
            <kbd className="inline-flex h-4 items-center rounded border border-border px-1 font-sans text-[10px] leading-none text-muted-foreground">
              Esc
            </kbd>
          </button>
          <Dot />
          <SuperSlayMenu
            settings={settings}
            hasPrev={!!prevId}
            hasNext={!!nextId}
            current={current}
            onPrev={() => prevId && goTo(prevId)}
            onNext={() => nextId && goTo(nextId)}
            onOrder={(order) => update((s) => ({ sorts: withWaitedOrder(s.sorts, order) }))}
            onTimeline={(timeline) => update({ timeline })}
            onMarkDone={() => current && markDone(current)}
            onOpenTask={() => current && openInTab(current.id)}
          />
        </div>
      </header>

      <div className="relative flex min-h-0 flex-1 gap-4 px-4 pb-4">
        <section
          data-testid="superslay-task"
          data-task-id={current?.id}
          // Typing or pressing a button on the page: what you do to answer a task.
          onKeyDownCapture={(e) => {
            if ((e.key.length === 1 && !e.metaKey && !e.ctrlKey) || e.key === 'Enter') touch()
          }}
          onPointerDownCapture={(e) => {
            if (e.target instanceof Element && e.target.closest(ACTING)) touch()
          }}
          className="relative flex min-w-0 flex-1 flex-col overflow-hidden rounded-lg border border-border bg-surface-0"
        >
          {!current ? (
            <AllSlain working={data.workingCount} />
          ) : (
            <CurrentTaskPage key={current.id} taskId={current.id} onClose={closeCurrent} />
          )}
          {countdown && nextId && current && (
            <NextToast
              title={board.tasks.find((t) => t.id === nextInQueue(queueIds, null))?.title ?? ''}
              onStay={() => {
                setCountdown(null)
                setSuperSlayState({ following: false })
              }}
              onGo={fire}
            />
          )}
        </section>
        {settings.timeline && (
          <div className="flex min-w-0 flex-1" data-testid="superslay-timeline">
            <SuperSlayTimeline
              settings={settings.timelineSettings}
              onSettings={(patch) =>
                update((s) => ({ timelineSettings: { ...s.timelineSettings, ...patch } }))
              }
              projectIds={superSlayProjectIds(settings.conditions)}
              isActive
              onAnswer={(askId) => {
                const ask = data.openAsks.find((a) => a.id === askId)
                if (ask) goTo(ask.taskId)
              }}
            />
          </div>
        )}
        {ended && settings.whenUp === 'ask' && settings.sessionMinutes > 0 && session && (
          <SessionOverCard
            minutes={settings.sessionMinutes}
            session={session}
            waiting={queueIds.length}
          />
        )}
      </div>
    </div>
  )
}

/** The task's whole page, held here while SuperSlay shows it. */
function CurrentTaskPage({
  taskId,
  onClose
}: {
  taskId: string
  onClose: () => void
}): React.JSX.Element {
  const page = useTaskPagePlace(taskId, PLACE)
  return (
    <div className="flex min-h-0 flex-1 flex-col animate-in fade-in-0 duration-200">
      {page.holds ? (
        <ViewTaskPage
          taskId={taskId}
          place={PLACE}
          isActive
          isResizing={false}
          titleAccessory={null}
          onClose={onClose}
        />
      ) : (
        <TaskPageElsewhere where={page.elsewhere} take={page.take} />
      )}
    </div>
  )
}

/** Mark the session's time as up (or going again), keeping whatever else changed. */
function setEnded(ended: boolean): void {
  setSuperSlayState((s) => ({ session: s.session && { ...s.session, ended } }))
}

/** Time left in the session; ticks each second and ends the session when it runs out. */
function SessionClock({
  session,
  settings
}: {
  session: SuperSlaySession
  settings: SuperSlaySettings
}): React.JSX.Element | null {
  const now = useNow(1000)
  const left = sessionLeftMs(session, settings.sessionMinutes, now)
  useEffect(() => {
    if (left === null) return
    if (left > 0) {
      // A longer session set while time was up: going again.
      if (session.ended) setEnded(false)
      return
    }
    if (session.ended) return
    if (settings.whenUp === 'end') closeSuperSlay()
    else setEnded(true)
  })
  if (left === null) return null
  const tone = session.ended
    ? 'text-destructive'
    : left <= 5 * 60_000
      ? 'text-warning'
      : 'text-foreground'
  return (
    <Stat
      icon={<Hourglass className="size-3.5" />}
      value={clockText(left)}
      label={session.ended ? 'time’s up' : 'left'}
      tone={tone}
      testId="superslay-time-left"
    />
  )
}

function Stat({
  icon,
  value,
  label,
  tone = 'text-foreground',
  testId
}: {
  icon: ReactNode
  value: ReactNode
  label: string
  tone?: string
  testId: string
}): React.JSX.Element {
  return (
    <span className="flex items-center gap-1.5 whitespace-nowrap" data-testid={testId}>
      {icon}
      <b className={cn('font-medium tabular-nums', tone)} data-testid={`${testId}-value`}>
        {value}
      </b>
      {label}
    </span>
  )
}

function Dot(): React.JSX.Element {
  return <span aria-hidden className="mx-2 size-1 shrink-0 rounded-full bg-muted-foreground/30" />
}

/** "After you reply": when SuperSlay moves on; "Staying" after Stay. */
function AdvanceMenu({
  advance,
  following,
  onPick
}: {
  advance: SuperSlayAdvance
  following: boolean
  onPick: (advance: SuperSlayAdvance) => void
}): React.JSX.Element {
  const label = following
    ? (SUPERSLAY_ADVANCES.find((a) => a.key === advance)?.label ?? '')
    : 'Staying'
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          title="Move on after you reply"
          data-testid="superslay-advance"
          className="inline-flex h-7 items-center gap-1.5 rounded-md px-2 text-xs font-medium text-muted-foreground transition-colors hover:bg-accent/50 hover:text-foreground data-[state=open]:bg-accent/50 data-[state=open]:text-foreground"
        >
          <FastForward className="size-3.5" />
          {label}
          <ChevronDown className="size-3 opacity-60" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-64">
        <DropdownMenuLabel className="text-xs font-normal text-muted-foreground">
          Move on after you reply
        </DropdownMenuLabel>
        <DropdownMenuRadioGroup
          value={following ? advance : ''}
          onValueChange={(v) => onPick(v as SuperSlayAdvance)}
        >
          <DropdownMenuRadioItem value="instant">Instantly</DropdownMenuRadioItem>
          <DropdownMenuRadioItem value="countdown">
            After 3 seconds
            <span className="ml-auto text-xs text-muted-foreground">Stay or Go</span>
          </DropdownMenuRadioItem>
          <DropdownMenuRadioItem value="manual">
            Manually
            <span className="ml-auto text-xs text-muted-foreground">Next ›</span>
          </DropdownMenuRadioItem>
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

function SuperSlayMenu({
  settings,
  hasPrev,
  hasNext,
  current,
  onPrev,
  onNext,
  onOrder,
  onTimeline,
  onMarkDone,
  onOpenTask
}: {
  settings: SuperSlaySettings
  hasPrev: boolean
  hasNext: boolean
  current: Task | null
  onPrev: () => void
  onNext: () => void
  onOrder: (order: SuperSlayOrder) => void
  onTimeline: (on: boolean) => void
  onMarkDone: () => void
  onOpenTask: () => void
}): React.JSX.Element {
  const prevKeys = useShortcutDisplay('superslay-prev')
  const nextKeys = useShortcutDisplay('superslay-next')
  const openKeys = useShortcutDisplay('superslay-open-task')
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          aria-label="SuperSlay menu"
          title="More"
          data-testid="superslay-menu"
          className="grid size-7 shrink-0 place-items-center rounded-md bg-surface-1 text-muted-foreground transition-colors hover:bg-surface-2 hover:text-foreground data-[state=open]:bg-surface-2 data-[state=open]:text-foreground"
        >
          <Ellipsis className="size-4" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-60">
        <DropdownMenuItem disabled={!hasPrev} onSelect={onPrev}>
          <ChevronLeft />
          <span>Previous task</span>
          {prevKeys && <DropdownMenuShortcut>{prevKeys}</DropdownMenuShortcut>}
        </DropdownMenuItem>
        <DropdownMenuItem disabled={!hasNext} onSelect={onNext} data-testid="superslay-next">
          <ChevronRight />
          <span>Next task</span>
          {nextKeys && <DropdownMenuShortcut>{nextKeys}</DropdownMenuShortcut>}
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        {/* The Time waiting rule's direction; picking one adds the rule when it's missing. */}
        <DropdownMenuLabel>Time waiting</DropdownMenuLabel>
        <DropdownMenuRadioGroup
          value={waitedOrder(settings.sorts) ?? ''}
          onValueChange={(v) => onOrder(v as SuperSlayOrder)}
        >
          {SUPERSLAY_ORDERS.map((o) => (
            <DropdownMenuRadioItem key={o.key} value={o.key}>
              {o.label}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
        <DropdownMenuSeparator />
        <DropdownMenuCheckboxItem
          checked={settings.timeline}
          onCheckedChange={(on) => onTimeline(on === true)}
          data-testid="superslay-timeline-toggle"
        >
          Timeline
        </DropdownMenuCheckboxItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={openSuperSlaySettings} data-testid="superslay-settings">
          <Settings />
          <span>SuperSlay settings…</span>
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem
          disabled={!current}
          onSelect={onMarkDone}
          data-testid="superslay-mark-done"
        >
          <CircleCheck />
          <span>Mark task done</span>
        </DropdownMenuItem>
        <DropdownMenuItem
          disabled={!current}
          onSelect={onOpenTask}
          data-testid="superslay-open-task"
        >
          <ExternalLink />
          <span>Open task</span>
          {openKeys && <DropdownMenuShortcut>{openKeys}</DropdownMenuShortcut>}
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={closeSuperSlay}>
          <LogOut />
          <span>Exit SuperSlay</span>
          <DropdownMenuShortcut>Esc</DropdownMenuShortcut>
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

/** Nothing waits: the agents still at work, and where new questions land. */
function AllSlain({ working }: { working: number }): React.JSX.Element {
  return (
    <div
      data-testid="superslay-all-slain"
      className="flex flex-1 flex-col items-center justify-center gap-5 px-6 py-10 text-center"
    >
      <div className="relative flex size-24 items-center justify-center">
        <div className="absolute inset-2 rounded-full bg-primary/10 blur-xl" />
        <div className="absolute inset-0 rounded-full border border-dashed border-border" />
        <div className="absolute inset-3 rounded-full border border-border/60" />
        <div className="relative flex size-12 items-center justify-center rounded-full bg-primary/10 text-primary ring-1 ring-primary/25">
          <Swords className="size-5" />
        </div>
      </div>
      <div className="flex max-w-sm flex-col gap-1.5">
        <div className="text-base font-semibold text-foreground">All slain</div>
        <div className="text-sm text-balance text-muted-foreground">
          {working === 1 ? '1 agent working.' : `${working} agents working.`} New questions land
          here.
        </div>
      </div>
    </div>
  )
}

/** "After 3 s": the next task's title, Stay or Go, and the time running out under it. */
function NextToast({
  title,
  onStay,
  onGo
}: {
  title: string
  onStay: () => void
  onGo: () => void
}): React.JSX.Element {
  return (
    <div
      role="status"
      data-testid="superslay-next-toast"
      className="absolute bottom-28 left-1/2 z-10 flex -translate-x-1/2 items-center gap-3 overflow-hidden rounded-lg border border-border bg-popover py-2 pr-2 pl-3 text-sm shadow-md animate-in fade-in-0 slide-in-from-bottom-2"
    >
      <span className="max-w-72 truncate text-muted-foreground">
        Next <span className="font-medium text-foreground">{title}</span>
      </span>
      <button
        type="button"
        onClick={onStay}
        data-testid="superslay-stay"
        className="inline-flex h-7 items-center rounded-md border border-border bg-surface-1 px-2 text-xs hover:bg-accent"
      >
        Stay
      </button>
      <button
        type="button"
        onClick={onGo}
        data-testid="superslay-go"
        className="inline-flex h-7 items-center rounded-md bg-warning/15 px-2 text-xs text-warning hover:bg-warning/25"
      >
        Go
      </button>
      <span
        aria-hidden
        className="absolute inset-x-0 bottom-0 h-0.5 origin-left bg-warning/60"
        ref={(el) => {
          el?.animate([{ transform: 'scaleX(1)' }, { transform: 'scaleX(0)' }], {
            duration: SUPERSLAY_COUNTDOWN_MS,
            easing: 'linear',
            fill: 'forwards'
          })
        }}
      />
    </div>
  )
}

/** Time is up (When time is up: Ask me): end, or keep going for another session length. */
function SessionOverCard({
  minutes,
  session,
  waiting
}: {
  minutes: number
  session: SuperSlaySession
  waiting: number
}): React.JSX.Element {
  const length = minutes * 60_000 + session.extendedMs
  return (
    <div
      role="alertdialog"
      aria-label="Session over"
      data-testid="superslay-session-over"
      className="absolute top-2 left-1/2 z-30 w-72 -translate-x-1/2 rounded-lg border border-border bg-popover p-3 text-popover-foreground shadow-lg"
    >
      <div className="text-sm font-semibold">Session over</div>
      <div className="mt-0.5 text-xs text-muted-foreground">
        {clockText(length)} · {session.tally?.slain ?? 0} slain · {session.tally?.done ?? 0} done ·{' '}
        {waiting} still waiting
      </div>
      <div className="mt-3 flex items-center justify-end gap-2">
        <button
          type="button"
          onClick={closeSuperSlay}
          data-testid="superslay-end-session"
          className="inline-flex h-7 items-center rounded-md px-2.5 text-xs font-medium text-muted-foreground hover:bg-accent/50 hover:text-foreground"
        >
          End session
        </button>
        <button
          type="button"
          onClick={() =>
            setSuperSlayState((s) => ({
              session: s.session && {
                ...s.session,
                ended: false,
                extendedMs: s.session.extendedMs + minutes * 60_000
              }
            }))
          }
          data-testid="superslay-keep-going"
          className="inline-flex h-7 items-center rounded-md bg-primary px-2.5 text-xs font-medium text-primary-foreground hover:bg-primary/90"
        >
          Keep going · {minutes} min
        </button>
      </div>
    </div>
  )
}
