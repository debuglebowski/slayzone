import { useMemo } from 'react'
import { useMutation } from '@tanstack/react-query'
import { useTRPC } from './trpc'
import { useDialogStore } from '@slayzone/dialogs'
import {
  FolderGit2,
  GitBranch,
  Trash2,
  FolderSearch,
  Link,
  PlusCircle,
  MoreVertical,
  ChevronDown,
  ChevronRight
} from 'lucide-react'
import {
  Button,
  IconButton,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  cn
} from '@slayzone/ui'
import { useGitPanelContext } from './git-panel-context'
import type { WorktreeNode } from './WorktreesTab.types'
import { GroupedTaskList } from './GroupedTaskList'

const DEPTH_STEP_PX = 20

interface WorktreeCardProps {
  node: WorktreeNode
  worktreeColor?: string
  isExpanded: boolean
  onToggleExpand: () => void
  onRemove: () => void
  onAssign: () => void
}

function Pill({ children, tone }: { children: React.ReactNode; tone: 'primary' | 'muted' }) {
  return (
    <span
      className={cn(
        'shrink-0 rounded-full px-1.5 py-px text-[10px] font-medium leading-tight',
        tone === 'primary' ? 'bg-primary/15 text-primary' : 'bg-muted text-muted-foreground'
      )}
    >
      {children}
    </span>
  )
}

/** Main repo owns every task without a worktree; any other card owns the tasks in its path. */
function ownsWorktreePath(isMain: boolean, cardPath: string, taskPath: string | undefined) {
  return isMain ? !taskPath : taskPath === cardPath
}

function cardTitle(node: WorktreeNode): string {
  if (node.isMain) return 'Main Repository'
  return node.branch ?? 'detached HEAD'
}

export function WorktreeCard({
  node,
  worktreeColor,
  isExpanded,
  onToggleExpand,
  onRemove,
  onAssign
}: WorktreeCardProps) {
  const trpc = useTRPC()
  const reveal = useMutation(trpc.worktrees.revealInFinder.mutationOptions())
  const { tasks, activeTask, worktreeOf } = useGitPanelContext()

  const { isMain, path } = node
  const linkedTasks = useMemo(
    () => tasks.filter((t) => !t.archived_at && ownsWorktreePath(isMain, path, worktreeOf(t))),
    [tasks, worktreeOf, isMain, path]
  )

  const isActive = !!activeTask && ownsWorktreePath(isMain, path, worktreeOf(activeTask))
  const taskCount = linkedTasks.length
  const ExpandChevron = isExpanded ? ChevronDown : ChevronRight

  return (
    <div className="relative" style={{ marginLeft: node.depth * DEPTH_STEP_PX }}>
      {node.depth > 0 && (
        <span
          aria-hidden
          className="pointer-events-none absolute -left-4 top-3 select-none text-xs text-muted-foreground/40"
        >
          └
        </span>
      )}
      <div
        className={cn(
          'overflow-hidden rounded-md border',
          isActive
            ? 'border-primary/50 bg-primary/5'
            : node.isMain
              ? 'border-border bg-surface-2'
              : 'border-border bg-surface-1',
          worktreeColor && 'border-l-2'
        )}
        style={worktreeColor ? { borderLeftColor: worktreeColor } : undefined}
      >
        <div className="flex items-start gap-3 p-3">
          <div className="relative mt-0.5 shrink-0">
            <FolderGit2
              className={cn('size-4', isActive ? 'text-primary' : 'text-muted-foreground')}
            />
            {node.isDirty && (
              <span
                title="Uncommitted changes"
                className="absolute -right-1 -top-1 size-1.5 rounded-full bg-primary"
              />
            )}
          </div>

          <div className="min-w-0 flex-1 space-y-1">
            <div className="flex min-w-0 flex-wrap items-center gap-1.5">
              <span className="truncate text-sm font-medium">{cardTitle(node)}</span>
              {node.isMain && <Pill tone="muted">Main</Pill>}
              {isActive && <Pill tone="primary">Active</Pill>}
              {node.isMain && node.branch && (
                <span className="inline-flex min-w-0 items-center gap-1 rounded bg-muted px-1.5 py-px text-[10px] text-muted-foreground">
                  <GitBranch className="size-3 shrink-0" />
                  <span className="truncate">{node.branch}</span>
                </span>
              )}
            </div>
            <div className="truncate font-mono text-[11px] text-muted-foreground">{node.path}</div>
          </div>

          <div className="flex shrink-0 items-center gap-1">
            {taskCount > 0 && (
              <Button
                variant="ghost"
                size="sm"
                className="h-6 gap-1 px-1.5 text-xs text-muted-foreground"
                onClick={onToggleExpand}
              >
                <ExpandChevron className="size-3" />
                {taskCount === 1 ? '1 task' : `${taskCount} tasks`}
              </Button>
            )}
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <IconButton
                  aria-label="Worktree actions"
                  variant="ghost"
                  size="icon-sm"
                  className="size-6"
                >
                  <MoreVertical className="size-3.5" />
                </IconButton>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuItem onSelect={() => reveal.mutate({ path: node.path })}>
                  <FolderSearch className="size-3.5" />
                  Reveal in Finder
                </DropdownMenuItem>
                {!node.task && (
                  <>
                    <DropdownMenuItem onSelect={onAssign}>
                      <Link className="size-3.5" />
                      Assign to Task
                    </DropdownMenuItem>
                    <DropdownMenuItem onSelect={() => useDialogStore.getState().openCreateTask()}>
                      <PlusCircle className="size-3.5" />
                      Create Task from here
                    </DropdownMenuItem>
                  </>
                )}
                {!node.isMain && (
                  <DropdownMenuItem variant="destructive" onSelect={onRemove}>
                    <Trash2 className="size-3.5" />
                    Remove Worktree
                  </DropdownMenuItem>
                )}
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        </div>

        {isExpanded && taskCount > 0 && (
          <div className="border-t border-border px-2 py-1.5">
            <GroupedTaskList tasks={linkedTasks} />
          </div>
        )}
      </div>
    </div>
  )
}
