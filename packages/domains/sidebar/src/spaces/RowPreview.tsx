import type { Tag } from '@slayzone/tags/shared'
import type { TaskComputerPlace } from '@slayzone/task/client/task-computer-place'
import type { TaskListDisplay } from '@slayzone/tabs-state'
import { TaskRow, TG_ROW_HEIGHT, type TaskBranchCtx } from '../views/tree-view'
import { DENSE_ROW_HEIGHT } from '../views/space-blocks/ProjectsBlock'
import { previewRowTask } from './mock-data'

const NOOP = (): void => {
  // Read-only preview: no action does anything.
}
const EMPTY: Set<string> = new Set()

const exampleTask = previewRowTask()
const doneTask = { ...exampleTask, id: 'mock-preview-done', title: 'Shipped task', status: 'done' }
const PREVIEW_TAG = { id: 'mock-tag', name: 'ui', color: '#7c6cf0', text_color: '#ffffff' } as Tag
// Sample row runs on a remote computer, the done row on this device: shows both icons.
const PREVIEW_PLACES: ReadonlyMap<string, TaskComputerPlace> = new Map([
  [exampleTask.id, { where: 'remote', name: 'Build box', offline: false }],
  [doneTask.id, { where: 'local', name: null, offline: false }]
])
const NO_PLACES: ReadonlyMap<string, TaskComputerPlace> = new Map()
const DONE_IDS = new Set([doneTask.id])
const BLOCKED_IDS = new Set([exampleTask.id])

/**
 * Two sample rows drawn by the tree's own row with a block's row settings (and, for a
 * Tasks block, its status line and reason).
 */
export function RowPreview({
  display,
  dense = false,
  statusLine = false,
  reason = false
}: {
  display: Pick<
    TaskListDisplay,
    | 'treeShowStatus'
    | 'treeShowPriority'
    | 'treeShowWorktree'
    | 'treeShowComputer'
    | 'treeShowTags'
    | 'treeShowBlockedBadge'
    | 'treeCrossOutDone'
  >
  dense?: boolean
  statusLine?: boolean
  reason?: boolean
}): React.JSX.Element {
  const {
    treeShowStatus,
    treeShowPriority,
    treeShowWorktree,
    treeShowComputer,
    treeShowTags,
    treeShowBlockedBadge,
    treeCrossOutDone
  } = display
  const ctx: TaskBranchCtx = {
    childrenByParent: new Map(),
    activeTaskId: null,
    openTabTaskIds: new Set([exampleTask.id]),
    doneTaskIds: DONE_IDS,
    pinnedSet: EMPTY,
    selectedTaskIds: EMPTY,
    selectedTaskIdArr: [],
    activeDragTaskId: null,
    treeShowStatus,
    treeShowPriority,
    treeShowWorktree,
    worktreeColors: new Map(),
    computerPlaces: treeShowComputer ? PREVIEW_PLACES : NO_PLACES,
    tagsByTaskId: treeShowTags ? new Map([[exampleTask.id, [PREVIEW_TAG]]]) : new Map(),
    blockedBadgeTaskIds: treeShowBlockedBadge ? BLOCKED_IDS : EMPTY,
    treeCrossOutDone,
    treeGroupBy: 'none',
    treeGroupPinned: false,
    treeGroupBlocked: false,
    onRowSelectClick: NOOP,
    dragEnabled: false,
    editingTaskId: null,
    onStartEdit: NOOP,
    onCommitEdit: NOOP,
    onCancelEdit: NOOP,
    tasksWithChildren: EMPTY,
    collapsedTaskIds: EMPTY,
    onToggleCollapse: NOOP,
    rowHeight: dense ? DENSE_ROW_HEIGHT : TG_ROW_HEIGHT,
    statusLines: statusLine
      ? new Map([[exampleTask.id, 'Wiring the new summary card']])
      : undefined,
    reasons: reason ? new Map([[exampleTask.id, 'asks']]) : undefined
  }

  return (
    <div
      data-testid="space-row-preview"
      className="pointer-events-none rounded-lg border border-border bg-sidebar py-1 pr-2"
      aria-hidden
    >
      <TaskRow task={exampleTask} depth={0} ancestorFlags={[]} inTempGroup ctx={ctx} />
      <TaskRow task={doneTask} depth={0} ancestorFlags={[]} inTempGroup ctx={ctx} />
    </div>
  )
}
