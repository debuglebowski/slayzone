import { Fragment } from 'react'
import {
  AlarmClock,
  Archive,
  ArchiveRestore,
  Bell,
  Check,
  CheckCheck,
  CircleDot,
  Copy,
  CopyPlus,
  FolderInput,
  FolderPlus,
  ListChecks,
  MessageSquare,
  Pin,
  PinOff,
  Plus,
  Pause,
  Power,
  ShieldAlert,
  Signal,
  Tag as TagIcon,
  Trash2,
  X,
  Zap,
  ZapOff
} from 'lucide-react'
import { buildStatusOptions, getColumnStatusStyle, PriorityIcon, type MenuKit } from '@slayzone/ui'
import { isTaskSnoozed, type Task } from '@slayzone/task-contracts'
import type { ColumnConfig } from '@slayzone/projects-contracts'
import type { Tag } from '@slayzone/tags/shared'
import type { OtherHubProjects } from './MoveTaskDialog'
import { useSuperSlay } from './superslay/superSlayStore'
import { useSuperSlayLeftOut } from './superslay/useSuperSlaySettings'

const PRIORITY_LABELS: Record<number, string> = {
  1: 'Urgent',
  2: 'High',
  3: 'Medium',
  4: 'Low',
  5: 'Someday'
}

/** A project "Move to" lists. */
export interface TaskMoveTarget {
  id: string
  name: string
  color: string
}

export interface TaskActionsMenuItemsProps {
  /** The menu the items render in: a context menu or a dropdown. */
  kit: MenuKit
  task: Task
  columns?: ColumnConfig[] | null
  /** The task's own hub's projects ("Move to"). */
  moveTargets: readonly TaskMoveTarget[]
  /** Other hubs' projects: a move there copies the task over. */
  otherHubProjects?: readonly OtherHubProjects[]
  /** Absent: no Tags submenu. */
  tags?: Tag[]
  taskTagIds?: string[]
  isBlocked?: boolean
  isPinned?: boolean
  /** The user may only view this task (T-100): only copying is offered. */
  readOnly?: boolean
  onStatusChange: (status: string) => void
  onPriorityChange: (priority: number) => void
  /** Absent: no Tags submenu. */
  onTagToggle?: (tagId: string, checked: boolean) => void
  onNewTag?: () => void
  onToggleBlocked: () => void
  onSetBlocker: () => void
  onBlockedComment: () => void
  onUnsnooze: () => void
  /** Opens the snooze dialog. */
  onOpenSnooze: () => void
  /** Absent: no Pin item. */
  onTogglePin?: () => void
  /** Absent: no "Acknowledge" item (moves the task from Needs you to Idle, and
   *  clears its unread dot). */
  onAcknowledge?: () => void
  /** Absent: no "Mark as unread" item. */
  onMarkUnread?: () => void
  /** Absent: no "Shut down agent" item. */
  onShutdownAgent?: () => void
  /** Absent (or a plain-terminal task, which has no conversation to resume): no
   *  "Pause agent" item. Pause = hibernate now; the agent resumes on open. */
  onPauseAgent?: () => void
  onCopyToProject: () => void
  /** A project other than the task's own was picked in "Move to". */
  onMoveToProject: (projectId: string) => void
  onDuplicate: () => void
  onCopyTitle: () => void
  onCopyLink: () => void
  onArchive: () => void
  /** Present: an archived task offers Unarchive in Archive's place. */
  onUnarchive?: () => void
  onDelete: () => void
}

/**
 * A task's actions, in whichever menu holds them (`kit`): the right-click menu of a
 * card, row or tree item, and the task page's ⋮ menu. One list, so both offer the
 * same actions in the same order; each host owns the dialogs its callbacks open.
 */
export function TaskActionsMenuItems(props: TaskActionsMenuItemsProps): React.JSX.Element {
  const { kit: M, task, columns } = props
  // A shell hosts SuperSlay: tasks can be left out of its queue.
  const superSlay = useSuperSlay((s) => s.available)
  const onPauseAgent = task.agent_id === 'terminal' ? undefined : props.onPauseAgent
  const copyMenu = (
    <M.Sub>
      <M.SubTrigger data-testid="task-actions-copy">
        <Copy className="mr-2 size-3.5" />
        Copy
      </M.SubTrigger>
      <M.SubContent>
        <M.Item onSelect={props.onCopyTitle}>Title</M.Item>
        <M.Item onSelect={props.onCopyLink}>Link</M.Item>
      </M.SubContent>
    </M.Sub>
  )

  // A task the user may only view (T-100): nothing here changes it.
  if (props.readOnly) {
    return (
      <>
        <M.Label className="text-xs text-muted-foreground">View only</M.Label>
        {copyMenu}
      </>
    )
  }

  const statusOptions = buildStatusOptions(columns)
  const isSnoozed = isTaskSnoozed(task)
  const isArchived = !!task.archived_at
  const { tags, onTagToggle, onNewTag } = props

  return (
    <>
      {/* Status submenu */}
      <M.Sub>
        <M.SubTrigger data-testid="task-actions-status">
          <CircleDot className="mr-2 size-3.5" />
          <span className="flex-1">Status</span>
          <span className="text-muted-foreground text-xs mr-1.5">S</span>
        </M.SubTrigger>
        <M.SubContent>
          <M.RadioGroup value={task.status} onValueChange={props.onStatusChange}>
            {statusOptions.map((s) => {
              const style = getColumnStatusStyle(s.value, columns)
              const Icon = style?.icon
              return (
                <M.RadioItem key={s.value} value={s.value}>
                  {Icon && <Icon className={`mr-1.5 size-3.5 ${style?.iconClass ?? ''}`} />}
                  {s.label}
                </M.RadioItem>
              )
            })}
          </M.RadioGroup>
        </M.SubContent>
      </M.Sub>

      {/* Priority submenu */}
      <M.Sub>
        <M.SubTrigger data-testid="task-actions-priority">
          <Signal className="mr-2 size-3.5" />
          <span className="flex-1">Priority</span>
          <span className="text-muted-foreground text-xs mr-1.5">P</span>
        </M.SubTrigger>
        <M.SubContent>
          <M.RadioGroup
            value={String(task.priority)}
            onValueChange={(v) => props.onPriorityChange(parseInt(v, 10))}
          >
            {Object.entries(PRIORITY_LABELS).map(([value, label]) => (
              <M.RadioItem key={value} value={value}>
                <PriorityIcon priority={Number(value)} className="mr-1.5 size-3.5" />
                {label}
              </M.RadioItem>
            ))}
          </M.RadioGroup>
        </M.SubContent>
      </M.Sub>

      {/* Tags submenu */}
      {tags && onTagToggle && (
        <M.Sub>
          <M.SubTrigger data-testid="task-actions-tags">
            <TagIcon className="mr-2 size-3.5" />
            Tags
          </M.SubTrigger>
          <M.SubContent>
            {tags.map((tag) => (
              <M.CheckboxItem
                key={tag.id}
                checked={props.taskTagIds?.includes(tag.id) ?? false}
                onCheckedChange={(checked) => onTagToggle(tag.id, checked === true)}
                onSelect={(e) => e.preventDefault()}
              >
                <span
                  className="rounded px-1.5 py-0.5 text-xs font-medium"
                  style={{ backgroundColor: tag.color, color: tag.text_color }}
                >
                  {tag.name}
                </span>
              </M.CheckboxItem>
            ))}
            {onNewTag && (
              <>
                {tags.length > 0 && <M.Separator />}
                <M.Item onSelect={onNewTag}>
                  <Plus className="h-3.5 w-3.5 mr-1.5" />
                  New tag
                </M.Item>
              </>
            )}
          </M.SubContent>
        </M.Sub>
      )}

      {/* Blocked toggle */}
      <M.Item onSelect={props.onToggleBlocked} data-testid="task-actions-blocked">
        <ShieldAlert className="mr-2 size-3.5" />
        <span className="flex items-center gap-2">
          Blocked
          {(props.isBlocked ?? task.is_blocked) && <Check className="size-3.5" />}
        </span>
        <span className="text-muted-foreground text-xs mr-1.5">B</span>
      </M.Item>

      {/* Blocked by submenu */}
      <M.Sub>
        <M.SubTrigger data-testid="task-actions-blocked-by">
          <ShieldAlert className="mr-2 size-3.5" />
          <span className="flex-1">Blocked by</span>
          <span className="text-muted-foreground text-xs mr-1.5">&#8679;B</span>
        </M.SubTrigger>
        <M.SubContent>
          <M.Item onSelect={props.onSetBlocker}>
            <ListChecks className="mr-2 size-3.5" />
            Set blocking task
          </M.Item>
          <M.Item onSelect={props.onBlockedComment}>
            <MessageSquare className="mr-2 size-3.5" />
            Set blocked with comment
          </M.Item>
        </M.SubContent>
      </M.Sub>

      {/* Snooze: the snooze dialog (type a time, or a preset) */}
      <M.Item data-testid="task-actions-snooze" onSelect={props.onOpenSnooze}>
        <AlarmClock className="mr-2 size-3.5" />
        {isSnoozed ? 'Snoozed…' : 'Snooze…'}
      </M.Item>
      {isSnoozed && (
        <M.Item onSelect={props.onUnsnooze}>
          <X className="mr-2 size-3.5" />
          Unsnooze
        </M.Item>
      )}

      {(props.onTogglePin || superSlay || props.onAcknowledge || props.onMarkUnread) && (
        <>
          <M.Separator />
          {props.onTogglePin && (
            <M.Item onSelect={props.onTogglePin} data-testid="task-actions-pin">
              {props.isPinned ? (
                <PinOff className="mr-2 size-3.5" />
              ) : (
                <Pin className="mr-2 size-3.5" />
              )}
              {props.isPinned ? 'Unpin' : 'Pin'}
            </M.Item>
          )}
          {/* Leave out of SuperSlay — never in its queue (an orchestrator, say), until
              brought back. Offered where a shell hosts SuperSlay. */}
          {superSlay && <SuperSlayLeftOutItem kit={M} taskId={task.id} />}
          {/* Acknowledge — the stopped agent was seen to: Needs you → Idle (until
              its next user turn), and the unread dot goes. */}
          {props.onAcknowledge && (
            <M.Item onSelect={props.onAcknowledge} data-testid="task-actions-acknowledge">
              <CheckCheck className="mr-2 size-3.5" />
              Acknowledge
            </M.Item>
          )}
          {/* Mark as unread — re-arms the unread dot only (the group stays). Read
              again on the next open, or via Acknowledge. */}
          {props.onMarkUnread && (
            <M.Item onSelect={props.onMarkUnread} data-testid="task-actions-mark-unread">
              <Bell className="mr-2 size-3.5" />
              Mark as unread
            </M.Item>
          )}
        </>
      )}

      {(props.onShutdownAgent || onPauseAgent) && (
        <>
          <M.Separator />
          {onPauseAgent && (
            <M.Item onSelect={onPauseAgent} data-testid="task-actions-pause-agent">
              <Pause className="mr-2 size-3.5" />
              Pause agent
            </M.Item>
          )}
          {props.onShutdownAgent && (
            <M.Item onSelect={props.onShutdownAgent} data-testid="task-actions-shutdown-agent">
              <Power className="mr-2 size-3.5" />
              Shut down agent
            </M.Item>
          )}
        </>
      )}

      <M.Separator />

      <M.Item onSelect={props.onCopyToProject} data-testid="task-actions-copy-to-project">
        <FolderPlus className="mr-2 size-3.5" />
        Copy to project…
      </M.Item>
      {/* Move to project */}
      <M.Sub>
        <M.SubTrigger data-testid="task-actions-move-to">
          <FolderInput className="mr-2 size-3.5" />
          Move to
        </M.SubTrigger>
        <M.SubContent>
          <M.RadioGroup
            value={task.project_id}
            onValueChange={(projectId) => {
              if (projectId !== task.project_id) props.onMoveToProject(projectId)
            }}
          >
            {props.moveTargets.map((p) => (
              <M.RadioItem key={p.id} value={p.id}>
                <span
                  className="inline-block w-2 h-2 rounded-full mr-2"
                  style={{ backgroundColor: p.color }}
                />
                {p.name}
              </M.RadioItem>
            ))}
            {(props.otherHubProjects ?? []).map((h) => (
              <Fragment key={h.hubId}>
                <M.Separator />
                <M.Label className="text-xs text-muted-foreground">{h.hubLabel}</M.Label>
                {h.projects.map((p) => (
                  <M.RadioItem key={p.id} value={p.id}>
                    <span
                      className="inline-block w-2 h-2 rounded-full mr-2"
                      style={{ backgroundColor: p.color }}
                    />
                    {p.name}
                  </M.RadioItem>
                ))}
              </Fragment>
            ))}
          </M.RadioGroup>
        </M.SubContent>
      </M.Sub>

      {/* Duplicate as a fresh follow-up */}
      <M.Item onSelect={props.onDuplicate} data-testid="task-actions-duplicate">
        <CopyPlus className="mr-2 size-3.5" />
        Duplicate…
      </M.Item>

      {copyMenu}

      <M.Separator />

      {isArchived && props.onUnarchive ? (
        <M.Item onSelect={props.onUnarchive} data-testid="task-actions-unarchive">
          <ArchiveRestore className="size-3.5" />
          Unarchive
        </M.Item>
      ) : (
        <M.Item onSelect={props.onArchive} data-testid="task-actions-archive">
          <Archive className="size-3.5" />
          Archive
        </M.Item>
      )}

      <M.Item variant="destructive" onSelect={props.onDelete} data-testid="task-actions-delete">
        <Trash2 className="size-3.5" />
        Delete
      </M.Item>
    </>
  )
}

/**
 * "Leave out of SuperSlay" / "Bring back to SuperSlay": the task in or out of SuperSlay's
 * queue (its per-user `leftOutTaskIds`). Mounted with the open menu only, so a board's
 * cards read the setting only when one's menu opens.
 */
function SuperSlayLeftOutItem({ kit: M, taskId }: { kit: MenuKit; taskId: string }) {
  const { leftOut, setLeftOut } = useSuperSlayLeftOut(taskId)
  return (
    <M.Item onSelect={() => setLeftOut()} data-testid="task-actions-superslay">
      {leftOut ? <Zap className="mr-2 size-3.5" /> : <ZapOff className="mr-2 size-3.5" />}
      {leftOut ? 'Bring back to SuperSlay' : 'Leave out of SuperSlay'}
    </M.Item>
  )
}
