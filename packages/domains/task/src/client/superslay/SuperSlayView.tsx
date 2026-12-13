import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode
} from 'react'
import {
  ChevronLeft,
  ChevronRight,
  CircleCheck,
  CircleHelp,
  CornerUpLeft,
  Ellipsis,
  ExternalLink,
  Keyboard,
  LogOut,
  ScanEye,
  Settings,
  Sword
} from 'lucide-react'
import { PaneAutoFocusContext, ShowLatestContext } from '@slayzone/task-terminals'
import { reportsOnlyRealTurns } from '@slayzone/terminal-contracts'
import {
  answeredElsewhere,
  nextInQueue,
  prevInQueue,
  showSuperSlayPanel,
  shownFate,
  superSlayStep,
  startTally,
  SUPERSLAY_ADVANCES,
  SUPERSLAY_COUNTDOWN_MS,
  SUPERSLAY_ORDERS,
  superSlaySessionMinutes,
  superSlayInstanceId,
  superSlayPanelsOnScreen,
  superSlayProjectIds,
  tallySession,
  toggleSuperSlayPanel,
  useTabStore,
  waitedOrder,
  toggleLeftOut,
  withWaitedOrder,
  isSuperSlayConfirmAction,
  type SuperSlayAdvance,
  type SuperSlayCountdown,
  type SuperSlayOrder,
  type SuperSlayPanel,
  type SuperSlaySettings,
  type SuperSlaySlideStyle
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
import { useClientHostEvent } from '@slayzone/transport/client'
import { somethingAbove } from '../keysAbove'
import { useTRPCClient } from '../trpc'
import { focusTaskPage } from '../taskPageFocus'
import { useClaimTaskKeys } from '../taskKeysOwner'
import { ViewTaskPage } from '../views/viewInjected'
import { SuperSlayAgentPanel } from './SuperSlayAgentPanel'
import { SuperSlayCorner } from './SuperSlayCorner'
import { SuperSlayConfirmDialog, type SuperSlayConfirmRequest } from './SuperSlayConfirmDialog'
import { SuperSlayGuide } from './SuperSlayGuide'
import { Dot, PANEL_TOGGLES, panelToggleClass, Stat } from './SuperSlayHeaderParts'
import { SuperSlayKeysDialog } from './SuperSlayKeysDialog'
import { SuperSlayTriage, type SuperSlayTriageActions } from './SuperSlayTriage'
import { SuperSlayLayout } from './SuperSlayLayout'
import { SuperSlayMessageBar } from './SuperSlayMessageBar'
import { SuperSlayQueuePanel } from './SuperSlayQueuePanel'
import { BreakPill, BreakScreen, NextEvent, RestMeter, useBreakOffer } from './SuperSlayRest'
import { smartChipsOf } from './smartChips'
import {
  createSuperSlayPageBridge,
  SuperSlayPageContext,
  type SuperSlayPageAction
} from './superSlayPage'
import {
  playSuperSlaySlide,
  prefersReducedMotion,
  superSlaySlideOf,
  type SuperSlaySlide
} from './superSlaySlide'
import { SuperSlayTaskActions } from './SuperSlayTaskActions'
import { SuperSlayVictory } from './SuperSlayVictory'
import { nextVictoryLook } from './superSlayVictoryRules'
import { unblockTask, unsnoozeTask } from './taskWake'
import type { TaskChange } from './taskChange'
import { SuperSlayTip } from './SuperSlayTip'
import {
  showSuperSlayToast,
  superSlayActionText,
  superSlayChangeText,
  type SuperSlayToastKind
} from './superSlayToast'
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
  type SuperSlayMode
} from './superSlayStore'
import type { SuperSlayBoard, SuperSlayData } from './useSuperSlayData'
import type { SuperSlaySettingsPatch } from './useSuperSlaySettings'
import type { RestControls } from './useRest'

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
  /** Breaks: the meter, the one due, the one being taken (`useRest`). */
  rest: RestControls
  /** What Triage mode does on a task's hub (the app's); absent: no Triage mode. */
  triage?: SuperSlayTriageActions
}

/** Enter or leave Triage mode (I): the Inbox instead of the queue. */
function setTriaging(triaging: boolean): void {
  setSuperSlayState({ triaging, mode: 'control' })
}

/** The task's panel frame (the layout's), which the keys go into. */
const TASK_FRAME = `[data-panel-id="${superSlayInstanceId('task')}"]`
/** The task page on screen in the task panel (`superslay-task`). */
const SHOWN_PAGE = '[data-testid="superslay-task"]'
/** The Agent panel's frame, whose composer M gives the line to. */
const AGENT_FRAME = `[data-panel-id="${superSlayInstanceId('agent')}"]`
/** The message window (M), whose composer takes the keys as it opens. */
const MESSAGE_FRAME = '[data-testid="superslay-message"]'

/** A page with a keyboard of its own in SuperSlay's DOM (a browser view is not in it). */
const FRAME_OWNER = 'iframe, webview'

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
 * Focused (Settings › SuperSlay › Tasks start): the keys into `taskId`'s page (in
 * SuperSlay `root`) once it is on screen with something to type in. Gives up when the
 * keys went elsewhere (⇧Esc, a press outside, another task, a control of SuperSlay's, a
 * dialog); nothing to type in by then: back on SuperSlay, as unfocused.
 */
function focusWhenShown(root: Element | null, taskId: string): void {
  let frames = 0
  const tryFocus = (): void => {
    const { currentId, mode } = getSuperSlayState()
    if (currentId !== taskId || mode !== 'task' || somethingAbove()) return
    const panel = root?.querySelector(TASK_FRAME)
    const page = panel?.querySelector(SHOWN_PAGE)
    const active = document.activeElement
    if (page?.getAttribute('data-task-id') === taskId) {
      if (page.contains(active)) return
      focusTaskPage(page)
      if (page.contains(document.activeElement)) return
    }
    const parked = !active || active === document.body || active === root
    if (!parked && !panel?.contains(active)) return
    if (++frames <= 120) requestAnimationFrame(tryFocus)
    else setSuperSlayState({ mode: 'control' })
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
 * focused, however you got to it — or, with Tasks start: Focused, in the task (its
 * question, chat or terminal) as it shows. On SuperSlay single keys steer: J / K, the
 * header's task actions (A acknowledge, H snooze, B blocked, D done), Q T G L the panels,
 * O open the task's tab, M message your orchestrator (the Agent panel's task), ⏎ into the
 * task (or the control it has keyboard focus on), ? the shortcuts, Esc exit; the Unfocus
 * key does nothing there, and no other key reaches the task. ⌘[ ⌘] ⌘O and ⌘⇧D (mark the task done) work in
 * both modes. In the task (after ⏎ or a click in it) every key is the task's but Unfocus
 * (⇧Esc), which only comes back (never goes in), and ⌘⇧O, the message window; a press
 * anywhere outside the task comes back too. The glow behind the panels is
 * the task's project color, brighter while the keys are the task's.
 */
export function SuperSlayView({
  board,
  data,
  settings,
  update,
  usage,
  rest,
  triage
}: SuperSlayViewProps): React.JSX.Element {
  const currentId = useSuperSlay((s) => s.currentId)
  // Triage mode: the Inbox one by one; it takes the keys (`SuperSlayTriage`).
  const triaging = useSuperSlay((s) => s.triaging) && !!triage
  const following = useSuperSlay((s) => s.following)
  const session = useSuperSlay((s) => s.session)
  const mode = useSuperSlay((s) => s.mode)
  const corner = useSuperSlay((s) => s.corner)
  // All slain: the last victory and since when the queue is empty.
  const victory = useSuperSlay((s) => s.victory)
  const emptySince = useSuperSlay((s) => s.emptySince)
  const queueIds = data.queue.map((w) => w.task.id)
  const current = currentId ? (board.tasks.find((t) => t.id === currentId) ?? null) : null
  const nextId = nextInQueue(queueIds, currentId)
  const prevId = prevInQueue(queueIds, currentId)
  // A move slides (`superSlaySlide.ts`): the page shown before stays on screen, inert,
  // while it goes out and the new one comes in; then it hides as any page not shown.
  const slide = useSuperSlay((s) => s.slide)
  // Every show (entering, a move, a pick, an undo) is a new one: the agent shown — the
  // task's, the Agent panel's — goes to its latest message or line (`ShowLatestContext`).
  const lastShownAt = useSuperSlay((s) => s.shownAt)
  const showLatestKey = `show:${lastShownAt}`
  const [shownBefore, setShownBefore] = useState(currentId)
  const [leaving, setLeaving] = useState<Leaving | null>(null)
  if (currentId !== shownBefore) {
    setShownBefore(currentId)
    const style = settings.slide
    setLeaving(
      shownBefore && currentId && slide && style !== 'off'
        ? { id: shownBefore, to: currentId, slide, style }
        : null
    )
  }
  // The pages a move can go to next (J, K, moving on to the first in line) stay mounted,
  // hidden: a move then only swaps which page shows. Which ones are mounted follows a
  // move once the browser is idle — not in the frames right after it (a deferred render
  // still landed there), so a quick next move is not held up by a page mounting.
  const neighbours = useLagWhileHidden(
    [nextId, prevId, nextInQueue(queueIds, null)].filter(Boolean).join(' '),
    false
  )
  const pageIds = [...new Set([currentId, leaving?.id, ...neighbours.split(' ')])]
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
  // The width the shown page reads best at (its agent alone): the spotlight's; else full.
  const pageWidth = useSyncExternalStore(page.subscribe, page.width)
  const rootRef = useRef<HTMLDivElement>(null)
  const trpcClient = useTRPCClient()
  // How focus last came to a control of SuperSlay's: by keyboard (Tab), so ⏎ presses it,
  // or by a click, so ⏎ stays SuperSlay's. A press in progress marks the next focus.
  const pressing = useRef(false)
  const keyboardFocus = useRef<Element | null>(null)
  // A browser view (its own web contents) holds the keyboard: the app relayed its focus.
  const viewHasKeys = useRef(false)
  // Presses the task's own page saw (`pressed`), a popup it opened included.
  const [pressesInTask] = useState(() => new WeakSet<Event>())
  const taskPanel = (): Element | null => rootRef.current?.querySelector(TASK_FRAME) ?? null
  // The page on screen in the task panel (its neighbours stay mounted there, hidden).
  const shownPage = (): Element | null => taskPanel()?.querySelector(SHOWN_PAGE) ?? null

  // Focus to SuperSlay, from a task page (the one going out of sight) or from nowhere.
  // `entering`: from anywhere outside it too (the tab under it). A control of its own
  // (the Agent panel's chat, the message bar, a queue row) keeps it, as does Settings.
  // False: the keys stay where they are.
  const takeKeys = (entering: boolean): boolean => {
    const root = rootRef.current
    const active = document.activeElement
    const nowhere = !active || active === document.body
    const outside = !root?.contains(active) && !somethingAbove()
    if (!root || !(nowhere || taskPanel()?.contains(active) || (entering && outside))) return false
    root.focus({ preventScroll: true })
    return true
  }
  // A task shows unfocused (the keys SuperSlay's until ⏎) or, set so, focused.
  // `via`: how you got there, for the history (none: entering, an undo showing its task).
  const goTo = useStableCallback(
    (taskId: string | null, entering?: boolean, via?: SuperSlayShowVia): void => {
      const { currentId: fromId, victory } = getSuperSlayState()
      if (via && taskId && taskId !== fromId) logSuperSlayShow(taskId, via)
      setCountdown(null)
      if (taskId) requestTaskPage(taskId, PLACE.id)
      // Off the page going away first; focused, then into the one coming in — from the
      // row you picked it by too (a press on the queue or the history).
      const taken = takeKeys(!!entering)
      const focused =
        settings.taskFocus === 'focused' &&
        !!taskId &&
        (taken || (via === 'pick' && !somethingAbove()))
      const now = Date.now()
      // None left: the queue is empty from now; the last one leaving is the victory.
      const emptied = !taskId && (!!fromId || !!entering)
      const won = !taskId && !!fromId && !entering
      setSuperSlayState({
        currentId: taskId,
        ...(emptied ? { emptySince: now } : {}),
        ...(won ? { victory: { at: now, look: nextVictoryLook(victory?.look ?? null) } } : {}),
        // Entering does not slide; a move with no way of its own (Z showing a task) is an undo.
        slide:
          entering || settings.slide === 'off' || prefersReducedMotion()
            ? null
            : superSlaySlideOf({ queueIds, fromId, toId: taskId, via: via ?? 'undo' }),
        following: true,
        touchedId: null,
        queuedId: taskId && queueIds.includes(taskId) ? taskId : null,
        shownAt: now,
        mode: focused ? 'task' : 'control'
      })
      if (focused) {
        if (!taken) rootRef.current?.focus({ preventScroll: true })
        focusWhenShown(rootRef.current, taskId)
      }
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
  // Out of the task, the keys back to SuperSlay (what ⇧Esc does, and a press anywhere outside
  // the task). A browser view holding the keyboard gives it back to the app first; then
  // SuperSlay itself takes focus (`focusSuperSlay`: ⇧Esc), or what was pressed does.
  const leaveTask = useStableCallback((fromView: boolean, focusSuperSlay: boolean): void => {
    setMode('control')
    if (!fromView) return
    viewHasKeys.current = false
    void trpcClient.app.window.focusRenderer
      .mutate()
      .catch(() => undefined)
      .then(() => {
        if (focusSuperSlay) rootRef.current?.focus({ preventScroll: true })
      })
  })
  // A press reaching SuperSlay, once every handler under it has had it: in the task (its
  // panel, or a popup its page opened, a portal outside it in the DOM) it hands the task
  // the keys; anywhere else (the header and its controls, a panel, the background) it
  // leaves the task. The OS never hands over a press on the header's empty stretches, the
  // window's drag region: dragging the window by them leaves it (`window-will-move`).
  const pressed = useStableCallback((press: Event, target: Element): void => {
    if (target.closest(TASK_FRAME) || pressesInTask.has(press)) {
      if (getSuperSlayState().mode !== 'task') setSuperSlayState({ mode: 'task' })
    } else if (getSuperSlayState().mode === 'task') leaveTask(viewHasKeys.current, false)
    else if (taskPanel()?.contains(document.activeElement)) setMode('control')
  })
  // The window dragged (by the header's empty stretches, whose presses never come here):
  // out of the task too.
  useClientHostEvent('window-will-move', () => {
    if (getSuperSlayState().mode === 'task') leaveTask(viewHasKeys.current, true)
  })
  // A page with a keyboard of its own (`el`: its panel, iframe or <webview>) took it.
  const keyboardTaken = useStableCallback((el: Element): void => {
    const inTask = !!el.closest(TASK_FRAME)
    if (inTask !== (getSuperSlayState().mode === 'task'))
      setSuperSlayState({ mode: inTask ? 'task' : 'control' })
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

  // The slide of a move, on the two pages (the old one stays mounted until it ends).
  useLayoutEffect(() => {
    if (!leaving) return
    const pageOf = (id: string): HTMLElement | null =>
      taskPanel()?.querySelector<HTMLElement>(`[data-superslay-page="${CSS.escape(id)}"]`) ?? null
    return playSuperSlaySlide(
      leaving.slide,
      leaving.style,
      pageOf(leaving.id),
      pageOf(leaving.to),
      () => setLeaving((l) => (l === leaving ? null : l))
    )
  }, [leaving])

  // The session's count of slain and done tasks, after every change of the board.
  useEffect(() => {
    const { session: s, currentId: id, touchedId } = getSuperSlayState()
    if (!s) return
    const snapshot = data.snapshot()
    const untouched = id !== touchedId ? id : null
    const tally = s.tally ? tallySession(s.tally, snapshot, untouched) : startTally(snapshot)
    if (tally !== s.tally) setSuperSlayState({ session: { ...s, tally } })
  })

  const titleOf = (taskId: string): string => board.tasks.find((t) => t.id === taskId)?.title ?? ''
  // A line on what you just did (one toast: each replaces the last).
  const say = (kind: SuperSlayToastKind, taskId: string, undo?: () => void): void =>
    showSuperSlayToast(superSlayActionText({ kind, title: titleOf(taskId), now: new Date() }), {
      undo
    })

  // What an action changed goes to the history (Z undoes it), and a toast says it.
  const announce = (
    change: TaskChange,
    sessionId: string | undefined,
    fallbackTitle = ''
  ): void => {
    const title = titleOf(change.taskId) || fallbackTitle
    const entryId = logSuperSlayChange(change, title, sessionId)
    const text = superSlayChangeText(change, title, new Date())
    showSuperSlayToast(text, { undo: entryId ? () => void undoSuperSlay(entryId) : undefined })
  }

  // The header's task actions (A H B D): the shown page's own, run as you acting on it.
  // What it changed goes to the history, where Z undoes it — and its toast's Undo.
  // Acknowledge and Done ask first, naming the task (unless turned off): a key pressed
  // as SuperSlay moves on would otherwise land on the next task unseen. The action asks
  // when nothing else does (Done not while the Complete dialog asks: it confirms itself).
  const asking = useRef<SuperSlayAsk | null>(null)
  const [confirming, setConfirming] = useState<SuperSlayAsk | null>(null)
  const answerAsk = useStableCallback((yes: boolean): void => {
    const ask = asking.current
    asking.current = null
    setConfirming(null)
    ask?.answer(yes)
  })
  const ask = useStableCallback(
    (request: SuperSlayConfirmRequest): Promise<boolean> =>
      new Promise((answer) => {
        answerAsk(false)
        // Moved on while the action got ready to ask: not this task's to answer.
        if (getSuperSlayState().currentId !== request.taskId) return answer(false)
        asking.current = { ...request, answer }
        setConfirming(asking.current)
      })
  )
  // The task shown changed under the question (moved on, the task left): cancelled.
  useEffect(() => {
    if (confirming && confirming.taskId !== currentId) answerAsk(false)
  }, [confirming, currentId, answerAsk])
  useEffect(() => () => answerAsk(false), [answerAsk])
  const runAction = useStableCallback((action: SuperSlayPageAction): void => {
    touch()
    const sessionId = getSuperSlayState().session?.id
    const shown = current
    const confirm =
      shown && isSuperSlayConfirmAction(action) && settings.confirm[action]
        ? () => ask({ action, taskId: shown.id, title: shown.title })
        : undefined
    const ran = page.run(action, { confirm })
    if (!ran) return
    const shownTitle = shown?.title ?? ''
    void ran.then((change) => {
      if (change) announce(change, sessionId, shownTitle)
    })
  })
  const confirmAction = useStableCallback((dontShowAgain: boolean): void => {
    const ask = asking.current
    if (ask && dontShowAgain) update((s) => ({ confirm: { ...s.confirm, [ask.action]: false } }))
    answerAsk(true)
  })

  // Unsnooze / Unblock (the queue's menu on a snoozed or blocked task): back now.
  const wake = useStableCallback((taskId: string, kind: 'unsnooze' | 'unblock'): void => {
    const task = board.tasks.find((t) => t.id === taskId)
    if (!task) return
    const sessionId = getSuperSlayState().session?.id
    void (kind === 'unsnooze' ? unsnoozeTask(task) : unblockTask(task)).then(
      (change) => announce(change, sessionId),
      () =>
        showSuperSlayToast(
          kind === 'unsnooze' ? "Couldn't unsnooze the task" : "Couldn't unblock the task",
          { error: true }
        )
    )
  })

  // J / K (⌘] ⌘[): on past the task shown, or back to the one before.
  const skip = useStableCallback((): void => {
    if (!nextId) return
    if (currentId) say('skip', currentId)
    goTo(nextId, false, 'next')
  })
  const back = useStableCallback((): void => {
    if (!prevId) return
    say('back', prevId)
    goTo(prevId, false, 'prev')
  })

  // Hide from SuperSlay / Show in SuperSlay (the queue's menu, the Agent panel's ⚡).
  const leaveOut = useStableCallback((taskId: string, leave: boolean): void => {
    const set = (to: boolean): void =>
      update((s) => ({ leftOutTaskIds: toggleLeftOut(s.leftOutTaskIds, taskId, to) }))
    set(leave)
    say(leave ? 'hide' : 'unhide', taskId, () => {
      set(!leave)
      say(leave ? 'unhide' : 'hide', taskId)
    })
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

  // The break due (`rest.due`) and the one it offers; all slain's B takes it, or a
  // plain break when none is due.
  const restDue = rest.due
  const offer = useBreakOffer(restDue)
  const takeBreak = useStableCallback((): void =>
    restDue ? rest.startBreak(offer.pick, restDue) : rest.startBreak(null, null)
  )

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
    // Triage mode has keys of its own (`SuperSlayTriage`).
    if (getSuperSlayState().triaging && triage) return
    if (somethingAbove(e) || isModalDialogOpen(e)) return
    const { isRecording, getKeys } = useShortcutStore.getState()
    if (isRecording) return
    const take = (act: () => void): void => {
      e.preventDefault()
      e.stopPropagation()
      act()
    }
    // On a break SuperSlay's keys rest too; ⏎ or Esc: back to slaying.
    if (rest.onBreak) {
      const plainKey = !e.metaKey && !e.ctrlKey && !e.altKey && !e.shiftKey
      if (plainKey && (e.key === 'Enter' || e.key === 'Escape')) take(rest.endBreak)
      return
    }
    if (matchesShortcut(e, getKeys('superslay-prev'))) return take(back)
    if (matchesShortcut(e, getKeys('superslay-next'))) return take(skip)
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
    // Unfocus (⇧Esc): one way, the keys back to SuperSlay from the task. On SuperSlay it
    // does nothing (⏎ goes in), taken so it reaches nothing under it.
    const unfocus = matchesShortcut(e, getKeys('unfocus'))
    if (getSuperSlayState().mode === 'task') {
      // A forwarded one: the keyboard is a browser view's (its own web contents).
      if (unfocus) return take(() => leaveTask(forwarded, true))
      if (e.key === 'Escape' && messageOpen && !taskPanel()?.contains(document.activeElement))
        return take(closeMessage)
      return
    }
    // From a field of SuperSlay's own (the Agent panel's terminal or chat, after a press
    // there or M): back to SuperSlay. Elsewhere on SuperSlay it does nothing (⏎ goes in).
    if (unfocus) {
      const ownField = !taskPanel()?.contains(e.target as Node) && keyBelongsToFocus(e.target)
      return take(() => {
        if (ownField) rootRef.current?.focus({ preventScroll: true })
      })
    }
    // ⌘Z / ⇧⌘Z: the shared task history. A text field keeps its own undo.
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
      j: skip,
      k: back,
      // Undo the last task action; ⇧Z redoes.
      z: () => void (e.shiftKey ? redoSuperSlay() : undoSuperSlay()),
      o: () => currentId && openInTab(currentId),
      m: openMessage,
      s: toggleSpotlight,
      // Triage mode: the Inbox, one by one.
      i: () => triage && setTriaging(true),
      Enter: () => current && setMode('task'),
      '?': () => setKeysOpen(true)
    }
    // All slain: B is a break (a task's B blocks it; there is none).
    if (!current) keys.b = takeBreak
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
  // A frame taking the keyboard by a press in it: the window blurs, the page still focused
  // (in the frame). Its owner's focusin, which `onFocusCapture` reads, does not always come
  // (not when the frame had it last). Read after every blur listener has run: one releases
  // the element still named focused (`child-frame-focus`), the frame's owner named after.
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined
    const onBlur = (): void => {
      clearTimeout(timer)
      timer = setTimeout(() => {
        const active = document.activeElement
        if (!document.hasFocus() || !active?.matches(FRAME_OWNER)) return
        if (rootRef.current?.contains(active)) keyboardTaken(active)
      })
    }
    window.addEventListener('blur', onBlur)
    return () => {
      clearTimeout(timer)
      window.removeEventListener('blur', onBlur)
    }
  }, [keyboardTaken])
  useEffect(() => {
    window.addEventListener('keydown', onKey, { capture: true })
    return () => window.removeEventListener('keydown', onKey, { capture: true })
  }, [onKey])

  const tally = session?.tally

  // A break due: a pill (nudge), the break screen once you move on from this task, or at once.
  const show = rest.settings.show
  const startBreak = rest.startBreak
  const afterTaskOf = useRef<string | null | undefined>(undefined)
  useEffect(() => {
    if (!restDue || show === 'nudge') {
      afterTaskOf.current = undefined
      return
    }
    if (show === 'after-task') {
      if (afterTaskOf.current === undefined) afterTaskOf.current = currentId
      // Still on the task it came up on: the break waits for you to move on.
      if (currentId && currentId === afterTaskOf.current) return
    }
    afterTaskOf.current = undefined
    startBreak(offer.pick, restDue)
  }, [restDue, show, currentId, offer.pick, startBreak])
  const glow =
    (current && board.projects.find((p) => p.id === current.project_id)?.color) || 'var(--ring)'
  const spotlight = settings.spotlight
  // In the spotlight only the task shows: the toggles say so.
  const shown: SuperSlayPanel[] = spotlight ? ['task'] : superSlayPanelsOnScreen(settings.layout)
  const inTask = mode === 'task'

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
      data-triaging={triaging ? '' : undefined}
      style={{ '--superslay-glow': glow } as React.CSSProperties}
      // A press in the task hands it the keys; anywhere else on SuperSlay takes them back,
      // as ⇧Esc does. Decided once the task's page has seen it too (`pressesInTask`): its
      // capture runs after this one. Back (the Exit button in the task) does it on click.
      onPointerDownCapture={(e) => {
        pressing.current = true
        const target = e.target
        if (!(target instanceof Element)) return
        if (target.closest('[data-testid="superslay-exit"]')) return
        const press = e.nativeEvent
        queueMicrotask(() => pressed(press, target))
      }}
      onFocusCapture={(e) => {
        keyboardFocus.current = pressing.current ? null : e.target
        pressing.current = false
        // A page with a keyboard of its own took it, by a press SuperSlay never sees: a
        // browser view (the app relays it as a made-up focusin on its panel), an iframe or
        // <webview>. In the task: its keys never come here, they are the task's (⇧Esc back).
        // Outside the task: the press left it.
        const relayed = !e.nativeEvent.isTrusted
        viewHasKeys.current = relayed
        if (relayed || e.target.matches(FRAME_OWNER)) keyboardTaken(e.target)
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
            rest={rest}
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
          <RestMeter rest={rest} />
          <NextEvent rest={rest} />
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
          {current && !triaging && (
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
          <Dot />
          <SuperSlayTip
            tip={
              spotlight
                ? 'Spotlight on: the task alone (its agent alone: at a reading width). Off: your panels back'
                : 'Spotlight the task: it alone; its agent alone, centered at a reading width'
            }
            keys="S"
          >
            <button
              type="button"
              aria-pressed={spotlight}
              data-testid="superslay-spotlight"
              onClick={toggleSpotlight}
              className={panelToggleClass(spotlight)}
            >
              <ScanEye className="size-4" />
              <span className="sr-only">Spotlight</span>
            </button>
          </SuperSlayTip>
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
              className="grid size-7 shrink-0 place-items-center rounded-md border border-border bg-surface-1 text-foreground transition-colors hover:bg-accent active:translate-y-px"
            >
              {inTask ? <CornerUpLeft className="size-4" /> : <LogOut className="size-4" />}
              <span className="sr-only">{inTask ? 'Back' : 'Exit'}</span>
            </button>
          </SuperSlayTip>
          <Dot />
          <SuperSlayMenu
            settings={settings}
            following={following}
            hasPrev={!!prevId}
            hasNext={!!nextId}
            current={current}
            onPrev={back}
            onNext={skip}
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
              ? { width: pageWidth === null ? null : pageWidth + TASK_FRAME_BORDER_X }
              : null
          }
          onLeaveSpotlight={() => update({ spotlight: false })}
          projectIds={superSlayProjectIds(settings.conditions)}
          content={{
            queue: () => (
              <SuperSlayQueuePanel
                queue={data.queue}
                working={data.working}
                snoozed={data.snoozed}
                blocked={data.blocked}
                tasks={board.tasks}
                leftOut={data.leftOut}
                onLeaveOut={leaveOut}
                onWake={wake}
                projects={board.projects}
                currentId={currentId}
                order={waitedOrder(settings.sorts)}
                onOrder={(order) => update((s) => ({ sorts: withWaitedOrder(s.sorts, order) }))}
                onPick={(taskId) => goTo(taskId, false, 'pick')}
                chipsOf={smartChipsOf(settings.sorts, data.facts)}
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
                  pressesInTask.add(e.nativeEvent)
                  if (e.target instanceof Element && e.target.closest(ACTING)) touch()
                }}
                className="relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-surface-0"
              >
                {!current && (
                  <div data-testid="superslay-task" className="absolute inset-0 flex flex-col">
                    <SuperSlayVictory
                      victory={victory}
                      emptySince={emptySince}
                      currentTurnEndsAt={data.working.map((t) => t.current_turn_time_estimate_at)}
                      slain={tally?.slain ?? 0}
                      done={tally?.done ?? 0}
                      sessionStartedAt={session?.startedAt ?? null}
                      inbox={triage ? data.inbox.length : 0}
                      breakDue={
                        restDue
                          ? {
                              label: `${offer.pick?.break.name ?? 'Break'} ${offer.pick?.minutes ?? Math.max(1, Math.round(restDue.budget.targetMinutes))} min`,
                              icon: offer.pick?.break.icon ?? null
                            }
                          : null
                      }
                      onBreak={takeBreak}
                      onTriage={() => setTriaging(true)}
                    />
                  </div>
                )}
                {pageIds.map((id) => {
                  const shown = id === current?.id
                  // Going out (the slide): on screen, but nobody's to act on.
                  const going = !shown && id === leaving?.id
                  return (
                    // Every page fills the panel, shown or not: showing one resizes nothing.
                    <div
                      key={id}
                      data-testid={shown ? 'superslay-task' : undefined}
                      data-task-id={shown ? id : undefined}
                      data-superslay-page={id}
                      data-superslay-leaving={going ? '' : undefined}
                      inert={shown ? undefined : true}
                      aria-hidden={going ? true : undefined}
                      className={cn(
                        'absolute inset-0 flex flex-col',
                        going && 'pointer-events-none',
                        !shown && !going && HIDDEN_PANE_CLASS
                      )}
                    >
                      {/* The header's task actions (A H B D) are the shown page's. */}
                      <SuperSlayPageContext value={shown ? page.bridge : null}>
                        {/* Hidden pages share one key: a show re-renders only what it shows or hides. */}
                        <ShowLatestContext value={shown ? showLatestKey : HIDDEN_SHOW}>
                          <CurrentTaskPage
                            taskId={id}
                            isActive={shown && isActive}
                            isResizing={resizing}
                            onClose={closeCurrent}
                          />
                        </ShowLatestContext>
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
                showLatestKey={showLatestKey}
                isActive={isActive}
                isResizing={resizing}
                onPick={(agentTaskId) => update({ agentTaskId })}
                onOpen={openInTab}
                leftOut={
                  !!settings.agentTaskId && settings.leftOutTaskIds.includes(settings.agentTaskId)
                }
                onLeaveOut={leaveOut}
              />
            )
          }}
        />
        {triaging && triage && (
          <SuperSlayTriage
            inbox={data.inbox}
            tasks={board.tasks}
            projects={board.projects}
            actions={triage}
            onOpen={openInTab}
            onExit={() => setTriaging(false)}
          />
        )}
        {restDue && !rest.onBreak && rest.settings.show !== 'right-away' && (
          <BreakPill
            key={`${restDue.reason}:${restDue.options.map((o) => o.break.id).join(' ')}`}
            rest={rest}
            due={restDue}
            offer={offer}
            afterTask={rest.settings.show === 'after-task' && !!currentId}
          />
        )}
        {rest.onBreak && <BreakScreen taking={rest.onBreak} onBack={rest.endBreak} />}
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
      <SuperSlayConfirmDialog
        request={confirming && confirming.taskId === currentId ? confirming : null}
        onConfirm={confirmAction}
        onCancel={() => answerAsk(false)}
      />
      <SuperSlayGuide open={guideOpen} onOpenChange={setGuideOpen} corner={corner} />
    </div>
  )
}

/** A question SuperSlay's confirm dialog asks, and who hears the answer. */
type SuperSlayAsk = SuperSlayConfirmRequest & { answer: (yes: boolean) => void }

/** The show key of the pages not shown (`ShowLatestContext`): one, never a show's. */
const HIDDEN_SHOW = 'hidden'

/** The page going out as another comes in, and which way (`superSlaySlide.ts`). */
interface Leaving {
  id: string
  to: string
  slide: SuperSlaySlide
  style: Exclude<SuperSlaySlideStyle, 'off'>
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
