import { useState, type ReactNode } from 'react'
import { useMutation, useQuery } from '@tanstack/react-query'
import { dropdownMenuKit, MountWhenOpened, safeClipboardWriteText, toast } from '@slayzone/ui'
import { canAcknowledge, isTaskSnoozed, isUnread, type Task } from '@slayzone/task-contracts'
import { getFirstCompletedStatus, type ColumnConfig } from '@slayzone/projects-contracts'
import type { Tag } from '@slayzone/tags/shared'
import { CreateTagDialog } from '@slayzone/tags/client'
import { useTrack } from '@slayzone/telemetry/client'
import { noteMarkedUnread } from '@slayzone/tabs-state'
import { useLiveSessionTaskIds, useSessionStateRaw } from '@slayzone/terminal/client'
import { useTRPC, useTRPCClient } from './trpc'
import { confirmTaskCompletion } from './completeOpenSubtasks'
import { taskPatchOf, type TaskChange, type TaskChangePatch } from './superslay/taskChange'
import { TaskActionsMenuItems, type TaskActionsMenuItemsProps } from './TaskActionsMenuItems'
import { BlockerDialog } from './BlockerDialog'
import { BlockedCommentDialog } from './BlockedCommentDialog'
import { useOtherHubProjects, useProjectsOnTaskHub } from './MoveTaskDialog'
import { useAgentPause } from './useAgentPause'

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
  acknowledge: () => Promise<TaskChange | null>
  /** Acknowledging would move it out of Needs you (`canAcknowledge`). */
  acknowledgeable: boolean
  /**
   * Moves the task to its project's first completed status (done), through the same
   * gate as the status menu (open subtasks ask first). What it changed, once it landed
   * (null: cancelled or failed).
   */
  markDone: () => Promise<TaskChange | null>
  /**
   * Marks the task blocked or not (unblocking drops its blocked comment). With
   * `acknowledge`, blocking also acknowledges it when it can be (`acknowledgeable`):
   * blocked, it no longer waits on you. What it changed, once it landed (null: failed).
   */
  setBlocked: (blocked: boolean, opts?: { acknowledge?: boolean }) => Promise<TaskChange | null>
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
  // The page runs in its task's hub scope: these reach the hub that owns the task.
  const { mutateAsync: shutdownAgents } = useMutation(trpc.pty.killTask.mutationOptions())
  // Undefined on a hub without 'agent-pause': no Pause item there.
  const pauseAgent = useAgentPause()
  const hasLiveAgent = useLiveSessionTaskIds().has(task?.id ?? '')
  const mainState = useSessionStateRaw(task ? `${task.id}:${task.id}` : '')
  const [blockerDialogOpen, setBlockerDialogOpen] = useState(false)
  const [commentDialogOpen, setCommentDialogOpen] = useState(false)
  const [tagDialogOpen, setTagDialogOpen] = useState(false)

  if (!task)
    return {
      items: null,
      dialogs: null,
      acknowledge: async () => null,
      acknowledgeable: false,
      markDone: async () => null,
      setBlocked: async () => null
    }
  const acknowledgeable = canAcknowledge(task, mainState)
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
   * `update`, as a change SuperSlay's history can undo: `after` written, `before` the
   * task's values of the same fields. Null when the write failed (its toast said so).
   */
  const change = (
    kind: TaskChange['kind'],
    after: TaskChangePatch,
    payload?: Record<string, unknown>
  ): Promise<TaskChange | null> => {
    const before = taskPatchOf(task, after)
    return new Promise((resolve) => {
      updateTask({ id: task.id, ...after })
        .then((updated) => {
          input.onTaskUpdated(updated)
          resolve({ kind, taskId: task.id, before, after, payload })
        })
        .catch(() => {
          toast.error("Couldn't update the task")
          resolve(null)
        })
    })
  }

  const unsnooze = (): void => {
    trackTask(task.id, 'task_unsnoozed')
    update({ snoozedUntil: null })
  }

  const acknowledge = (): Promise<TaskChange | null> => {
    trackTask(task.id, 'task_acknowledged')
    return change('acknowledge', { acknowledged: true, needsAttention: false })
  }

  const setStatus = (status: string): Promise<TaskChange | null> =>
    confirmTaskCompletion([
      {
        taskId: task.id,
        status,
        title: task.title,
        pinned: task.pinned,
        pinOrder: task.pin_order,
        columns: input.columns,
        client: trpcClient
      }
    ]).then(async (gate) => {
      if (!gate.proceed) return null
      trackTask(task.id, 'task_status_changed', { from: task.status, to: status })
      const done = await change('done', { status }, { from: task.status, to: status })
      if (!done) return null
      // Subtasks completed and the pin dropped with it: undone with it.
      const extra = await gate.afterComplete()
      return extra ? { ...done, extra } : done
    })

  const markDone = (): Promise<TaskChange | null> =>
    setStatus(getFirstCompletedStatus(input.columns) ?? 'done')

  const setBlocked = (
    blocked: boolean,
    opts?: { acknowledge?: boolean }
  ): Promise<TaskChange | null> => {
    if (!blocked) {
      trackTask(task.id, 'task_unblocked')
      return change('unblock', { isBlocked: false, blockedComment: null })
    }
    trackTask(task.id, 'task_blocked', {})
    const ack = !!opts?.acknowledge && acknowledgeable
    if (ack) trackTask(task.id, 'task_acknowledged')
    return change('block', {
      isBlocked: true,
      ...(ack ? { acknowledged: true, needsAttention: false } : {})
    })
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
      onAcknowledge={acknowledgeable || unread ? acknowledge : undefined}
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
            trackTask(task.id, 'task_blocked', { hasComment: 'true' })
            update({ isBlocked: true, blockedComment: comment })
          }}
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

  return { items, dialogs, acknowledge, acknowledgeable, markDone, setBlocked }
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
