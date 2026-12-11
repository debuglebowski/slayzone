import { useSyncExternalStore } from 'react'
import {
  EMPTY_SESSION_META,
  superSlayRedoTarget,
  superSlayUndoTarget,
  withSuperSlayEntry,
  withSuperSlayUndo,
  type SuperSlayHistoryEntry,
  type SuperSlayHistoryKind,
  type SuperSlaySessionMeta,
  type SuperSlayShowVia,
  type SuperSlayUndoState
} from '@slayzone/history/shared'
import { untally } from '@slayzone/tabs-state'
import type { Task } from '@slayzone/task-contracts'
import { getClientForTask, getTrpcClient } from '../trpc'
import {
  getSuperSlayState,
  setSuperSlayState,
  subscribeSuperSlay,
  type SuperSlaySession
} from './superSlayStore'
import { taskHolds, type TaskChange, type TaskChangePatch } from './taskChange'
import { hubKeepsSuperSlayHistory } from './superSlayHistoryHub'
import { showSuperSlayToast } from './superSlayToast'

/**
 * SuperSlay's history in this window: the session running now — its entries, kept here
 * and saved to the default hub as they happen (`history.superslay`) — and undo / redo of
 * its actions. Earlier sessions are read from the hub (the History panel). A hub that
 * keeps no history (older than it) leaves this session's in this window only.
 */

export interface SuperSlayHistoryState {
  /** The session the entries are of; null: SuperSlay is closed. */
  sessionId: string | null
  /** Oldest first. */
  entries: readonly SuperSlayHistoryEntry[]
  /** The hub keeps no history: only this session's, in this window. */
  unsaved: boolean
  /** Counts the sessions saved as ended: the History panel reads the hub's list again. */
  endedSaved: number
}

let state: SuperSlayHistoryState = { sessionId: null, entries: [], unsaved: false, endedSaved: 0 }
const listeners = new Set<() => void>()
const subscribe = (l: () => void): (() => void) => {
  listeners.add(l)
  return () => listeners.delete(l)
}
function set(patch: Partial<SuperSlayHistoryState>): void {
  state = { ...state, ...patch }
  for (const l of listeners) l()
}

export function getSuperSlayHistory(): SuperSlayHistoryState {
  return state
}

/** A slice of the history; re-renders when it changes (compare by `Object.is`). */
export function useSuperSlayHistory<T>(select: (s: SuperSlayHistoryState) => T): T {
  return useSyncExternalStore(subscribe, () => select(state))
}

/** What an action changed, by its entry: what undo writes back (this session's only). */
const changes = new Map<string, TaskChange>()

/** Where the tally stood as a task showed, by its show entry: an undo takes back only
 * what was counted from there on (`untally`). */
const visits = new Map<string, { slain: number; done: number }>()

// ── Saving ──────────────────────────────────────────────────────────────────────

/** The hub's writes, one after another: a session exists before its entries. */
let writes: Promise<unknown> = Promise.resolve()
function save(write: () => Promise<unknown>): void {
  writes = writes
    .then(async () => {
      if (state.unsaved) return
      // A hub older than `history.superslay` never gets the call.
      if (!(await hubKeepsSuperSlayHistory())) return set({ unsaved: true })
      await write()
    })
    .catch(() => {
      // Offline, or the write failed: this session stays in this window.
      set({ unsaved: true })
    })
}

const history = () => getTrpcClient().history.superslay

/** What the view knows of the session that the store does not: its settings. */
interface SessionSettings {
  lengthMinutes: number
  projectIds: string[]
  keepDays: number
}
let settings: SessionSettings = { lengthMinutes: 0, projectIds: [], keepDays: 0 }
let pruned: { sessionId: string; keepDays: number } | null = null

function metaOf(session: SuperSlaySession): SuperSlaySessionMeta {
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
function saveMetaSoon(session: SuperSlaySession): void {
  if (metaTimer) return
  metaTimer = setTimeout(() => {
    metaTimer = null
    const { session: now } = getSuperSlayState()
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
export function noteSuperSlaySettings(next: SessionSettings): void {
  const changed =
    next.lengthMinutes !== settings.lengthMinutes ||
    next.keepDays !== settings.keepDays ||
    next.projectIds.join() !== settings.projectIds.join()
  settings = next
  if (!changed) return
  const { session } = getSuperSlayState()
  if (session) saveMetaSoon(session)
  pruneIfDue()
}

// ── Entries ─────────────────────────────────────────────────────────────────────

function add(
  kind: SuperSlayHistoryKind,
  taskId: string | null,
  payload: Record<string, unknown> | null = null
): SuperSlayHistoryEntry | null {
  const { sessionId } = state
  if (!sessionId) return null
  const entry: SuperSlayHistoryEntry = {
    id: crypto.randomUUID(),
    at: Date.now(),
    kind,
    taskId,
    payload,
    undo: null,
    undoneAt: null
  }
  const { entries, finalized } = withSuperSlayEntry(state.entries, entry)
  for (const f of finalized) changes.delete(f.id)
  set({ entries })
  save(() => history().addEvents.mutate({ sessionId, events: [entry] }))
  if (finalized.length)
    save(() =>
      history().setUndo.mutate({
        updates: finalized.map((f) => ({ id: f.id, undo: f.undo, undoneAt: f.undoneAt }))
      })
    )
  return entry
}

/** A task shown, and how it came to be. */
export function logSuperSlayShow(taskId: string, via: SuperSlayShowVia): void {
  const entry = add('show', taskId, { via })
  const tally = getSuperSlayState().session?.tally
  if (entry)
    visits.set(entry.id, { slain: tally?.slainIds.length ?? 0, done: tally?.doneIds.length ?? 0 })
}

/**
 * An action you took on the task shown, as it landed: undo and redo take it. Its
 * entry's id (`undoSuperSlay(id)`); null while no session runs.
 */
export function logSuperSlayChange(change: TaskChange): string | null {
  const entry = add(change.kind, change.taskId, change.payload ?? null)
  if (entry) changes.set(entry.id, change)
  return entry?.id ?? null
}

// ── Following the session ───────────────────────────────────────────────────────

/** The session followed, as last seen: its counts when it ends (the store drops it). */
let current: SuperSlaySession | null = null
/** What of it is logged already: time added, tasks slain. */
let logged = { extendedMs: 0, slain: 0 }

function begin(session: SuperSlaySession): void {
  changes.clear()
  visits.clear()
  logged = { extendedMs: session.extendedMs, slain: 0 }
  set({ sessionId: session.id, entries: [], unsaved: false })
  const start = { id: session.id, startedAt: session.startedAt, meta: metaOf(session) }
  save(() => history().startSession.mutate(start))
  pruneIfDue()
}

/** More time, and tasks slain since: an entry each. */
function follow(session: SuperSlaySession): void {
  if (session.extendedMs > logged.extendedMs)
    add('extend', null, {
      minutes: Math.round((session.extendedMs - logged.extendedMs) / 60_000)
    })
  const slainIds = session.tally?.slainIds ?? []
  for (const id of slainIds.slice(logged.slain)) add('slain', id)
  const moved = session.extendedMs !== logged.extendedMs || slainIds.length !== logged.slain
  logged = { extendedMs: session.extendedMs, slain: slainIds.length }
  if (moved) saveMetaSoon(session)
}

/** The session ended (SuperSlay closed, or a new one began): its counts as it ended. */
function end(session: SuperSlaySession): void {
  if (metaTimer) clearTimeout(metaTimer)
  metaTimer = null
  const update = { id: session.id, meta: metaOf(session), endedAt: Date.now() }
  save(() =>
    history()
      .updateSession.mutate(update)
      .then(() => set({ endedSaved: state.endedSaved + 1 }))
  )
  changes.clear()
  set({ sessionId: null, entries: [] })
}

function onSuperSlay(): void {
  const { session } = getSuperSlayState()
  if (session === current) return
  if (current && current.id !== session?.id) end(current)
  if (session && session.id !== state.sessionId) begin(session)
  if (session) follow(session)
  current = session
}
subscribeSuperSlay(onSuperSlay)
onSuperSlay()

// ── Undo / redo ─────────────────────────────────────────────────────────────────

/** What SuperSlay lends undo: the board's task, and showing a task. */
export interface SuperSlayHistoryHost {
  getTask: (taskId: string) => Task | undefined
  show: (taskId: string) => void
}
let host: SuperSlayHistoryHost | null = null
export function setSuperSlayHistoryHost(next: SuperSlayHistoryHost | null): void {
  host = next
}

const VERBS: Record<TaskChange['kind'], string> = {
  acknowledge: 'Acknowledge',
  snooze: 'Snooze',
  unsnooze: 'Unsnooze',
  block: 'Blocked',
  unblock: 'Unblock',
  done: 'Done'
}

function mark(id: string, undo: SuperSlayUndoState | null): void {
  const at = Date.now()
  set({ entries: withSuperSlayUndo(state.entries, id, undo, at) })
  const entry = state.entries.find((e) => e.id === id)
  if (entry)
    save(() =>
      history().setUndo.mutate({ updates: [{ id, undo: entry.undo, undoneAt: entry.undoneAt }] })
    )
}

/** Undo and redo, one after another: a press while one runs waits its turn. */
let queue: Promise<void> = Promise.resolve()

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
async function untallyUndone(target: SuperSlayHistoryEntry, change: TaskChange): Promise<void> {
  const { taskId } = change
  const at = state.entries.indexOf(target)
  const show = state.entries
    .slice(0, Math.max(0, at))
    .findLast((e) => e.kind === 'show' && e.taskId === taskId)
  const from = (show && visits.get(show.id)) ?? { slain: 0, done: 0 }
  const waiting = await until(
    () => !!getSuperSlayState().session?.tally?.waiting.has(taskId),
    WAITING_WAIT_MS
  )
  const { session } = getSuperSlayState()
  if (!session?.tally) return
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
        const slain = state.entries
          .slice(show ? state.entries.indexOf(show) : 0)
          .findLast((e) => e.kind === 'slain' && e.taskId === taskId && !e.undo)
        if (slain) mark(slain.id, 'final')
      }
    }
  }
  if (tally === session.tally) return
  setSuperSlayState({ session: { ...session, tally } })
  saveMetaSoon(session)
}

/**
 * Undo (`'undo'`) or redo the action it takes next: the task's fields written back
 * (`before`, or `after` again) when the task still holds what the action left; else
 * the entry is marked changed since and the task left as it is. The task shows.
 * `entryId` (a toast's Undo / Redo): only when that action is the one it takes next.
 */
async function step(which: 'undo' | 'redo', entryId?: string): Promise<void> {
  const target =
    which === 'undo' ? superSlayUndoTarget(state.entries) : superSlayRedoTarget(state.entries)
  if (!target) {
    showSuperSlayToast(which === 'undo' ? 'Nothing to undo' : 'Nothing to redo')
    return
  }
  if (entryId && target.id !== entryId) {
    showSuperSlayToast(
      which === 'undo' ? "Can't undo it: other actions came after" : "Can't redo it now"
    )
    return
  }
  const change = changes.get(target.id)
  const verb = change ? VERBS[change.kind] : 'that'
  if (!change) {
    mark(target.id, 'stale')
    showSuperSlayToast(`Can't ${which} ${verb}: the task is gone`)
    return
  }
  await apply(which, target, change, verb)
}

/** The task as it is now: from its hub (the board's copy may lag a change made
 * elsewhere), else the board's; null when it is gone. */
async function taskNow(taskId: string): Promise<Task | null> {
  const fresh = await getClientForTask(taskId)
    .task.get.query({ id: taskId })
    .catch(() => undefined)
  return fresh === undefined ? (host?.getTask(taskId) ?? null) : fresh
}

async function apply(
  which: 'undo' | 'redo',
  target: SuperSlayHistoryEntry,
  change: TaskChange,
  verb: string
): Promise<void> {
  const task = await taskNow(change.taskId)
  const title = task?.title ? ` · ${task.title}` : ''
  if (!task) {
    mark(target.id, 'stale')
    showSuperSlayToast(`Can't ${which} ${verb}: the task is gone`)
    return
  }
  const from = which === 'undo' ? change.after : change.before
  const to = which === 'undo' ? change.before : change.after
  if (!taskHolds(task, from)) {
    mark(target.id, 'stale')
    showSuperSlayToast(`Can't ${which} ${verb}${title}: it changed since`)
    return
  }
  mark(target.id, which === 'undo' ? 'undone' : null)
  // Redone on the task shown is you dealing with it, as the action was: it counts.
  if (which === 'redo' && getSuperSlayState().currentId === change.taskId)
    setSuperSlayState({ touchedId: change.taskId })
  try {
    await getClientForTask(change.taskId).task.update.mutate({ id: change.taskId, ...to })
    await (which === 'undo' ? change.extra?.undo() : change.extra?.redo())
    // Its toast takes it back again: Redo after an undo, Undo after a redo.
    const again = (): void => void enqueue(which === 'undo' ? 'redo' : 'undo', target.id)
    showSuperSlayToast(
      `${which === 'undo' ? 'Undid' : 'Redid'}: ${verb}${title}`,
      which === 'undo' ? { redo: again } : { undo: again }
    )
    // Shown once the board has it: a task shown while the board still has it done
    // would be moved past at once.
    await onBoard(change.taskId, to)
    host?.show(change.taskId)
    if (which === 'undo') void untallyUndone(target, change)
  } catch (error) {
    mark(target.id, which === 'undo' ? null : 'undone')
    showSuperSlayToast(
      `Couldn't ${which} ${verb}: ${error instanceof Error ? error.message : String(error)}`,
      { error: true }
    )
  }
}

function enqueue(which: 'undo' | 'redo', entryId?: string): Promise<void> {
  queue = queue.then(() => step(which, entryId)).catch(() => undefined)
  return queue
}

/** Undo the last action (Z); `entryId`: only that one (its toast's Undo). */
export const undoSuperSlay = (entryId?: string): Promise<void> => enqueue('undo', entryId)
/** Redo the last undone (⇧Z); `entryId`: only that one (its toast's Redo). */
export const redoSuperSlay = (entryId?: string): Promise<void> => enqueue('redo', entryId)

/** What undo and redo would take now: the panel's buttons. */
export function useSuperSlayUndoable(): { canUndo: boolean; canRedo: boolean } {
  const canUndo = useSuperSlayHistory((s) => superSlayUndoTarget(s.entries) !== null)
  const canRedo = useSuperSlayHistory((s) => superSlayRedoTarget(s.entries) !== null)
  return { canUndo, canRedo }
}

/** The entries undo and redo would take now: their rows offer it. */
export function useSuperSlayTargets(): { undoId: string | null; redoId: string | null } {
  const undoId = useSuperSlayHistory((s) => superSlayUndoTarget(s.entries)?.id ?? null)
  const redoId = useSuperSlayHistory((s) => superSlayRedoTarget(s.entries)?.id ?? null)
  return { undoId, redoId }
}
