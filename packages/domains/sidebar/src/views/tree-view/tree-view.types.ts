import type { MouseEvent as ReactMouseEvent } from 'react'
import type { Task } from '@slayzone/task-contracts'
import type { Tag } from '@slayzone/tags/shared'
import type { SidebarViewContext } from '../types'

export type ProjDropMode = 'before' | 'after' | 'merge'

export interface TaskRowDragData {
  kind: 'task'
  projectId: string
  /** Either a status id or 'p1'..'p5' depending on treeGroupBy. */
  groupValue: string
  parentId: string | null
}

export interface GroupDropData {
  kind: 'group'
  projectId: string
  groupValue: string
}

export interface ProjectDragData {
  kind: 'project'
  projectId: string
  /** Group the project currently belongs to, or null = top-level. */
  groupId: string | null
}

export interface ProjectGroupDragData {
  kind: 'project-group'
  groupId: string
}

export interface TaskBranchCtx {
  childrenByParent: Map<string, Task[]>
  activeTaskId: string | null
  openTabTaskIds: Set<string>
  doneTaskIds?: Set<string>
  taskProgress?: Map<string, number>
  columnsByProjectId?: Map<string, import('@slayzone/projects-contracts').ColumnConfig[] | null>
  pinnedSet: Set<string>
  selectedTaskIds: Set<string>
  selectedTaskIdArr: string[]
  /** Id of the currently-dragged row (null when no drag). Used so all rows
   * in a multi-drag can hide together — the dragged row plus every other
   * selected row vanishes while the floating preview shows the count. */
  activeDragTaskId: string | null
  treeShowStatus: boolean
  treeShowPriority: boolean
  treeShowWorktree: boolean
  /** Task id → its worktree's colour (absent: not known / none — neutral pill). */
  worktreeColors: ReadonlyMap<string, string>
  /** Task id → where its work runs (laptop / cloud icon). Empty when hidden or
   * when no task runs remotely. */
  computerPlaces: ReadonlyMap<
    string,
    import('@slayzone/task/client/task-computer-place').TaskComputerPlace
  >
  /** Task id → tags to render as chips. Empty when "Show tags" is off. */
  tagsByTaskId: Map<string, Tag[]>
  /** Task ids to mark with a "Blocked" icon. Empty when the toggle is off. */
  blockedBadgeTaskIds: ReadonlySet<string>
  treeCrossOutDone: boolean
  treeGroupBy: 'none' | 'status' | 'priority'
  treeGroupBlocked: boolean
  treeGroupSnoozed: boolean
  blockedTaskIds?: Set<string>
  treeGroupPinned: boolean
  onTaskClick?: (taskId: string) => void
  onRowSelectClick: (event: ReactMouseEvent<HTMLButtonElement>, taskId: string) => void
  onCloseTab?: (taskId: string) => void
  onCloseTabAndShutdownAgent?: (taskId: string) => void
  onOpenTaskInBackground?: (taskId: string) => void
  taskContextMenuRender?: SidebarViewContext['taskContextMenuRender']
  taskBulkContextMenuRender?: SidebarViewContext['taskBulkContextMenuRender']
  dragEnabled: boolean
  editingTaskId: string | null
  onStartEdit: (taskId: string) => void
  onCommitEdit: (taskId: string, value: string) => void
  onCancelEdit: () => void
  /** Tasks that have at least one visible child in the tree — render
   * collapse chevron. Computed from the un-collapse-filtered child map so
   * collapsing a parent doesn't hide its own chevron. */
  tasksWithChildren: Set<string>
  collapsedTaskIds: Set<string>
  onToggleCollapse: (taskId: string) => void
  /**
   * Rows at this depth are top-level: no guide up to a parent (default 0). A nested Tasks
   * block's rows start at 1, keeping the gutter the tree's chevrons sit in.
   */
  guideRootDepth?: number
  /** Row height in px (default `TG_ROW_HEIGHT`); the dense look passes a shorter one. */
  rowHeight?: number
  /** Cross-project lists: each row leads with its project's color dot. */
  projectsById?: ReadonlyMap<string, { name: string; color: string }>
  /** Tasks blocks: the agent's latest note, under the title. */
  statusLines?: ReadonlyMap<string, string>
  /** Tasks blocks: why the task needs you ("asks", "unread", …), at the row's end. */
  reasons?: ReadonlyMap<string, string>
  /** Needs-you lists: how long the task has needed you ("4m", "2h"), at the row's end. */
  ages?: ReadonlyMap<string, string>
}
