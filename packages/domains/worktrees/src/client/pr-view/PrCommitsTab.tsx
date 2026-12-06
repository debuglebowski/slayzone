import { GitCommitHorizontal } from 'lucide-react'
import type { GhPrDetail } from '../../shared/types'
import { AuthorAvatar } from '../pr-avatars'
import { formatRelativeTime } from '../pr-utils'

/** The PR's commits, newest first; a click opens the Diff for that commit only. */
export function PrCommitsTab({
  detail,
  onOpenCommit
}: {
  detail: GhPrDetail
  onOpenCommit: (oid: string) => void
}) {
  if (detail.commits.length === 0) {
    return <p className="py-10 text-center text-xs text-muted-foreground">No commits</p>
  }
  return (
    <ol className="px-4 py-3">
      {[...detail.commits].reverse().map((c) => (
        <li key={c.oid}>
          <button
            type="button"
            onClick={() => onOpenCommit(c.oid)}
            title={c.messageBody ? `${c.messageHeadline}\n\n${c.messageBody}` : c.messageHeadline}
            className="flex w-full min-w-0 items-center gap-3 rounded-md px-2 py-2 text-left hover:bg-accent/50"
          >
            <GitCommitHorizontal className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
            <span className="min-w-0 flex-1">
              <span className="block truncate text-xs">{c.messageHeadline}</span>
              <span className="mt-0.5 flex items-center gap-1.5 text-[11px] text-muted-foreground">
                <AuthorAvatar name={c.author} size="sm" />
                {c.author} · {formatRelativeTime(c.committedDate)}
              </span>
            </span>
            <span className="shrink-0 font-mono text-[11px]">
              <span className="text-diff-added-foreground">+{c.additions}</span>{' '}
              <span className="text-diff-removed-foreground">−{c.deletions}</span>
            </span>
            <span className="shrink-0 font-mono text-[11px] text-muted-foreground">
              {c.abbreviatedOid}
            </span>
          </button>
        </li>
      ))}
    </ol>
  )
}
