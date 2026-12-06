/**
 * The Pull requests panel's right pane for one PR: its task strip (the linked task, or
 * New task / Link…), then the PR itself. A PR of a project shows the full `PrView`
 * (review, merge, auto-merge, checks, threads), run in that project's path scope on its
 * computer and hub; a PR of no project ("Other") shows a light summary.
 *
 * @module worktrees/client/reviews/ReviewDetail
 */
import { useQuery } from '@tanstack/react-query'
import {
  AlertTriangle,
  BellOff,
  Check,
  CircleDashed,
  ExternalLink,
  GitPullRequest,
  Link2,
  Loader2,
  MessageSquare,
  Plus,
  Unlink,
  X
} from 'lucide-react'
import { useState, type ReactNode } from 'react'
import { WorkspaceTargetProvider } from '@slayzone/file-editor/client/workspace-target'
import { defaultProjectRoot, isCompletedStatus, type Project } from '@slayzone/projects-contracts'
import type { Task } from '@slayzone/task-contracts'
import { HubScope, useFederationOrNull, useHubId } from '@slayzone/transport/client'
import {
  Button,
  cn,
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  getColumnStatusStyle,
  IconButton,
  Popover,
  PopoverContent,
  PopoverTrigger
} from '@slayzone/ui'
import type { ReviewPr } from '../../shared/review-prs'
import { REVIEW_SECTION_LABELS } from '../../shared/review-prs'
import type { GhPullRequest } from '../../shared/types'
import { PrView } from '../pr-view/PrView'
import { useTRPC } from '../trpc'
import { ReviewStateIcon, ReviewStatusTag } from './ReviewBits'
import type { ReviewPrRow } from './review-rows'
import type { ReviewActions } from './useReviewActions'

/** The task status icon of `status`, in its project's column colours. */
export function TaskStatusMark({
  status,
  project,
  className
}: {
  status: string
  project: Project | null
  className?: string
}): React.JSX.Element | null {
  const style = getColumnStatusStyle(status, project?.columns_config)
  if (!style) return null
  const Icon = style.icon
  return (
    <Icon
      aria-label={style.label}
      data-testid="prs-task-status"
      className={cn('size-3 shrink-0', style.iconClass, className)}
    />
  )
}

/** `children` talking to `hubId` (a HubScope), or as they are when it is the hub here. */
function OnHub({ hubId, children }: { hubId: string; children: ReactNode }): ReactNode {
  const fed = useFederationOrNull()
  const here = useHubId() ?? fed?.defaultHubId ?? null
  if (!fed || hubId === here || !fed.resolve(hubId)) return children
  return <HubScope hubId={hubId}>{children}</HubScope>
}

/** The PR as `PrView` takes it, from what the inbox knows (until gh answers its own). */
function asGhPullRequest(pr: ReviewPr): GhPullRequest {
  return {
    number: pr.number,
    title: pr.title,
    body: pr.body,
    url: pr.url,
    state: pr.state,
    headRefName: pr.headRefName,
    baseRefName: pr.baseRefName,
    isCrossRepository: pr.isCrossRepository,
    isDraft: pr.isDraft,
    author: pr.author ?? 'ghost',
    createdAt: pr.updatedAt,
    reviewDecision: pr.reviewDecision ?? '',
    statusCheckRollup: pr.checks.state ?? ''
  }
}

/** The PR in the project's path scope (`WorkspaceTargetProvider`): gh reads it there. */
function ProjectPrView({
  pr,
  projectPath,
  visible
}: {
  pr: ReviewPr
  projectPath: string
  visible: boolean
}): React.JSX.Element {
  const trpc = useTRPC()
  const read = useQuery(
    trpc.worktrees.getPrByUrl.queryOptions(
      { repoPath: projectPath, url: pr.url },
      { enabled: visible, staleTime: 30_000, placeholderData: asGhPullRequest(pr) }
    )
  )
  const refresh = async (): Promise<void> => {
    await read.refetch()
  }
  return (
    <PrView
      pr={read.data ?? asGhPullRequest(pr)}
      projectPath={projectPath}
      visible={visible}
      onRefreshPr={refresh}
    />
  )
}

/** A PR of no project: what the inbox knows, and GitHub for the rest. */
function OtherPrSummary({
  row,
  viewer,
  note,
  onOpenOnGitHub
}: {
  row: ReviewPrRow
  viewer: string | null
  note: string
  onOpenOnGitHub: () => void
}): React.JSX.Element {
  const { pr } = row
  const failing = pr.checks.failing
  const reviewers = [
    ...pr.reviews.map((r) => ({ who: r.login, state: r.state as string })),
    ...pr.reviewRequests
      .filter((q) => !pr.reviews.some((r) => r.login === q.login))
      .map((q) => ({ who: q.name, state: 'REQUESTED' }))
  ]
  return (
    <div data-testid="prs-other-detail" className="flex flex-col gap-4 overflow-y-auto p-5">
      <div className="flex flex-col gap-1.5">
        <div className="flex items-center gap-2 text-xs text-muted-foreground">
          <ReviewStateIcon pr={pr} />
          <span>
            {pr.repository}#{pr.number}
          </span>
          <ReviewStatusTag pr={pr} section={row.section} viewer={viewer} />
        </div>
        <h2 className="text-base font-semibold text-foreground">{pr.title}</h2>
        <div className="text-xs text-muted-foreground">
          {pr.author ?? 'ghost'} · {pr.baseRefName} ←{' '}
          <span className="font-mono">{pr.headRefName}</span> ·{' '}
          <span className="text-success">+{pr.additions}</span>{' '}
          <span className="text-destructive">−{pr.deletions}</span> · {pr.changedFiles} files
        </div>
      </div>
      <dl className="grid grid-cols-[6rem_1fr] gap-x-3 gap-y-2 text-xs">
        <dt className="text-muted-foreground">Status</dt>
        <dd className="text-foreground">{REVIEW_SECTION_LABELS[row.section]}</dd>
        <dt className="text-muted-foreground">Checks</dt>
        <dd className="flex flex-col gap-0.5" data-testid="prs-other-checks">
          {pr.checks.state === null ? (
            <span className="text-muted-foreground">None</span>
          ) : failing.length > 0 ? (
            <>
              <span className="flex items-center gap-1 text-destructive">
                <X className="size-3" />
                {failing.length} failing
              </span>
              {failing.map((name) => (
                <span key={name} className="pl-4 text-muted-foreground">
                  {name}
                </span>
              ))}
            </>
          ) : pr.checks.state === 'PENDING' ? (
            <span className="flex items-center gap-1 text-warning">
              <Loader2 className="size-3 animate-spin" />
              Running
            </span>
          ) : (
            <span className="flex items-center gap-1 text-success">
              <Check className="size-3" />
              All {pr.checks.total} passed
            </span>
          )}
        </dd>
        <dt className="text-muted-foreground">Reviewers</dt>
        <dd className="flex flex-col gap-0.5" data-testid="prs-other-reviewers">
          {reviewers.length === 0 && <span className="text-muted-foreground">None</span>}
          {reviewers.map((r) => (
            <span key={r.who} className="flex items-center gap-1.5 text-foreground">
              {r.state === 'APPROVED' ? (
                <Check className="size-3 text-success" />
              ) : r.state === 'CHANGES_REQUESTED' ? (
                <X className="size-3 text-destructive" />
              ) : r.state === 'REQUESTED' ? (
                <CircleDashed className="size-3 text-muted-foreground" />
              ) : (
                <MessageSquare className="size-3 text-muted-foreground" />
              )}
              {r.who}
            </span>
          ))}
        </dd>
      </dl>
      <p className="text-xs text-muted-foreground">{note}</p>
      <div>
        <Button size="sm" variant="outline" onClick={onOpenOnGitHub}>
          <ExternalLink className="size-3.5" />
          Open on GitHub
        </Button>
      </div>
    </div>
  )
}

/** Link…: a task of the PR's project (open ones), its `pr_url` set to the PR. */
function LinkTaskPicker({
  row,
  tasks,
  project,
  open,
  onOpenChange,
  onPick
}: {
  row: ReviewPrRow
  tasks: readonly Task[]
  project: Project | null
  open: boolean
  onOpenChange: (open: boolean) => void
  onPick: (taskId: string) => void
}): React.JSX.Element {
  const candidates = tasks.filter(
    (t) =>
      t.project_id === row.project?.projectId &&
      !t.archived_at &&
      !t.is_temporary &&
      !isCompletedStatus(t.status, project?.columns_config)
  )
  return (
    <Popover open={open} onOpenChange={onOpenChange}>
      <PopoverTrigger asChild>
        <Button size="sm" variant="outline" data-testid="prs-link-task" title="Link a task (L)">
          <Link2 className="size-3.5" />
          Link…
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-80 p-0" data-testid="prs-link-picker">
        <Command label={`Link #${row.pr.number} to a task`} className="h-auto min-h-0">
          <CommandInput placeholder={`Link #${row.pr.number} to a task…`} />
          <CommandList className="max-h-72">
            <CommandEmpty>No open tasks in {project?.name ?? 'this project'}.</CommandEmpty>
            <CommandGroup heading={project?.name ?? 'Tasks'}>
              {candidates.map((task) => (
                <CommandItem
                  key={task.id}
                  value={`${task.title} ${task.id}`}
                  data-testid="prs-link-pick"
                  data-task-id={task.id}
                  onSelect={() => onPick(task.id)}
                >
                  <TaskStatusMark status={task.status} project={project} />
                  <span className="min-w-0 flex-1 truncate">{task.title}</span>
                </CommandItem>
              ))}
            </CommandGroup>
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  )
}

/** Above the PR: its task (open, unlink), or New task / Link…; and the PR's own actions. */
function TaskStrip({
  row,
  project,
  tasks,
  actions,
  linkOpen,
  onLinkOpenChange,
  onOpenTask,
  onCreateTask
}: {
  row: ReviewPrRow
  project: Project | null
  tasks: readonly Task[]
  actions: ReviewActions
  linkOpen: boolean
  onLinkOpenChange: (open: boolean) => void
  onOpenTask: (taskId: string) => void
  onCreateTask: () => void
}): React.JSX.Element {
  const { task } = row
  const [busy, setBusy] = useState(false)
  const run = (work: Promise<unknown>): void => {
    setBusy(true)
    void work.then(
      () => setBusy(false),
      () => setBusy(false)
    )
  }
  return (
    <div
      data-testid="prs-task-strip"
      className="flex shrink-0 items-center gap-2 border-b border-border bg-surface-0 px-3 py-1.5 text-xs"
    >
      {row.project === null ? (
        <span className="text-muted-foreground">No project has this repo</span>
      ) : task ? (
        <>
          <span className="flex min-w-0 items-center gap-1.5" data-testid="prs-linked-task">
            <TaskStatusMark status={task.status} project={project} />
            <span className="truncate font-medium text-foreground">{task.title}</span>
          </span>
          <span className="shrink-0 text-muted-foreground" data-testid="prs-linked-by">
            {task.linkedBy === 'branch' ? 'Linked by branch' : 'Linked by hand'}
          </span>
          <span className="flex-1" />
          <Button
            size="sm"
            variant="outline"
            data-testid="prs-open-task"
            title="Open task (Enter)"
            onClick={() => onOpenTask(task.taskId)}
          >
            Open task
          </Button>
          {task.linkedBy === 'url' && (
            <Button
              size="sm"
              variant="ghost"
              data-testid="prs-unlink-task"
              title="Unlink the task"
              disabled={busy}
              onClick={() => run(actions.unlink(row))}
            >
              <Unlink className="size-3.5" />
              Unlink
            </Button>
          )}
        </>
      ) : (
        <>
          <span className="text-muted-foreground">No task</span>
          <span className="flex-1" />
          <Button
            size="sm"
            variant="outline"
            data-testid="prs-new-task"
            title="New task (T)"
            disabled={busy}
            onClick={onCreateTask}
          >
            <Plus className="size-3.5" />
            New task
          </Button>
          <LinkTaskPicker
            row={row}
            tasks={tasks}
            project={project}
            open={linkOpen}
            onOpenChange={onLinkOpenChange}
            onPick={(taskId) => {
              onLinkOpenChange(false)
              run(actions.link(row, taskId))
            }}
          />
        </>
      )}
      <span className="mx-0.5 h-4 w-px shrink-0 bg-border" />
      <IconButton
        size="icon-sm"
        variant="ghost"
        aria-label="Hide until it changes"
        title="Hide until it changes (E)"
        data-testid="prs-hide"
        onClick={() => actions.hide(row)}
      >
        <BellOff className="size-3.5" />
      </IconButton>
      <IconButton
        size="icon-sm"
        variant="ghost"
        aria-label="Open on GitHub"
        title="Open on GitHub (O)"
        data-testid="prs-open-github"
        onClick={() => actions.openOnGitHub(row.pr)}
      >
        <ExternalLink className="size-3.5" />
      </IconButton>
    </div>
  )
}

export interface ReviewDetailProps {
  row: ReviewPrRow
  /** The PR's project (null: "Other", or not loaded here). */
  project: Project | null
  tasks: readonly Task[]
  viewer: string | null
  actions: ReviewActions
  visible: boolean
  linkOpen: boolean
  onLinkOpenChange: (open: boolean) => void
  onOpenTask: (taskId: string) => void
  onCreateTask: () => void
  /** The board's drawer: a close button. */
  onClose?: () => void
}

export function ReviewDetail(props: ReviewDetailProps): React.JSX.Element {
  const { row, project, visible } = props
  const projectPath = project ? defaultProjectRoot(project) : null
  const openOnGitHub = (): void => props.actions.openOnGitHub(row.pr)
  return (
    <div
      data-testid="prs-detail"
      data-pr={row.pr.number}
      className="flex h-full min-h-0 flex-col overflow-hidden"
    >
      <div className="flex items-stretch">
        <div className="min-w-0 flex-1">
          <TaskStrip {...props} />
        </div>
        {props.onClose && (
          <button
            type="button"
            aria-label="Close"
            data-testid="prs-drawer-close"
            onClick={props.onClose}
            className="shrink-0 border-b border-l border-border bg-surface-0 px-2 text-muted-foreground hover:text-foreground"
          >
            <X className="size-3.5" />
          </button>
        )}
      </div>
      <div className="min-h-0 flex-1">
        {row.project && project && projectPath ? (
          <OnHub hubId={row.project.hubId}>
            <WorkspaceTargetProvider
              target={{ projectId: project.id, computerId: project.resolved_computer_id }}
            >
              <ProjectPrView
                key={row.pr.url}
                pr={row.pr}
                projectPath={projectPath}
                visible={visible}
              />
            </WorkspaceTargetProvider>
          </OnHub>
        ) : (
          <OtherPrSummary
            row={row}
            viewer={props.viewer}
            note={
              row.project
                ? `${project?.name ?? 'Its project'} has no folder on a connected computer: reviews, merges and threads open on GitHub.`
                : 'None of your projects is this repo: reviews, merges and threads open on GitHub.'
            }
            onOpenOnGitHub={openOnGitHub}
          />
        )}
      </div>
    </div>
  )
}

/** The pane with no PR picked: how many the tab holds. */
export function ReviewNone({ count }: { count: number }): React.JSX.Element {
  return (
    <div
      data-testid="prs-none"
      className="flex h-full flex-col items-center justify-center gap-2 text-sm text-muted-foreground"
    >
      <GitPullRequest className="size-6" />
      <span>
        {count} pull request{count === 1 ? '' : 's'}
      </span>
    </div>
  )
}

/** A whole-panel state: loading, an error, a hub too old, no computer. */
export function ReviewState({
  icon,
  title,
  text,
  action,
  testId
}: {
  icon: 'loading' | 'warn' | 'pr'
  title: string
  text?: string
  action?: ReactNode
  testId: string
}): React.JSX.Element {
  return (
    <div
      data-testid={testId}
      className="flex h-full flex-col items-center justify-center gap-3 px-6 text-center"
    >
      {icon === 'loading' ? (
        <Loader2 className="size-5 animate-spin text-muted-foreground" />
      ) : icon === 'warn' ? (
        <AlertTriangle className="size-5 text-warning" />
      ) : (
        <GitPullRequest className="size-5 text-muted-foreground" />
      )}
      <div className="flex max-w-sm flex-col gap-1">
        <div className="text-sm font-medium text-foreground">{title}</div>
        {text && <div className="text-xs text-balance text-muted-foreground">{text}</div>}
      </div>
      {action}
    </div>
  )
}
