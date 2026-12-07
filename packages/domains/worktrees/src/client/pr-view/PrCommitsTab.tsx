import { ChevronRight, GitCommitHorizontal } from 'lucide-react'
import { safeClipboardWriteText, toast } from '@slayzone/ui'
import type { GhPrDetail } from '../../shared/types'
import { AuthorAvatar } from '../pr-avatars'
import { formatRelativeTime } from '../pr-utils'

/** The PR's commits, newest first; a click opens the Files tab for that commit only. */
export function PrCommitsTab({
  detail,
  onOpenCommit
}: {
  detail: GhPrDetail
  onOpenCommit: (oid: string) => void
}) {
  if (detail.commits.length === 0) {
    return <p className="py-10 text-center text-[13px] text-muted-foreground">No commits</p>
  }
  return (
    <div className="px-6 py-6 @max-[640px]/pr:px-4 @max-[640px]/pr:py-4">
      <ol className="max-w-[820px] overflow-hidden rounded-xl border border-border bg-surface-2">
        {[...detail.commits].reverse().map((c) => (
          <li
            key={c.oid}
            className="group flex items-center border-b border-border last:border-b-0"
          >
            <button
              type="button"
              onClick={() => onOpenCommit(c.oid)}
              title={c.messageBody ? `${c.messageHeadline}\n\n${c.messageBody}` : c.messageHeadline}
              className="flex min-w-0 flex-1 items-center gap-3 py-3 pl-3.5 text-left"
            >
              <GitCommitHorizontal className="h-4 w-4 shrink-0 text-muted-foreground" />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[13px] font-medium">{c.messageHeadline}</span>
                <span className="mt-1 flex items-center gap-1.5 text-xs text-muted-foreground">
                  <AuthorAvatar name={c.author} size="sm" />
                  {c.author} · {formatRelativeTime(c.committedDate)}
                </span>
              </span>
              <span className="shrink-0 font-mono text-xs">
                <span className="text-diff-added-foreground">+{c.additions}</span>{' '}
                <span className="text-diff-removed-foreground">−{c.deletions}</span>
              </span>
            </button>
            <button
              type="button"
              title="Copy commit SHA"
              onClick={() =>
                void safeClipboardWriteText(c.oid).then(
                  (ok) => ok && toast.success('Copied commit SHA')
                )
              }
              className="ml-3 shrink-0 rounded-md bg-surface-3 px-1.5 py-px font-mono text-xs text-muted-foreground hover:text-foreground"
            >
              {c.abbreviatedOid}
            </button>
            <button
              type="button"
              tabIndex={-1}
              aria-hidden
              onClick={() => onOpenCommit(c.oid)}
              className="grid h-full place-items-center px-3 text-muted-foreground group-hover:text-foreground"
            >
              <ChevronRight className="h-4 w-4" />
            </button>
          </li>
        ))}
      </ol>
    </div>
  )
}
