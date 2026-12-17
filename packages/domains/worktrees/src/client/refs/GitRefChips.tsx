import { useQuery } from '@slayzone/transport/client/pane-queries'
import { GitCommitHorizontal, GitPullRequest } from 'lucide-react'
import { RefChip, useRefScope, type RefTarget } from '@slayzone/refs/client'
import type { GhPullRequest } from '../../shared/types'
import { PrStateIcon } from '../pr-state-icon'
import { useTRPC } from '../trpc'

/**
 * Pull request and commit references as chips (`@slayzone/refs`). A PR chip shows `#N`
 * (its title once read) and reads the PR with gh only when the reference names no repo
 * (`pr:12`: the scope task's repo) or when its hover card opens; a commit chip shows the
 * short sha.
 */

const ICON = 'size-3 shrink-0 text-muted-foreground'

/** The PR a reference names, read in the scope task's checkout (null: not read, or none). */
function usePr(target: RefTarget, enabled: boolean): GhPullRequest | null {
  const trpc = useTRPC()
  const { repoPath } = useRefScope()
  const url = target.repo
    ? `https://github.com/${target.repo}/pull/${target.ref}`
    : `/pull/${target.ref}`
  const { data } = useQuery(
    trpc.worktrees.getPrByUrl.queryOptions(
      { repoPath: repoPath ?? '', url },
      { enabled: enabled && !!repoPath, staleTime: 60_000 }
    )
  )
  return data ?? null
}

export function PrRefChip({
  target,
  label
}: {
  target: RefTarget
  label: React.ReactNode | null
}): React.JSX.Element {
  // A bare `pr:12` has no URL to open until its repo is known: read it now.
  const pr = usePr(target, !target.repo)
  const repo = target.repo ?? repoOfUrl(pr?.url)
  const resolved: RefTarget = repo ? { ...target, repo } : target
  return (
    <RefChip
      target={resolved}
      icon={
        pr ? (
          <PrStateIcon state={pr.state} isDraft={pr.isDraft} className="size-3" />
        ) : (
          <GitPullRequest className={ICON} />
        )
      }
      label={label ?? (pr ? `#${pr.number} ${pr.title}` : `#${target.ref}`)}
      data={{ 'data-pr-chip': target.ref }}
      hover={<PrPreview target={resolved} />}
    />
  )
}

function PrPreview({ target }: { target: RefTarget }): React.JSX.Element {
  const pr = usePr(target, true)
  return (
    <div className="flex flex-col gap-1">
      <div className="flex items-start gap-2">
        {pr && <PrStateIcon state={pr.state} isDraft={pr.isDraft} className="mt-0.5" />}
        <span className="font-medium leading-snug text-foreground">
          {pr ? pr.title : `Pull request #${target.ref}`}
        </span>
      </div>
      <div className="truncate text-xs text-muted-foreground">
        {[target.repo, `#${target.ref}`, pr?.author, pr && `${pr.headRefName} → ${pr.baseRefName}`]
          .filter(Boolean)
          .join(' · ')}
      </div>
    </div>
  )
}

const repoOfUrl = (url: string | undefined): string | undefined =>
  url
    ? (/^https:\/\/github\.com\/([\w.-]+\/[\w.-]+)\/pull\/\d+/.exec(url)?.[1] ?? undefined)
    : undefined

export function CommitRefChip({
  target,
  label
}: {
  target: RefTarget
  label: React.ReactNode | null
}): React.JSX.Element {
  const short = target.ref.slice(0, 7)
  // Shown in a task: a click shows the commit in that task's git panel.
  const { taskId } = useRefScope()
  return (
    <RefChip
      target={target}
      taskId={taskId ?? undefined}
      icon={<GitCommitHorizontal className={ICON} />}
      label={label ?? <code className="font-mono">{short}</code>}
      title={`Commit ${target.ref}${target.repo ? ` in ${target.repo}` : ''} · click to show its diff`}
      data={{ 'data-commit-chip': target.ref }}
    />
  )
}
