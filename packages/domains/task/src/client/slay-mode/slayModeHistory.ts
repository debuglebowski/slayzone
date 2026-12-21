import { useSyncExternalStore } from 'react'
import {
  EMPTY_SESSION_META,
  type SlayModeHistoryEntry,
  type SlayModeHistoryKind,
  type SlayModeSessionMeta,
  type SlayModeShowVia
} from '@slayzone/history/shared'
import { getHubIdForTask } from '@slayzone/transport/client'
import { untally } from '@slayzone/tabs-state'
import type { Task } from '@slayzone/task-contracts'
import { getClientForTask, getTrpcClient, type TaskTrpcClient } from '../trpc'
import { taskUndoLog, type TaskUndoDirection, type TaskUndoReplay } from '../taskUndo'
import {
  getSlayModeState,
  setSlayModeState,
  subscribeSlayMode,
  type SlayModeSession
} from './slayModeStore'
import {
  editFieldOf,
  TASK_EDIT_LABEL,
  taskHolds,
  type TaskChange,
  type TaskChangePatch
} from './taskChange'
import {
  hubKeepsSlayModeBackToTodo,
  hubKeepsSlayModeEditAndQueue,
  hubKeepsSlayModeHistory,
  hubKeepsSlayModeTriage
} from './slayModeHistoryHub'
import { showSlayModeToast } from './slayModeToast'

/**
 * Slay Mode's history in this window: the session running now — its entries, kept here
 * and saved to the default hub as they happen (`history.slayMode`) — and undo / redo of
 * its actions. Earlier sessions are read from the hub (the History panel). A hub that
 * keeps no history (older than it) leaves this session's in this window only.
 */

export interface SlayModeHistoryState {
  /** The session the entries are of; null: Slay Mode is closed. */
  sessionId: string | null
  /** The hub keeps no history: only this session's, in this window. */
  unsaved: boolean
  /** Counts the sessions saved as ended: the History panel reads the hub's list again. */
  endedSaved: number
}

let state: SlayModeHistoryState = { sessionId: null, unsaved: false, endedSaved: 0 }
const listeners = new Set<() => void>()
const subscribe = (l: () => void): (() => void) => {
  listeners.add(l)
  return () => listeners.delete(l)
}
function set(patch: Partial<SlayModeHistoryState>): void {
  state = { ...state, ...patch }
  for (const l of listeners) l()
}

/** A slice of the history; re-renders when it changes (compare by `Object.is`). */
export function useSlayModeHistory<T>(select: (s: SlayModeHistoryState) => T): T {
  return useSyncExternalStore(subscribe, () => select(state))
}

export function useSlayModeHistoryEntries(): readonly SlayModeHistoryEntry[] {
  const sessionId = useSlayModeHistory((s) => s.sessionId)
  return useSyncExternalStore(taskUndoLog.subscribe, () => taskUndoLog.sessionEvents(sessionId))
}

/** Where the tally stood as a task showed, by its show entry: an undo takes back only
 * what was counted from there on (`untally`). */
const visits = new Map<string, { slain: number; done: number }>()

// ── Saving ──────────────────────────────────────────────────────────────────────

/** The hub's writes, one after another: a session exists before its entries. */
let writes: Promise<unknown> = Promise.resolve()
let savingSession: { unsaved: boolean } | null = null

function save(write: () => Promise<unknown>): void {
  const session = savingSession
  if (!session) return
  const unsaved = (): void => {
    session.unsaved = true
    if (savingSession === session) set({ unsaved: true })
  }
  writes = writes
    .then(async () => {
      if (session.unsaved) return
      // An older hub, or an offline one: the journal still works in this window.
      if (!(await hubKeepsSlayModeHistory())) return unsaved()
      await write()
    })
    .catch(unsaved)
}

const history = () => getTrpcClient().history.slayMode

/** Whether the hub takes entries of `kind`: one added after its history refuses it. */
function hubKeepsKind(kind: SlayModeHistoryKind): boolean | Promise<boolean> {
  switch (kind) {
    case 'edit':
    case 'not-now':
    case 'clear-not-now':
      return hubKeepsSlayModeEditAndQueue()
    case 'back-to-todo':
      return hubKeepsSlayModeBackToTodo()
    case 'triage':
      return hubKeepsSlayModeTriage()
    default:
      return true
  }
}

taskUndoLog.onHistoryChange(({ added, updated }) => {
  if (added) {
    const { sessionId, event } = added
    save(async () => {
      if (await hubKeepsKind(event.kind))
        await history().addEvents.mutate({ sessionId, events: [event] })
    })
  }
  if (updated?.length) {
    save(async () => {
      const updates: Pick<SlayModeHistoryEntry, 'id' | 'undo' | 'undoneAt'>[] = []
      for (const { event } of updated) {
        if (await hubKeepsKind(event.kind)) {
          const { id, undo, undoneAt } = event
          updates.push({ id, undo, undoneAt })
        }
      }
      if (updates.length) await history().setUndo.mutate({ updates })
    })
  }
})

/** What the view knows of the session that the store does not: its settings. */
interface SessionSettings {
  lengthMinutes: number
  projectIds: string[]
  keepDays: number
}
let settings: SessionSettings = { lengthMinutes: 0, projectIds: [], keepDays: 0 }
let pruned: { sessionId: string; keepDays: number } | null = null

function metaOf(session: SlayModeSession): SlayModeSessionMeta {
  return {
    ...EMPTY_SESSION_META,
    lengthMinutes: settings.lengthMinutes,
    projectIds: settings.projectIds,
    extendedMs: session.extendedMs,
    slain: session.tally?.slain ?? 0,
    done: session.tally?.done ?? 0
  }
}

/** The session's counts, saved a beat after they change (and as it ends). */
let metaTimer: ReturnType<typeof setTimeout> | null = null
function saveMetaSoon(session: SlayModeSession): void {
  if (metaTimer) return
  metaTimer = setTimeout(() => {
    metaTimer = null
    const { session: now } = getSlayModeState()
    if (now?.id !== session.id) return
    const meta = metaOf(now)
    save(() => history().updateSession.mutate({ id: now.id, meta }))
  }, 2_000)
}

/** Drops sessions older than the setting keeps: once a session, and as it changes. */
function pruneIfDue(): void {
  const { sessionId } = state
  if (!sessionId) return
  if (pruned?.sessionId === sessionId && pruned.keepDays === settings.keepDays) return
  pruned = { sessionId, keepDays: settings.keepDays }
  if (settings.keepDays > 0) {
    const keepDays = settings.keepDays
    save(() => history().prune.mutate({ keepDays }))
  }
}

/**
 * The view's settings of the session (its length, its projects) and how long history
 * is kept; called as they change.
 */
export function noteSlayModeSettings(next: SessionSettings): void {
  const changed =
    next.lengthMinutes !== settings.lengthMinutes ||
    next.keepDays !== settings.keepDays ||
    next.projectIds.join() !== settings.projectIds.join()
  settings = next
  if (!changed) return
  const { session } = getSlayModeState()
  if (session) saveMetaSoon(session)
  pruneIfDue()
}

// ── Entries ─────────────────────────────────────────────────────────────────────

/** A task shown, and how it came to be. */
export function logSlayModeShow(taskId: string, via: SlayModeShowVia): void {
  const { sessionId } = state
  if (!sessionId) return
  const id = taskUndoLog.event(sessionId, 'show', taskId, { via })
  const tally = getSlayModeState().session?.tally
  visits.set(id, { slain: tally?.slainIds.length ?? 0, done: tally?.doneIds.length ?? 0 })
}

/** Record the landed change under the session that started it. */
export function logSlayModeChange(
  change: TaskChange,
  title: string,
  sessionId: string | undefined
): string | null {
  if (!sessionId || state.sessionId !== sessionId) return null
  const { taskId } = change
  const hubId = getHubIdForTask(taskId)
  const client = getClientForTask(taskId)
  const task = { ...change, hubId }
  const replay = replayChange(client, sessionId, task)
  const verb = verbOf(change)
  const label = title ? `${verb} · ${title}` : verb
  const id = taskUndoLog.push(
    {
      label,
      tasks: [task],
      undo: () => replay('undo'),
      redo: () => replay('redo'),
      afterReplay: async (which) => {
        if (state.sessionId !== sessionId) return
        // Showing a task before the board sees the write can move past it at once.
        await onBoard(taskId, which === 'undo' ? change.before : change.after)
        if (state.sessionId !== sessionId) return
        host?.show(taskId)
        if (which === 'undo' && change.kind !== 'edit') await untallyUndone(sessionId, id, change)
      }
    },
    { sessionId, kind: change.kind, taskId, payload: change.payload }
  )
  return id
}

/** A queue action is one undo step. Check every task before changing any, and remember
 * successful writes if another hub goes offline partway through a replay. */
export function logSlayModeBatch(
  changes: readonly TaskChange[],
  sessionId: string | undefined
): string | null {
  if (!sessionId || state.sessionId !== sessionId || !changes.length) return null
  const tasks = changes.map((change) => ({
    ...change,
    hubId: getHubIdForTask(change.taskId),
    client: getClientForTask(change.taskId)
  }))
  const written = new Set<string>()
  const extrasWritten = new Set<string>()
  async function replay(which: TaskUndoDirection): Promise<TaskUndoReplay> {
    const to = which === 'undo' ? 'before' : 'after'
    const from = which === 'undo' ? 'after' : 'before'
    const valid = await Promise.all(
      tasks.map(async (task) => {
        const current = await task.client.task.get.query({ id: task.taskId })
        const check = extrasWritten.has(task.taskId) ? (which === 'undo' ? 'redo' : 'undo') : which
        return (
          current &&
          taskHolds(current, task[written.has(task.taskId) ? to : from]) &&
          (!task.extra?.holds || (await task.extra.holds(check)))
        )
      })
    )
    if (!valid.every(Boolean)) return { stale: 'a task changed since' }
    const writes = await Promise.allSettled(
      tasks.map(async (task) => {
        if (written.has(task.taskId)) return
        if (
          which === 'redo' &&
          task.kind !== 'edit' &&
          state.sessionId === sessionId &&
          getSlayModeState().currentId === task.taskId
        )
          setSlayModeState({ touchedId: task.taskId })
        if (Object.keys(task[to]).length)
          await task.client.task.update.mutate({ id: task.taskId, ...task[to] })
        written.add(task.taskId)
      })
    )
    const failed = writes.find((result) => result.status === 'rejected')
    if (failed) throw failed.reason
    for (const task of tasks) {
      if (!task.extra || extrasWritten.has(task.taskId)) continue
      await task.extra[which]()
      extrasWritten.add(task.taskId)
    }
    written.clear()
    extrasWritten.clear()
  }
  const { kind, payload } = changes[0]
  const verb = verbOf(changes[0])
  const count = changes.length
  const taskId = count === 1 ? changes[0].taskId : null
  const id = taskUndoLog.push(
    {
      label: `${verb} · ${count} ${count === 1 ? 'task' : 'tasks'}`,
      tasks,
      undo: () => replay('undo'),
      redo: () => replay('redo'),
      afterReplay: async (which) => {
        if (kind !== 'edit' && which === 'undo' && state.sessionId === sessionId)
          await Promise.all(changes.map((change) => untallyUndone(sessionId, id, change)))
      }
    },
    { sessionId, kind, taskId, payload: { ...payload, count } }
  )
  return id
}

/** Replay the session's queue order without writing to any task. */
export function logSlayModeQueueChange({
  taskId,
  count,
  title,
  nextId,
  before,
  after
}: {
  taskId: string | null
  count?: number
  title?: string
  nextId?: string | null
  before: readonly string[]
  after: readonly string[]
}): string | null {
  const { sessionId } = state
  if (!sessionId) return null
  const kind = taskId || count ? 'not-now' : 'clear-not-now'
  return taskUndoLog.push(
    {
      label: count
        ? `Not now · ${count} tasks`
        : taskId
          ? title
            ? `Not now · ${title}`
            : 'Not now'
          : 'Clear not now',
      tasks: [],
      undo: () => setSlayModeState({ notNow: before }),
      redo: () => setSlayModeState({ notNow: after }),
      afterReplay: (which) => {
        const showId = which === 'undo' ? taskId : nextId
        if (showId && state.sessionId === sessionId && host?.getTask(showId)) host.show(showId)
      }
    },
    {
      sessionId,
      kind,
      taskId: count ? null : taskId,
      payload: count ? { count } : taskId ? null : { count: before.length }
    }
  )
}

// ── Following the session ───────────────────────────────────────────────────────

/** The session followed, as last seen: its counts when it ends (the store drops it). */
let current: SlayModeSession | null = null
/** What of it is logged already: time added, tasks slain. */
let logged = { extendedMs: 0, slain: 0 }

function begin(session: SlayModeSession): void {
  visits.clear()
  logged = { extendedMs: session.extendedMs, slain: 0 }
  savingSession = { unsaved: false }
  set({ sessionId: session.id, unsaved: false })
  const start = { id: session.id, startedAt: session.startedAt, meta: metaOf(session) }
  save(() => history().startSession.mutate(start))
  pruneIfDue()
}

/** More time, and tasks slain since: an entry each. */
function follow(session: SlayModeSession): void {
  if (session.extendedMs > logged.extendedMs)
    taskUndoLog.event(session.id, 'extend', null, {
      minutes: Math.round((session.extendedMs - logged.extendedMs) / 60_000)
    })
  const slainIds = session.tally?.slainIds ?? []
  for (const id of slainIds.slice(logged.slain)) taskUndoLog.event(session.id, 'slain', id)
  const moved = session.extendedMs !== logged.extendedMs || slainIds.length !== logged.slain
  logged = { extendedMs: session.extendedMs, slain: slainIds.length }
  if (moved) saveMetaSoon(session)
}

/** The session ended (Slay Mode closed, or a new one began): its counts as it ended. */
function end(session: SlayModeSession): void {
  if (metaTimer) clearTimeout(metaTimer)
  metaTimer = null
  const update = { id: session.id, meta: metaOf(session), endedAt: Date.now() }
  save(() =>
    history()
      .updateSession.mutate(update)
      .then(() => set({ endedSaved: state.endedSaved + 1 }))
  )
  savingSession = null
  set({ sessionId: null })
  taskUndoLog.expireSession(session.id)
  visits.clear()
}

function onSlayMode(): void {
  const { session } = getSlayModeState()
  if (session === current) return
  if (current && current.id !== session?.id) end(current)
  if (session && session.id !== state.sessionId) begin(session)
  if (session) follow(session)
  current = session
}
subscribeSlayMode(onSlayMode)
onSlayMode()

// ── Undo / redo ─────────────────────────────────────────────────────────────────

/** What Slay Mode lends undo: the board's task, and showing a task. */
export interface SlayModeHistoryHost {
  getTask: (taskId: string) => Task | undefined
  show: (taskId: string) => void
}
let host: SlayModeHistoryHost | null = null
export function setSlayModeHistoryHost(next: SlayModeHistoryHost | null): void {
  host = next
}

const VERBS: Record<TaskChange['kind'], string> = {
  'back-to-todo': 'Back to Todo',
  snooze: 'Snooze',
  unsnooze: 'Unsnooze',
  block: 'Blocked',
  unblock: 'Unblock',
  done: 'Done',
  edit: 'Edit',
  triage: 'Triage'
}

const TRIAGE_VERBS: Record<string, string> = {
  accept: 'Accept',
  decline: 'Decline',
  duplicate: 'Duplicate',
  snooze: 'Snooze'
}

/** What a change did, as its undo names it ("Back to Todo", "Accept to Todo"). */
function verbOf(change: Pick<TaskChange, 'kind' | 'payload'>): string {
  const p = change.payload ?? {}
  if (change.kind === 'edit') {
    const field = editFieldOf(p)
    return field ? TASK_EDIT_LABEL[field] : VERBS.edit
  }
  if (change.kind === 'triage') {
    const verb = typeof p.action === 'string' ? TRIAGE_VERBS[p.action] : undefined
    if (!verb) return VERBS.triage
    return p.action === 'accept' && typeof p.to === 'string' ? `${verb} to ${p.to}` : verb
  }
  return VERBS[change.kind]
}

const BOARD_WAIT_MS = 3000

/** Resolves once the board's task holds `patch`, or after `BOARD_WAIT_MS`. */
async function onBoard(taskId: string, patch: TaskChangePatch): Promise<void> {
  await until(() => {
    const task = host?.getTask(taskId)
    return !!task && taskHolds(task, patch)
  }, BOARD_WAIT_MS)
}

/** Resolves true once `holds`, or false after `ms`. */
async function until(holds: () => boolean, ms: number): Promise<boolean> {
  const end = Date.now() + ms
  while (Date.now() < end) {
    if (holds()) return true
    await new Promise((resolve) => setTimeout(resolve, 50))
  }
  return holds()
}

const WAITING_WAIT_MS = 1500

/**
 * An action undone takes back what it counted: its task done (Done undone, with the
 * subtasks it completed), and its task
 * slain when it is waiting on you again — both only as counted since its visit began.
 * The slain entry shows as undone.
 */
async function untallyUndone(sessionId: string, id: string, change: TaskChange): Promise<void> {
  if (!getSlayModeState().session?.tally) return
  const { taskId } = change
  const entries = taskUndoLog.sessionEvents(sessionId)
  const at = entries.findIndex((entry) => entry.id === id)
  const show = entries
    .slice(0, Math.max(0, at))
    .findLast((e) => e.kind === 'show' && e.taskId === taskId)
  const from = (show && visits.get(show.id)) ?? { slain: 0, done: 0 }
  const waiting = await until(
    () => !!getSlayModeState().session?.tally?.waiting.has(taskId),
    WAITING_WAIT_MS
  )
  const { session } = getSlayModeState()
  if (session?.id !== sessionId || !session.tally) return
  let tally = session.tally
  if (change.kind === 'done')
    for (const id of [taskId, ...(change.extra?.completedIds ?? [])])
      tally = untally(tally, 'done', id, from.done)
  if (waiting) {
    const index = tally.slainIds.lastIndexOf(taskId)
    const next = untally(tally, 'slain', taskId, from.slain)
    if (next !== tally) {
      tally = next
      if (index < logged.slain) {
        logged = { ...logged, slain: logged.slain - 1 }
        const currentEntries = taskUndoLog.sessionEvents(sessionId)
        const slain = currentEntries
          .slice(show ? currentEntries.indexOf(show) : 0)
          .findLast((e) => e.kind === 'slain' && e.taskId === taskId && !e.undo)
        if (slain) taskUndoLog.markEventUndone(slain.id)
      }
    }
  }
  if (tally === session.tally) return
  setSlayModeState({ session: { ...session, tally } })
  saveMetaSoon(session)
}

/** Replay fields first. If an extra write fails, retry it from the landed fields. */
function replayChange(
  client: TaskTrpcClient,
  sessionId: string,
  change: TaskChange
): (which: TaskUndoDirection) => Promise<TaskUndoReplay> {
  const { taskId, before, after, extra } = change
  let fieldsWritten: TaskUndoDirection | undefined
  return async (which) => {
    const to = which === 'undo' ? before : after
    const from = fieldsWritten === which ? to : which === 'undo' ? after : before
    const fresh = await client.task.get.query({ id: taskId }).catch(() => undefined)
    const task = fresh === undefined ? host?.getTask(taskId) : fresh
    if (!task) {
      if (fresh === undefined) throw new Error('Couldn’t read the task')
      return { stale: 'the task is gone' }
    }
    if (!taskHolds(task, from) || (extra?.holds && !(await extra.holds(which))))
      return { stale: 'it changed since' }
    if (
      which === 'redo' &&
      change.kind !== 'edit' &&
      state.sessionId === sessionId &&
      getSlayModeState().currentId === taskId
    )
      setSlayModeState({ touchedId: taskId })
    if (fieldsWritten !== which) {
      // An edit of no field (tags): its `extra` is the write.
      if (Object.keys(to).length) await client.task.update.mutate({ id: taskId, ...to })
      fieldsWritten = which
    }
    await extra?.[which]()
    fieldsWritten = undefined
    return undefined
  }
}

async function step(which: TaskUndoDirection, entryId?: string): Promise<void> {
  const result = await taskUndoLog.step(which, entryId)
  switch (result.status) {
    case 'empty':
      showSlayModeToast(which === 'undo' ? 'Nothing to undo' : 'Nothing to redo')
      break
    case 'different':
      showSlayModeToast(
        which === 'undo' ? "Can't undo it: other actions came after" : "Can't redo it now"
      )
      break
    case 'stale':
      showSlayModeToast(`Can't ${which} ${result.label}: ${result.reason}`)
      break
    case 'failed': {
      const error = result.error instanceof Error ? result.error.message : String(result.error)
      showSlayModeToast(`Couldn't ${which} ${result.label}: ${error}`, { error: true })
      break
    }
    case 'applied': {
      const again = (): void => void step(which === 'undo' ? 'redo' : 'undo', result.id)
      showSlayModeToast(
        `${which === 'undo' ? 'Undid' : 'Redid'}: ${result.label}`,
        which === 'undo' ? { redo: again } : { undo: again }
      )
    }
  }
}

export const undoSlayMode = (entryId?: string): Promise<void> => step('undo', entryId)
export const redoSlayMode = (entryId?: string): Promise<void> => step('redo', entryId)

/** The shared log's next actions, used for the panel's buttons and rows. */
export function useSlayModeUndoTarget(which: TaskUndoDirection): string | undefined {
  return useSyncExternalStore(taskUndoLog.subscribe, () => taskUndoLog.target(which)?.id)
}

export function useSlayModeUndoLabel(which: TaskUndoDirection): string | undefined {
  return useSyncExternalStore(taskUndoLog.subscribe, () => taskUndoLog.target(which)?.label)
}
