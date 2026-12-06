/**
 * What the Pull requests panel does to a PR: make a task from it, link one, unlink one,
 * hide it until it changes, open it on GitHub. A PR's task lives on its project's hub,
 * so task writes go to that hub (`getClientForHub`); afterwards every hub's task links
 * are read again, so the row shows its task at once.
 *
 * @module worktrees/client/reviews/useReviewActions
 */
import { defaultProjectRoot, type Project } from '@slayzone/projects-contracts'
import { invalidateAcrossHubs } from '@slayzone/task/client/acrossHubs'
import type { Task } from '@slayzone/task-contracts'
import { toast } from '@slayzone/ui'
import type { ReviewPr } from '../../shared/review-prs'
import { hideReviewPr } from './hide-store'
import type { ReviewPrRow } from './review-rows'
import { getClientForHub, useTRPCClient } from './trpc'

export interface ReviewActions {
  /** A task in the PR's project, linked to it, its worktree on the PR's head branch. */
  createTask: (row: ReviewPrRow) => Promise<Task | null>
  /** Link `taskId` (of the PR's project's hub) to the PR (`pr_url`). */
  link: (row: ReviewPrRow, taskId: string) => Promise<void>
  /** Drop the task's `pr_url` (only a link by hand: a branch match cannot be undone). */
  unlink: (row: ReviewPrRow) => Promise<void>
  hide: (row: ReviewPrRow) => void
  openOnGitHub: (pr: Pick<ReviewPr, 'url'>) => void
}

/** A review task's title and its brief: what the agent is asked to do. */
export function reviewTaskDraft(row: ReviewPrRow): { title: string; description: string } {
  const { pr } = row
  const ref = `${pr.repository}#${pr.number}`
  if (row.section === 'needs')
    return {
      title: `Review #${pr.number}: ${pr.title}`,
      description: `Review PR ${ref} (${pr.title}): ${pr.url}\n\nSummarize the risks, then leave line comments as a pending review.`
    }
  return { title: pr.title, description: `Pull request ${ref}: ${pr.url}` }
}

const refreshLinks = (): Promise<void> => invalidateAcrossHubs('reviews.taskLinks')

const message = (err: unknown): string => (err instanceof Error ? err.message : String(err))

type Client = ReturnType<typeof useTRPCClient>

/** {@link ReviewActions.createTask}, on `client` (module-level: async with try/catch). */
async function createReviewTask(
  client: Client,
  row: ReviewPrRow,
  project: Project | null
): Promise<Task | null> {
  if (!row.project || !project) {
    toast.error('This PR belongs to no project: add its repo as a project first')
    return null
  }
  const hub = getClientForHub(row.project.hubId, client)
  const { pr } = row
  // A fork's head branch is not on origin: its task gets no worktree of the branch.
  const branch = pr.isCrossRepository ? undefined : pr.headRefName
  const path = defaultProjectRoot(project)
  try {
    // Best effort: the head branch is checked out from origin, so it must be known
    // there (a teammate's PR not fetched yet). Offline, the worktree is skipped.
    if (branch && path)
      await hub.worktrees.fetch
        .mutate({ path, target: { projectId: project.id } })
        .catch(() => undefined)
    const task = (await hub.task.create.mutate({
      projectId: project.id,
      ...reviewTaskDraft(row),
      prUrl: pr.url,
      ...(branch ? { worktreeBranch: branch } : {})
    })) as Task
    await refreshLinks()
    toast.success(
      row.section === 'needs'
        ? `Created “Review #${pr.number}”`
        : `Created a task for #${pr.number}`
    )
    return task
  } catch (err) {
    toast.error(`Could not create the task: ${message(err)}`)
    return null
  }
}

/** Set (a url) or clear (null) a task's `pr_url` on its hub. */
async function setTaskPrUrl(
  client: Client,
  hubId: string,
  taskId: string,
  prUrl: string | null,
  failure: string
): Promise<void> {
  try {
    await getClientForHub(hubId, client).task.update.mutate({ id: taskId, prUrl })
    await refreshLinks()
  } catch (err) {
    toast.error(`${failure}: ${message(err)}`)
  }
}

export function useReviewActions(projects: readonly Project[]): ReviewActions {
  const client = useTRPCClient()
  const projectOf = (row: ReviewPrRow): Project | null =>
    (row.project && projects.find((p) => p.id === row.project?.projectId)) || null
  return {
    createTask: (row) => createReviewTask(client, row, projectOf(row)),
    link: (row, taskId) =>
      row.project
        ? setTaskPrUrl(client, row.project.hubId, taskId, row.pr.url, 'Could not link the task')
        : Promise.resolve(),
    unlink: (row) =>
      row.task?.linkedBy === 'url'
        ? setTaskPrUrl(client, row.task.hubId, row.task.taskId, null, 'Could not unlink the task')
        : Promise.resolve(),
    hide: (row) => hideReviewPr(row.pr),
    openOnGitHub: (pr) => {
      void client.app.shell.openExternal.mutate({ url: pr.url }).catch(() => undefined)
    }
  }
}
