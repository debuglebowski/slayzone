import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode
} from 'react'
import {
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  CircleCheck,
  CircleHelp,
  Ellipsis,
  ExternalLink,
  Hourglass,
  Keyboard,
  LogOut,
  ScanEye,
  Settings,
  Sword,
  Swords
} from 'lucide-react'
import { PaneAutoFocusContext } from '@slayzone/task-terminals'
import { reportsOnlyRealTurns } from '@slayzone/terminal-contracts'
import {
  answeredElsewhere,
  nextInQueue,
  prevInQueue,
  sessionClockStep,
  sessionLeftMs,
  showSuperSlayPanel,
  shownFate,
  superSlayStep,
  startTally,
  SUPERSLAY_ADVANCES,
  SUPERSLAY_COUNTDOWN_MS,
  SUPERSLAY_ORDERS,
  SUPERSLAY_SESSION_LENGTHS,
  superSlayLengthLabel,
  superSlaySessionMinutes,
  withSessionMinutes,
  superSlayInstanceId,
  superSlayPanelsOnScreen,
  superSlayProjectIds,
  tallySession,
  toggleSuperSlayPanel,
  useTabStore,
  waitedOrder,
  toggleLeftOut,
  withWaitedOrder,
  type SuperSlayAdvance,
  type SuperSlayCountdown,
  type SuperSlayOrder,
  type SuperSlayPanel,
  type SuperSlaySettings
} from '@slayzone/tabs-state'
import type { Task } from '@slayzone/task-contracts'
import {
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
  HIDDEN_PANE_CLASS,
  focusOwnsUndoKey,
  isModalDialogOpen,
  isTextEntryElement,
  matchesShortcut,
  useNow,
  useShortcutDisplay,
  useShortcutStore,
  cn,
  useLagWhileHidden,
  useStableCallback
} from '@slayzone/ui'
import {
  requestTaskPage,
  TASK_TAB_PLACE,
  TaskPageElsewhere,
  useTaskPagePlace
} from '../taskPagePlace'
import { somethingAbove } from '../keysAbove'
import { useTRPCClient } from '../trpc'
import { focusTaskPage } from '../taskPageFocus'
import { useClaimTaskKeys } from '../taskKeysOwner'
import { ViewTaskPage } from '../views/viewInjected'
import { SuperSlayAgentPanel } from './SuperSlayAgentPanel'
import { SuperSlayCorner } from './SuperSlayCorner'
import { SuperSlayGuide } from './SuperSlayGuide'
import { Dot, PANEL_TOGGLES, panelToggleClass, Stat } from './SuperSlayHeaderParts'
import { SuperSlayKeysDialog } from './SuperSlayKeysDialog'
import { SuperSlayLayout } from './SuperSlayLayout'
import { SuperSlayMessageBar } from './SuperSlayMessageBar'
import { SuperSlayQueuePanel } from './SuperSlayQueuePanel'
import {
  createSuperSlayPageBridge,
  SUPERSLAY_READING_WIDTH,
  SuperSlayPageContext,
  type SuperSlayPageAction
} from './superSlayPage'
import { SuperSlayTaskActions } from './SuperSlayTaskActions'
import { SuperSlayTip } from './SuperSlayTip'
import type { SuperSlayShowVia } from '@slayzone/history/shared'
import { SuperSlayHistoryPanel } from './SuperSlayHistoryPanel'
import {
  logSuperSlayChange,
  logSuperSlayShow,
  noteSuperSlaySettings,
  redoSuperSlay,
  setSuperSlayHistoryHost,
  undoSuperSlay
} from './superSlayHistory'
import {
  closeSuperSlay,
  getSuperSlayState,
  setSuperSlayState,
  useSuperSlay,
  type SuperSlayMode,
  type SuperSlaySession
} from './superSlayStore'
import type { SuperSlayBoard, SuperSlayData } from './useSuperSlayData'
import type { SuperSlaySettingsPatch } from './useSuperSlaySettings'

/** Where SuperSlay shows a task's page (taskPagePlace.ts): one place per window. */
const PLACE = { id: 'superslay', label: 'SuperSlay' }

/** What ⏎ presses when it has focus (keyboard focus on a button, a link, a menu item). */
const PRESSABLE =
  'button, a[href], summary, [role="button"], [role="link"], [role="menuitem"], ' +
  '[role="option"], [role="tab"], [role="checkbox"], [role="switch"], [role="radio"]'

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
  /** The shell's rate limit bars, shown right of the title. */
  usage?: ReactNode
}

/** The task's panel frame (the layout's), which the keys go into. */
const TASK_FRAME = `[data-panel-id="${superSlayInstanceId('task')}"]`
/** The task page on screen in the task panel (`superslay-task`). */
const SHOWN_PAGE = '[data-testid="superslay-task"]'
/** The Agent panel's frame, whose composer M gives the line to. */
const AGENT_FRAME = `[data-panel-id="${superSlayInstanceId('agent')}"]`
/** The message window (M), whose composer takes the keys as it opens. */
const MESSAGE_FRAME = '[data-testid="superslay-message"]'

/** The keys of the header's task actions. */
const ACTION_KEYS: Record<string, SuperSlayPageAction> = {
  a: 'acknowledge',
  h: 'snooze',
  b: 'block',
  d: 'done'
}
/** The task frame's border across (border-3, both sides): the spotlight adds it to the page's width. */
const TASK_FRAME_BORDER_X = 6

const PANEL_KEYS: Record<string, SuperSlayPanel> = {
  q: 'queue',
  t: 'task',
  g: 'agent',
  l: 'timeline',
  e: 'history'
}

/** The page at `selector` takes focus (`focusTaskPage`) once its agent has mounted. */
function focusWhenReady(root: Element | null, selector: string): void {
  let frames = 0
  const tryFocus = (): void => {
    if (focusTaskPage(root?.querySelector(selector)) || ++frames > 90) return
    requestAnimationFrame(tryFocus)
  }
  requestAnimationFrame(tryFocus)
}

/**
 * SuperSlay, open: the window taken over by the tasks waiting on you, one whole task page
 * at a time, beside the queue, an agent of your choosing and (when shown) the Timeline —
 * panels you move, resize and switch on and off. Answer the task and it is slain;
 * SuperSlay moves on as "Move on after you reply" says.
 *
 * Keys come in two modes. Every task shows on SuperSlay's (control), nothing on its page
 * focused, however you got to it. On SuperSlay single keys steer: J / K, the
 * header's task actions (A acknowledge, H snooze, B blocked, D done), Q T G L the panels,
 * O open the task's tab, M message your orchestrator (the Agent panel's task), ⏎ into the
 * task (or the control it has keyboard focus on; the Unfocus key too), ? the shortcuts,
 * Esc exit; no other key reaches the task. ⌘[ ⌘] ⌘O and ⌘⇧D (mark the task done) work in
 * both modes. In the task (after ⏎ or a click in it) every key is the task's but Unfocus
 * (⇧Esc), which comes back, and ⌘⇧O, the message window. The glow behind the panels is
 * the task's project color, brighter while the keys are the task's.
 */
export function SuperSlayView({
  board,
  data,
  settings,
  update,
  usage
}: SuperSlayViewProps): React.JSX.Element {
  const currentId = useSuperSlay((s) => s.currentId)
  const following = useSuperSlay((s) => s.following)
  const session = useSuperSlay((s) => s.session)
  const mode = useSuperSlay((s) => s.mode)
  const corner = useSuperSlay((s) => s.corner)
  const queueIds = data.queue.map((w) => w.task.id)
  const current = currentId ? (board.tasks.find((t) => t.id === currentId) ?? null) : null
  const nextId = nextInQueue(queueIds, currentId)
  const prevId = prevInQueue(queueIds, currentId)
  // The pages a move can go to next (J, K, moving on to the first in line) stay mounted,
  // hidden: a move then only swaps which page shows. Which ones are mounted follows a
  // move once the browser is idle — not in the frames right after it (a deferred render
  // still landed there), so a quick next move is not held up by a page mounting.
  const neighbours = useLagWhileHidden(
    [nextId, prevId, nextInQueue(queueIds, null)].filter(Boolean).join(' '),
    false
  )
  const pageIds = [...new Set([currentId, ...neighbours.split(' ')])]
    .filter((id): id is string => !!id && board.tasks.some((t) => t.id === id))
    // A stable order: a page never moves in the DOM (that would reload its web views).
    .sort()
  // The task keys are the shown page's, not those of the tab under SuperSlay.
  useClaimTaskKeys(PLACE.id)
  // "After 3 s": the task left the queue and SuperSlay moves on unless you stay.
  const [countdown, setCountdown] = useState<SuperSlayCountdown | null>(null)
  const [keysOpen, setKeysOpen] = useState(false)
  // How SuperSlay works (the ? button): the loop, step by step.
  const [guideOpen, setGuideOpen] = useState(false)
  // The message window (M, ⌘⇧O): a line to the Agent panel's task while that panel is off.
  const [messageOpen, setMessageOpen] = useState(false)
  const [resizing, setResizing] = useState(false)
  // The shown page's task actions, held in the header (A H B D).
  const [page] = useState(createSuperSlayPageBridge)
  const available = useSyncExternalStore(page.subscribe, page.available)
  // The width the shown page's panels read best at: the spotlight's follows it.
  const pageWidth = useSyncExternalStore(page.subscribe, page.width)
  const rootRef = useRef<HTMLDivElement>(null)
  const trpcClient = useTRPCClient()
  // How focus last came to a control of SuperSlay's: by keyboard (Tab), so ⏎ presses it,
  // or by a click, so ⏎ stays SuperSlay's. A press in progress marks the next focus.
  const pressing = useRef(false)
  const keyboardFocus = useRef<Element | null>(null)
  const taskPanel = (): Element | null => rootRef.current?.querySelector(TASK_FRAME) ?? null
  // The page on screen in the task panel (its neighbours stay mounted there, hidden).
  const shownPage = (): Element | null => taskPanel()?.querySelector(SHOWN_PAGE) ?? null

  // Focus to SuperSlay, from a task page (the one going out of sight) or from nowhere.
  // `entering`: from anywhere outside it too (the tab under it). A control of its own
  // (the Agent panel's chat, the message bar, a queue row) keeps it, as does Settings.
  const takeKeys = (entering: boolean): void => {
    const root = rootRef.current
    const active = document.activeElement
    const nowhere = !active || active === document.body
    const outside = !root?.contains(active) && !somethingAbove()
    if (root && (nowhere || taskPanel()?.contains(active) || (entering && outside)))
      root.focus({ preventScroll: true })
  }
  // Every task shows unfocused: the keys are SuperSlay's until you go into it (⏎).
  // `via`: how you got there, for the history (none: entering, an undo showing its task).
  const goTo = useStableCallback(
    (taskId: string | null, entering?: boolean, via?: SuperSlayShowVia): void => {
      if (via && taskId && taskId !== getSuperSlayState().currentId) logSuperSlayShow(taskId, via)
      setCountdown(null)
      if (taskId) requestTaskPage(taskId, PLACE.id)
      setSuperSlayState({
        currentId: taskId,
        following: true,
        touchedId: null,
        queuedId: taskId && queueIds.includes(taskId) ? taskId : null,
        shownAt: Date.now(),
        mode: 'control'
      })
      takeKeys(!!entering)
    }
  )
  // You acted on the shown task's page: its leaving the queue now is your doing.
  const touch = useStableCallback((): void => {
    const { currentId: id } = getSuperSlayState()
    if (id) setSuperSlayState({ touchedId: id })
  })
  // Keys to the task (focus on its question, chat or terminal), or back to SuperSlay.
  const setMode = useStableCallback((next: SuperSlayMode): void => {
    setSuperSlayState({ mode: next })
    if (next === 'task') focusTaskPage(shownPage())
    else if (taskPanel()?.contains(document.activeElement))
      rootRef.current?.focus({ preventScroll: true })
  })
  // M / ⌘⇧O: the Agent panel, shown with its task, takes the line in its own composer;
  // else the message window opens, its composer focused.
  const openMessage = useStableCallback((): void => {
    const agent = rootRef.current?.querySelector(AGENT_FRAME)
    const agentTask = settings.agentTaskId
      ? board.tasks.some((t) => t.id === settings.agentTaskId)
      : false
    const agentShown =
      !settings.spotlight && superSlayPanelsOnScreen(settings.layout).includes('agent')
    if (agentTask && agentShown && focusTaskPage(agent)) return
    setMessageOpen(true)
    focusWhenReady(rootRef.current, MESSAGE_FRAME)
  })
  // The window closed (Esc, ✕): the keys go back where they were.
  const closeMessage = useStableCallback((): void => {
    setMessageOpen(false)
    if (getSuperSlayState().mode === 'task') focusTaskPage(shownPage())
    else rootRef.current?.focus({ preventScroll: true })
  })
  // In the spotlight a panel's key or toggle ends it, the panel on screen: asked for, it shows.
  const togglePanel = useStableCallback((panel: SuperSlayPanel): void =>
    update((s) =>
      s.spotlight
        ? { spotlight: false, layout: showSuperSlayPanel(s.layout, panel) }
        : { layout: toggleSuperSlayPanel(s.layout, panel) }
    )
  )
  // The spotlight (S): the task alone, at a reading width; the layout back as it goes.
  const toggleSpotlight = useStableCallback((): void =>
    update((s) => ({ spotlight: !s.spotlight }))
  )
  // The message window's ⧉: its task's whole agent, in the Agent panel.
  const showMessageInPanel = useStableCallback((): void => {
    setMessageOpen(false)
    update((s) => ({ spotlight: false, layout: showSuperSlayPanel(s.layout, 'agent') }))
    focusWhenReady(rootRef.current, AGENT_FRAME)
  })

  // Entering (the view mounts as SuperSlay opens): the task shown last time when it
  // still waits, else the first in line.
  const start = useStableCallback((): void => {
    const { currentId: last } = getSuperSlayState()
    goTo(last && queueIds.includes(last) ? last : (queueIds[0] ?? null), true)
  })
  useEffect(() => start(), [start])

  // Moving on, after every change (`superSlayStep`): the task shown is dealt with
  // (`shownFate`: you answered it, here or elsewhere, it is done, or it no longer fits
  // the settings), or nothing is shown (or the task shown is gone) and a task waits.
  const step = useStableCallback((): void => {
    const { currentId: id, following, shownAt } = getSuperSlayState()
    const shown = id ? board.tasks.find((t) => t.id === id) : undefined
    const inQueue = !!id && queueIds.includes(id)
    // Seen in the queue, or answered elsewhere after it was: latched for this task.
    if (shown && inQueue && getSuperSlayState().queuedId !== shown.id)
      setSuperSlayState({ queuedId: shown.id })
    if (
      shown &&
      getSuperSlayState().queuedId === shown.id &&
      getSuperSlayState().touchedId !== shown.id &&
      answeredElsewhere({
        mainState: data.mainState(shown.id),
        realTurns: reportsOnlyRealTurns(shown.agent_id),
        lastInteractionAt: shown.last_interaction_at,
        shownAt
      })
    )
      setSuperSlayState({ touchedId: shown.id })
    const { touchedId, queuedId } = getSuperSlayState()
    const fate =
      id && shown
        ? shownFate({
            inQueue,
            queued: queuedId === id,
            waiting: data.waiting.some((w) => w.task.id === id),
            closed: data.closed(id),
            touched: touchedId === id
          })
        : null
    const next = superSlayStep({
      currentId: id,
      following,
      fate,
      queueIds,
      advance: settings.advance,
      countdown
    })
    if ('show' in next) goTo(next.show ?? null, false, 'auto')
    else if (next.countdown !== countdown) setCountdown(next.countdown)
  })
  useEffect(() => step())

  const fire = useStableCallback(() => goTo(nextInQueue(queueIds, null), false, 'auto'))
  // The page's own Close (its completed screen): on to the next task.
  const closeCurrent = useStableCallback(() =>
    goTo(nextInQueue(queueIds, getSuperSlayState().currentId), false, 'auto')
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

  // The header's task actions (A H B D): the shown page's own, run as you acting on it.
  // What it changed goes to the history, where Z undoes it.
  const runAction = useStableCallback((action: SuperSlayPageAction): void => {
    touch()
    const ran = page.run(action)
    if (ran) void ran.then((change) => change && logSuperSlayChange(change))
  })

  // Undo (Z) shows the task it put back.
  useEffect(() => {
    setSuperSlayHistoryHost({
      getTask: (taskId) => board.tasks.find((t) => t.id === taskId),
      show: (taskId) => {
        if (taskId !== getSuperSlayState().currentId) goTo(taskId)
      }
    })
    return () => setSuperSlayHistoryHost(null)
  })
  useEffect(() => {
    noteSuperSlaySettings({
      lengthMinutes: superSlaySessionMinutes(settings),
      projectIds: superSlayProjectIds(settings.conditions),
      keepDays: settings.historyKeepDays
    })
  })

  // Ahead of the task underneath and its tab: ⌘[ ⌘] ⌘O and Complete (⌘⇧D, on the task
  // shown) always; then the mode's keys.
  const onKey = useStableCallback((e: KeyboardEvent): void => {
    // A synthetic key is not SuperSlay's — save Unfocus (⇧Esc), which a browser panel
    // passes on: it hands the keys back from a page in the task.
    const forwarded = !e.isTrusted
    if (
      forwarded &&
      !(
        getSuperSlayState().mode === 'task' &&
        matchesShortcut(e, useShortcutStore.getState().getKeys('unfocus'))
      )
    )
      return
    pressing.current = false
    if (somethingAbove() || isModalDialogOpen(e)) return
    const { isRecording, getKeys } = useShortcutStore.getState()
    if (isRecording) return
    const take = (act: () => void): void => {
      e.preventDefault()
      e.stopPropagation()
      act()
    }
    if (matchesShortcut(e, getKeys('superslay-prev')))
      return take(() => prevId && goTo(prevId, false, 'prev'))
    if (matchesShortcut(e, getKeys('superslay-next')))
      return take(() => nextId && goTo(nextId, false, 'next'))
    if (matchesShortcut(e, getKeys('superslay-open-task')))
      return take(() => currentId && openInTab(currentId))
    if (matchesShortcut(e, getKeys('superslay-message'))) return take(openMessage)
    if (matchesShortcut(e, getKeys('complete-close-tab')))
      return take(() => current && runAction('done'))

    const plain = !e.metaKey && !e.ctrlKey && !e.altKey
    // Esc in the message window closes it — not its chat's Esc (stop the turn).
    const inMessage = e.target instanceof Element && !!e.target.closest(MESSAGE_FRAME)
    if (e.key === 'Escape' && plain && !e.shiftKey && messageOpen && inMessage)
      return take(closeMessage)
    // Unfocus (⇧Esc): the keys go back to SuperSlay from the task, or into it.
    const unfocus = matchesShortcut(e, getKeys('unfocus'))
    if (getSuperSlayState().mode === 'task') {
      if (unfocus)
        return take(() => {
          setMode('control')
          // The keyboard is the browser panel's (its own web contents): take it back.
          if (forwarded)
            void trpcClient.app.window.focusRenderer
              .mutate()
              .catch(() => undefined)
              .then(() => rootRef.current?.focus({ preventScroll: true }))
        })
      if (e.key === 'Escape' && messageOpen && !taskPanel()?.contains(document.activeElement))
        return take(closeMessage)
      return
    }
    if (unfocus) return take(() => current && setMode('task'))
    // ⌘Z / ⇧⌘Z: SuperSlay's undo, not the board's — but a text field keeps its own.
    if (!focusOwnsUndoKey(e)) {
      if (matchesShortcut(e, getKeys('redo'))) return take(() => void redoSuperSlay())
      if (matchesShortcut(e, getKeys('undo'))) return take(() => void undoSuperSlay())
    }
    if (!plain) return
    const target = e.target instanceof Element ? e.target : null
    const task = taskPanel()
    const inTask = !!(target && task?.contains(target))
    // Typing elsewhere (the Agent panel's chat, a search): those keys are the field's.
    if (!inTask && keyBelongsToFocus(target)) return
    const k = e.key.length === 1 ? e.key.toLowerCase() : e.key
    // Esc closes the message window (its picker holds no focus) before it leaves SuperSlay.
    if (k === 'Escape' && messageOpen) return take(closeMessage)
    // ⏎ on a control of SuperSlay's reached by keyboard (Exit, a queue row, a toggle)
    // presses it. One focused by a click leaves ⏎ to SuperSlay.
    if (k === 'Enter' && !inTask && target === keyboardFocus.current && target?.closest(PRESSABLE))
      return
    const keys: Record<string, () => void> = {
      Escape: closeSuperSlay,
      j: () => nextId && goTo(nextId, false, 'next'),
      k: () => prevId && goTo(prevId, false, 'prev'),
      // Undo the session's last action; ⇧Z redoes.
      z: () => void (e.shiftKey ? redoSuperSlay() : undoSuperSlay()),
      o: () => currentId && openInTab(currentId),
      m: openMessage,
      s: toggleSpotlight,
      Enter: () => current && setMode('task'),
      '?': () => setKeysOpen(true)
    }
    const act: (() => void) | null = Object.hasOwn(keys, k)
      ? keys[k]
      : k in ACTION_KEYS
        ? () => runAction(ACTION_KEYS[k])
        : k in PANEL_KEYS
          ? () => togglePanel(PANEL_KEYS[k])
          : null
    if (act) return take(act)
    // Keys are SuperSlay's: none reaches the task (a character, Backspace, an arrow, Tab).
    if (inTask) take(() => undefined)
  })
  useEffect(() => {
    window.addEventListener('keydown', onKey, { capture: true })
    return () => window.removeEventListener('keydown', onKey, { capture: true })
  }, [onKey])

  const ended = !!session?.ended
  const tally = session?.tally
  const glow =
    (current && board.projects.find((p) => p.id === current.project_id)?.color) || 'var(--ring)'
  const spotlight = settings.spotlight
  // In the spotlight only the task shows: the toggles say so.
  const shown: SuperSlayPanel[] = spotlight ? ['task'] : superSlayPanelsOnScreen(settings.layout)
  const inTask = mode === 'task'
  // The Unfocus key (⇧Esc), back from the task: as the user bound it.
  const unfocusKeys = useShortcutDisplay('unfocus')

  return (
    <div
      ref={rootRef}
      role="region"
      aria-label="SuperSlay"
      tabIndex={-1}
      data-testid="superslay"
      data-superslay=""
      data-mode={mode}
      data-spotlight={spotlight ? '' : undefined}
      style={{ '--superslay-glow': glow } as React.CSSProperties}
      // A press in the task hands it the keys; anywhere else on SuperSlay takes them back.
      onPointerDownCapture={(e) => {
        pressing.current = true
        if (!(e.target instanceof Element)) return
        if (e.target.closest('[data-testid="superslay-exit"]')) return
        const inside = !!e.target.closest(TASK_FRAME)
        if (inside !== (getSuperSlayState().mode === 'task'))
          setSuperSlayState({ mode: inside ? 'task' : 'control' })
      }}
      onFocusCapture={(e) => {
        keyboardFocus.current = pressing.current ? null : e.target
        pressing.current = false
      }}
      className="absolute inset-0 z-20 flex flex-col bg-sidebar text-foreground outline-none"
    >
      <header
        // Starts at the window's left edge: the app hides the macOS window buttons while SuperSlay is open.
        // The right side never narrower than its buttons: too little room moves the counts
        // left rather than under them.
        className="window-drag-region grid shrink-0 grid-cols-[minmax(0,1fr)_auto_minmax(max-content,1fr)] items-center gap-4 px-4 pt-4 pb-3"
      >
        <div className="flex min-w-0 items-center gap-4">
          <SuperSlayCorner
            corner={corner}
            session={session}
            sessionMinutes={superSlaySessionMinutes(settings)}
            waiting={queueIds.length}
            slain={tally?.slain ?? 0}
          />
          <SuperSlayTip tip="How SuperSlay works: the loop, step by step">
            <button
              type="button"
              onClick={() => setGuideOpen(true)}
              aria-label="How SuperSlay works"
              data-testid="superslay-guide-button"
              className="window-no-drag -ml-2 grid size-7 shrink-0 place-items-center rounded-md text-muted-foreground transition-colors hover:bg-surface-2 hover:text-foreground"
            >
              <CircleHelp className="size-4" />
            </button>
          </SuperSlayTip>
          {usage && (
            <div data-testid="superslay-usage" className="window-no-drag flex min-w-0 items-center">
              {usage}
            </div>
          )}
        </div>
        <div
          className="window-no-drag flex items-center text-xs text-muted-foreground"
          data-testid="superslay-stats"
        >
          {session && (
            <>
              <SessionClock
                session={session}
                settings={settings}
                onLength={(minutes) =>
                  update((s) => ({ rest: withSessionMinutes(s.rest, minutes) }))
                }
              />
              <Dot />
            </>
          )}
          <Stat
            icon={<span className="block size-2 rounded-full bg-warning" />}
            value={queueIds.length}
            label="waiting"
            tip="Tasks waiting on you: SuperSlay's queue"
            testId="superslay-waiting"
          />
          <Dot />
          <Stat
            icon={<span className="block size-2 rounded-full bg-info" />}
            value={data.working.length}
            label="running"
            tip="Tasks whose agents are at work"
            testId="superslay-running"
          />
          <Dot />
          <Stat
            icon={<Sword className="size-3.5" />}
            value={tally?.slain ?? 0}
            label="slain"
            tip="Tasks you answered this session"
            testId="superslay-slain"
          />
          <Dot />
          <Stat
            icon={<CircleCheck className="size-3.5 text-success" />}
            value={tally?.done ?? 0}
            label="done"
            tip="Tasks marked done this session"
            testId="superslay-done"
          />
        </div>
        <div className="window-no-drag flex min-w-0 items-center justify-end gap-1">
          {current && (
            <>
              <SuperSlayTaskActions
                available={available}
                blocked={!!current.is_blocked || !!board.blockedTaskIds?.has(current.id)}
                onRun={runAction}
              />
              <Dot />
            </>
          )}
          <div data-testid="superslay-panel-toggles" className="flex items-center gap-1">
            {PANEL_TOGGLES.map(({ panel, label, keyHint, holds, icon }) => {
              const on = shown.includes(panel)
              return (
                <SuperSlayTip
                  key={panel}
                  tip={`${on ? 'Hide' : 'Show'} the ${label} panel: ${holds}`}
                  keys={keyHint}
                >
                  <button
                    type="button"
                    aria-pressed={on}
                    data-testid={`superslay-toggle-${panel}`}
                    onClick={() => togglePanel(panel)}
                    className={panelToggleClass(on)}
                  >
                    {icon}
                    <span className="sr-only">{label}</span>
                  </button>
                </SuperSlayTip>
              )
            })}
          </div>
          <SuperSlayTip
            tip={
              spotlight
                ? 'Spotlight on: the task alone, at a reading width. Off: your panels back'
                : 'Spotlight the task: it alone, centered at a reading width'
            }
            keys="S"
          >
            <button
              type="button"
              aria-pressed={spotlight}
              data-testid="superslay-spotlight"
              // Lit in the spotlight, where the rest of the header fades: the way out.
              data-superslay-spotlight-keep=""
              onClick={toggleSpotlight}
              className={panelToggleClass(spotlight)}
            >
              <ScanEye className="size-4" />
              <span className="sr-only">Spotlight</span>
            </button>
          </SuperSlayTip>
          <Dot />
          {/* Says whose the keys are: the mode, which this button leaves. */}
          <SuperSlayTip
            tip={
              inTask
                ? 'Keys go to the task. Back: they’re SuperSlay’s again'
                : 'Keys are SuperSlay’s (⏎ hands them to the task). Exit SuperSlay'
            }
            keys={inTask ? undefined : 'Esc'}
            shortcut={inTask ? 'unfocus' : 'superslay'}
          >
            <button
              type="button"
              onClick={() => (inTask ? setMode('control') : closeSuperSlay())}
              data-testid="superslay-exit"
              // Stays lit while the rest of SuperSlay dims for the task: the way back.
              data-superslay-keep=""
              className="inline-flex h-7 shrink-0 items-center gap-1.5 rounded-md border border-border bg-surface-1 pr-1.5 pl-2 text-xs text-foreground transition-colors hover:bg-accent"
            >
              {inTask ? 'Back' : 'Exit'}
              <kbd className="inline-flex h-4 items-center rounded border border-border px-1 font-sans text-[10px] leading-none text-muted-foreground">
                {inTask ? (unfocusKeys ?? '') : 'Esc'}
              </kbd>
            </button>
          </SuperSlayTip>
          <Dot />
          <SuperSlayMenu
            settings={settings}
            following={following}
            hasPrev={!!prevId}
            hasNext={!!nextId}
            current={current}
            onPrev={() => prevId && goTo(prevId, false, 'prev')}
            onNext={() => nextId && goTo(nextId, false, 'next')}
            onAdvance={(advance) => {
              update({ advance })
              setSuperSlayState({ following: true })
            }}
            onOrder={(order) => update((s) => ({ sorts: withWaitedOrder(s.sorts, order) }))}
            onTimeline={() => togglePanel('timeline')}
            onSpotlight={toggleSpotlight}
            onKeys={() => setKeysOpen(true)}
            onGuide={() => setGuideOpen(true)}
            canMarkDone={!!current && available.has('done')}
            onMarkDone={() => runAction('done')}
            onOpenTask={() => current && openInTab(current.id)}
          />
        </div>
      </header>

      <div className="relative flex min-h-0 flex-1 flex-col">
        <SuperSlayLayout
          layout={settings.layout}
          onChange={(edit) =>
            update((s) => {
              const layout = edit(s.layout)
              return layout ? { layout } : {}
            })
          }
          onResizing={setResizing}
          spotlight={
            spotlight
              ? { width: (pageWidth ?? SUPERSLAY_READING_WIDTH) + TASK_FRAME_BORDER_X }
              : null
          }
          onLeaveSpotlight={() => update({ spotlight: false })}
          projectIds={superSlayProjectIds(settings.conditions)}
          content={{
            queue: () => (
              <SuperSlayQueuePanel
                queue={data.queue}
                working={data.working}
                leftOut={data.leftOut}
                onLeaveOut={(taskId, leave) =>
                  update((s) => ({
                    leftOutTaskIds: toggleLeftOut(s.leftOutTaskIds, taskId, leave)
                  }))
                }
                projects={board.projects}
                currentId={currentId}
                order={waitedOrder(settings.sorts)}
                onOrder={(order) => update((s) => ({ sorts: withWaitedOrder(s.sorts, order) }))}
                onPick={(taskId) => goTo(taskId, false, 'pick')}
              />
            ),
            history: () => (
              <SuperSlayHistoryPanel
                board={board}
                sessionMinutes={superSlaySessionMinutes(settings)}
                onShow={(taskId) => goTo(taskId, false, 'pick')}
              />
            ),
            task: (isActive) => (
              <section
                // Typing or pressing a button on the page: what you do to answer a task.
                onKeyDownCapture={(e) => {
                  if ((e.key.length === 1 && !e.metaKey && !e.ctrlKey) || e.key === 'Enter') touch()
                }}
                onPointerDownCapture={(e) => {
                  if (e.target instanceof Element && e.target.closest(ACTING)) touch()
                }}
                className="relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-surface-0"
              >
                {!current && (
                  <div data-testid="superslay-task" className="absolute inset-0 flex flex-col">
                    <AllSlain working={data.workingCount} />
                  </div>
                )}
                {pageIds.map((id) => {
                  const shown = id === current?.id
                  return (
                    // Every page fills the panel, shown or not: showing one resizes nothing.
                    <div
                      key={id}
                      data-testid={shown ? 'superslay-task' : undefined}
                      data-task-id={shown ? id : undefined}
                      inert={shown ? undefined : true}
                      className={cn('absolute inset-0 flex flex-col', !shown && HIDDEN_PANE_CLASS)}
                    >
                      {/* The header's task actions (A H B D) are the shown page's. */}
                      <SuperSlayPageContext value={shown ? page.bridge : null}>
                        <CurrentTaskPage
                          taskId={id}
                          isActive={shown && isActive}
                          isResizing={resizing}
                          onClose={closeCurrent}
                        />
                      </SuperSlayPageContext>
                    </div>
                  )
                })}
                {countdown && nextId && current && (
                  <NextToast
                    title={
                      board.tasks.find((t) => t.id === nextInQueue(queueIds, null))?.title ?? ''
                    }
                    onStay={() => {
                      setCountdown(null)
                      setSuperSlayState({ following: false })
                    }}
                    onGo={fire}
                  />
                )}
              </section>
            ),
            agent: (isActive) => (
              <SuperSlayAgentPanel
                board={board}
                taskId={settings.agentTaskId}
                isActive={isActive}
                isResizing={resizing}
                onPick={(agentTaskId) => update({ agentTaskId })}
                onOpen={openInTab}
                leftOut={
                  !!settings.agentTaskId && settings.leftOutTaskIds.includes(settings.agentTaskId)
                }
                onLeaveOut={(taskId, leave) =>
                  update((s) => ({
                    leftOutTaskIds: toggleLeftOut(s.leftOutTaskIds, taskId, leave)
                  }))
                }
              />
            )
          }}
        />
        {ended && superSlaySessionMinutes(settings) > 0 && session && (
          <SessionOverCard
            minutes={superSlaySessionMinutes(settings)}
            session={session}
            waiting={queueIds.length}
          />
        )}
        {messageOpen && (
          <SuperSlayMessageBar
            board={board}
            taskId={settings.agentTaskId}
            onPick={(agentTaskId) => {
              update({ agentTaskId })
              focusWhenReady(rootRef.current, MESSAGE_FRAME)
            }}
            onShowInPanel={showMessageInPanel}
            onOpen={openInTab}
            onClose={closeMessage}
          />
        )}
      </div>
      <SuperSlayKeysDialog open={keysOpen} onOpenChange={setKeysOpen} />
      <SuperSlayGuide open={guideOpen} onOpenChange={setGuideOpen} corner={corner} />
    </div>
  )
}

/** A task's whole page, held here while SuperSlay shows it or keeps it ready (hidden). */
function CurrentTaskPage({
  taskId,
  isActive,
  isResizing,
  onClose
}: {
  taskId: string
  /** Not a tab in the background. */
  isActive: boolean
  isResizing: boolean
  onClose: () => void
}): React.JSX.Element {
  // SuperSlay takes the page, shown or kept ready: its task's tab is under SuperSlay.
  // Before the place registers (below), so it registers holding it.
  useLayoutEffect(() => requestTaskPage(taskId, PLACE.id), [taskId])
  const page = useTaskPagePlace(taskId, PLACE)
  // SuperSlay covers the window: the task it shows is never better shown elsewhere. The
  // panel back on (T), moved or SuperSlay reopened, it takes the page again from the
  // tab or Portal that took it while the panel was away.
  useEffect(() => requestTaskPage(taskId, PLACE.id), [taskId])
  const inTask = useSuperSlay((s) => s.mode === 'task')
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {page.holds ? (
        // Its panes take focus by themselves only while it shows and the keys are the task's.
        <PaneAutoFocusContext value={inTask && isActive}>
          <ViewTaskPage
            taskId={taskId}
            place={PLACE}
            isActive={isActive}
            isResizing={isResizing}
            titleAccessory={null}
            onClose={onClose}
          />
        </PaneAutoFocusContext>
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

/**
 * Time left in the session; ticks each second and ends the session when it runs out. A
 * press picks the session's length (the setting, also for later sessions), counted from
 * the session's start: a length already over ends the time at once.
 */
function SessionClock({
  session,
  settings,
  onLength
}: {
  session: SuperSlaySession
  settings: SuperSlaySettings
  onLength: (minutes: number) => void
}): React.JSX.Element {
  const now = useNow(1000)
  const minutes = superSlaySessionMinutes(settings)
  const left = sessionLeftMs(session, minutes, now)
  useEffect(() => {
    const act = sessionClockStep(left, session.ended)
    if (act === 'resume') setEnded(false)
    else if (act === 'end') setEnded(true)
  })
  const tone = session.ended
    ? 'text-destructive'
    : left !== null && left <= 5 * 60_000
      ? 'text-warning'
      : 'text-foreground'
  return (
    <DropdownMenu>
      <SuperSlayTip
        tip={
          left === null
            ? 'No session length: SuperSlay runs until you exit. Pick a length'
            : session.ended
              ? 'Time’s up. Pick a longer session to keep going'
              : 'Time left in this session. Pick its length'
        }
      >
        <DropdownMenuTrigger asChild>
          <button
            type="button"
            data-testid="superslay-session-length"
            className="-mx-1.5 inline-flex h-7 items-center rounded-md px-1.5 transition-colors hover:bg-surface-2 hover:text-foreground aria-expanded:bg-surface-2"
          >
            {left === null ? (
              <span className="flex items-center gap-1.5 whitespace-nowrap">
                <Hourglass className="size-3.5" />
                {superSlayLengthLabel(0)}
              </span>
            ) : (
              <Stat
                icon={<Hourglass className="size-3.5" />}
                value={clockText(left)}
                label={session.ended ? 'time’s up' : undefined}
                tone={tone}
                testId="superslay-time-left"
              />
            )}
            <ChevronDown aria-hidden className="ml-1 size-3 text-muted-foreground" />
          </button>
        </DropdownMenuTrigger>
      </SuperSlayTip>
      <DropdownMenuContent align="center" className="w-44">
        <DropdownMenuLabel>Session length</DropdownMenuLabel>
        <DropdownMenuRadioGroup value={String(minutes)} onValueChange={(v) => onLength(Number(v))}>
          {clockLengths(minutes).map((m) => {
            const over = (sessionLeftMs(session, m, now) ?? 1) <= 0
            return (
              <DropdownMenuRadioItem
                key={m}
                value={String(m)}
                data-testid={`superslay-length-${m}`}
              >
                {superSlayLengthLabel(m)}
                {over && <span className="ml-auto text-xs text-muted-foreground">up now</span>}
              </DropdownMenuRadioItem>
            )
          })}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

/** The lengths the clock offers, with the one set in Settings › Rest if it is not among them. */
const clockLengths = (minutes: number): number[] =>
  SUPERSLAY_SESSION_LENGTHS.includes(minutes)
    ? [...SUPERSLAY_SESSION_LENGTHS]
    : [...SUPERSLAY_SESSION_LENGTHS, minutes].sort((a, b) => a - b)

function SuperSlayMenu({
  settings,
  following,
  hasPrev,
  hasNext,
  current,
  onPrev,
  onNext,
  onAdvance,
  onOrder,
  onTimeline,
  onSpotlight,
  onKeys,
  onGuide,
  canMarkDone,
  onMarkDone,
  onOpenTask
}: {
  settings: SuperSlaySettings
  /** False after Stay: no way of moving on is ticked until you move yourself. */
  following: boolean
  hasPrev: boolean
  hasNext: boolean
  current: Task | null
  onPrev: () => void
  onNext: () => void
  onAdvance: (advance: SuperSlayAdvance) => void
  onOrder: (order: SuperSlayOrder) => void
  onTimeline: () => void
  onSpotlight: () => void
  onKeys: () => void
  onGuide: () => void
  /** The shown page offers Done. */
  canMarkDone: boolean
  onMarkDone: () => void
  onOpenTask: () => void
}): React.JSX.Element {
  const prevKeys = useShortcutDisplay('superslay-prev')
  const nextKeys = useShortcutDisplay('superslay-next')
  const openKeys = useShortcutDisplay('superslay-open-task')
  const doneKeys = useShortcutDisplay('complete-close-tab')
  return (
    <DropdownMenu>
      <SuperSlayTip tip="More: moving on, order, shortcuts, settings">
        <DropdownMenuTrigger asChild>
          <button
            type="button"
            aria-label="SuperSlay menu"
            data-testid="superslay-menu"
            className="grid size-7 shrink-0 place-items-center rounded-md bg-surface-1 text-muted-foreground transition-colors hover:bg-surface-2 hover:text-foreground aria-expanded:bg-surface-2 aria-expanded:text-foreground"
          >
            <Ellipsis className="size-4" />
          </button>
        </DropdownMenuTrigger>
      </SuperSlayTip>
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
        <DropdownMenuLabel>
          Move on after you reply
          {!following && <span className="ml-1 font-normal text-muted-foreground">· Staying</span>}
        </DropdownMenuLabel>
        <DropdownMenuRadioGroup
          value={following ? settings.advance : ''}
          onValueChange={(v) => onAdvance(v as SuperSlayAdvance)}
        >
          {SUPERSLAY_ADVANCES.map((a) => (
            <DropdownMenuRadioItem
              key={a.key}
              value={a.key}
              data-testid={`superslay-advance-${a.key}`}
            >
              {a.label}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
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
          checked={
            !settings.spotlight && superSlayPanelsOnScreen(settings.layout).includes('timeline')
          }
          onCheckedChange={onTimeline}
          data-testid="superslay-timeline-toggle"
        >
          Timeline
        </DropdownMenuCheckboxItem>
        <DropdownMenuCheckboxItem
          checked={settings.spotlight}
          onCheckedChange={onSpotlight}
          data-testid="superslay-spotlight-toggle"
        >
          Spotlight
          <DropdownMenuShortcut>S</DropdownMenuShortcut>
        </DropdownMenuCheckboxItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={onKeys} data-testid="superslay-shortcuts">
          <Keyboard />
          <span>Shortcuts</span>
          <DropdownMenuShortcut>?</DropdownMenuShortcut>
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={onGuide} data-testid="superslay-guide-menu">
          <CircleHelp />
          <span>How SuperSlay works</span>
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={openSuperSlaySettings} data-testid="superslay-settings">
          <Settings />
          <span>SuperSlay settings…</span>
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem
          disabled={!canMarkDone}
          onSelect={onMarkDone}
          data-testid="superslay-mark-done"
        >
          <CircleCheck />
          <span>Mark task done</span>
          {doneKeys && <DropdownMenuShortcut>{doneKeys}</DropdownMenuShortcut>}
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
      <SuperSlayTip tip="Stay on this task: no moving on until you move yourself" side="top">
        <button
          type="button"
          onClick={onStay}
          data-testid="superslay-stay"
          className="inline-flex h-7 items-center rounded-md border border-border bg-surface-1 px-2 text-xs hover:bg-accent"
        >
          Stay
        </button>
      </SuperSlayTip>
      <SuperSlayTip tip="Go to the next task now" side="top">
        <button
          type="button"
          onClick={onGo}
          data-testid="superslay-go"
          className="inline-flex h-7 items-center rounded-md bg-warning/15 px-2 text-xs text-warning hover:bg-warning/25"
        >
          Go
        </button>
      </SuperSlayTip>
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
        <SuperSlayTip tip="End the session and exit SuperSlay">
          <button
            type="button"
            onClick={closeSuperSlay}
            data-testid="superslay-end-session"
            className="inline-flex h-7 items-center rounded-md px-2.5 text-xs font-medium text-muted-foreground hover:bg-accent/50 hover:text-foreground"
          >
            End session
          </button>
        </SuperSlayTip>
        <SuperSlayTip tip={`Another ${minutes} minutes, same session`}>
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
        </SuperSlayTip>
      </div>
    </div>
  )
}
