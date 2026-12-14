import {
  useDialogStore,
  type CompletionLinkedChoice,
  type CompletionSubtaskRow
} from '@slayzone/dialogs'
import {
  isCompletedStatus,
  isTerminalStatus,
  type ColumnConfig
} from '@slayzone/projects-contracts'
import {
  COMPLETE_ENTER_ACTION_SETTING,
  COMPLETE_PINNED_SETTING,
  COMPLETE_SUBTASKS_SETTING,
  COMPLETE_PR_SETTING,
  COMPLETE_WORKTREE_SETTING,
  parseCompletePrDefault,
  parseCompleteWorktreeDefault,
  prCanMerge,
  worktreeLosesWork,
  type CompletePrDefault,
  type CompleteWorktreeDefault,
  type CompletionLinks,
  type PrMergeStrategy,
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
  /**
   * It may have a worktree or PR to offer (`isLinkable`): the hub is asked what is
   * linked (complete-links.ts). False/absent: nothing linked is touched.
   */
  linkable?: boolean
}

/** A task that may have a worktree or PR a Done offers to act on. */
export function isLinkable(task: Pick<Task, 'has_worktree' | 'has_base_dir' | 'pr_url'>): boolean {
  return task.has_worktree || task.has_base_dir || !!task.pr_url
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
const saveWorktreeDefault = (value: CompleteWorktreeDefault) =>
  saveSetting(COMPLETE_WORKTREE_SETTING, value)
const savePrDefault = (value: CompletePrDefault) => saveSetting(COMPLETE_PR_SETTING, value)

/**
 * What the saved defaults do with the links; null: the dialog must ask (a default is
 * `ask`, or it would remove a worktree that loses work, or merge a PR that cannot be).
 */
function autoLinked(
  links: readonly CompletionLinks[],
  worktree: CompleteWorktreeDefault,
  pr: CompletePrDefault
): CompletionLinkedChoice[] | null {
  const out: CompletionLinkedChoice[] = []
  for (const l of links) {
    const choice: CompletionLinkedChoice = {
      taskId: l.taskId,
      removeWorktree: false,
      discardChanges: false,
      pr: 'keep'
    }
    const w = l.worktree
    if (w && !w.shared) {
      if (worktree === 'ask' || (worktree === 'remove' && worktreeLosesWork(w))) return null
      choice.removeWorktree = worktree === 'remove'
    }
    if (l.pr?.state === 'OPEN') {
      if (pr === 'ask' || (pr === 'merge' && !prCanMerge(l.pr))) return null
      choice.pr = pr
    }
    out.push(choice)
  }
  return out
}

const hasLinks = (links: readonly CompletionLinks[]) =>
  links.some((l) => (l.worktree && !l.worktree.shared) || l.pr?.state === 'OPEN')

/**
 * Close or merge the PRs the user chose — before the caller writes the status (a
 * failure cancels the Done). False: one failed (said in a toast).
 */
async function applyLinkedPrs(
  choices: readonly CompletionLinkedChoice[],
  strategy: PrMergeStrategy,
  clientOf: (taskId: string) => TaskTrpcClient
): Promise<boolean> {
  const byClient = new Map<TaskTrpcClient, Array<{ taskId: string; pr: 'close' | 'merge' }>>()
  for (const c of choices) {
    if (c.pr === 'keep') continue
    const client = clientOf(c.taskId)
    byClient.set(client, [...(byClient.get(client) ?? []), { taskId: c.taskId, pr: c.pr }])
  }
  try {
    for (const [client, list] of byClient)
      await client.task.applyLinkedPrs.mutate({ choices: list, mergeStrategy: strategy })
    return true
  } catch (error) {
    toast.error(`Not completed: ${errorText(error)}`)
    return false
  }
}

/**
 * Remove the worktrees the user chose, once the done status landed: the hub waits for
 * the task's agents to exit and reads the worktree again (complete-links.ts). Not
 * awaited by the Done — it can take a while; one toast says how it went. Never undone.
 */
function removeLinkedWorktrees(
  choices: readonly CompletionLinkedChoice[],
  links: readonly CompletionLinks[],
  clientOf: (taskId: string) => TaskTrpcClient
): void {
  const prDone = choices
    .filter((c) => c.pr !== 'keep')
    .map((c) => {
      const n = links.find((l) => l.taskId === c.taskId)?.pr?.number
      return `${c.pr === 'merge' ? 'Merged' : 'Closed'} PR #${n}`
    })
  const removals = choices.filter((c) => c.removeWorktree)
  if (removals.length === 0) {
    if (prDone.length > 0) toast.success(prDone.join(', '))
    return
  }
  void Promise.all(
    removals.map((c) =>
      clientOf(c.taskId)
        .task.removeCompletedWorktree.mutate({ id: c.taskId, discardChanges: c.discardChanges })
        .catch((error: unknown) => ({ outcome: 'failed' as const, reason: errorText(error) }))
    )
  ).then((results) => {
    const removed = results.filter((r) => r.outcome === 'removed').length
    const notRemoved = results.flatMap((r) => (r.outcome === 'removed' ? [] : [r.reason]))
    const parts = [
      ...prDone,
      removed > 0 ? `Removed ${removed === 1 ? 'worktree' : `${removed} worktrees`}` : null
    ].filter(Boolean)
    if (parts.length > 0) toast.success(parts.join(', '))
    if (notRemoved.length > 0) toast.error(`Worktree kept: ${notRemoved.join('; ')}`)
  })
}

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

  const linkable = completed.filter((c) => c.linkable)
  const clientOf = (taskId: string): TaskTrpcClient =>
    completed.find((c) => c.taskId === taskId)?.client ?? getClientForTask(taskId)

  const [subtasksRaw, pinnedRaw, enterRaw, worktreeRaw, prRaw] = await Promise.all([
    open.length > 0 || closesTab ? readSetting(COMPLETE_SUBTASKS_SETTING) : null,
    pinned.length > 0 || closesTab ? readSetting(COMPLETE_PINNED_SETTING) : null,
    open.length > 0 ? readSetting(COMPLETE_ENTER_ACTION_SETTING) : null,
    linkable.length > 0 ? readSetting(COMPLETE_WORKTREE_SETTING) : null,
    linkable.length > 0 ? readSetting(COMPLETE_PR_SETTING) : null
  ])
  const worktreeBehavior = parseCompleteWorktreeDefault(worktreeRaw)
  const prBehavior = parseCompletePrDefault(prRaw)
  // What is linked (worktree, PR): read on the tasks' hubs, by the computer holding
  // them. Not read when the defaults keep both — nothing would be done with it.
  const linksRead: Promise<CompletionLinks[]> | null =
    linkable.length === 0 || (worktreeBehavior === 'keep' && prBehavior === 'keep')
      ? null
      : Promise.all(
          groupsByClient(linkable).map(([client, cs]) =>
            client.task.completionLinks.query({ ids: cs.map((c) => c.taskId) })
          )
        ).then((all) => all.flat())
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
    // Nothing else asks: what is linked is read first, and asks only if the defaults
    // cannot decide it (unreadable: nothing linked is touched).
    const links = linksRead ? await linksRead.catch(() => []) : []
    const auto = hasLinks(links) ? autoLinked(links, worktreeBehavior, prBehavior) : []
    if (auto) {
      if (opts.confirm && !(await opts.confirm())) return CANCEL
      if (!(await applyLinkedPrs(auto, 'squash', clientOf))) return CANCEL
      const after = afterCompleteOf(groups, autoSubtasks, unpinsOf(autoUnpin))
      return {
        proceed: true,
        afterComplete: async () => {
          removeLinkedWorktrees(auto, links, clientOf)
          return after()
        }
      }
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
    setPinnedBehavior: savePinnedDefault,
    links: linksRead,
    worktreeBehavior,
    setWorktreeBehavior: saveWorktreeDefault,
    prBehavior,
    setPrBehavior: savePrDefault
  })
  if (choice.kind === 'cancel') return CANCEL
  // The PRs go first: a failure cancels the Done.
  if (!(await applyLinkedPrs(choice.linked, choice.mergeStrategy, clientOf))) return CANCEL
  const links = linksRead ? await linksRead.catch(() => []) : []
  const after = afterCompleteOf(groups, new Set(choice.subtaskIds), unpinsOf(choice.unpin))
  return {
    proceed: true,
    afterComplete: async () => {
      removeLinkedWorktrees(choice.linked, links, clientOf)
      return after()
    }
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
