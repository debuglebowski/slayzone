import { useQuery } from '@tanstack/react-query'
import { Check, Loader2, X } from 'lucide-react'
import { WorkspaceTargetProvider } from '@slayzone/file-editor/client/workspace-target'
import type { TaskPrChipProps } from '@slayzone/task/client/TaskPanels'
import { cn } from '@slayzone/ui'
import type { GhPullRequest } from '../shared/types'
import { PrStateIcon } from './pr-state-icon'
import { useBranchPr } from './useBranchPr'
import { useTRPC } from './trpc'

const POLL_MS = 30_000

type Tone = 'ok' | 'bad' | 'warn' | 'merged' | 'muted'

/** The chip's review word and its colour: what the PR waits on, in one word or two. */
export function prReviewState(pr: GhPullRequest): { label: string; tone: Tone } {
  if (pr.state === 'MERGED') return { label: 'Merged', tone: 'merged' }
  if (pr.state === 'CLOSED') return { label: 'Closed', tone: 'muted' }
  if (pr.isDraft) return { label: 'Draft', tone: 'muted' }
  if (pr.reviewDecision === 'APPROVED') return { label: 'Approved', tone: 'ok' }
  if (pr.reviewDecision === 'CHANGES_REQUESTED') return { label: 'Changes requested', tone: 'bad' }
  if (pr.reviewDecision === 'REVIEW_REQUIRED') return { label: 'Review required', tone: 'warn' }
  // No review rule on the repo: nothing to wait on.
  return { label: 'Open', tone: 'muted' }
}

const TONE_TEXT: Record<Tone, string> = {
  ok: 'text-success',
  bad: 'text-destructive',
  warn: 'text-warning',
  merged: 'text-primary',
  muted: 'text-muted-foreground'
}

const CHECKS_LABEL: Record<Exclude<GhPullRequest['statusCheckRollup'], ''>, string> = {
  SUCCESS: 'checks passing',
  FAILURE: 'checks failing',
  PENDING: 'checks running'
}

function ChecksIcon({ state }: { state: GhPullRequest['statusCheckRollup'] }) {
  const cls = 'size-3 shrink-0'
  if (state === 'SUCCESS')
    return <Check className={cn(cls, 'text-success')} aria-label="Checks passing" />
  if (state === 'FAILURE')
    return <X className={cn(cls, 'text-destructive')} aria-label="Checks failing" />
  if (state === 'PENDING')
    return <Loader2 className={cn(cls, 'animate-spin text-warning')} aria-label="Checks running" />
  return null
}

/**
 * The task's PR: its manual link (`pr_url`), else the PR gh resolves for its branch
 * (`useBranchPr`, the query the Git panel's PR tab shares). Null while it has none.
 */
function useTaskPr(task: TaskPrChipProps['task'], projectPath: string | null) {
  const trpc = useTRPC()
  const linked = useQuery(
    trpc.worktrees.getPrByUrl.queryOptions(
      { repoPath: projectPath ?? '', url: task.pr_url ?? '' },
      { enabled: !!projectPath && !!task.pr_url, refetchInterval: POLL_MS, staleTime: 15_000 }
    )
  )
  // Only a repo with a GitHub remote has branch PRs (the query the Git panel shares).
  const remote = useQuery(
    trpc.worktrees.hasGithubRemote.queryOptions(
      { repoPath: projectPath ?? '' },
      { enabled: !!projectPath && !task.pr_url }
    )
  )
  const branch = useBranchPr({ task, projectPath, enabled: remote.data === true })
  return task.pr_url ? (linked.data ?? null) : branch.pr
}

function TaskPrChipInner({ task, projectPath, active, onToggle }: TaskPrChipProps) {
  const pr = useTaskPr(task, projectPath)
  if (!pr) return null
  const review = prReviewState(pr)
  const checks = pr.statusCheckRollup ? CHECKS_LABEL[pr.statusCheckRollup] : null
  return (
    <button
      type="button"
      onClick={onToggle}
      aria-pressed={active}
      title={`Pull request #${pr.number}: ${pr.title}\n${review.label}${checks ? ` · ${checks}` : ''}\n${active ? 'Hide' : 'Show'} the Pull request panel`}
      data-testid="task-header-pr-chip"
      data-review={review.label}
      data-checks={pr.statusCheckRollup || 'none'}
      className={cn(
        'ml-1.5 inline-flex shrink-0 items-center gap-1.5 rounded-full border border-border px-2 py-0.5 text-[11px] leading-4 text-muted-foreground transition-colors cursor-pointer hover:bg-accent hover:text-foreground',
        review.tone === 'bad' && 'border-destructive/40',
        active && 'bg-accent text-foreground'
      )}
    >
      <PrStateIcon state={pr.state} isDraft={pr.isDraft} className="size-3" />
      <span className="tabular-nums">#{pr.number}</span>
      <span className={TONE_TEXT[review.tone]}>{review.label}</span>
      <ChecksIcon state={pr.statusCheckRollup} />
    </button>
  )
}

/**
 * The title row's PR chip: state icon, `#number`, the review state in colour, the
 * checks. A click shows or hides the task's Pull request panel. Every `worktrees.*`
 * call names the task as its path scope, like the Git panel's.
 */
export function TaskPrChip(props: TaskPrChipProps) {
  return (
    <WorkspaceTargetProvider target={{ taskId: props.task.id }}>
      <TaskPrChipInner {...props} />
    </WorkspaceTargetProvider>
  )
}
