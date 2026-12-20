import { useEffect, useRef, useState, type ReactNode } from 'react'
import { useQuery } from '@slayzone/transport/client/pane-queries'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { dropdownMenuKit, MountWhenOpened, safeClipboardWriteText, toast } from '@slayzone/ui'
import {
  mainAgentSessionId,
  blockerWaitsUnmet,
  canAcknowledge,
  isTaskSnoozed,
  isUnread,
  statusStage,
  type BlockerMatch,
  type Task
} from '@slayzone/task-contracts'
import {
  getFirstCompletedStatus,
  isCompletedStatus,
  type ColumnConfig
} from '@slayzone/projects-contracts'
import type { Tag } from '@slayzone/tags/shared'
import { CreateTagDialog } from '@slayzone/tags/client'
import { useTrack } from '@slayzone/telemetry/client'
import { noteMarkedUnread, useTabStore } from '@slayzone/tabs-state'
import { useLiveSessionTaskIds, useSessionStateRaw } from '@slayzone/terminal/client'
import { useTRPC, useTRPCClient } from './trpc'
import { confirmTaskCompletion, isLinkable } from './completeOpenSubtasks'
import { acknowledgeTasks, setTasksBlocked, snoozeTasks } from './taskActions'
import {
  landedPatches,
  type TaskChange,
  type TaskChangePatch,
  type TaskEditField
} from './slay-mode/taskChange'
import { blockerLinksExtra, writeBlockerLinks } from './slay-mode/taskWake'
import type { TaskActionOptions } from './slay-mode/slayModePage'
import { TaskActionsMenuItems, type TaskActionsMenuItemsProps } from './TaskActionsMenuItems'
import { BlockerDialog } from './BlockerDialog'
import { BlockedCommentDialog } from './BlockedCommentDialog'
import { BlockedDialog, type BlockedInput } from './BlockedDialog'
import type { TaskWatch } from './TaskWatchPicker'
import { useHubHasFeature } from './useHubHasFeature'
import { useOtherHubProjects, useProjectsOnTaskHub } from './MoveTaskDialog'
import { useAgentPause } from './useAgentPause'

/**
 * A field set by hand (Slay Mode's P X C # U): its new value, and `label` — the value
 * as shown (the history's "Priority: High"; null: cleared).
 */
export type TaskFieldEdit =
  | { field: 'priority'; value: number; label: string }
  | { field: 'size'; value: number | null; label: string | null }
  | { field: 'due'; value: string | null; label: string | null }
  | { field: 'status'; value: string; label: string }
  | { field: 'tags'; initial: readonly string[]; value: readonly string[] }

export interface TaskPageActionsInput {
  task: Task | null
  /** The user may only view the task (T-100): only copying is offered. */
  readOnly: boolean
  columns: ColumnConfig[] | null | undefined
  /** The task's project's tags, and the task's own. */
  tags: Tag[]
  taskTagIds: string[]
  onTagsChange: (tagIds: string[]) => void
  onTagCreated: (tag: Tag) => void
  /** The task as the hub saved it. */
  onTaskUpdated: (task: Task) => void
  /** The page's own dialogs (the palette opens the same ones). */
  onMoveToProject: (projectId: string, mode: 'move' | 'copy') => void
  onDuplicate: () => void
  onOpenSnooze: () => void
  onArchive: () => void
  onUnarchive: () => void
  onDelete: () => void
  /** Absent: no Pin item (the host keeps no pinned list). */
  onSetPinned?: (taskId: string, pinned: boolean) => void
  /**
   * Blocked (B) is offered from this page (Slay Mode's, or the unfocused keys'): keep
   * what blocks the task read, so the Blocked dialog opens at once, not after a read.
   */
  preloadBlocked?: boolean
}

/**
 * The task page's ⋮ task actions: the list a task's right-click menu offers
 * (`TaskActionsMenuItems`), for the dropdown, wired to the page. Archive, Delete,
 * Move/Copy, Duplicate and Snooze… open the page's own dialogs — the ones
 * Cmd+K opens; the dialogs only this menu opens (blocking task, blocked comment,
 * new tag) come back as `dialogs`, to render outside the menu.
 */
export function useTaskPageActions(input: TaskPageActionsInput): {
  items: ReactNode
  dialogs: ReactNode
  /** Acknowledges the task: Needs you → Idle (until its agent's next user turn), and
   *  clears its unread flag (the header's Acknowledge). What it changed, once it
   *  landed (null: it failed). */
  acknowledge: (options?: TaskActionOptions) => Promise<TaskChange | null>
  /** Acknowledging would move it out of Needs you (`canAcknowledge`). */
  acknowledgeable: boolean
  /**
   * Moves the task to its project's first completed status (done), through the same
   * gate as the status menu (open subtasks ask first). What it changed, once it landed
   * (null: cancelled or failed).
   */
  markDone: (options?: TaskActionOptions) => Promise<TaskChange | null>
  /**
   * Marks the task blocked or not (unblocking drops its blocked comment). With
   * blocked, it no longer waits on you: the hub acknowledges it (`setTasksBlocked`).
   * What it changed, once it landed (null: failed).
   */
  setBlocked: (blocked: boolean) => Promise<TaskChange | null>
  /**
   * The Blocked dialog (Slay Mode's B): what the task is blocked on — tasks, each until
   * a state, and/or a note; blocked by hand, when to look again. Blocking acknowledges
   * it when it can be, as `setBlocked` does. What it changed (null: closed without one).
   * On a hub without 'blocked-until', toggles the flag as `setBlocked` does.
   */
  openBlocked: () => Promise<TaskChange | null>
  /**
   * Sets a field (`TaskFieldEdit`), as undo can take it back: an `edit` change. A
   * completed status goes through Done's gate (open subtasks ask first) and is a `done`
   * change. What it changed, once it landed (null: cancelled or failed).
   */
  editField: (edit: TaskFieldEdit, options?: TaskActionOptions) => Promise<TaskChange | null>
} {
  const { task } = input
  const trpc = useTRPC()
  const trpcClient = useTRPCClient()
  const { trackTask } = useTrack()
  const { data: projects = [] } = useQuery(trpc.projects.list.queryOptions())
  // The task's own hub's projects; the other hubs' load when the menu opens.
  const moveTargets = useProjectsOnTaskHub(projects, task ? [task.id] : [])
  const { mutateAsync: updateTask } = useMutation(trpc.task.update.mutationOptions())
  const { mutateAsync: setTagsForTask } = useMutation(trpc.tags.setForTask.mutationOptions())
  const queryClient = useQueryClient()
  // The page runs in its task's hub scope: these reach the hub that owns the task.
  const { mutateAsync: shutdownAgents } = useMutation(trpc.pty.killTask.mutationOptions())
  // Undefined on a hub without 'agent-pause': no Pause item there.
  const pauseAgent = useAgentPause()
  const hasLiveAgent = useLiveSessionTaskIds().has(task?.id ?? '')
  const mainState = useSessionStateRaw(task ? mainAgentSessionId(task) : '')
  const [blockerDialogOpen, setBlockerDialogOpen] = useState(false)
  const [commentDialogOpen, setCommentDialogOpen] = useState(false)
  const [tagDialogOpen, setTagDialogOpen] = useState(false)
  // The Blocked dialog: open with the block it starts from (its links still blocking,
  // read as it opens), and who hears what it changed.
  const hubBlockedUntil = useHubHasFeature('blocked-until') === true
  const hubBlockerMatch = useHubHasFeature('blocker-match') === true
  const [blocking, setBlocking] = useState<{
    initial: BlockedInput
    links: TaskWatch[]
    /** Bumped when the links were read again while open (`BlockedDialog`'s `initialVersion`). */
    version: number
  } | null>(null)
  const blockedOutcome = useRef<((change: TaskChange | null) => void) | null>(null)
  // What blocks the task, kept read while B is offered: the dialog opens from it, and
  // reads it again as it opens (a blocker met on the hub since changes nothing here).
  const waitsOptions = trpc.task.getBlockerWaits.queryOptions(
    { taskId: task?.id ?? '' },
    { enabled: !!task && hubBlockedUntil && !!input.preloadBlocked, refetchOnMount: 'always' }
  )
  const { refetch: refetchWaits } = useQuery(waitsOptions)
  const preloadingWaits = !!task && hubBlockedUntil && !!input.preloadBlocked
  useEffect(() => {
    if (!preloadingWaits) return
    const again = (): void => void refetchWaits()
    window.addEventListener('slayzone:blocked-changed', again)
    return () => window.removeEventListener('slayzone:blocked-changed', again)
  }, [preloadingWaits, refetchWaits])

  if (!task)
    return {
      items: null,
      dialogs: null,
      acknowledge: async () => null,
      acknowledgeable: false,
      markDone: async () => null,
      setBlocked: async () => null,
      openBlocked: async () => null,
      editField: async () => null
    }
  const acknowledgeable = canAcknowledge(task, mainState, statusStage(task.status, input.columns))
  // Snoozed: neither unread nor unacknowledged (snooze.ts), so neither action is offered.
  const unread = isUnread(task)
  const offerMarkUnread = !unread && !isTaskSnoozed(task)

  const update = (
    patch: Omit<Parameters<typeof updateTask>[0], 'id'>,
    onDone?: () => void
  ): void => {
    updateTask({ id: task.id, ...patch })
      .then((updated) => {
        input.onTaskUpdated(updated)
        onDone?.()
      })
      .catch(() => toast.error("Couldn't update the task"))
  }

  /**
   * `update`, as a change Slay Mode's history can undo: `after` written, `before` the
   * task's values of the same fields. Null when the write failed (its toast said so).
   */
  const change = (
    kind: TaskChange['kind'],
    after: TaskChangePatch,
    payload?: Record<string, unknown>,
    // The write: `task.update` of `after`, or the named action that writes it.
    write?: () => Promise<Task>
  ): Promise<TaskChange | null> => {
    return new Promise((resolve) => {
      ;(write ? write() : updateTask({ id: task.id, ...after }))
        .then((updated) => {
          input.onTaskUpdated(updated)
          // With what the hub changed along with it (Done acknowledges): undo restores it.
          const landed = landedPatches(task, after, updated)
          resolve({ kind, taskId: task.id, ...landed, payload })
        })
        .catch(() => {
          toast.error("Couldn't update the task")
          resolve(null)
        })
    })
  }

  const actionOpts = { client: trpcClient }
  /** The one task an action wrote (none: it is gone). */
  const first = (tasks: Task[]): Task => {
    const [written] = tasks
    if (!written) throw new Error('Task not found')
    return written
  }

  const unsnooze = (): void => {
    snoozeTasks([task.id], null, actionOpts)
      .then((tasks) => input.onTaskUpdated(first(tasks)))
      .catch(() => toast.error("Couldn't update the task"))
  }

  const acknowledge = async (options?: TaskActionOptions): Promise<TaskChange | null> => {
    if (options?.confirm && !(await options.confirm())) return null
    return change('acknowledge', { acknowledged: true, needsAttention: false }, undefined, () =>
      acknowledgeTasks([task.id], actionOpts).then(first)
    )
  }

  const setStatus = (status: string, options?: TaskActionOptions): Promise<TaskChange | null> =>
    confirmTaskCompletion(
      [
        {
          taskId: task.id,
          status,
          title: task.title,
          pinned: task.pinned,
          pinOrder: task.pin_order,
          columns: input.columns,
          client: trpcClient,
          linkable: isLinkable(task)
        }
      ],
      { confirm: options?.confirm }
    ).then(async (gate) => {
      if (!gate.proceed) return null
      trackTask(task.id, 'task_status_changed', { from: task.status, to: status })
      // Completing closes the task's tab (the hub's `task.update` → `completeTasksOp`);
      // undo opens it again, in the background.
      const reopens =
        isCompletedStatus(status, input.columns) &&
        !isCompletedStatus(task.status, input.columns) &&
        useTabStore.getState().tabs.some((t) => t.type === 'task' && t.taskId === task.id)
      const done = await change('done', { status }, { from: task.status, to: status })
      if (!done) return null
      // Subtasks completed and the pin dropped with it: undone with it.
      const extra = await gate.afterComplete()
      if (!reopens) return extra ? { ...done, extra } : done
      const reopen = (): void => useTabStore.getState().openTaskInBackground(task.id)
      return {
        ...done,
        extra: {
          undo: async () => {
            await extra?.undo()
            reopen()
          },
          redo: async () => {
            await extra?.redo()
          },
          completedIds: extra?.completedIds
        }
      }
    })

  const markDone = (options?: TaskActionOptions): Promise<TaskChange | null> =>
    setStatus(getFirstCompletedStatus(input.columns) ?? 'done', options)

  // Blocking acknowledges the task and unblocking drops its note and time: the hub's
  // rules (`setTasksBlockedOp`), so undo restores what it changed with it.
  const setBlocked = (blocked: boolean): Promise<TaskChange | null> =>
    change(blocked ? 'block' : 'unblock', { isBlocked: blocked }, undefined, () =>
      setTasksBlocked([task.id], { blocked }, actionOpts).then(first)
    )

  /**
   * Who hears the Blocked dialog's outcome, taken once: by Mark blocked or Unblock as it
   * starts writing (the dialog closes before the write lands), else by the closing.
   */
  const takeBlockedOutcome = (): ((change: TaskChange | null) => void) => {
    const resolve = blockedOutcome.current
    blockedOutcome.current = null
    return (
      resolve ??
      (() => {
        /* no one waits: the dialog was not opened for an outcome */
      })
    )
  }
  const settleBlocked = (change: TaskChange | null): void => takeBlockedOutcome()(change)

  /** The task's links still blocking become `links` (met ones stay). */
  const writeLinks = (
    links: readonly TaskWatch[],
    refuseMet = false,
    match?: BlockerMatch
  ): Promise<void> => writeBlockerLinks(trpcClient, task.id, links, refuseMet, match)

  /** Undo / redo of the links, beside the fields: only when they changed. */
  const linksExtra = (from: readonly TaskWatch[], to: readonly TaskWatch[]): TaskChange['extra'] =>
    blockerLinksExtra(trpcClient, task.id, from, to)

  const openBlocked = async (): Promise<TaskChange | null> => {
    if (!hubBlockedUntil) return setBlocked(!task.is_blocked)
    settleBlocked(null)
    // Always read anew; open at once from the copy kept read (`preloadBlocked`), else
    // once the read lands.
    const read = queryClient.fetchQuery({ ...waitsOptions, staleTime: 0 }).catch(() => null)
    const kept = queryClient.getQueryData(waitsOptions.queryKey)
    const waits = kept ?? (await read)
    if (!waits) {
      toast.error("Couldn't read what blocks the task")
      return null
    }
    const linksOf = (w: NonNullable<typeof waits>): TaskWatch[] =>
      blockerWaitsUnmet(w).map((x) => ({ taskId: x.blockerTaskId, state: x.state }))
    const opening = (links: TaskWatch[], version: number) => ({
      links,
      version,
      initial: {
        watches: links,
        match: task.blocker_match ?? 'all',
        comment: task.blocked_comment,
        until: task.blocked_until ?? null
      }
    })
    return new Promise((resolve) => {
      blockedOutcome.current = resolve
      const links = linksOf(waits)
      setBlocking(opening(links, 0))
      if (!kept) return
      // The hub's links differ from the kept copy: start the open dialog over from them.
      void read.then((fresh) => {
        if (!fresh || blockedOutcome.current !== resolve) return
        const now = linksOf(fresh)
        const same =
          now.length === links.length &&
          now.every((l, i) => l.taskId === links[i]?.taskId && l.state === links[i]?.state)
        if (!same) setBlocking((b) => (b ? opening(now, b.version + 1) : b))
      })
    })
  }

  /** The dialog's Mark blocked: the links, then the task's fields. Rejects: the hub's
   *  reason, which the dialog shows (nothing written). Resolves once the links landed:
   *  only they can be refused, so the dialog closes then, not after the fields too
   *  (a failed field write says so in a toast). No links before or now: at once. */
  const block = async (input: BlockedInput, before: readonly TaskWatch[]): Promise<void> => {
    if (input.watches.length > 0 || before.length > 0)
      await writeLinks(
        input.watches,
        input.watches.length > 0,
        hubBlockerMatch ? input.match : undefined
      )
    void blockFields(input, before)
  }

  const blockFields = async (input: BlockedInput, before: readonly TaskWatch[]): Promise<void> => {
    const settle = takeBlockedOutcome()
    const byHand = input.watches.length === 0
    const after = {
      isBlocked: byHand,
      blockedComment: input.comment,
      // At the latest: lifts the reason, or ends the waits on tasks.
      blockedUntil: input.until
    }
    const payload = { blockers: input.watches.length, until: input.until }
    // By hand: the Blocked action. On tasks: the links block it (the hub acknowledges it
    // as they land); the note and time go with them.
    const done = byHand
      ? await change('block', after, payload, () =>
          setTasksBlocked(
            [task.id],
            { blocked: true, comment: input.comment, until: input.until },
            actionOpts
          ).then(first)
        )
      : await change('block', after, payload)
    if (!byHand) trackTask(task.id, 'task_blocked', { hasComment: String(!!input.comment) })
    settle(done ? { ...done, extra: linksExtra(before, input.watches) } : null)
  }

  const unblock = (before: readonly TaskWatch[]): void => {
    const settle = takeBlockedOutcome()
    void (before.length > 0 ? writeLinks([]) : Promise.resolve())
      .then(() =>
        change(
          'unblock',
          { isBlocked: false, blockedComment: null, blockedUntil: null },
          undefined,
          () => setTasksBlocked([task.id], { blocked: false }, actionOpts).then(first)
        )
      )
      .then(
        (done) => settle(done ? { ...done, extra: linksExtra(before, []) } : null),
        () => {
          toast.error("Couldn't unblock the task")
          settle(null)
        }
      )
  }

  /** The task's tags become `tagIds`: the write, and the page and its query told. */
  const writeTags = async (tagIds: string[]): Promise<void> => {
    await trpcClient.tags.setForTask.mutate({ taskId: task.id, tagIds })
    input.onTagsChange(tagIds)
    void queryClient.invalidateQueries(trpc.tags.getForTask.queryFilter({ taskId: task.id }))
  }

  const editField = async (
    edit: TaskFieldEdit,
    options?: TaskActionOptions
  ): Promise<TaskChange | null> => {
    const payload = (field: TaskEditField, to: string | null) => ({ field, to })
    switch (edit.field) {
      case 'priority':
        trackTask(task.id, 'task_priority_changed', { priority: String(edit.value) })
        return change('edit', { priority: edit.value }, payload('priority', edit.label))
      case 'size':
        return change('edit', { taskSizeEstimate: edit.value }, payload('size', edit.label))
      case 'due':
        if (edit.value) trackTask(task.id, 'due_date_set')
        return change('edit', { dueDate: edit.value }, payload('due', edit.label))
      case 'status':
        // Completing: Done's gate, its subtasks and its tab (`setStatus`).
        if (isCompletedStatus(edit.value, input.columns)) return setStatus(edit.value, options)
        trackTask(task.id, 'task_status_changed', { from: task.status, to: edit.value })
        return change('edit', { status: edit.value }, payload('status', edit.label))
      case 'tags': {
        const add = edit.value.filter((id) => !edit.initial.includes(id))
        const remove = edit.initial.filter((id) => !edit.value.includes(id))
        if (!add.length && !remove.length) return null
        const read = async (): Promise<string[]> =>
          (await trpcClient.tags.getForTask.query({ taskId: task.id })).map((tag) => tag.id)
        // Apply the toggles to the latest assignment so a tag changed elsewhere stays put.
        return read()
          .then(async (before): Promise<TaskChange | null> => {
            const added = add.filter((id) => !before.includes(id))
            const removed = before.filter((id) => remove.includes(id))
            if (!added.length && !removed.length) return null
            const after = [...before.filter((id) => !removed.includes(id)), ...added]
            await writeTags(after)
            if (added.length) trackTask(task.id, 'tag_assigned')
            return {
              kind: 'edit',
              taskId: task.id,
              before: {},
              after: {},
              payload: { field: 'tags', added: added.length, removed: removed.length },
              extra: {
                holds: async (which) => {
                  const expected = which === 'undo' ? after : before
                  const current = await read()
                  return (
                    current.length === expected.length &&
                    current.every((id) => expected.includes(id))
                  )
                },
                undo: () => writeTags(before),
                redo: () => writeTags(after)
              }
            }
          })
          .catch(() => {
            toast.error("Couldn't change the task's tags")
            return null
          })
      }
    }
  }

  const toggleTag = (tagId: string, checked: boolean): void => {
    if (checked) trackTask(task.id, 'tag_assigned')
    const next = checked
      ? [...input.taskTagIds, tagId]
      : input.taskTagIds.filter((id) => id !== tagId)
    setTagsForTask({ taskId: task.id, tagIds: next })
      .then(() => input.onTagsChange(next))
      .catch(() => toast.error("Couldn't change the task's tags"))
  }

  const items = (
    <TaskActionsMenuItemsAcrossHubs
      kit={dropdownMenuKit}
      task={task}
      columns={input.columns}
      moveTargets={moveTargets}
      tags={input.tags}
      taskTagIds={input.taskTagIds}
      isPinned={task.pinned}
      readOnly={input.readOnly}
      onStatusChange={setStatus}
      onPriorityChange={(priority) => {
        trackTask(task.id, 'task_priority_changed', { priority: String(priority) })
        update({ priority })
      }}
      onTagToggle={toggleTag}
      onNewTag={() => setTagDialogOpen(true)}
      onToggleBlocked={() => setBlocked(!task.is_blocked)}
      onSetBlocker={() => setBlockerDialogOpen(true)}
      onBlockedComment={() => setCommentDialogOpen(true)}
      onUnsnooze={unsnooze}
      onOpenSnooze={input.onOpenSnooze}
      onTogglePin={input.onSetPinned ? () => input.onSetPinned?.(task.id, !task.pinned) : undefined}
      onAcknowledge={acknowledgeable || unread ? () => void acknowledge() : undefined}
      onMarkUnread={
        offerMarkUnread
          ? () => {
              trackTask(task.id, 'task_marked_unread')
              noteMarkedUnread(task.id)
              update({ needsAttention: true })
            }
          : undefined
      }
      onCopyToProject={() => input.onMoveToProject(task.project_id, 'copy')}
      onMoveToProject={(projectId) => input.onMoveToProject(projectId, 'move')}
      onDuplicate={input.onDuplicate}
      onCopyTitle={() => {
        trackTask(task.id, 'copy_title')
        void safeClipboardWriteText(task.title)
      }}
      onCopyLink={() => {
        trackTask(task.id, 'copy_link')
        void safeClipboardWriteText(`slayzone://task/${task.id}`)
      }}
      onPauseAgent={
        hasLiveAgent && !input.readOnly && pauseAgent ? () => pauseAgent(task.id) : undefined
      }
      onShutdownAgent={
        hasLiveAgent && !input.readOnly
          ? () => {
              shutdownAgents({ taskId: task.id }).catch((err: unknown) =>
                toast.error(
                  `Couldn't shut down the agent: ${err instanceof Error ? err.message : String(err)}`
                )
              )
            }
          : undefined
      }
      onArchive={input.onArchive}
      onUnarchive={input.onUnarchive}
      onDelete={input.onDelete}
    />
  )

  const dialogs = (
    <>
      <MountWhenOpened open={blockerDialogOpen}>
        <BlockerDialog
          taskId={blockerDialogOpen ? task.id : null}
          projects={projects}
          onClose={() => setBlockerDialogOpen(false)}
        />
      </MountWhenOpened>
      {/* Each opening starts from the task's comment */}
      {commentDialogOpen && (
        <BlockedCommentDialog
          open
          onOpenChange={setCommentDialogOpen}
          initialComment={task.blocked_comment}
          onSubmit={(comment) => {
            setTasksBlocked([task.id], { blocked: true, comment }, actionOpts)
              .then((tasks) => input.onTaskUpdated(first(tasks)))
              .catch(() => toast.error("Couldn't update the task"))
          }}
        />
      )}
      {blocking && (
        <BlockedDialog
          open
          onOpenChange={(open) => {
            if (open) return
            setBlocking(null)
            // Closed without Mark blocked or Unblock (those settle it first): nothing.
            settleBlocked(null)
          }}
          taskId={task.id}
          title={task.title}
          blocked={task.is_blocked || blocking.links.length > 0}
          initial={blocking.initial}
          initialVersion={blocking.version}
          offerMatch={hubBlockerMatch}
          onBlock={(input) => block(input, blocking.links)}
          onUnblock={() => unblock(blocking.links)}
        />
      )}
      <MountWhenOpened open={tagDialogOpen}>
        <CreateTagDialog
          open={tagDialogOpen}
          onOpenChange={setTagDialogOpen}
          projectId={task.project_id}
          tag={null}
          existingTags={input.tags}
          onCreated={(tag) => {
            input.onTagCreated(tag)
            toggleTag(tag.id, true)
          }}
        />
      </MountWhenOpened>
    </>
  )

  return {
    items,
    dialogs,
    acknowledge,
    acknowledgeable,
    markDone,
    setBlocked,
    openBlocked,
    editField
  }
}

/**
 * The task actions, with the other hubs' projects in "Move to". Rendered inside the
 * menu, so those load when it opens, not on every task page; the move dialog the pick
 * opens reads the same cache.
 */
function TaskActionsMenuItemsAcrossHubs(
  props: Omit<TaskActionsMenuItemsProps, 'otherHubProjects'>
): React.JSX.Element {
  return <TaskActionsMenuItems {...props} otherHubProjects={useOtherHubProjects()} />
}
