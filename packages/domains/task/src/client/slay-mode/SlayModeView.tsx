import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode
} from 'react'
import {
  CalendarClock,
  ChevronLeft,
  ChevronRight,
  CircleCheck,
  CircleDashed,
  CircleHelp,
  CornerUpLeft,
  Ellipsis,
  ExternalLink,
  FastForward,
  Flag,
  Hash,
  Hourglass,
  Keyboard,
  ListChecks,
  ListEnd,
  ListRestart,
  LogOut,
  Ruler,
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
  showSlayModePanel,
  shownFate,
  slayModeStep,
  startTally,
  SLAY_MODE_ADVANCES,
  SLAY_MODE_COUNTDOWN_MS,
  SLAY_MODE_ORDERS,
  slayModeSessionMinutes,
  slayModeInstanceId,
  slayModePanelsOnScreen,
  slayModeProjectIds,
  tallySession,
  toggleSlayModePanel,
  useTabStore,
  waitedOrder,
  toggleLeftOut,
  withWaitedOrder,
  isSlayModeConfirmAction,
  type SlayModeAdvance,
  type SlayModeCountdown,
  type SlayModeOrder,
  type SlayModePanel,
  type SlayModeSettings,
  type SlayModeSlideStyle
} from '@slayzone/tabs-state'
import { backToTodoTarget, type Task } from '@slayzone/task-contracts'
import { parseEstimateScale } from '@slayzone/projects-contracts'
import {
  buildStatusOptions,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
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
import { useSlayModeFocus } from './useSlayModeFocus'
import { useClaimTaskKeys } from '../taskKeysOwner'
import { ViewTaskPage } from '../views/viewInjected'
import { SlayModeAgentPanel } from './SlayModeAgentPanel'
import { SlayModeCorner } from './SlayModeCorner'
import { SlayModeConfirmDialog, type SlayModeConfirmRequest } from './SlayModeConfirmDialog'
import { SlayModeGuide } from './SlayModeGuide'
import { Dot, PANEL_TOGGLES, panelToggleClass, Stat } from './SlayModeHeaderParts'
import { SlayModeKeysDialog } from './SlayModeKeysDialog'
import { SlayModeTriage, type SlayModeTriageActions } from './SlayModeTriage'
import { SlayModeRefine } from './SlayModeRefine'
import { SlayModeLayout } from './SlayModeLayout'
import { SlayModeMessageBar } from './SlayModeMessageBar'
import { SlayModeQueuePanel } from './SlayModeQueuePanel'
import {
  QueueSelectionActions,
  QueueSelectionDialogs,
  useQueueSelection
} from './SlayModeQueueSelection'
import { BreakPill, BreakScreen, NextEvent, RestMeter, useBreakOffer } from './SlayModeRest'
import { smartChipsOf } from './smartChips'
import {
  ACTION_KEYS,
  createSlayModePageBridge,
  SlayModePageContext,
  type SlayModePageAction
} from './slayModePage'
import {
  playSlayModeSlide,
  prefersReducedMotion,
  slayModeSlideOf,
  type SlayModeSlide
} from './slayModeSlide'
import { SlayModeTaskActions } from './SlayModeTaskActions'
import { SlayModeTriageTaskActions, triageTaskKey } from './SlayModeTriageTaskActions'
import { useSlayModeTriageTask } from './useSlayModeTriageTask'
import { SlayModeVictory } from './SlayModeVictory'
import { nextVictoryLook } from './slayModeVictoryRules'
import { unblockTask, unsnoozeTask } from './taskWake'
import { TASK_EDIT_LABEL, type TaskChange, type TaskEditField } from './taskChange'
import { taskFieldValue } from './useTaskFieldEdits'
import { SlayModeTip } from './SlayModeTip'
import {
  showSlayModeToast,
  slayModeActionText,
  slayModeChangeText,
  type SlayModeToastKind
} from './slayModeToast'
import type { SlayModeShowVia } from '@slayzone/history/shared'
import { SlayModeHistoryPanel } from './SlayModeHistoryPanel'
import {
  logSlayModeChange,
  logSlayModeQueueChange,
  logSlayModeShow,
  noteSlayModeSettings,
  redoSlayMode,
  setSlayModeHistoryHost,
  undoSlayMode
} from './slayModeHistory'
import {
  clearNotNow,
  closeSlayMode,
  getSlayModeState,
  setNotNow,
  setSlayModeState,
  useSlayMode,
  type SlayModeFocus
} from './slayModeStore'
import type { SlayModeBoard, SlayModeData } from './useSlayModeData'
import type { SlayModeSettingsPatch } from './useSlayModeSettings'
import type { RestControls } from './useRest'

/** Where Slay Mode shows a task's page (taskPagePlace.ts): one place per window. */
const PLACE = { id: 'slay-mode', label: 'Slay Mode' }

/** What ⏎ presses when it has focus (keyboard focus on a button, a link, a menu item). */
const PRESSABLE =
  'button, a[href], summary, [role="button"], [role="link"], [role="menuitem"], ' +
  '[role="option"], [role="tab"], [role="checkbox"], [role="switch"], [role="radio"]'

/** Esc there is theirs: a terminal (it interrupts the agent), an editor, a text field. */
function keyBelongsToFocus(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false
  return (
    isTextEntryElement(target) ||
    !!target.closest(
      '.xterm, [contenteditable="true"], .cm-editor, [data-panel-id="editor"], [data-question-composer], [data-prompt-dock]'
    )
  )
}

/** What, pressed on a task's page, is acting on it (answering an ask, sending). */
const ACTING =
  'button, a[href], input, select, [role="button"], [role="option"], [role="menuitem"], [role="radio"], [role="checkbox"]'

/** Leave Slay Mode and show `taskId` in its tab. */
function openInTab(taskId: string): void {
  requestTaskPage(taskId, TASK_TAB_PLACE.id)
  useTabStore.getState().openTask(taskId)
  closeSlayMode()
}

function openSlayModeSettings(): void {
  window.dispatchEvent(
    new CustomEvent('open-settings', { detail: { kind: 'prefs', page: 'slay-mode' } })
  )
}

export interface SlayModeViewProps {
  board: SlayModeBoard
  data: SlayModeData
  settings: SlayModeSettings
  update: (patch: SlayModeSettingsPatch) => void
  /** The shell's rate limit bars, shown right of the title. */
  usage?: ReactNode
  /** Breaks: the meter, the one due, the one being taken (`useRest`). */
  rest: RestControls
  /** What Triage mode does on a task's hub (the app's); absent: no Triage mode. */
  triage?: SlayModeTriageActions
}

/** Enter or leave Triage mode (I): tasks in triage instead of the queue. */
function setTriaging(triaging: boolean): void {
  setSlayModeState({ triaging, mode: 'control', ...(triaging ? { refining: null } : {}) })
}

/**
 * Enter Refine mode (F, or by itself: `auto`) or leave it. Left on an empty queue, it
 * doesn't open by itself again until the queue fills and empties anew (`refineLeftAt`).
 */
function setRefining(refining: 'key' | 'auto' | null): void {
  setSlayModeState(
    refining
      ? { refining, triaging: false, mode: 'control' }
      : { refining: null, refineLeftAt: getSlayModeState().emptySince }
  )
}

/** All slain: Refine opens by itself this long after (the celebration plays first). */
const REFINE_AUTO_DELAY_MS = 4000

/** The task's panel frame (the layout's), which the keys go into. */
const TASK_FRAME = `[data-panel-id="${slayModeInstanceId('task')}"]`
/** The task page on screen in the task panel (`slay-mode-task`). */
const SHOWN_PAGE = '[data-testid="slay-mode-task"]'
/** The Agent panel's frame, whose composer M gives the line to. */
const AGENT_FRAME = `[data-panel-id="${slayModeInstanceId('agent')}"]`
/** The message window (M), whose composer takes the keys as it opens. */
const MESSAGE_FRAME = '[data-testid="slay-mode-message"]'

/** A page with a keyboard of its own in Slay Mode's DOM (a browser view is not in it). */
const FRAME_OWNER = 'iframe, webview'

/** The task frame's border across (border-3, both sides): the spotlight adds it to the page's width. */
const TASK_FRAME_BORDER_X = 6

/** The task's fields in the ⋯ menu, in order, with their keys. */
const TASK_EDIT_FIELDS: readonly TaskEditField[] = ['priority', 'size', 'status', 'tags', 'due']
const FIELD_MENU: Record<TaskEditField, { icon: ReactNode; key: string }> = {
  priority: { icon: <Flag />, key: 'P' },
  size: { icon: <Ruler />, key: 'X' },
  status: { icon: <CircleDashed />, key: 'C' },
  tags: { icon: <Hash />, key: '#' },
  due: { icon: <CalendarClock />, key: 'U' }
}

const PANEL_KEYS: Record<string, SlayModePanel> = {
  q: 'queue',
  t: 'task',
  g: 'agent',
  l: 'timeline',
  e: 'history'
}

/**
 * Slay Mode, open: the window taken over by the tasks waiting on you, one whole task page
 * at a time, beside the queue, an agent of your choosing and (when shown) the Timeline —
 * panels you move, resize and switch on and off. Answer the task and it is slain;
 * Slay Mode moves on as "Move on after you reply" says.
 *
 * Keys come in two modes. Every task shows on Slay Mode's (control), nothing on its page
 * focused, however you got to it — or, with Tasks start: Focused, in the task (its
 * question, chat or terminal) as it shows. On Slay Mode single keys steer: J / K, the
 * header's task actions (A back to Todo, H snooze, B blocked, D done), Q T G L the panels,
 * O open the task's tab, M message your orchestrator (the Agent panel's task), ⏎ into the
 * task (or the control it has keyboard focus on), ? the shortcuts, Esc exit; the Unfocus
 * key does nothing there, and no other key reaches the task. ⌘[ ⌘] ⌘⇧O and ⌘⇧D (mark the task done) work in
 * both modes. In the task (after ⏎ or a click in it) every key is the task's but Unfocus
 * (⇧Esc), which only comes back (never goes in), and ⌘O, the message window; a press
 * anywhere outside the task comes back too. The glow behind the panels is
 * the task's project color, brighter while the keys are the task's.
 */
export function SlayModeView({
  board,
  data,
  settings,
  update,
  usage,
  rest,
  triage
}: SlayModeViewProps): React.JSX.Element {
  const spotlight = settings.spotlight
  // In the spotlight only the task shows: the toggles say so.
  const shown: SlayModePanel[] = spotlight ? ['task'] : slayModePanelsOnScreen(settings.layout)
  const taskShown = shown.includes('task')
  const currentId = useSlayMode((s) => s.currentId)
  // Triage mode: tasks in triage, one by one; it takes the keys (`SlayModeTriage`).
  const triaging = useSlayMode((s) => s.triaging) && !!triage
  // Refine mode: Todo, then Backlog, one by one; it takes the keys (`SlayModeRefine`).
  const refining = useSlayMode((s) => s.refining)
  const refineId = useSlayMode((s) => s.refineId)
  const refineLeftAt = useSlayMode((s) => s.refineLeftAt)
  const following = useSlayMode((s) => s.following)
  const session = useSlayMode((s) => s.session)
  const mode = useSlayMode((s) => s.mode)
  const corner = useSlayMode((s) => s.corner)
  // All slain: the last victory and since when the queue is empty.
  const victory = useSlayMode((s) => s.victory)
  const emptySince = useSlayMode((s) => s.emptySince)
  const queueIds = data.queue.map((w) => w.task.id)
  const current = currentId ? (board.tasks.find((t) => t.id === currentId) ?? null) : null
  /** The Todo column Back to Todo moves `task` to, by name (`backToTodoTarget`). */
  const todoLabelOf = (task: Task): string | undefined =>
    backToTodoTarget(
      task.status,
      board.projects.find((p) => p.id === task.project_id)?.columns_config
    )?.label
  const nextId = nextInQueue(queueIds, currentId)
  const prevId = prevInQueue(queueIds, currentId)
  const canSetAside = !!current && queueIds.includes(current.id)
  // A move slides (`slayModeSlide.ts`): the page shown before stays on screen, inert,
  // while it goes out and the new one comes in; then it hides as any page not shown.
  const slide = useSlayMode((s) => s.slide)
  // Every show (entering, a move, a pick, an undo) is a new one: the agent shown — the
  // task's, the Agent panel's — goes to its latest message or line (`ShowLatestContext`).
  const lastShownAt = useSlayMode((s) => s.shownAt)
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
  // The task keys are the shown page's, not those of the tab under Slay Mode.
  useClaimTaskKeys(PLACE.id)
  // "After 3 s": the task left the queue and Slay Mode moves on unless you stay.
  const [countdown, setCountdown] = useState<SlayModeCountdown | null>(null)
  const [keysOpen, setKeysOpen] = useState(false)
  // How Slay Mode works (the ? button): the loop, step by step.
  const [guideOpen, setGuideOpen] = useState(false)
  // The message window (M, ⌘O): a line to the Agent panel's task while that panel is off.
  const [messageOpen, setMessageOpen] = useState(false)
  const [resizing, setResizing] = useState(false)
  // The shown page's task actions, held in the header (A H B D).
  const [page] = useState(createSlayModePageBridge)
  const available = useSyncExternalStore(page.subscribe, page.available)
  // The task's fields as the ⋯ menu shows them beside their items.
  const currentProject = current ? board.projects.find((p) => p.id === current.project_id) : null
  const fieldValues: Partial<Record<TaskEditField, string>> = {}
  if (current) {
    const of = {
      statusOptions: buildStatusOptions(currentProject?.columns_config),
      estimateScale: parseEstimateScale(currentProject?.estimate_scale),
      taskTagIds: board.taskTags?.get(current.id) ?? []
    }
    for (const field of TASK_EDIT_FIELDS) fieldValues[field] = taskFieldValue(field, current, of)
  }
  // The width the shown page reads best at (its agent alone): the spotlight's; else full.
  const pageWidth = useSyncExternalStore(page.subscribe, page.width)
  const rootRef = useRef<HTMLDivElement>(null)
  const trpcClient = useTRPCClient()
  const { cancelFocus, focusWhenReady } = useSlayModeFocus(rootRef)
  // How focus last came to a control of Slay Mode's: by keyboard (Tab), so ⏎ presses it,
  // or by a click, so ⏎ stays Slay Mode's. A press in progress marks the next focus.
  const pressing = useRef(false)
  const keyboardFocus = useRef<Element | null>(null)
  // A browser view (its own web contents) holds the keyboard: the app relayed its focus.
  const viewHasKeys = useRef(false)
  // Presses the task's own page saw (`pressed`), a popup it opened included.
  const [pressesInTask] = useState(() => new WeakSet<Event>())
  const taskPanel = (): Element | null => rootRef.current?.querySelector(TASK_FRAME) ?? null
  // The page on screen in the task panel (its neighbours stay mounted there, hidden).
  const shownPage = (): Element | null => taskPanel()?.querySelector(SHOWN_PAGE) ?? null

  // The DOM can still name the root (or a previous field) while a WebContentsView
  // has the OS keyboard. Give it back on a move as well as on explicit Unfocus.
  const reclaimRenderer = (): void => {
    viewHasKeys.current = false
    void trpcClient.app.window.focusRenderer.mutate().catch(() => undefined)
  }

  // Focus to Slay Mode, from a task page (the one going out of sight) or from nowhere.
  // `entering`: from anywhere outside it too (the tab under it). A control of its own
  // (the Agent panel's chat, the message bar, a queue row) keeps it, as does Settings.
  // False: the keys stay where they are.
  const takeKeys = (entering: boolean): boolean => {
    const root = rootRef.current
    const active = document.activeElement
    if (!root) return false
    const parked =
      !active || active === document.body || active === root || active.closest('[inert]')
    if (!parked && !taskPanel()?.contains(active) && !(entering && !root.contains(active)))
      return false
    if (somethingAbove('focus')) return false
    root.focus({ preventScroll: true })
    return document.activeElement === root
  }
  // A task shows unfocused (the keys Slay Mode's until ⏎) or, set so, focused.
  // `via`: how you got there, for the history (none: entering, an undo showing its task).
  const goTo = useStableCallback(
    (taskId: string | null, entering?: boolean, via?: SlayModeShowVia): void => {
      const { currentId: fromId, victory } = getSlayModeState()
      if (via && taskId && taskId !== fromId) logSlayModeShow(taskId, via)
      setCountdown(null)
      if (taskId) requestTaskPage(taskId, PLACE.id)
      // Off the page going away first; focused, then into the one coming in — from the
      // row you picked it by too (a press on the queue or the history).
      cancelFocus()
      const fromView = viewHasKeys.current
      const taken = takeKeys(!!entering)
      // A browser in the tab we just covered never relayed its focus to this view.
      // Main only focuses this renderer while its window is in the foreground.
      if (fromView || (taken && !document.hasFocus())) reclaimRenderer()
      const focused =
        settings.taskFocus === 'focused' &&
        taskShown &&
        !!taskId &&
        (taken || (via === 'pick' && !somethingAbove('focus')))
      if (focused && !taken) rootRef.current?.focus({ preventScroll: true })
      const now = Date.now()
      // None left: the queue is empty from now; the last one leaving is the victory.
      const emptied = !taskId && (!!fromId || !!entering)
      const won = !taskId && !!fromId && !entering
      setSlayModeState({
        currentId: taskId,
        ...(emptied ? { emptySince: now } : {}),
        ...(won ? { victory: { at: now, look: nextVictoryLook(victory?.look ?? null) } } : {}),
        // Entering does not slide; a move with no way of its own (Z showing a task) is an undo.
        slide:
          entering || settings.slide === 'off' || prefersReducedMotion()
            ? null
            : slayModeSlideOf({ queueIds, fromId, toId: taskId, via: via ?? 'undo' }),
        following: true,
        touchedId: null,
        queuedId: taskId && queueIds.includes(taskId) ? taskId : null,
        shownAt: now,
        mode: focused ? 'task' : 'control'
      })
      if (focused) focusWhenReady(`${TASK_FRAME} ${SHOWN_PAGE}`, taskId)
    }
  )
  // You acted on the shown task's page: its leaving the queue now is your doing.
  const touch = useStableCallback((): void => {
    const { currentId: id } = getSlayModeState()
    if (id) setSlayModeState({ touchedId: id })
  })
  // Keys to the task (focus on its question, chat or terminal), or back to Slay Mode.
  const setMode = useStableCallback((next: SlayModeFocus): boolean => {
    cancelFocus()
    const entered = next === 'task' && focusTaskPage(shownPage())
    setSlayModeState({ mode: entered ? 'task' : 'control' })
    if (!entered && taskPanel()?.contains(document.activeElement))
      rootRef.current?.focus({ preventScroll: true })
    return entered
  })
  // Out of the task, the keys back to Slay Mode (what ⇧Esc does, and a press anywhere outside
  // the task). A browser view holding the keyboard gives it back to the app first; then
  // Slay Mode itself takes focus (`focusSlayMode`: ⇧Esc), or what was pressed does.
  const leaveTask = useStableCallback((fromView: boolean, focusSlayMode: boolean): void => {
    if (fromView) reclaimRenderer()
    setMode('control')
    if (focusSlayMode) rootRef.current?.focus({ preventScroll: true })
  })
  // A press reaching Slay Mode, once every handler under it has had it: in the task (its
  // panel, or a popup its page opened, a portal outside it in the DOM) it hands the task
  // the keys; anywhere else (the header and its controls, a panel, the background) it
  // leaves the task. The header's empty stretches too: in the task they are no drag region
  // (the OS never hands the page a press on one), so their presses come here.
  const pressed = useStableCallback((press: Event, target: Element): void => {
    if (!rootRef.current || target.closest('[inert]')) return
    if (current && (target.closest(TASK_FRAME) || pressesInTask.has(press))) {
      if (getSlayModeState().mode !== 'task') setSlayModeState({ mode: 'task' })
    } else if (getSlayModeState().mode === 'task') leaveTask(viewHasKeys.current, false)
    else if (taskPanel()?.contains(document.activeElement)) setMode('control')
  })
  // The window dragged (by a drag region, whose presses never come here): out of the task
  // too. In the task the header is none, but the window may still move by another.
  useClientHostEvent('window-will-move', () => {
    if (getSlayModeState().mode === 'task') leaveTask(viewHasKeys.current, true)
  })
  // A page with a keyboard of its own (`el`: its panel, iframe or <webview>) took it.
  const keyboardTaken = useStableCallback((el: Element, relayed: boolean): void => {
    // Relays can arrive after a slide has made the old page inert.
    if (el.closest('[inert]') || el.checkVisibility?.({ visibilityProperty: true }) === false)
      return
    cancelFocus()
    viewHasKeys.current = relayed
    const inTask = !!current && !!el.closest(TASK_FRAME)
    if (inTask !== (getSlayModeState().mode === 'task'))
      setSlayModeState({ mode: inTask ? 'task' : 'control' })
  })
  // M / ⌘O: the Agent panel, shown with its task, takes the line in its own composer;
  // else the message window opens, its composer focused.
  const openMessage = useStableCallback((): void => {
    cancelFocus()
    const agent = rootRef.current?.querySelector(AGENT_FRAME)
    const agentTask = settings.agentTaskId
      ? board.tasks.some((t) => t.id === settings.agentTaskId)
      : false
    if (agentTask && shown.includes('agent') && focusTaskPage(agent)) return
    setMessageOpen(true)
    focusWhenReady(MESSAGE_FRAME)
  })
  // The window closed (Esc, ✕): the keys go back where they were.
  const closeMessage = useStableCallback((): void => {
    setMessageOpen(false)
    cancelFocus()
    if (getSlayModeState().mode === 'task' && setMode('task')) return
    rootRef.current?.focus({ preventScroll: true })
  })
  // In the spotlight a panel's key or toggle ends it, the panel on screen: asked for, it shows.
  const togglePanel = useStableCallback((panel: SlayModePanel): void =>
    update((s) =>
      s.spotlight
        ? { spotlight: false, layout: showSlayModePanel(s.layout, panel) }
        : { layout: toggleSlayModePanel(s.layout, panel) }
    )
  )
  // The spotlight (S): the task alone, at a reading width; the layout back as it goes.
  const toggleSpotlight = useStableCallback((): void =>
    update((s) => ({ spotlight: !s.spotlight }))
  )
  // The message window's ⧉: its task's whole agent, in the Agent panel.
  const showMessageInPanel = useStableCallback((): void => {
    setMessageOpen(false)
    update((s) => ({ spotlight: false, layout: showSlayModePanel(s.layout, 'agent') }))
    focusWhenReady(AGENT_FRAME)
  })

  // Entering (the view mounts as Slay Mode opens): the task shown last time when it
  // still waits, else the first in line.
  const start = useStableCallback((): void => {
    const { currentId: last } = getSlayModeState()
    goTo(last && queueIds.includes(last) ? last : (queueIds[0] ?? null), true)
  })
  useEffect(() => start(), [start])

  // A task asked to show (`showInSlayMode`: just made, ⌘⇧N), once it is on the board —
  // shown before that, Slay Mode would take it for gone and move on. Out of Triage mode.
  const showRequest = useSlayMode((s) => s.showRequest)
  const requestOnBoard = !!showRequest && board.tasks.some((t) => t.id === showRequest)
  useEffect(() => {
    if (!showRequest || !requestOnBoard) return
    setSlayModeState({ showRequest: null })
    if (getSlayModeState().triaging) setTriaging(false)
    goTo(showRequest, false, 'pick')
  }, [showRequest, requestOnBoard, goTo])

  // Every task running or slain (none waits on you): Refine opens by itself, once the
  // celebration played — not again on the same empty queue once you left it. It closes
  // by itself as a task waits on you again; opened by F, it stays until you leave it.
  const refineOnItsOwn =
    queueIds.length === 0 &&
    data.refine.length > 0 &&
    !refining &&
    !triaging &&
    !rest.onBreak &&
    emptySince > 0 &&
    refineLeftAt !== emptySince
  useEffect(() => {
    if (!refineOnItsOwn) return
    const timer = setTimeout(
      () => setRefining('auto'),
      Math.max(0, emptySince + REFINE_AUTO_DELAY_MS - Date.now())
    )
    return () => clearTimeout(timer)
  }, [refineOnItsOwn, emptySince])
  useEffect(() => {
    if (refining === 'auto' && queueIds.length > 0) setSlayModeState({ refining: null })
  }, [refining, queueIds.length])

  // Moving on, after every change (`slayModeStep`): the task shown is dealt with
  // (`shownFate`: you answered it, here or elsewhere, it is done, or it no longer fits
  // the settings), or nothing is shown (or the task shown is gone) and a task waits.
  const step = useStableCallback((): void => {
    const { currentId: id, following, shownAt } = getSlayModeState()
    const shown = id ? board.tasks.find((t) => t.id === id) : undefined
    const inQueue = !!id && queueIds.includes(id)
    // Seen in the queue, or answered elsewhere after it was: latched for this task.
    if (shown && inQueue && getSlayModeState().queuedId !== shown.id)
      setSlayModeState({ queuedId: shown.id })
    if (
      shown &&
      getSlayModeState().queuedId === shown.id &&
      getSlayModeState().touchedId !== shown.id &&
      answeredElsewhere({
        mainState: data.mainState(shown.id),
        realTurns: reportsOnlyRealTurns(shown.agent_id),
        lastInteractionAt: shown.last_interaction_at,
        shownAt
      })
    )
      setSlayModeState({ touchedId: shown.id })
    const { touchedId, queuedId } = getSlayModeState()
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
    const next = slayModeStep({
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
    goTo(nextInQueue(queueIds, getSlayModeState().currentId), false, 'auto')
  )
  useEffect(() => {
    if (!countdown) return
    const timer = window.setTimeout(fire, SLAY_MODE_COUNTDOWN_MS)
    return () => window.clearTimeout(timer)
  }, [countdown, fire])

  // The slide of a move, on the two pages (the old one stays mounted until it ends).
  useLayoutEffect(() => {
    if (!leaving) return
    const pageOf = (id: string): HTMLElement | null =>
      taskPanel()?.querySelector<HTMLElement>(`[data-slay-mode-page="${CSS.escape(id)}"]`) ?? null
    return playSlayModeSlide(
      leaving.slide,
      leaving.style,
      pageOf(leaving.id),
      pageOf(leaving.to),
      () => setLeaving((l) => (l === leaving ? null : l))
    )
  }, [leaving])

  // The session's count of slain and done tasks, after every change of the board.
  useEffect(() => {
    const { session: s, currentId: id, touchedId } = getSlayModeState()
    if (!s) return
    const snapshot = data.snapshot()
    const untouched = id !== touchedId ? id : null
    const tally = s.tally ? tallySession(s.tally, snapshot, untouched) : startTally(snapshot)
    if (tally !== s.tally) setSlayModeState({ session: { ...s, tally } })
  })

  const titleOf = (taskId: string): string => board.tasks.find((t) => t.id === taskId)?.title ?? ''
  // A line on what you just did (one toast: each replaces the last).
  const say = (kind: SlayModeToastKind, taskId: string, undo?: () => void): void =>
    showSlayModeToast(slayModeActionText({ kind, title: titleOf(taskId), now: new Date() }), {
      undo
    })

  // What an action changed goes to the history (Z undoes it), and a toast says it.
  const announce = (
    change: TaskChange,
    sessionId: string | undefined,
    fallbackTitle = ''
  ): void => {
    const title = titleOf(change.taskId) || fallbackTitle
    const entryId = logSlayModeChange(change, title, sessionId)
    const text = slayModeChangeText(change, title, new Date())
    showSlayModeToast(text, { undo: entryId ? () => void undoSlayMode(entryId) : undefined })
  }

  // A task in triage shown: its header asks where it goes (In progress, Todo, Backlog,
  // Decline, Duplicate, Snooze). Each goes to the history (Z undoes it) and the toast.
  const triageTask = useSlayModeTriageTask({
    task: current,
    board,
    triage,
    onStart: touch,
    onLanded: announce
  })

  // The header's task actions (A H B D): the shown page's own, run as you acting on it.
  // What it changed goes to the history, where Z undoes it — and its toast's Undo.
  // Back to Todo and Done ask first, naming the task (unless turned off): a key pressed
  // as Slay Mode moves on would otherwise land on the next task unseen. The action asks
  // when nothing else does (Done not while the Complete dialog asks: it confirms itself).
  const asking = useRef<SlayModeAsk | null>(null)
  const [confirming, setConfirming] = useState<SlayModeAsk | null>(null)
  const answerAsk = useStableCallback((yes: boolean): void => {
    const ask = asking.current
    asking.current = null
    setConfirming(null)
    ask?.answer(yes)
  })
  const ask = useStableCallback(
    (request: SlayModeConfirmRequest): Promise<boolean> =>
      new Promise((answer) => {
        answerAsk(false)
        // Moved on while the action got ready to ask: not this task's to answer.
        const shown = request.refine ? getSlayModeState().refineId : getSlayModeState().currentId
        if (!request.queueIds && shown !== request.taskId) return answer(false)
        asking.current = { ...request, answer }
        setConfirming(asking.current)
      })
  )
  // The task shown changed under the question (moved on, the task left): cancelled.
  const validAsk = confirming?.queueIds
    ? confirming.queueIds.every((id) => queueIds.includes(id))
    : confirming?.taskId === (confirming?.refine ? refineId : currentId)
  useEffect(() => {
    if (confirming && !validAsk) answerAsk(false)
  }, [confirming, validAsk, answerAsk])
  useEffect(() => () => answerAsk(false), [answerAsk])
  const runAction = useStableCallback((action: SlayModePageAction): void => {
    if (!TASK_EDIT_FIELDS.some((field) => field === action)) touch()
    const sessionId = getSlayModeState().session?.id
    const shown = current
    // The status picker only uses this confirmation when the chosen status completes the task.
    const confirmAction =
      action === 'status' ? 'done' : action === 'back-to-todo' ? 'backToTodo' : action
    const confirm =
      shown && isSlayModeConfirmAction(confirmAction) && settings.confirm[confirmAction]
        ? () =>
            ask({
              action: confirmAction,
              taskId: shown.id,
              title: shown.title,
              target: todoLabelOf(shown)
            })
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
    const sessionId = getSlayModeState().session?.id
    void (kind === 'unsnooze' ? unsnoozeTask(task) : unblockTask(task)).then(
      (change) => announce(change, sessionId),
      () =>
        showSlayModeToast(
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

  // Hide from Slay Mode / Show in Slay Mode (the queue's menu, the Agent panel's ⚡).
  const leaveOut = useStableCallback((taskId: string, leave: boolean): void => {
    const set = (to: boolean): void =>
      update((s) => ({ leftOutTaskIds: toggleLeftOut(s.leftOutTaskIds, taskId, to) }))
    set(leave)
    say(leave ? 'hide' : 'unhide', taskId, () => {
      set(!leave)
      say(leave ? 'unhide' : 'hide', taskId)
    })
  })

  // Not now (N): keep selected tasks in queue order behind their groups. Only move
  // the shown task along if it was one of them.
  const setAside = useStableCallback((ids: string[]): void => {
    const moving = new Set(ids)
    const shown = currentId && moving.has(currentId) ? currentId : null
    const remaining = queueIds.filter((id) => id === shown || !moving.has(id))
    const next = shown
      ? (nextInQueue(remaining, shown) ?? remaining.find((id) => id !== shown))
      : null
    const before = getSlayModeState().notNow
    setNotNow(ids, true)
    const after = getSlayModeState().notNow
    if (after !== before) {
      const entryId = logSlayModeQueueChange({
        taskId: ids.length === 1 ? ids[0] : shown,
        count: ids.length > 1 ? ids.length : undefined,
        title: titleOf(ids[0]),
        nextId: next,
        before,
        after
      })
      const undo = entryId ? () => void undoSlayMode(entryId) : undefined
      if (ids.length === 1) say('notnow', ids[0], undo)
      else showSlayModeToast(`Set aside ${ids.length} tasks`, { undo })
    }
    if (next) goTo(next, false, 'next')
  })
  const selection = useQueueSelection(data.queue, setAside, board, (action, tasks) => {
    // Back to Todo: the column, when every task goes to one of that name.
    const targets = new Set(tasks.map(todoLabelOf))
    return settings.confirm[action]
      ? ask({
          action,
          taskId: tasks[0].id,
          title: tasks[0].title,
          queueIds: tasks.map((t) => t.id),
          target: targets.size === 1 ? [...targets][0] : undefined
        })
      : Promise.resolve(true)
  })
  const selecting = selection.selected.size > 0
  const notNow = useStableCallback((): void => {
    if (selecting) selection.run('not-now')
    else if (currentId && canSetAside) setAside([currentId])
  })
  useEffect(() => {
    if ((mode === 'task' || triaging || rest.onBreak) && (selecting || selection.dialog))
      selection.clear()
  }, [mode, triaging, rest.onBreak, selecting, selection])
  // Clear not now (R): every task set aside back in line.
  const notNowCount = useSlayMode((s) => s.notNow.length)
  const clearNotNowAll = useStableCallback((): void => {
    const before = getSlayModeState().notNow
    if (!before.length) return showSlayModeToast('No tasks set aside (N)')
    clearNotNow()
    const entryId = logSlayModeQueueChange({
      taskId: null,
      before,
      after: getSlayModeState().notNow
    })
    showSlayModeToast(
      slayModeActionText({ kind: 'clearnotnow', title: '', count: before.length, now: new Date() }),
      { undo: entryId ? () => void undoSlayMode(entryId) : undefined }
    )
  })

  // Undo (Z) shows the task it put back.
  useEffect(() => {
    setSlayModeHistoryHost({
      getTask: (taskId) => board.tasks.find((t) => t.id === taskId),
      show: (taskId) => {
        if (taskId !== getSlayModeState().currentId) goTo(taskId)
      }
    })
    return () => setSlayModeHistoryHost(null)
  })
  useEffect(() => {
    noteSlayModeSettings({
      lengthMinutes: slayModeSessionMinutes(settings),
      projectIds: slayModeProjectIds(settings.conditions),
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

  // Ahead of the task underneath and its tab: ⌘[ ⌘] ⌘⇧O and Complete (⌘⇧D, on the task
  // shown) always; then the mode's keys.
  const onKey = useStableCallback((e: KeyboardEvent): void => {
    // A synthetic key is not Slay Mode's — save Unfocus (⇧Esc), which a browser panel
    // passes on: it hands the keys back from a page in the task.
    const forwarded = !e.isTrusted
    if (
      forwarded &&
      !(
        getSlayModeState().mode === 'task' &&
        matchesShortcut(e, useShortcutStore.getState().getKeys('unfocus'))
      )
    )
      return
    pressing.current = false
    // Triage and Refine mode have keys of their own (`SlayModeTriage`, `SlayModeRefine`).
    if (getSlayModeState().triaging && triage) return
    if (getSlayModeState().refining) return
    if (somethingAbove(e) || isModalDialogOpen(e)) return
    const { isRecording, getKeys } = useShortcutStore.getState()
    if (isRecording) return
    const take = (act: () => void): void => {
      e.preventDefault()
      e.stopPropagation()
      // A steering key supersedes an early Enter. In task mode a no-op (e.g.
      // previous at the head of the queue) must leave focused start pending.
      if (getSlayModeState().mode === 'control') cancelFocus()
      act()
    }
    // On a break Slay Mode's keys rest too; ⏎ or Esc: back to slaying.
    if (rest.onBreak) {
      const plainKey = !e.metaKey && !e.ctrlKey && !e.altKey && !e.shiftKey
      if (plainKey && (e.key === 'Enter' || e.key === 'Escape')) take(rest.endBreak)
      return
    }
    if (matchesShortcut(e, getKeys('slay-mode-prev'))) return take(back)
    if (matchesShortcut(e, getKeys('slay-mode-next'))) return take(skip)
    if (matchesShortcut(e, getKeys('slay-mode-open-task')))
      return take(() => currentId && openInTab(currentId))
    if (matchesShortcut(e, getKeys('slay-mode-message'))) return take(openMessage)
    if (matchesShortcut(e, getKeys('complete-close-tab')))
      return take(() => (selecting ? selection.run('done') : current && runAction('done')))

    const plain = !e.metaKey && !e.ctrlKey && !e.altKey
    // Esc in the message window closes it — not its chat's Esc (stop the turn).
    const inMessage = e.target instanceof Element && !!e.target.closest(MESSAGE_FRAME)
    if (e.key === 'Escape' && plain && !e.shiftKey && messageOpen && inMessage)
      return take(closeMessage)
    // Unfocus (⇧Esc): one way, the keys back to Slay Mode from the task. On Slay Mode it
    // does nothing (⏎ goes in), taken so it reaches nothing under it.
    const unfocus = matchesShortcut(e, getKeys('unfocus'))
    if (getSlayModeState().mode === 'task') {
      // A forwarded one: the keyboard is a browser view's (its own web contents).
      if (unfocus) return take(() => leaveTask(forwarded || viewHasKeys.current, true))
      if (e.key === 'Escape' && messageOpen && !taskPanel()?.contains(document.activeElement))
        return take(closeMessage)
      return
    }
    // From a field of Slay Mode's own (the Agent panel's terminal or chat, after a press
    // there or M): back to Slay Mode. Elsewhere on Slay Mode it does nothing (⏎ goes in).
    if (unfocus) {
      return take(() => {
        if (keyBelongsToFocus(e.target) || taskPanel()?.contains(document.activeElement))
          rootRef.current?.focus({ preventScroll: true })
      })
    }
    // ⌘Z / ⇧⌘Z: the shared task history. A text field keeps its own undo.
    if (!focusOwnsUndoKey(e)) {
      if (matchesShortcut(e, getKeys('redo'))) return take(() => void redoSlayMode())
      if (matchesShortcut(e, getKeys('undo'))) return take(() => void undoSlayMode())
    }
    if (!plain) return
    const target = e.target instanceof Element ? e.target : null
    const task = taskPanel()
    const inTask = !!(target && task?.contains(target))
    // Typing elsewhere (the Agent panel's chat, a search): those keys are the field's.
    if (!inTask && !target?.closest('[inert]') && keyBelongsToFocus(target)) return
    const k = e.key.length === 1 ? e.key.toLowerCase() : e.key
    // Esc closes the message window (its picker holds no focus) before it leaves Slay Mode.
    if (k === 'Escape' && messageOpen) return take(closeMessage)
    if (selecting) {
      if (k === 'Escape') return take(selection.clear)
      if (k in ACTION_KEYS) return take(() => !e.repeat && selection.run(ACTION_KEYS[k]))
    }
    // ⏎ on a control of Slay Mode's reached by keyboard (Exit, a queue row, a toggle)
    // presses it. One focused by a click leaves ⏎ to Slay Mode.
    if (k === 'Enter' && !inTask && target === keyboardFocus.current && target?.closest(PRESSABLE))
      return
    // A task in triage: 1 2 3 accept it to a column, D declines, H snoozes.
    const triageKey = !selecting && triageTask.targets ? triageTaskKey(k, triageTask.targets) : null
    if (triageKey)
      return take(() => {
        if (e.repeat) return
        if ('accept' in triageKey) triageTask.accept(triageKey.accept)
        else triageTask.act(triageKey.act)
      })
    const keys: Record<string, () => void> = {
      Escape: closeSlayMode,
      j: skip,
      k: back,
      // Undo the last task action; ⇧Z redoes.
      z: () => void (e.shiftKey ? redoSlayMode() : undoSlayMode()),
      o: () => currentId && openInTab(currentId),
      m: openMessage,
      s: toggleSpotlight,
      v: selection.openPicker,
      // Triage mode: tasks in triage, one by one.
      i: () => triage && setTriaging(true),
      // Refine mode: Todo, then Backlog, by priority.
      f: () => setRefining('key'),
      n: notNow,
      r: clearNotNowAll,
      Enter: () => {
        if (!current || !taskShown || !shownPage()) return
        if (!setMode('task')) focusWhenReady(`${TASK_FRAME} ${SHOWN_PAGE}`, current.id)
      },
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
    // Keys are Slay Mode's: none reaches the task (a character, Backspace, an arrow, Tab).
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
        if (rootRef.current?.contains(active)) keyboardTaken(active, false)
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
  const inTask = mode === 'task'

  return (
    <div
      ref={rootRef}
      role="region"
      aria-label="Slay Mode"
      tabIndex={-1}
      data-testid="slay-mode"
      data-slay-mode=""
      data-mode={mode}
      data-spotlight={spotlight ? '' : undefined}
      data-triaging={triaging ? '' : undefined}
      data-refining={refining ?? undefined}
      style={{ '--slay-mode-glow': glow } as React.CSSProperties}
      // A press in the task hands it the keys; anywhere else on Slay Mode takes them back,
      // as ⇧Esc does. Decided once the task's page has seen it too (`pressesInTask`): its
      // capture runs after this one. Back (the Exit button in the task) does it on click.
      onPointerDownCapture={(e) => {
        cancelFocus()
        pressing.current = true
        const target = e.target
        if (!(target instanceof Element)) return
        if (target.closest('[data-testid="slay-mode-exit"]')) return
        const press = e.nativeEvent
        queueMicrotask(() => pressed(press, target))
      }}
      onFocusCapture={(e) => {
        keyboardFocus.current = pressing.current ? null : e.target
        pressing.current = false
        // A page with a keyboard of its own took it, by a press Slay Mode never sees: a
        // browser view (the app relays it as a made-up focusin on its panel), an iframe or
        // <webview>. In the task: its keys never come here, they are the task's (⇧Esc back).
        // Outside the task: the press left it.
        const relayed = !e.nativeEvent.isTrusted
        if (relayed || e.target.matches(FRAME_OWNER)) return keyboardTaken(e.target, relayed)
        viewHasKeys.current = false
        // Tab can leave the task without a pointer press. Keep the message window's
        // return to the task, and let portal dialogs and the Back button manage focus.
        if (
          keyboardFocus.current &&
          rootRef.current?.contains(e.target) &&
          !e.target.closest(`${TASK_FRAME}, ${MESSAGE_FRAME}`) &&
          getSlayModeState().mode === 'task'
        )
          setMode('control')
      }}
      className="absolute inset-0 z-20 flex flex-col bg-sidebar text-foreground outline-none"
    >
      <header
        // Starts at the window's left edge: the app hides the macOS window buttons while Slay Mode is open.
        // The right side never narrower than its buttons: too little room moves the counts
        // left rather than under them.
        // Its empty stretches drag the window, but not in the task: there a press on them
        // leaves it (the OS never hands the page a press on a drag region). No-drag, not
        // just no drag: it also cancels the tab bar's drag region under Slay Mode.
        className={cn(
          inTask ? 'window-no-drag' : 'window-drag-region',
          'grid shrink-0 grid-cols-[minmax(0,1fr)_auto_minmax(max-content,1fr)] items-center gap-4 px-4 pt-4 pb-3'
        )}
      >
        <div className="flex min-w-0 items-center gap-4">
          <SlayModeCorner
            corner={corner}
            rest={rest}
            waiting={queueIds.length}
            slain={tally?.slain ?? 0}
          />
          <SlayModeTip tip="How Slay Mode works: the loop, step by step">
            <button
              type="button"
              onClick={() => setGuideOpen(true)}
              aria-label="How Slay Mode works"
              data-testid="slay-mode-guide-button"
              className="window-no-drag -ml-2 grid size-7 shrink-0 place-items-center rounded-md text-muted-foreground transition-colors hover:bg-surface-2 hover:text-foreground"
            >
              <CircleHelp className="size-4" />
            </button>
          </SlayModeTip>
          <RestMeter rest={rest} />
          <NextEvent rest={rest} />
          {usage && (
            <div data-testid="slay-mode-usage" className="window-no-drag flex min-w-0 items-center">
              {usage}
            </div>
          )}
        </div>
        <div
          className="window-no-drag flex items-center text-xs text-muted-foreground"
          data-testid="slay-mode-stats"
        >
          <Stat
            icon={<span className="block size-2 rounded-full bg-warning" />}
            value={queueIds.length}
            label="waiting"
            tip="Tasks waiting on you: Slay Mode's queue"
            testId="slay-mode-waiting"
          />
          <Dot />
          <Stat
            icon={<span className="block size-2 rounded-full bg-info" />}
            value={data.working.length}
            label="running"
            tip="Tasks whose agents are at work"
            testId="slay-mode-running"
          />
          <Dot />
          <Stat
            icon={<Sword className="size-3.5" />}
            value={tally?.slain ?? 0}
            label="slain"
            tip="Tasks you answered this session"
            testId="slay-mode-slain"
          />
          <Dot />
          <Stat
            icon={<CircleCheck className="size-3.5 text-success" />}
            value={tally?.done ?? 0}
            label="done"
            tip="Tasks marked done this session"
            testId="slay-mode-done"
          />
        </div>
        <div className="window-no-drag flex min-w-0 items-center justify-end gap-1">
          {selecting && !triaging && !refining && <QueueSelectionActions selection={selection} />}
          {current && !triaging && !refining && !selecting && (
            <>
              {triageTask.targets ? (
                <SlayModeTriageTaskActions
                  targets={triageTask.targets}
                  busy={triageTask.busy}
                  onAccept={triageTask.accept}
                  onAct={triageTask.act}
                />
              ) : (
                <SlayModeTaskActions
                  available={available}
                  blocked={!!current.is_blocked || !!board.blockedTaskIds?.has(current.id)}
                  onRun={runAction}
                  onNotNow={notNow}
                  notNowOffered={canSetAside}
                  buttons={settings.headerButtons}
                  todoLabel={todoLabelOf(current)}
                />
              )}
              <Dot />
            </>
          )}
          <div data-testid="slay-mode-panel-toggles" className="flex items-center gap-1">
            {PANEL_TOGGLES.map(({ panel, label, keyHint, holds, icon }) => {
              const on = shown.includes(panel)
              return (
                <SlayModeTip
                  key={panel}
                  tip={`${on ? 'Hide' : 'Show'} the ${label} panel: ${holds}`}
                  keys={keyHint}
                >
                  <button
                    type="button"
                    aria-pressed={on}
                    data-testid={`slay-mode-toggle-${panel}`}
                    onClick={() => togglePanel(panel)}
                    className={panelToggleClass(on)}
                  >
                    {icon}
                    <span className="sr-only">{label}</span>
                  </button>
                </SlayModeTip>
              )
            })}
          </div>
          <Dot />
          <SlayModeTip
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
              data-testid="slay-mode-spotlight"
              onClick={toggleSpotlight}
              className={panelToggleClass(spotlight)}
            >
              <ScanEye className="size-4" />
              <span className="sr-only">Spotlight</span>
            </button>
          </SlayModeTip>
          {/* Says whose the keys are: the mode, which this button leaves. */}
          <SlayModeTip
            tip={
              inTask
                ? 'Keys go to the task. Back: they’re Slay Mode’s again'
                : 'Keys are Slay Mode’s (⏎ hands them to the task). Exit Slay Mode'
            }
            keys={inTask ? undefined : 'Esc'}
            shortcut={inTask ? 'unfocus' : 'slay-mode'}
          >
            <button
              type="button"
              onClick={() => (inTask ? setMode('control') : closeSlayMode())}
              data-testid="slay-mode-exit"
              // Stays lit while the rest of Slay Mode dims for the task: the way back.
              data-slay-mode-keep=""
              className="grid size-7 shrink-0 place-items-center rounded-md border border-border bg-surface-1 text-foreground transition-colors hover:bg-accent active:translate-y-px"
            >
              {inTask ? <CornerUpLeft className="size-4" /> : <LogOut className="size-4" />}
              <span className="sr-only">{inTask ? 'Back' : 'Exit'}</span>
            </button>
          </SlayModeTip>
          <Dot />
          <SlayModeMenu
            settings={settings}
            following={following}
            hasPrev={!!prevId}
            hasNext={!!nextId}
            current={current}
            onPrev={back}
            onNext={skip}
            onAdvance={(advance) => {
              update({ advance })
              setSlayModeState({ following: true })
            }}
            onOrder={(order) => update((s) => ({ sorts: withWaitedOrder(s.sorts, order) }))}
            fieldValues={selecting ? {} : fieldValues}
            available={selecting ? new Set(selection.busy ? [] : TASK_EDIT_FIELDS) : available}
            onRun={selecting ? selection.run : runAction}
            canSetAside={selecting ? !selection.busy : canSetAside}
            selectedCount={selection.selected.size}
            onSelectTasks={data.queue.length && !selection.busy ? selection.openPicker : undefined}
            onNotNow={notNow}
            notNowCount={notNowCount}
            onClearNotNow={clearNotNowAll}
            onKeys={() => setKeysOpen(true)}
            onGuide={() => setGuideOpen(true)}
            canMarkDone={selecting ? !selection.busy : !!current && available.has('done')}
            onMarkDone={() => (selecting ? selection.run('done') : runAction('done'))}
            onOpenTask={() => current && openInTab(current.id)}
          />
        </div>
      </header>

      <div className="relative flex min-h-0 flex-1 flex-col">
        <SlayModeLayout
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
          projectIds={slayModeProjectIds(settings.conditions)}
          content={{
            queue: () => (
              <SlayModeQueuePanel
                queue={data.queue}
                selection={selection}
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
              <SlayModeHistoryPanel
                board={board}
                sessionMinutes={slayModeSessionMinutes(settings)}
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
                  <div data-testid="slay-mode-task" className="absolute inset-0 flex flex-col">
                    <SlayModeVictory
                      victory={victory}
                      emptySince={emptySince}
                      currentTurnEndsAt={data.working.map((t) => t.current_turn_time_estimate_at)}
                      slain={tally?.slain ?? 0}
                      done={tally?.done ?? 0}
                      sessionStartedAt={session?.startedAt ?? null}
                      inbox={triage ? data.inbox.length : 0}
                      refine={data.refine.length}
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
                      onRefine={() => setRefining('key')}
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
                      data-testid={shown ? 'slay-mode-task' : undefined}
                      data-task-id={shown ? id : undefined}
                      data-slay-mode-page={id}
                      data-slay-mode-leaving={going ? '' : undefined}
                      inert={shown && isActive ? undefined : true}
                      aria-hidden={going ? true : undefined}
                      className={cn(
                        'absolute inset-0 flex flex-col',
                        going && 'pointer-events-none',
                        !shown && !going && HIDDEN_PANE_CLASS
                      )}
                    >
                      {/* The header's task actions (A H B D) are the shown page's. */}
                      <SlayModePageContext value={shown ? page.bridge : null}>
                        {/* Hidden pages share one key: a show re-renders only what it shows or hides. */}
                        <ShowLatestContext value={shown ? showLatestKey : HIDDEN_SHOW}>
                          <CurrentTaskPage
                            taskId={id}
                            isActive={shown && isActive}
                            isResizing={resizing}
                            onClose={closeCurrent}
                          />
                        </ShowLatestContext>
                      </SlayModePageContext>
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
                      setSlayModeState({ following: false })
                    }}
                    onGo={fire}
                  />
                )}
              </section>
            ),
            agent: (isActive) => (
              <SlayModeAgentPanel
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
        {refining && !triaging && (
          <SlayModeRefine
            tasks={data.refine}
            board={board}
            auto={refining === 'auto'}
            confirm={(action, tasks) =>
              settings.confirm[action]
                ? ask({ action, taskId: tasks[0].id, title: tasks[0].title, refine: true })
                : Promise.resolve(true)
            }
            onOpen={openInTab}
            onExit={() => setRefining(null)}
          />
        )}
        {triaging && triage && (
          <SlayModeTriage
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
          <SlayModeMessageBar
            board={board}
            taskId={settings.agentTaskId}
            onPick={(agentTaskId) => {
              update({ agentTaskId })
              focusWhenReady(MESSAGE_FRAME)
            }}
            onShowInPanel={showMessageInPanel}
            onOpen={openInTab}
            onClose={closeMessage}
          />
        )}
      </div>
      <QueueSelectionDialogs queue={data.queue} board={board} selection={selection} />
      {triageTask.dialogs}
      <SlayModeKeysDialog open={keysOpen} onOpenChange={setKeysOpen} />
      <SlayModeConfirmDialog
        request={validAsk ? confirming : null}
        onConfirm={confirmAction}
        onCancel={() => answerAsk(false)}
      />
      <SlayModeGuide open={guideOpen} onOpenChange={setGuideOpen} corner={corner} />
    </div>
  )
}

/** A question Slay Mode's confirm dialog asks, and who hears the answer. */
type SlayModeAsk = SlayModeConfirmRequest & { answer: (yes: boolean) => void }

/** The show key of the pages not shown (`ShowLatestContext`): one, never a show's. */
const HIDDEN_SHOW = 'hidden'

/** The page going out as another comes in, and which way (`slayModeSlide.ts`). */
interface Leaving {
  id: string
  to: string
  slide: SlayModeSlide
  style: Exclude<SlayModeSlideStyle, 'off'>
}

/** A task's whole page, held here while Slay Mode shows it or keeps it ready (hidden). */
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
  // Slay Mode takes the page, shown or kept ready: its task's tab is under Slay Mode.
  // Before the place registers (below), so it registers holding it.
  useLayoutEffect(() => requestTaskPage(taskId, PLACE.id), [taskId])
  const page = useTaskPagePlace(taskId, PLACE)
  // Slay Mode covers the window: the task it shows is never better shown elsewhere. The
  // panel back on (T), moved or Slay Mode reopened, it takes the page again from the
  // tab or Portal that took it while the panel was away.
  useEffect(() => requestTaskPage(taskId, PLACE.id), [taskId])
  const inTask = useSlayMode((s) => s.mode === 'task')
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

function SlayModeMenu({
  settings,
  following,
  hasPrev,
  hasNext,
  current,
  onPrev,
  onNext,
  onAdvance,
  onOrder,
  fieldValues,
  available,
  onRun,
  canSetAside,
  selectedCount,
  onSelectTasks,
  onNotNow,
  notNowCount,
  onClearNotNow,
  onKeys,
  onGuide,
  canMarkDone,
  onMarkDone,
  onOpenTask
}: {
  settings: SlayModeSettings
  /** False after Stay: no way of moving on is ticked until you move yourself. */
  following: boolean
  hasPrev: boolean
  hasNext: boolean
  current: Task | null
  onPrev: () => void
  onNext: () => void
  onAdvance: (advance: SlayModeAdvance) => void
  onOrder: (order: SlayModeOrder) => void
  /** The task's fields as shown beside their items; empty: unset. */
  fieldValues: Partial<Record<TaskEditField, string>>
  /** The actions the shown page offers (its fields' dialogs among them). */
  available: ReadonlySet<SlayModePageAction>
  onRun: (action: SlayModePageAction) => void
  canSetAside: boolean
  selectedCount: number
  onSelectTasks?: () => void
  onNotNow: () => void
  /** How many tasks are set aside (Clear not now). */
  notNowCount: number
  onClearNotNow: () => void
  onKeys: () => void
  onGuide: () => void
  /** The shown page offers Done. */
  canMarkDone: boolean
  onMarkDone: () => void
  onOpenTask: () => void
}): React.JSX.Element {
  const prevKeys = useShortcutDisplay('slay-mode-prev')
  const nextKeys = useShortcutDisplay('slay-mode-next')
  const openKeys = useShortcutDisplay('slay-mode-open-task')
  const doneKeys = useShortcutDisplay('complete-close-tab')
  // The value shares the label's column. Shortcuts and chevrons share the right edge.
  const key = 'col-start-3 justify-self-end'
  const value = 'ml-auto min-w-0 truncate text-xs text-muted-foreground'
  const sub = '[&>svg:last-child]:col-start-3 [&>svg:last-child]:justify-self-end'
  return (
    <DropdownMenu>
      <SlayModeTip tip="More: edit the task, the queue, shortcuts, settings">
        <DropdownMenuTrigger asChild>
          <button
            type="button"
            aria-label="Slay Mode menu"
            data-testid="slay-mode-menu"
            className="grid size-7 shrink-0 place-items-center rounded-md bg-surface-1 text-muted-foreground transition-colors hover:bg-surface-2 hover:text-foreground aria-expanded:bg-surface-2 aria-expanded:text-foreground"
          >
            <Ellipsis className="size-4" />
          </button>
        </DropdownMenuTrigger>
      </SlayModeTip>
      <DropdownMenuContent align="end" className="w-72 grid-cols-[auto_minmax(0,1fr)_auto]">
        <DropdownMenuItem disabled={!hasPrev} onSelect={onPrev}>
          <ChevronLeft />
          <span>Previous task</span>
          {prevKeys && <DropdownMenuShortcut className={key}>{prevKeys}</DropdownMenuShortcut>}
        </DropdownMenuItem>
        <DropdownMenuItem disabled={!hasNext} onSelect={onNext} data-testid="slay-mode-next">
          <ChevronRight />
          <span>Next task</span>
          {nextKeys && <DropdownMenuShortcut className={key}>{nextKeys}</DropdownMenuShortcut>}
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuLabel className="text-xs font-normal text-muted-foreground">
          {selectedCount ? `${selectedCount} selected` : 'This task'}
        </DropdownMenuLabel>
        {TASK_EDIT_FIELDS.map((field) => (
          <DropdownMenuItem
            key={field}
            disabled={!available.has(field)}
            onSelect={() => onRun(field)}
            data-testid={`slay-mode-edit-${field}`}
          >
            {FIELD_MENU[field].icon}
            <span className="flex min-w-0 items-center gap-2">
              <span className="shrink-0">{TASK_EDIT_LABEL[field]}…</span>
              {fieldValues[field] && <span className={value}>{fieldValues[field]}</span>}
            </span>
            <DropdownMenuShortcut className={key}>{FIELD_MENU[field].key}</DropdownMenuShortcut>
          </DropdownMenuItem>
        ))}
        <DropdownMenuItem
          disabled={!canSetAside}
          onSelect={onNotNow}
          data-testid="slay-mode-not-now"
        >
          <ListEnd />
          <span>{selectedCount ? 'Move to back of group' : 'Not now'}</span>
          <DropdownMenuShortcut className={key}>N</DropdownMenuShortcut>
        </DropdownMenuItem>
        <DropdownMenuItem
          disabled={!canMarkDone}
          onSelect={onMarkDone}
          data-testid="slay-mode-mark-done"
        >
          <CircleCheck />
          <span>Mark done</span>
          {doneKeys && <DropdownMenuShortcut className={key}>{doneKeys}</DropdownMenuShortcut>}
        </DropdownMenuItem>
        <DropdownMenuItem
          disabled={!current || !!selectedCount}
          onSelect={onOpenTask}
          data-testid="slay-mode-open-task"
        >
          <ExternalLink />
          <span>Open in its tab</span>
          {openKeys && <DropdownMenuShortcut className={key}>{openKeys}</DropdownMenuShortcut>}
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuLabel className="text-xs font-normal text-muted-foreground">
          Queue
        </DropdownMenuLabel>
        <DropdownMenuItem
          disabled={!onSelectTasks}
          onSelect={onSelectTasks}
          data-testid="slay-mode-select-tasks"
        >
          <ListChecks />
          <span>Select tasks…</span>
          <DropdownMenuShortcut className={key}>V</DropdownMenuShortcut>
        </DropdownMenuItem>
        <DropdownMenuItem
          disabled={notNowCount === 0}
          onSelect={onClearNotNow}
          data-testid="slay-mode-clear-not-now"
        >
          <ListRestart />
          <span className="flex min-w-0 items-center gap-2">
            <span>Clear not now</span>
            {notNowCount > 0 && <span className={value}>{notNowCount}</span>}
          </span>
          <DropdownMenuShortcut className={key}>R</DropdownMenuShortcut>
        </DropdownMenuItem>
        {/* The Time waiting rule's direction; picking one adds the rule when it's missing. */}
        <DropdownMenuSub>
          <DropdownMenuSubTrigger className={sub} data-testid="slay-mode-order-menu">
            <Hourglass />
            <span>Time waiting</span>
          </DropdownMenuSubTrigger>
          <DropdownMenuSubContent>
            <DropdownMenuRadioGroup
              value={waitedOrder(settings.sorts) ?? ''}
              onValueChange={(v) => onOrder(v as SlayModeOrder)}
            >
              {SLAY_MODE_ORDERS.map((o) => (
                <DropdownMenuRadioItem key={o.key} value={o.key}>
                  {o.label}
                </DropdownMenuRadioItem>
              ))}
            </DropdownMenuRadioGroup>
          </DropdownMenuSubContent>
        </DropdownMenuSub>
        <DropdownMenuSub>
          <DropdownMenuSubTrigger className={sub} data-testid="slay-mode-advance-menu">
            <FastForward />
            <span className="flex min-w-0 items-center gap-2">
              <span>Move on after you reply</span>
              {!following && <span className={value}>Staying</span>}
            </span>
          </DropdownMenuSubTrigger>
          <DropdownMenuSubContent>
            <DropdownMenuRadioGroup
              value={following ? settings.advance : ''}
              onValueChange={(v) => onAdvance(v as SlayModeAdvance)}
            >
              {SLAY_MODE_ADVANCES.map((a) => (
                <DropdownMenuRadioItem
                  key={a.key}
                  value={a.key}
                  data-testid={`slay-mode-advance-${a.key}`}
                >
                  {a.label}
                </DropdownMenuRadioItem>
              ))}
            </DropdownMenuRadioGroup>
          </DropdownMenuSubContent>
        </DropdownMenuSub>
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={onKeys} data-testid="slay-mode-shortcuts">
          <Keyboard />
          <span>Shortcuts</span>
          <DropdownMenuShortcut className={key}>?</DropdownMenuShortcut>
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={onGuide} data-testid="slay-mode-guide-menu">
          <CircleHelp />
          <span>How Slay Mode works</span>
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={openSlayModeSettings} data-testid="slay-mode-settings">
          <Settings />
          <span>Slay Mode settings…</span>
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={closeSlayMode}>
          <LogOut />
          <span>Exit Slay Mode</span>
          <DropdownMenuShortcut className={key}>Esc</DropdownMenuShortcut>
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
      data-testid="slay-mode-next-toast"
      className="absolute bottom-28 left-1/2 z-10 flex -translate-x-1/2 items-center gap-3 overflow-hidden rounded-lg border border-border bg-popover py-2 pr-2 pl-3 text-sm shadow-md animate-in fade-in-0 slide-in-from-bottom-2"
    >
      <span className="max-w-72 truncate text-muted-foreground">
        Next <span className="font-medium text-foreground">{title}</span>
      </span>
      <SlayModeTip tip="Stay on this task: no moving on until you move yourself" side="top">
        <button
          type="button"
          onClick={onStay}
          data-testid="slay-mode-stay"
          className="inline-flex h-7 items-center rounded-md border border-border bg-surface-1 px-2 text-xs hover:bg-accent"
        >
          Stay
        </button>
      </SlayModeTip>
      <SlayModeTip tip="Go to the next task now" side="top">
        <button
          type="button"
          onClick={onGo}
          data-testid="slay-mode-go"
          className="inline-flex h-7 items-center rounded-md bg-warning/15 px-2 text-xs text-warning hover:bg-warning/25"
        >
          Go
        </button>
      </SlayModeTip>
      <span
        aria-hidden
        className="absolute inset-x-0 bottom-0 h-0.5 origin-left bg-warning/60"
        ref={(el) => {
          el?.animate([{ transform: 'scaleX(1)' }, { transform: 'scaleX(0)' }], {
            duration: SLAY_MODE_COUNTDOWN_MS,
            easing: 'linear',
            fill: 'forwards'
          })
        }}
      />
    </div>
  )
}
