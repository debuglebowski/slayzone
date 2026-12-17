import { useState } from 'react'
import { useQuery } from '@slayzone/transport/client/pane-queries'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useTRPC, useTRPCClient } from './trpc'
import { setTasksBlocked, type BlockedChange } from './taskActions'
import { Check, ListChecks, MessageSquare, SearchIcon, X } from 'lucide-react'
import type { BlockerMatch, SnoozeWatchState, Task } from '@slayzone/task-contracts'
import type { Project } from '@slayzone/projects-contracts'
import { isTerminalStatus } from '@slayzone/projects-contracts'
import { SegmentedControl, SplitButton, SplitButtonItem } from '@slayzone/ui'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@slayzone/ui'
import { Button, toast } from '@slayzone/ui'
import { Input, Textarea } from '@slayzone/ui'
import { BlockerStatusIcon } from './BlockerStatusIcon'
import { useBoardTasks } from './useBoardTasks'
import { useHubHasFeature } from './useHubHasFeature'
import { WatchStateSelect } from './WatchStateSelect'

interface BlockedBySectionProps {
  task: Task
  onUpdate: (task: Task) => void
  blockers: Task[]
  setBlockers: React.Dispatch<React.SetStateAction<Task[]>>
  columnsByProject: Map<string, Project['columns_config']>
  addBlockerSearch: string
  setAddBlockerSearch: React.Dispatch<React.SetStateAction<string>>
}

function matchesTaskSearch(task: Task, query: string): boolean {
  const normalizedQuery = query.trim().toLowerCase()
  if (!normalizedQuery) return true
  return task.title.toLowerCase().includes(normalizedQuery)
}

export function BlockedBySection({
  task,
  onUpdate,
  blockers,
  setBlockers,
  columnsByProject,
  addBlockerSearch,
  setAddBlockerSearch
}: BlockedBySectionProps): React.JSX.Element {
  const trpc = useTRPC()
  const trpcClient = useTRPCClient()
  const updateTask = useMutation(trpc.task.update.mutationOptions())
  const addBlocker = useMutation(trpc.task.addBlocker.mutationOptions())
  const removeBlocker = useMutation(trpc.task.removeBlocker.mutationOptions())
  const setBlockerState = useMutation(trpc.task.setBlockerState.mutationOptions())
  const setBlockerWaits = useMutation(trpc.task.setBlockerWaits.mutationOptions())
  const queryClient = useQueryClient()
  // What each link waits for (a hub with 'blocker-waits'): the hub clears a link once
  // its blocker gets there, so a met link no longer blocks.
  const hasWaits = useHubHasFeature('blocker-waits') === true
  const waitsQuery = useQuery(
    trpc.task.getBlockerWaits.queryOptions({ taskId: task.id }, { enabled: hasWaits })
  )
  const waitOf = new Map(hasWaits ? (waitsQuery.data ?? []).map((w) => [w.blockerTaskId, w]) : [])
  // Two or more still blocking: unblocked once all get there, or the first one does.
  const hasMatch = useHubHasFeature('blocker-match') === true
  const unmet = hasWaits ? (waitsQuery.data ?? []).filter((w) => w.metAt === null) : []
  const handleSetMatch = async (match: BlockerMatch): Promise<void> => {
    await setBlockerWaits.mutateAsync({
      taskId: task.id,
      blockers: unmet.map((w) => ({ blockerTaskId: w.blockerTaskId, state: w.state })),
      match
    })
    onUpdate({ ...task, blocker_match: match })
    await queryClient.invalidateQueries({
      queryKey: trpc.task.getBlockerWaits.queryKey({ taskId: task.id })
    })
  }
  const [blockerDialogOpen, setBlockerDialogOpen] = useState(false)
  const [commentDialogOpen, setCommentDialogOpen] = useState(false)
  const [blockedComment, setBlockedComment] = useState('')

  const handleAddBlocker = async (blockerTask: Task): Promise<void> => {
    await addBlocker.mutateAsync({ taskId: task.id, blockerTaskId: blockerTask.id })
    setBlockers([...blockers, blockerTask])
    setAddBlockerSearch('')
  }

  const handleRemoveBlocker = async (blockerTaskId: string): Promise<void> => {
    await removeBlocker.mutateAsync({ taskId: task.id, blockerTaskId })
    setBlockers(blockers.filter((b) => b.id !== blockerTaskId))
  }

  const handleSetBlockerState = async (
    blockerTaskId: string,
    state: SnoozeWatchState
  ): Promise<void> => {
    await setBlockerState.mutateAsync({ taskId: task.id, blockerTaskId, state })
    await queryClient.invalidateQueries({
      queryKey: trpc.task.getBlockerWaits.queryKey({ taskId: task.id })
    })
  }

  /** Blocked by hand, or not (`setTasksBlocked`): true once it landed. */
  const setBlocked = (change: BlockedChange): Promise<boolean> =>
    setTasksBlocked([task.id], change, { client: trpcClient }).then(
      ([updated]) => {
        if (updated) onUpdate(updated)
        return true
      },
      () => {
        toast.error("Couldn't update the task")
        return false
      }
    )

  const handleSetBlocked = (): void => void setBlocked({ blocked: true })

  const handleUnblock = (): void => void setBlocked({ blocked: false })

  const handleSetBlockedWithComment = (): void => {
    void setBlocked({ blocked: true, comment: blockedComment.trim() || null }).then((ok) => {
      if (!ok) return
      setCommentDialogOpen(false)
      setBlockedComment('')
    })
  }

  return (
    <div>
      <label className="mb-1 block text-sm text-muted-foreground">Blocked By</label>
      {task.blocked_comment && (
        <div className="mb-2 flex items-start gap-2 rounded bg-muted/50 px-2 py-1.5 text-sm text-muted-foreground">
          <span className="flex-1 whitespace-pre-wrap">{task.blocked_comment}</span>
          <button
            onClick={async () => {
              const updated = await updateTask.mutateAsync({
                id: task.id,
                blockedComment: null
              })
              onUpdate(updated)
            }}
            className="shrink-0 mt-0.5 text-muted-foreground hover:text-foreground"
          >
            <X className="h-3 w-3" />
          </button>
        </div>
      )}
      {blockers.length > 0 && (
        <div className="mb-2 space-y-1">
          {blockers.map((blocker) => {
            const wait = waitOf.get(blocker.id)
            return (
              <div
                key={blocker.id}
                className="flex items-center gap-2 rounded bg-muted/50 px-2 py-1 text-sm"
              >
                <BlockerStatusIcon
                  task={blocker}
                  columns={columnsByProject.get(blocker.project_id)}
                />
                <span
                  className={
                    wait?.metAt != null
                      ? 'flex-1 truncate text-muted-foreground'
                      : 'flex-1 truncate'
                  }
                >
                  {blocker.title}
                </span>
                {wait && wait.metAt != null && (
                  <span className="flex shrink-0 items-center gap-1 text-xs text-muted-foreground">
                    <Check className="h-3 w-3" />
                    got there
                  </span>
                )}
                {wait && wait.metAt == null && (
                  <WatchStateSelect
                    value={wait.state}
                    onChange={(state) => void handleSetBlockerState(blocker.id, state)}
                    columns={columnsByProject.get(blocker.project_id)}
                    ariaLabel={`Until state of ${blocker.title}`}
                    className="h-6 w-auto shrink-0 text-xs"
                  />
                )}
                <button
                  onClick={() => handleRemoveBlocker(blocker.id)}
                  className="text-muted-foreground hover:text-foreground"
                >
                  <X className="h-3 w-3" />
                </button>
              </div>
            )
          })}
        </div>
      )}
      {hasMatch && unmet.length > 1 && (
        <SegmentedControl
          label="Unblocked when"
          value={task.blocker_match ?? 'all'}
          onChange={(match) => void handleSetMatch(match)}
          options={[
            ['all', 'all get there'],
            ['any', 'any gets there']
          ]}
          testIdPrefix="blocked-by-match"
          className="mb-2"
        />
      )}

      {/* Split button: Set blocked / Unblock */}
      <SplitButton
        onClick={task.is_blocked ? handleUnblock : handleSetBlocked}
        className="flex-1"
        menu={(close) => (
          <>
            <SplitButtonItem
              onClick={() => {
                close()
                setBlockerDialogOpen(true)
              }}
            >
              <ListChecks className="h-3 w-3 shrink-0 text-muted-foreground" />
              Set blocking task
            </SplitButtonItem>
            <SplitButtonItem
              onClick={() => {
                close()
                setBlockedComment(task.blocked_comment ?? '')
                setCommentDialogOpen(true)
              }}
            >
              <MessageSquare className="h-3 w-3 shrink-0 text-muted-foreground" />
              Set blocked with comment
            </SplitButtonItem>
          </>
        )}
      >
        {task.is_blocked ? 'Unblock' : 'Set blocked'}
      </SplitButton>

      {/* Blocking task dialog */}
      <Dialog
        open={blockerDialogOpen}
        onOpenChange={(open) => {
          setBlockerDialogOpen(open)
          if (!open) setAddBlockerSearch('')
        }}
      >
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle>Add blocking task</DialogTitle>
          </DialogHeader>
          <BlockerPicker
            task={task}
            blockers={blockers}
            columnsByProject={columnsByProject}
            search={addBlockerSearch}
            setSearch={setAddBlockerSearch}
            onPick={(t) => {
              void handleAddBlocker(t)
              setBlockerDialogOpen(false)
            }}
          />
        </DialogContent>
      </Dialog>

      {/* Blocked with comment dialog */}
      <Dialog
        open={commentDialogOpen}
        onOpenChange={(open) => {
          setCommentDialogOpen(open)
          if (!open) setBlockedComment('')
        }}
      >
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle>Set blocked with comment</DialogTitle>
          </DialogHeader>
          <Textarea
            value={blockedComment}
            onChange={(e) => setBlockedComment(e.target.value)}
            placeholder="Why is this task blocked?"
            rows={3}
          />
          <div className="flex justify-end gap-2">
            <Button variant="outline" size="sm" onClick={() => setCommentDialogOpen(false)}>
              Cancel
            </Button>
            <Button size="sm" onClick={handleSetBlockedWithComment}>
              Set blocked
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  )
}

interface BlockerPickerProps {
  task: Task
  blockers: Task[]
  columnsByProject: Map<string, Project['columns_config']>
  search: string
  setSearch: React.Dispatch<React.SetStateAction<string>>
  onPick: (task: Task) => void
}

/**
 * The add-blocker list. Mounted only while its dialog is open, so the whole-board
 * query it reads (every task) is subscribed — and structurally compared on each
 * board change — only then, not by every open task tab's sidebar.
 */
function BlockerPicker({
  task,
  blockers,
  columnsByProject,
  search,
  setSearch,
  onPick
}: BlockerPickerProps): React.JSX.Element {
  // Read from the board query the app already holds (`task.loadBoardData` — the
  // same rows `task.getAll` returns) rather than a second multi-MB cache entry.
  const allTasks = useBoardTasks({ enabled: true })
  const availableBlockers = (allTasks ?? []).filter(
    (t) =>
      t.id !== task.id &&
      !blockers.some((b) => b.id === t.id) &&
      !isTerminalStatus(t.status, columnsByProject.get(t.project_id))
  )
  const filteredAvailableBlockers = availableBlockers.filter((blocker) =>
    matchesTaskSearch(blocker, search)
  )

  if (availableBlockers.length === 0) {
    return <p className="text-sm text-muted-foreground">No tasks available</p>
  }
  return (
    <div className="space-y-2">
      <div className="relative">
        <SearchIcon className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
        <Input
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          aria-label="Search available blockers"
          placeholder="Search tasks..."
          className="h-8 pl-8 text-sm"
        />
      </div>
      {filteredAvailableBlockers.length === 0 ? (
        <p className="text-sm text-muted-foreground">No tasks match your search</p>
      ) : (
        <div className="max-h-[200px] space-y-1 overflow-y-auto">
          {filteredAvailableBlockers.map((t) => (
            <button
              key={t.id}
              onClick={() => onPick(t)}
              className="flex w-full items-center gap-2 rounded px-2 py-1 text-left text-sm hover:bg-muted"
            >
              <BlockerStatusIcon task={t} columns={columnsByProject.get(t.project_id)} />
              <span className="line-clamp-1 flex-1">{t.title}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  )
}
