import { useDialogStore, type CompletionSubtaskRow } from '@slayzone/dialogs'
import {
  isCompletedStatus,
  isTerminalStatus,
  type ColumnConfig
} from '@slayzone/projects-contracts'
import {
  COMPLETE_ENTER_ACTION_SETTING,
  COMPLETE_PINNED_SETTING,
  COMPLETE_SUBTASKS_SETTING,
  parseCompleteEnterAction,
  parseCompletePinnedDefault,
  parseCompleteSubtasksDefault,
  type CompleteEnterAction,
  type CompletePinnedDefault,
  type CompleteSubtasksDefault,
  type Task
} from '@slayzone/task-contracts'
import { toast } from '@slayzone/ui'
import { midReplyTaskIds, useTerminalStateStore } from '@slayzone/terminal/client'
import { getClientForTask, getTrpcClient, type TaskTrpcClient } from './trpc'

/** One task the user is moving to `status`. */
export interface TaskStatusChange {
  taskId: string
  status: string
  /** The task's project workflow — decides what "completed" / "open" mean. */
  columns: ColumnConfig[] | null | undefined
  /** The task's title, for the dialog. */
  title?: string
  /** The client of the task's hub; defaults to its owning hub (`getClientForTask`). */
  client?: TaskTrpcClient
  /** The task is pinned (and where): the dialog offers to unpin it. */
  pinned?: boolean
  pinOrder?: number
}

/** What a caller does after `confirmTaskCompletion`. */
export interface CompletionGate {
  /** False: the user cancelled — leave the task as it was. */
  proceed: boolean
  /**
   * Completes the subtasks the user picked and unpins what they chose to unpin (none:
   * a no-op). Call once the task's own status change landed; it says how it went and
   * offers undo. Resolves to how to undo and redo what it did (null: it did nothing).
   */
  afterComplete: () => Promise<CompletionUndo | null>
}

/** Undoing what `afterComplete` did (Slay Mode's history), and doing it again. */
export interface CompletionUndo {
  undo: () => Promise<void>
  redo: () => Promise<void>
  /** The subtasks it completed: undone, they no longer count as done. */
  completedIds: string[]
}

const NOTHING = async (): Promise<CompletionUndo | null> => null
const PROCEED: CompletionGate = { proceed: true, afterComplete: NOTHING }
const CANCEL: CompletionGate = { proceed: false, afterComplete: NOTHING }

type FetchChildren = (parentId: string) => Promise<Task[]>

/** A row of the dialog's list, plus what completing it needs. */
export interface SubtaskRow extends CompletionSubtaskRow {
  task: Task
}

/**
 * Every subtask below `rootId` worth showing, in tree order (depth-first, the hub's
 * order within a level): each open (non-terminal) one, selectable, and each closed one
 * that still has an open subtask below it, for context. `skip` holds tasks the same
 * user action already changes: shown nowhere, but walked through.
 */
export async function collectSubtaskRows(
  rootId: string,
  columns: ColumnConfig[] | null | undefined,
  fetchChildren: FetchChildren,
  skip: ReadonlySet<string> = new Set()
): Promise<SubtaskRow[]> {
  const children = new Map<string, Task[]>()
  const seen = new Set<string>([rootId])
  let level = [rootId]
  while (level.length > 0) {
    const fetched = await Promise.all(
      level.map(async (id) => [id, await fetchChildren(id)] as const)
    )
    level = []
    for (const [id, kids] of fetched) {
      const fresh = kids.filter((k) => !seen.has(k.id))
      for (const k of fresh) seen.add(k.id)
      children.set(id, fresh)
      level.push(...fresh.map((k) => k.id))
    }
  }

  const isOpen = (t: Task) => !skip.has(t.id) && !isTerminalStatus(t.status, columns)
  const rows: SubtaskRow[] = []
  // Returns whether `id`'s subtree holds an open subtask (so a closed parent shows).
  const walk = (id: string, depth: number): boolean => {
    let any = false
    for (const t of children.get(id) ?? []) {
      const open = isOpen(t)
      const at = rows.length
      const below = walk(t.id, depth + 1)
      if (open || below) {
        rows.splice(at, 0, {
          id: t.id,
          rootId,
          title: t.title,
          status: t.status,
          depth,
          selectable: open,
          task: t
        })
        any = true
      }
    }
    return any
  }
  walk(rootId, 1)
  return rows
}

interface Group {
  client: TaskTrpcClient
  status: string
  rows: SubtaskRow[]
}

async function setStatuses(
  writes: Array<{ client: TaskTrpcClient; status: string; ids: string[] }>
): Promise<void> {
  await Promise.all(
    writes
      .filter((w) => w.ids.length > 0)
      .map((w) => w.client.task.updateMany.mutate({ ids: w.ids, updates: { status: w.status } }))
  )
}

const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e))

interface Unpin {
  client: TaskTrpcClient
  ids: string[]
  /** Each one's place among the pinned, for undo. */
  orders: Map<string, number>
}

async function setPinned(unpins: Unpin[], pinned: boolean): Promise<void> {
  const writes: Promise<unknown>[] = []
  for (const u of unpins) {
    if (u.ids.length === 0) continue
    if (!pinned) {
      writes.push(
        u.client.task.updateMany.mutate({ ids: u.ids, updates: { pinned: false, pinOrder: 0 } })
      )
      continue
    }
    for (const id of u.ids)
      writes.push(
        u.client.task.update.mutate({ id, pinned: true, pinOrder: u.orders.get(id) ?? 0 })
      )
  }
  await Promise.all(writes)
}

/** Completes the picked subtasks and unpins `unpins`; one toast, one undo. */
function afterCompleteOf(
  groups: Group[],
  picked: ReadonlySet<string>,
  unpins: Unpin[]
): () => Promise<CompletionUndo | null> {
  return async () => {
    const chosen = groups.map((g) => ({
      ...g,
      rows: g.rows.filter((r) => r.selectable && picked.has(r.id))
    }))
    const count = chosen.reduce((n, g) => n + g.rows.length, 0)
    const unpinCount = unpins.reduce((n, u) => n + u.ids.length, 0)
    if (count === 0 && unpinCount === 0) return null
    const noun = count === 1 ? 'subtask' : 'subtasks'
    try {
      await Promise.all([
        setStatuses(
          chosen.map((g) => ({ client: g.client, status: g.status, ids: g.rows.map((r) => r.id) }))
        ),
        setPinned(unpins, false)
      ])
    } catch (error) {
      toast.error(
        `Couldn't ${count ? `complete the ${noun}` : 'unpin the task'}: ${errorText(error)}`
      )
      return null
    }
    // Undo puts each subtask back to the status it had, and the pins back.
    const restore = chosen.flatMap((g) => {
      const byStatus = new Map<string, string[]>()
      for (const r of g.rows)
        byStatus.set(r.task.status, [...(byStatus.get(r.task.status) ?? []), r.id])
      return [...byStatus].map(([status, ids]) => ({ client: g.client, status, ids }))
    })
    const message = [
      count ? `Completed ${count} ${noun}` : null,
      unpinCount
        ? count
          ? 'unpinned'
          : unpinCount === 1
            ? 'Unpinned'
            : `Unpinned ${unpinCount}`
        : null
    ]
      .filter(Boolean)
      .join(', ')
    const undo = async (): Promise<void> => {
      await Promise.all([setStatuses(restore), setPinned(unpins, true)])
    }
    const redo = async (): Promise<void> => {
      await Promise.all([
        setStatuses(
          chosen.map((g) => ({ client: g.client, status: g.status, ids: g.rows.map((r) => r.id) }))
        ),
        setPinned(unpins, false)
      ])
    }
    toast.success(message, {
      action: {
        label: 'Undo',
        onClick: () => {
          undo().catch((error: unknown) => toast.error(`Couldn't undo: ${errorText(error)}`))
        }
      }
    })
    return { undo, redo, completedIds: chosen.flatMap((g) => g.rows.map((r) => r.id)) }
  }
}

/** One of the user's own settings: kept on the default hub, so one value everywhere. */
async function readSetting(key: string): Promise<string | null> {
  try {
    return await getTrpcClient().settings.get.query({ key })
  } catch {
    return null // Unreadable: the parse picks the default.
  }
}

function saveSetting(key: string, value: string): void {
  getTrpcClient()
    .settings.set.mutate({ key, value })
    .catch((error: unknown) => toast.error(`Couldn't save the setting: ${errorText(error)}`))
}

const saveDefault = (value: CompleteSubtasksDefault) =>
  saveSetting(COMPLETE_SUBTASKS_SETTING, value)
const saveEnterAction = (value: CompleteEnterAction) =>
  saveSetting(COMPLETE_ENTER_ACTION_SETTING, value)
const savePinnedDefault = (value: CompletePinnedDefault) =>
  saveSetting(COMPLETE_PINNED_SETTING, value)

/**
 * Call BEFORE a user action moves tasks to a new status. When one of them becomes
 * completed while it has open subtasks, this applies the user's default — ask in the
 * Complete dialog (which subtasks too, or cancel), complete the task only, or complete
 * it with all open subtasks. Any other status change proceeds untouched.
 *
 * `closesTab` (Complete & Close, ⌘⇧D) always asks: that action confirmed before this
 * existed, and the dialog says the tab closes. So does a task whose agent is replying
 * right now: the dialog says completing stops it.
 *
 * Only user actions call this — agents, the CLI and integrations completing a task
 * never pop a dialog.
 */
export async function confirmTaskCompletion(
  changes: TaskStatusChange[],
  opts: {
    closesTab?: boolean
    /**
     * Asked when the Complete dialog does not ask (it confirms by itself): Slay Mode's
     * confirm. False: cancelled. Only when a task is being completed.
     */
    confirm?: () => Promise<boolean>
  } = {}
): Promise<CompletionGate> {
  const closesTab = opts.closesTab ?? false
  const completed = changes.filter((c) => isCompletedStatus(c.status, c.columns))
  if (completed.length === 0) return PROCEED
  const changedIds = new Set(changes.map((c) => c.taskId))

  let groups: Group[] = []
  try {
    groups = await Promise.all(
      completed.map(async (c) => {
        const client = c.client ?? getClientForTask(c.taskId)
        const rows = await collectSubtaskRows(
          c.taskId,
          c.columns,
          (parentId) => client.task.getSubTasks.query({ parentId }),
          changedIds
        )
        return { client, status: c.status, rows }
      })
    )
  } catch {
    // Subtasks unreadable (hub offline): nothing to offer about them.
    groups = []
  }
  // A subtask under two tasks of the same action is listed once.
  const listed = new Set<string>()
  for (const g of groups) g.rows = g.rows.filter((r) => !listed.has(r.id) && listed.add(r.id))
  const open = groups.flatMap((g) => g.rows.filter((r) => r.selectable))

  const pinned = completed.filter((c) => c.pinned)
  const unpinsOf = (on: boolean): Unpin[] =>
    on
      ? groupsByClient(pinned).map(([client, cs]) => ({
          client,
          ids: cs.map((c) => c.taskId),
          orders: new Map(cs.map((c) => [c.taskId, c.pinOrder ?? 0]))
        }))
      : []

  const [subtasksRaw, pinnedRaw, enterRaw] = await Promise.all([
    open.length > 0 || closesTab ? readSetting(COMPLETE_SUBTASKS_SETTING) : null,
    pinned.length > 0 || closesTab ? readSetting(COMPLETE_PINNED_SETTING) : null,
    open.length > 0 ? readSetting(COMPLETE_ENTER_ACTION_SETTING) : null
  ])
  const defaultBehavior = parseCompleteSubtasksDefault(subtasksRaw)
  const pinnedBehavior = parseCompletePinnedDefault(pinnedRaw)

  // What the defaults decide; null = the dialog asks.
  const autoSubtasks: ReadonlySet<string> | null =
    open.length === 0
      ? new Set()
      : defaultBehavior === 'ask'
        ? null
        : new Set(defaultBehavior === 'all' ? listed : [])
  const autoUnpin: boolean | null =
    pinned.length === 0 ? false : pinnedBehavior === 'ask' ? null : pinnedBehavior === 'unpin'
  // Completing stops every agent of the task: one replying right now is asked about
  // (the hub refuses it unasked, `completeTasksOp`; the app's writes are forced).
  const replying = midReplyTaskIds(useTerminalStateStore.getState().byId)
  const midReply = completed.map((c) => c.taskId).filter((id) => replying.has(id))
  if (!closesTab && midReply.length === 0 && autoSubtasks && autoUnpin !== null) {
    if (opts.confirm && !(await opts.confirm())) return CANCEL
    return {
      proceed: true,
      afterComplete: afterCompleteOf(groups, autoSubtasks, unpinsOf(autoUnpin))
    }
  }

  const choice = await useDialogStore.getState().requestCompletion({
    tasks: completed.map((c) => ({
      id: c.taskId,
      title: c.title ?? 'Untitled task',
      columns: c.columns
    })),
    subtasks: groups.flatMap((g) => g.rows.map(({ task: _task, ...row }) => row)),
    closesTab,
    midReplyTaskIds: midReply,
    defaultBehavior,
    setDefaultBehavior: saveDefault,
    enterAction: parseCompleteEnterAction(enterRaw),
    setEnterAction: saveEnterAction,
    pinnedTaskIds: pinned.map((c) => c.taskId),
    pinnedBehavior,
    setPinnedBehavior: savePinnedDefault
  })
  if (choice.kind === 'cancel') return CANCEL
  return {
    proceed: true,
    afterComplete: afterCompleteOf(groups, new Set(choice.subtaskIds), unpinsOf(choice.unpin))
  }
}

/** The changes grouped by the client of their hub. */
function groupsByClient(changes: TaskStatusChange[]): Array<[TaskTrpcClient, TaskStatusChange[]]> {
  const by = new Map<TaskTrpcClient, TaskStatusChange[]>()
  for (const c of changes) {
    const client = c.client ?? getClientForTask(c.taskId)
    by.set(client, [...(by.get(client) ?? []), c])
  }
  return [...by]
}
