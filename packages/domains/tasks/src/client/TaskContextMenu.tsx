import { useState } from 'react'
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuTrigger,
  contextMenuKit,
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  MountWhenOpened,
  safeClipboardWriteText
} from '@slayzone/ui'
import {
  canAcknowledge,
  isTaskSnoozed,
  isUnread,
  needsAttentionAtAfter,
  statusStage,
  type Task,
  type TaskStatus
} from '@slayzone/task-contracts'
import { useSessionStateRaw } from '@slayzone/terminal'
import type { Project } from '@slayzone/projects-contracts'
import type { ColumnConfig } from '@slayzone/projects-contracts'
import type { Tag } from '@slayzone/tags/shared'
import { CreateTagDialog } from '@slayzone/tags/client'
import { useTrack } from '@slayzone/telemetry/client'
import { noteMarkedUnread } from '@slayzone/tabs-state'
import { useIsTaskViewOnly } from '@slayzone/projects/client'
import { useCrossHubMoveTargets } from './useCrossHubMoveTargets'
import {
  BlockedCommentDialog,
  SnoozeDialog,
  BlockerDialog,
  DuplicateTaskDialog,
  MoveTaskDialog,
  TaskActionsMenuItems,
  reportDeleteTaskError,
  useProjectsOnTaskHub
} from '@slayzone/task/client'

interface TaskContextMenuProps {
  task: Task
  projects: Project[]
  columns?: ColumnConfig[] | null
  tags?: Tag[]
  taskTagIds?: string[]
  isBlocked?: boolean
  onUpdateTask: (taskId: string, updates: Partial<Task>) => void
  onArchiveTask: (taskId: string) => void
  /** Reports its own outcome; rejects when the task was not deleted. */
  onDeleteTask: (taskId: string) => Promise<void>
  onTaskTagsChange?: (taskId: string, tagIds: string[]) => void
  onTagCreated?: (tag: Tag) => void
  /** Provided when the task has an active agent session (PTY or chat). Renders a "Shut down agent" item. */
  onShutdownAgent?: () => void
  /** Provided when the task has an active agent session. Renders a "Pause agent" item (hibernate now). */
  onPauseAgent?: () => void
  /** When defined, renders a Pin/Unpin item. */
  isPinned?: boolean
  onTogglePin?: () => void
  /** The user may only view this task (T-100): the menu offers copying, nothing else. */
  readOnly?: boolean
  children: React.ReactNode
}

export function TaskContextMenu({
  task,
  projects,
  columns,
  tags,
  taskTagIds,
  isBlocked,
  onUpdateTask,
  onArchiveTask,
  onDeleteTask,
  onTaskTagsChange,
  onTagCreated,
  onShutdownAgent,
  onPauseAgent,
  isPinned,
  onTogglePin,
  readOnly: readOnlyProp = false,
  children
}: TaskContextMenuProps): React.JSX.Element {
  const viewOnly = useIsTaskViewOnly(task.id)
  const readOnly = readOnlyProp || viewOnly
  const { trackTask } = useTrack()
  // Acknowledge: offered while the stopped main agent still needs you, or the task is
  // unread (it clears that too). Mark as unread: whenever it isn't unread — it sets the
  // dot only, never the group. A snoozed task is neither (snooze.ts): it offers neither;
  // waking makes it unread and unacknowledged anyway.
  const mainState = useSessionStateRaw(`${task.id}:${task.id}`)
  const unread = isUnread(task)
  const offerAcknowledge =
    canAcknowledge(task, mainState, statusStage(task.status, columns)) || unread
  const offerMarkUnread = !unread && !isTaskSnoozed(task)
  const [archiveDialogOpen, setArchiveDialogOpen] = useState(false)
  const [deleteDialogOpen, setDeleteDialogOpen] = useState(false)
  const [snoozeOpen, setSnoozeOpen] = useState(false)
  const [tagDialogOpen, setTagDialogOpen] = useState(false)
  const [blockerDialogOpen, setBlockerDialogOpen] = useState(false)
  const [commentDialogOpen, setCommentDialogOpen] = useState(false)
  /** The project picked in "Move to": the move dialog confirms it. */
  const [moveMode, setMoveMode] = useState<'move' | 'copy'>('move')
  const [moveTargetId, setMoveTargetId] = useState<string | null>(null)
  const [duplicateDialogOpen, setDuplicateDialogOpen] = useState(false)
  // A task moves only between projects of its own hub.
  const moveTargets = useProjectsOnTaskHub(projects, [task.id])
  // Other hubs' projects: a move there copies the task over, in the background.
  const { otherHubProjects, onMoveToOtherHub } = useCrossHubMoveTargets(projects, [task.id])

  const handleStatusChange = (status: string): void => {
    trackTask(task.id, 'task_status_changed', { from: task.status, to: status })
    onUpdateTask(task.id, { status: status as TaskStatus })
  }

  const handlePriorityChange = (priority: number): void => {
    trackTask(task.id, 'task_priority_changed', { priority: String(priority) })
    onUpdateTask(task.id, { priority })
  }

  const handleTagToggle = (tagId: string, checked: boolean): void => {
    if (!onTaskTagsChange) return
    const current = taskTagIds ?? []
    const next = checked ? [...current, tagId] : current.filter((id) => id !== tagId)
    onTaskTagsChange(task.id, next)
  }

  const handleProjectChange = (projectId: string): void => {
    setMoveMode('move')
    setMoveTargetId(projectId)
  }

  const handleUnsnooze = (): void => {
    trackTask(task.id, 'task_unsnoozed')
    onUpdateTask(task.id, { snoozed_until: null } as Partial<Task>)
  }

  const handleCopyTitle = async (): Promise<void> => {
    trackTask(task.id, 'copy_title')
    await safeClipboardWriteText(task.title)
  }

  const handleCopyLink = async (): Promise<void> => {
    trackTask(task.id, 'copy_link')
    await safeClipboardWriteText(`slayzone://task/${task.id}`)
  }

  const handleArchiveConfirm = (): void => {
    onArchiveTask(task.id)
    setArchiveDialogOpen(false)
  }

  const handleDeleteConfirm = async (): Promise<void> => {
    trackTask(task.id, 'task_deleted', { was_temporary: Boolean(task.is_temporary) })
    setDeleteDialogOpen(false)
    // Delete is permanent: a refusal or failure must reach the user, never vanish
    // as an unhandled rejection.
    await onDeleteTask(task.id).catch(reportDeleteTaskError)
  }

  // Blocked handlers
  const handleToggleBlocked = (): void => {
    if (task.is_blocked) {
      trackTask(task.id, 'task_unblocked')
      onUpdateTask(task.id, { is_blocked: false, blocked_comment: null } as Partial<Task>)
    } else {
      trackTask(task.id, 'task_blocked', {})
      onUpdateTask(task.id, { is_blocked: true } as Partial<Task>)
    }
  }

  const handleAcknowledge = (): void => {
    trackTask(task.id, 'task_acknowledged')
    onUpdateTask(task.id, {
      acknowledged: true,
      needs_attention: false,
      needs_attention_at: null
    } as Partial<Task>)
  }

  const handleMarkUnread = (): void => {
    trackTask(task.id, 'task_marked_unread')
    noteMarkedUnread(task.id)
    onUpdateTask(task.id, {
      needs_attention: true,
      needs_attention_at: needsAttentionAtAfter(task, true, Date.now())
    } as Partial<Task>)
  }

  const handleSetBlockedWithComment = (comment: string | null): void => {
    trackTask(task.id, 'task_blocked', { hasComment: 'true' })
    onUpdateTask(task.id, { is_blocked: true, blocked_comment: comment } as Partial<Task>)
  }

  const items = (
    <TaskActionsMenuItems
      kit={contextMenuKit}
      task={task}
      columns={columns}
      moveTargets={moveTargets}
      otherHubProjects={otherHubProjects}
      tags={tags}
      taskTagIds={taskTagIds}
      isBlocked={isBlocked}
      isPinned={isPinned}
      readOnly={readOnly}
      onStatusChange={handleStatusChange}
      onPriorityChange={handlePriorityChange}
      onTagToggle={onTaskTagsChange ? handleTagToggle : undefined}
      onNewTag={() => setTagDialogOpen(true)}
      onToggleBlocked={handleToggleBlocked}
      onSetBlocker={() => setBlockerDialogOpen(true)}
      onBlockedComment={() => setCommentDialogOpen(true)}
      onUnsnooze={handleUnsnooze}
      onOpenSnooze={() => setSnoozeOpen(true)}
      onTogglePin={onTogglePin}
      onAcknowledge={offerAcknowledge ? handleAcknowledge : undefined}
      onMarkUnread={offerMarkUnread ? handleMarkUnread : undefined}
      onShutdownAgent={onShutdownAgent}
      onPauseAgent={onPauseAgent}
      onCopyToProject={() => {
        setMoveMode('copy')
        setMoveTargetId(task.project_id)
      }}
      onMoveToProject={handleProjectChange}
      onDuplicate={() => setDuplicateDialogOpen(true)}
      onCopyTitle={handleCopyTitle}
      onCopyLink={handleCopyLink}
      onArchive={() => setArchiveDialogOpen(true)}
      onDelete={() => setDeleteDialogOpen(true)}
    />
  )

  // A task the user may only view (T-100): nothing here changes it.
  if (readOnly) {
    return (
      <ContextMenu>
        <ContextMenuTrigger asChild>{children}</ContextMenuTrigger>
        <ContextMenuContent className="w-max min-w-60" data-testid="task-context-menu-view-only">
          {items}
        </ContextMenuContent>
      </ContextMenu>
    )
  }

  return (
    <>
      <ContextMenu>
        <ContextMenuTrigger asChild>{children}</ContextMenuTrigger>
        <ContextMenuContent className="w-max min-w-60">{items}</ContextMenuContent>
      </ContextMenu>

      {/* Every dialog below mounts on first open (MountWhenOpened): this menu
          wraps each kanban card / list row, so never-opened dialogs must cost
          nothing on a board of hundreds of tasks. */}

      {/* Archive confirmation dialog */}
      <MountWhenOpened open={archiveDialogOpen}>
        <AlertDialog open={archiveDialogOpen} onOpenChange={setArchiveDialogOpen}>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>Archive Task</AlertDialogTitle>
              <AlertDialogDescription>
                Archive "{task.title}"? You can restore it later from the archive.
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel>Cancel</AlertDialogCancel>
              <AlertDialogAction onClick={handleArchiveConfirm}>Archive</AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      </MountWhenOpened>

      {/* Delete confirmation dialog */}
      <MountWhenOpened open={deleteDialogOpen}>
        <AlertDialog open={deleteDialogOpen} onOpenChange={setDeleteDialogOpen}>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>Delete Task</AlertDialogTitle>
              <AlertDialogDescription>
                Permanently delete "{task.title}" and its SlayZone files and history? This cannot be
                undone.
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel>Cancel</AlertDialogCancel>
              <AlertDialogAction onClick={handleDeleteConfirm}>Delete</AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      </MountWhenOpened>

      {/* Snooze dialog */}
      <MountWhenOpened open={snoozeOpen}>
        <SnoozeDialog
          open={snoozeOpen}
          onOpenChange={setSnoozeOpen}
          description={task.title}
          snoozedUntil={task.snoozed_until}
          snoozeWakeOn={task.snooze_wake_on}
          snoozeTaskIds={[task.id]}
          onSnooze={(until) => {
            trackTask(task.id, 'task_snoozed')
            onUpdateTask(task.id, { snoozed_until: until } as Partial<Task>)
          }}
          onWaitSnoozed={() => trackTask(task.id, 'task_snoozed')}
          onUnsnooze={handleUnsnooze}
        />
      </MountWhenOpened>

      {/* Create tag dialog */}
      {tags && (
        <MountWhenOpened open={tagDialogOpen}>
          <CreateTagDialog
            open={tagDialogOpen}
            onOpenChange={setTagDialogOpen}
            projectId={task.project_id}
            tag={null}
            existingTags={tags}
            onCreated={(tag) => {
              onTagCreated?.(tag)
              handleTagToggle(tag.id, true)
            }}
          />
        </MountWhenOpened>
      )}

      {/* Move to project: confirms the pick, says what the move does */}
      <MountWhenOpened open={moveTargetId !== null}>
        <MoveTaskDialog
          initialMode={moveMode}
          open={moveTargetId !== null}
          onOpenChange={(open) => {
            if (!open) setMoveTargetId(null)
          }}
          taskIds={[task.id]}
          initialProjectId={moveTargetId ?? undefined}
          otherHubProjects={otherHubProjects}
          onMoveToOtherHub={onMoveToOtherHub}
        />
      </MountWhenOpened>

      <MountWhenOpened open={duplicateDialogOpen}>
        <DuplicateTaskDialog
          open={duplicateDialogOpen}
          onOpenChange={setDuplicateDialogOpen}
          task={task}
        />
      </MountWhenOpened>

      {/* Blocking task dialog */}
      <MountWhenOpened open={blockerDialogOpen}>
        <BlockerDialog
          taskId={blockerDialogOpen ? task.id : null}
          projects={projects}
          onClose={() => setBlockerDialogOpen(false)}
        />
      </MountWhenOpened>

      {/* Blocked with comment dialog: each opening starts from the task's comment */}
      {commentDialogOpen && (
        <BlockedCommentDialog
          open
          onOpenChange={setCommentDialogOpen}
          initialComment={task.blocked_comment}
          onSubmit={handleSetBlockedWithComment}
        />
      )}
    </>
  )
}
