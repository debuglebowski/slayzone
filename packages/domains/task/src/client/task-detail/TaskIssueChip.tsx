import { CircleDot, X } from 'lucide-react'

/**
 * The issue the task works on (`tasks.issue_url`), after the title chips: its number or
 * key ("#4", "ENG-12"). A click opens it in the task's browser; ✕ unlinks it.
 */
export function TaskIssueChip({
  url,
  onOpen,
  onUnlink
}: {
  url: string | null | undefined
  onOpen: (url: string) => void
  onUnlink: () => void
}) {
  if (!url) return null
  return (
    <span
      data-testid="task-header-issue-chip"
      className="group ml-1.5 inline-flex shrink-0 items-center rounded-full border border-border text-[11px] leading-4 text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
    >
      <button
        type="button"
        onClick={() => onOpen(url)}
        title={`Issue ${url}\nOpen it in the browser panel`}
        className="inline-flex items-center gap-1.5 py-0.5 pl-2 pr-1 cursor-pointer"
      >
        <CircleDot aria-hidden className="size-3" />
        <span className="tabular-nums">{issueLabel(url)}</span>
      </button>
      <button
        type="button"
        onClick={onUnlink}
        title="Unlink the issue"
        aria-label="Unlink the issue"
        className="mr-1 grid size-3.5 place-items-center rounded-full opacity-0 transition-opacity group-hover:opacity-100 hover:bg-foreground/10 cursor-pointer"
      >
        <X className="size-2.5" />
      </button>
    </span>
  )
}

/** `…/issues/4` → `#4`, Linear/Jira `ENG-12` → `ENG-12`, anything else → `Issue`. */
export function issueLabel(url: string): string {
  const key = /\/(?:issue|browse)\/([A-Z][A-Z0-9]*-\d+)(?:[/?#]|$)/i.exec(url)
  if (key) return key[1].toUpperCase()
  const n = /\/issues\/(\d+)(?:[/?#]|$)/.exec(url)
  return n ? `#${n[1]}` : 'Issue'
}
