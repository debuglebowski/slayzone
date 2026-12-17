import { useState, useMemo, useRef, useCallback } from 'react'
import { useTaskWorktreePaths } from '@slayzone/task/client/useTaskPath'
import { useQuery } from '@slayzone/transport/client/pane-queries'
import { useMutation } from '@tanstack/react-query'
import { useTRPC } from './trpc'
import { ExternalLink, GitPullRequest, GitMerge, CircleDot, CircleX } from 'lucide-react'
import { cn, PulseGrid } from '@slayzone/ui'
import type { Task } from '@slayzone/task-contracts'
import type { GhPullRequest } from '../shared/types'
import { mapPrsToTasks } from './pr-task-map'
import { useWithArchivedTasks } from './useWithArchivedTasks'

interface ProjectPrTabProps {
  /** The project the PRs are of: its archived tasks are loaded to match PRs too. */
  projectId?: string | null
  projectPath: string | null
  visible: boolean
  tasks: Task[]
  onTaskClick?: (task: Task) => void
}

interface PrFilterState {
  sortBy: 'newest' | 'oldest' | 'title'
  filterAuthor: string
  filterReview: '' | 'APPROVED' | 'CHANGES_REQUESTED' | 'REVIEW_REQUIRED'
}

/** The PRs while the query has no data: one identity, so the memos keyed on them are not recomputed every render. */
const NO_PRS: GhPullRequest[] = []

const DEFAULT_FILTER: PrFilterState = {
  sortBy: 'newest',
  filterAuthor: '',
  filterReview: ''
}

function usePrFilterState(projectId: string | null) {
  const trpc = useTRPC()
  const { mutate: setSetting } = useMutation(trpc.settings.set.mutationOptions())
  const [filter, setFilter] = useState<PrFilterState>(DEFAULT_FILTER)
  const saveTimerRef = useRef<ReturnType<typeof setTimeout>>(undefined)
  const key = projectId ? `pr-filter:${projectId}` : null

  const filterQuery = useQuery(
    trpc.settings.get.queryOptions({ key: key ?? '' }, { enabled: !!key })
  )
  // Seed the editable filter state from the persisted value once it loads. Runs while
  // rendering whenever its inputs change (null = not yet synced, so the first render
  // syncs too), so no commit shows the unseeded filter.
  const seedInput = {
    key,
    isSuccess: filterQuery.isSuccess,
    data: filterQuery.data
  }
  const [seededFor, setSeededFor] = useState<typeof seedInput | null>(null)
  if (
    seededFor === null ||
    seededFor.key !== seedInput.key ||
    seededFor.isSuccess !== seedInput.isSuccess ||
    seededFor.data !== seedInput.data
  ) {
    setSeededFor(seedInput)
    if (key && filterQuery.isSuccess) {
      const value = filterQuery.data
      if (value) {
        try {
          setFilter({ ...DEFAULT_FILTER, ...JSON.parse(value) })
        } catch {
          /* ignore */
        }
      }
    }
  }

  const updateFilter = useCallback(
    (next: Partial<PrFilterState>) => {
      setFilter((prev) => {
        const updated = { ...prev, ...next }
        if (key) {
          clearTimeout(saveTimerRef.current)
          saveTimerRef.current = setTimeout(() => {
            setSetting({ key, value: JSON.stringify(updated) })
          }, 500)
        }
        return updated
      })
    },
    [key, setSetting]
  )

  return { filter, updateFilter }
}

export function ProjectPrTab({
  projectId,
  projectPath,
  visible,
  tasks: boardTasks,
  onTaskClick
}: ProjectPrTabProps) {
  const trpc = useTRPC()
  const tasks = useWithArchivedTasks(boardTasks, projectId ?? null, visible)
  const openExternalMutation = useMutation(trpc.app.shell.openExternal.mutationOptions())

  // The filter is persisted per project path.
  const { filter, updateFilter } = usePrFilterState(projectPath)

  const prsQuery = useQuery(
    trpc.worktrees.listOpenPrs.queryOptions(
      { repoPath: projectPath ?? '' },
      { enabled: visible && !!projectPath }
    )
  )
  const prs = prsQuery.data ?? NO_PRS
  const loading = prsQuery.isPending
  const error = prsQuery.error
    ? prsQuery.error instanceof Error
      ? prsQuery.error.message
      : String(prsQuery.error)
    : null

  // Worktree → checked-out branch, so a PR with no manual link still finds its task.
  const worktreesQuery = useQuery(
    trpc.worktrees.detectWorktrees.queryOptions(
      { repoPath: projectPath ?? '' },
      { enabled: visible && !!projectPath }
    )
  )

  const worktrees = worktreesQuery.data

  // Each task's worktree path, from its computer (§9 Phase 7d).
  const worktreePaths = useTaskWorktreePaths(tasks)

  // Build map of PR URL → task
  const prTaskMap = useMemo(
    () =>
      mapPrsToTasks(prs, tasks, worktrees ?? [], (t) =>
        t.has_worktree ? worktreePaths.get(t.id) : undefined
      ),
    [prs, tasks, worktrees, worktreePaths]
  )

  // Unique authors for filter
  const authors = useMemo(() => {
    const set = new Set(prs.map((p) => p.author))
    return Array.from(set).sort()
  }, [prs])

  // Filter + sort
  const filteredPrs = useMemo(() => {
    let result = [...prs]
    if (filter.filterAuthor) {
      result = result.filter((p) => p.author === filter.filterAuthor)
    }
    if (filter.filterReview) {
      result = result.filter((p) => p.reviewDecision === filter.filterReview)
    }
    switch (filter.sortBy) {
      case 'oldest':
        result.sort((a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime())
        break
      case 'title':
        result.sort((a, b) => a.title.localeCompare(b.title))
        break
      case 'newest':
      default:
        result.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
    }
    return result
  }, [prs, filter])

  if (!projectPath) {
    return (
      <div className="h-full flex items-center justify-center">
        <p className="text-xs text-muted-foreground">Set a project path to view pull requests</p>
      </div>
    )
  }

  if (loading) {
    return <PulseGrid />
  }

  if (error) {
    return <div className="p-4 text-xs text-destructive">{error}</div>
  }

  if (prs.length === 0) {
    return (
      <div className="h-full flex items-center justify-center">
        <div className="text-center space-y-2">
          <GitPullRequest className="h-6 w-6 text-muted-foreground mx-auto" />
          <p className="text-xs text-muted-foreground">No open pull requests</p>
        </div>
      </div>
    )
  }

  return (
    <div className="h-full flex flex-col">
      {/* Filter toolbar */}
      <div className="shrink-0 px-3 py-2 border-b flex items-center gap-2 flex-wrap">
        {/* Sort */}
        <select
          value={filter.sortBy}
          onChange={(e) => updateFilter({ sortBy: e.target.value as PrFilterState['sortBy'] })}
          className="h-6 px-2 text-[11px] rounded border bg-transparent text-foreground"
        >
          <option value="newest">Newest</option>
          <option value="oldest">Oldest</option>
          <option value="title">Title</option>
        </select>
        {/* Author filter */}
        {authors.length > 1 && (
          <select
            value={filter.filterAuthor}
            onChange={(e) => updateFilter({ filterAuthor: e.target.value })}
            className="h-6 px-2 text-[11px] rounded border bg-transparent text-foreground"
          >
            <option value="">All authors</option>
            {authors.map((a) => (
              <option key={a} value={a}>
                {a}
              </option>
            ))}
          </select>
        )}
        {/* Review filter */}
        <select
          value={filter.filterReview}
          onChange={(e) =>
            updateFilter({
              filterReview: e.target.value as PrFilterState['filterReview']
            })
          }
          className="h-6 px-2 text-[11px] rounded border bg-transparent text-foreground"
        >
          <option value="">All reviews</option>
          <option value="APPROVED">Approved</option>
          <option value="CHANGES_REQUESTED">Changes requested</option>
          <option value="REVIEW_REQUIRED">Review required</option>
        </select>
        {filteredPrs.length !== prs.length && (
          <span className="text-[10px] text-muted-foreground ml-auto">
            {filteredPrs.length}/{prs.length}
          </span>
        )}
      </div>

      {/* PR list */}
      <div className="flex-1 min-h-0 overflow-y-auto">
        {filteredPrs.length === 0 ? (
          <div className="py-8 text-center text-xs text-muted-foreground">No PRs match filters</div>
        ) : (
          <div className="py-1">
            {filteredPrs.map((pr) => {
              const linkedTask = prTaskMap.get(pr.url)
              const age = getAge(pr.createdAt)
              return (
                <div
                  key={pr.number}
                  className="flex items-start gap-3 px-4 py-2.5 hover:bg-accent/50 transition-colors"
                >
                  <PrStateIcon state={pr.state} isDraft={pr.isDraft} />
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="text-xs font-medium truncate">{pr.title}</span>
                      <span className="text-[10px] text-muted-foreground shrink-0">
                        #{pr.number}
                      </span>
                      <AgeBadge age={age} />
                    </div>
                    <div className="text-[10px] text-muted-foreground">
                      {pr.headRefName} → {pr.baseRefName} · {pr.author}
                    </div>
                    {linkedTask && (
                      <button
                        className="text-[10px] text-primary hover:underline mt-0.5"
                        onClick={() => onTaskClick?.(linkedTask)}
                      >
                        {linkedTask.title}
                      </button>
                    )}
                  </div>
                  <button
                    className="shrink-0 p-1 hover:bg-accent rounded"
                    onClick={() => openExternalMutation.mutate({ url: pr.url })}
                    title="Open in browser"
                  >
                    <ExternalLink className="h-3 w-3 text-muted-foreground" />
                  </button>
                </div>
              )
            })}
          </div>
        )}
      </div>
    </div>
  )
}

// --- Age helpers ---

function getAge(dateStr: string): number {
  return Math.floor((Date.now() - new Date(dateStr).getTime()) / 86400000)
}

function AgeBadge({ age }: { age: number }) {
  if (age < 7) return null
  let className: string
  if (age < 14) className = 'text-yellow-500 bg-yellow-500/10'
  else if (age < 30) className = 'text-orange-500 bg-orange-500/10'
  else className = 'text-red-500 bg-red-500/10'

  return (
    <span className={cn('px-1.5 py-px rounded text-[9px] font-medium shrink-0', className)}>
      {age}d
    </span>
  )
}

function PrStateIcon({ state, isDraft }: { state: GhPullRequest['state']; isDraft: boolean }) {
  if (isDraft) return <GitPullRequest className="h-4 w-4 text-muted-foreground shrink-0 mt-0.5" />
  if (state === 'MERGED') return <GitMerge className="h-4 w-4 text-purple-500 shrink-0 mt-0.5" />
  if (state === 'CLOSED') return <CircleX className="h-4 w-4 text-red-500 shrink-0 mt-0.5" />
  return <CircleDot className="h-4 w-4 text-green-500 shrink-0 mt-0.5" />
}
