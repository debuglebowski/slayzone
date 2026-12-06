import { useRef, useState } from 'react'
import {
  CircleCheck,
  CircleX,
  Eye,
  GitCommitHorizontal,
  GitPullRequest,
  Loader2,
  Pencil,
  Reply,
  Send
} from 'lucide-react'
import { Button, Textarea, cn } from '@slayzone/ui'
import type { PrViewPrefs } from '@slayzone/ui'
import { PrMarkdown } from './PrMarkdown'
import type { GhPrComment, GhPrDetail, GhPrTimelineEvent } from '../../shared/types'
import { AuthorAvatar } from '../pr-avatars'
import { formatRelativeTime } from '../pr-utils'
import {
  buildActivity,
  foldAll,
  isFoldable,
  isFolded,
  type ActivityEntry,
  type ActivityFolds
} from './pr-view-model'
import { SectionToggle } from './PrSection'
import { FoldToggle, PrThread, ThreadButton } from './PrThread'
import type { PrViewActions } from './usePrView'

const PAGE = 30

export function PrOverview({
  detail,
  timeline,
  prefs,
  setPrefs,
  actions,
  commenting,
  onViewInDiff
}: {
  detail: GhPrDetail
  timeline: GhPrTimelineEvent[]
  prefs: PrViewPrefs
  setPrefs: (patch: Partial<PrViewPrefs>) => void
  actions: PrViewActions
  commenting: boolean
  onViewInDiff: (path: string) => void
}) {
  const composerRef = useRef<HTMLTextAreaElement>(null)
  const [body, setBody] = useState('')
  const [limit, setLimit] = useState(PAGE)
  const entries = buildActivity(detail, timeline, detail.threads)
  const hidden = Math.max(0, entries.length - limit)
  const shown = hidden ? entries.slice(hidden) : entries
  const [folds, setFolds] = useState<ActivityFolds>({})
  const foldable = entries.filter(isFoldable)
  const anyOpen = foldable.some((e) => !isFolded(e, folds))

  const quote = (c: GhPrComment) => {
    const quoted = c.body
      .split('\n')
      .map((l) => `> ${l}`)
      .join('\n')
    setBody((b) => `${b ? `${b}\n\n` : ''}${quoted}\n\n`)
    requestAnimationFrame(() => {
      const el = composerRef.current
      if (!el) return
      el.focus()
      el.setSelectionRange(el.value.length, el.value.length)
    })
  }
  const send = async () => {
    if (!body.trim()) return
    if (await actions.comment(body.trim())) setBody('')
  }

  return (
    <div className="space-y-5 px-4 py-4">
      <section>
        <SectionToggle
          label="Description"
          open={prefs.descriptionOpen}
          onToggle={() => setPrefs({ descriptionOpen: !prefs.descriptionOpen })}
        />
        {prefs.descriptionOpen && (
          <div className="mt-2 text-[13px]">
            {detail.body.trim() ? (
              <PrMarkdown>{detail.body}</PrMarkdown>
            ) : (
              <p className="text-xs italic text-muted-foreground">No description provided.</p>
            )}
          </div>
        )}
      </section>

      <section className="border-t border-border pt-4">
        <SectionToggle
          label="Activity"
          open={prefs.activityOpen}
          onToggle={() => setPrefs({ activityOpen: !prefs.activityOpen })}
          trailing={
            prefs.activityOpen &&
            foldable.length > 0 && (
              <button
                type="button"
                onClick={() => setFolds(foldAll(entries, anyOpen))}
                className="text-[11px] text-muted-foreground hover:text-foreground"
              >
                {anyOpen ? 'Collapse all' : 'Expand all'}
              </button>
            )
          }
        />
        {prefs.activityOpen && (
          <div className="mt-3">
            {hidden > 0 && (
              <button
                type="button"
                onClick={() => setLimit((l) => l + PAGE)}
                className="mb-3 text-xs text-muted-foreground hover:text-foreground"
              >
                Show {Math.min(PAGE, hidden)} older
              </button>
            )}
            <ol className="space-y-3">
              {shown.map((e) => (
                <li key={e.key}>
                  <Entry
                    entry={e}
                    folded={isFolded(e, folds)}
                    onFold={(f) => setFolds((prev) => ({ ...prev, [e.key]: f }))}
                    detail={detail}
                    actions={actions}
                    onQuote={quote}
                    onViewInDiff={onViewInDiff}
                  />
                </li>
              ))}
            </ol>
            <div className="mt-4 rounded-lg border border-border bg-surface-2 focus-within:ring-1 focus-within:ring-ring">
              <Textarea
                ref={composerRef}
                value={body}
                onChange={(e) => setBody(e.target.value)}
                placeholder="Leave a comment…"
                className="min-h-16 resize-none border-0 bg-transparent text-xs shadow-none focus-visible:ring-0 dark:bg-transparent"
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
                    e.preventDefault()
                    void send()
                  }
                }}
              />
              <div className="flex items-center justify-between px-3 pb-2">
                <span className="text-[10px] text-muted-foreground">Markdown · ⌘↵ to send</span>
                <Button
                  size="sm"
                  className="h-6 gap-1.5 px-2.5 text-[11px]"
                  disabled={commenting || !body.trim()}
                  onClick={() => void send()}
                >
                  {commenting ? (
                    <Loader2 className="h-3 w-3 animate-spin" />
                  ) : (
                    <Send className="h-3 w-3" />
                  )}
                  Comment
                </Button>
              </div>
            </div>
          </div>
        )}
      </section>
    </div>
  )
}

function EventRow({
  icon,
  children,
  at
}: {
  icon: React.ReactNode
  children: React.ReactNode
  at: string
}) {
  return (
    <div className="flex min-w-0 items-center gap-2 text-xs text-muted-foreground">
      <span className="grid h-5 w-5 shrink-0 place-items-center">{icon}</span>
      <span className="min-w-0 truncate">{children}</span>
      <span className="shrink-0">· {formatRelativeTime(at)}</span>
    </div>
  )
}

const REVIEW_VERB: Record<string, string> = {
  APPROVED: 'approved',
  CHANGES_REQUESTED: 'requested changes',
  COMMENTED: 'reviewed',
  DISMISSED: 'had a review dismissed'
}

function Entry({
  entry,
  folded,
  onFold,
  detail,
  actions,
  onQuote,
  onViewInDiff
}: {
  entry: ActivityEntry
  folded: boolean
  onFold: (folded: boolean) => void
  detail: GhPrDetail
  actions: PrViewActions
  onQuote: (c: GhPrComment) => void
  onViewInDiff: (path: string) => void
}) {
  switch (entry.kind) {
    case 'opened':
      return (
        <EventRow icon={<GitPullRequest className="h-3.5 w-3.5" />} at={entry.at}>
          <b className="font-medium text-foreground">{entry.author}</b> opened this pull request
        </EventRow>
      )
    case 'commits':
      return (
        <div>
          <EventRow icon={<GitCommitHorizontal className="h-3.5 w-3.5" />} at={entry.at}>
            <b className="font-medium text-foreground">{entry.author}</b> added{' '}
            {entry.commits.length} commit{entry.commits.length === 1 ? '' : 's'}
          </EventRow>
          <ul className="mt-1 space-y-0.5 pl-7">
            {entry.commits.map((c) => (
              <li key={c.oid} className="flex min-w-0 items-center gap-2 text-xs">
                <span className="min-w-0 truncate">{c.messageHeadline}</span>
                <span className="ml-auto shrink-0 font-mono text-[11px] text-muted-foreground">
                  {c.oid.slice(0, 7)}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )
    case 'review': {
      const e = entry.event
      const icon =
        e.reviewState === 'APPROVED' ? (
          <CircleCheck className="h-3.5 w-3.5 text-success" />
        ) : e.reviewState === 'CHANGES_REQUESTED' ? (
          <CircleX className="h-3.5 w-3.5 text-destructive" />
        ) : (
          <Eye className="h-3.5 w-3.5" />
        )
      const hasBody = !!e.body.trim()
      return (
        <div>
          <div className="flex min-w-0 items-center gap-1.5">
            <div className="min-w-0 flex-1">
              <EventRow icon={icon} at={entry.at}>
                <b className="font-medium text-foreground">{e.author}</b>{' '}
                {REVIEW_VERB[e.reviewState ?? 'COMMENTED'] ?? 'reviewed'}
              </EventRow>
            </div>
            {hasBody && <FoldToggle folded={folded} onToggle={() => onFold(!folded)} />}
          </div>
          {hasBody && !folded && (
            <div className="mt-1.5 ml-7 rounded-lg border border-border bg-surface-1 px-3 py-2 text-xs">
              <PrMarkdown>{e.body}</PrMarkdown>
            </div>
          )}
        </div>
      )
    }
    case 'comment':
      return (
        <CommentCard
          comment={entry.event}
          own={entry.event.author === detail.viewerLogin}
          folded={folded}
          onFold={onFold}
          actions={actions}
          onQuote={onQuote}
        />
      )
    case 'thread':
      return (
        <PrThread
          thread={entry.thread}
          folded={folded}
          onFold={onFold}
          actions={actions}
          onViewInDiff={() => onViewInDiff(entry.thread.path)}
        />
      )
  }
}

/** A general (non-line) comment. No thread header: Reply / Edit sit beside the author. */
function CommentCard({
  comment,
  own,
  folded,
  onFold,
  actions,
  onQuote
}: {
  comment: GhPrComment
  own: boolean
  folded: boolean
  onFold: (folded: boolean) => void
  actions: PrViewActions
  onQuote: (c: GhPrComment) => void
}) {
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState('')
  const [busy, setBusy] = useState(false)
  const save = async () => {
    setBusy(true)
    if (await actions.editComment(comment.id, draft.trim())) setEditing(false)
    setBusy(false)
  }
  return (
    <div className="rounded-lg border border-border bg-surface-1 px-3 py-2">
      <div className="flex min-w-0 items-center gap-1.5 text-xs">
        {!editing && <FoldToggle folded={folded} onToggle={() => onFold(!folded)} />}
        <AuthorAvatar name={comment.author} size="sm" />
        <span className="font-medium">{comment.author}</span>
        <span className="text-muted-foreground">{formatRelativeTime(comment.createdAt)}</span>
        {!editing && (
          <span className="ml-auto flex items-center gap-0.5">
            <ThreadButton onClick={() => onQuote(comment)}>
              <Reply className="h-3 w-3" />
              Reply
            </ThreadButton>
            {own && (
              <ThreadButton
                onClick={() => {
                  setDraft(comment.body)
                  onFold(false)
                  setEditing(true)
                }}
              >
                <Pencil className="h-3 w-3" />
                Edit
              </ThreadButton>
            )}
          </span>
        )}
      </div>
      {editing ? (
        <div className="mt-1.5">
          <Textarea
            autoFocus
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            className="min-h-16 text-xs"
            onKeyDown={(e) => {
              if (e.key === 'Escape') setEditing(false)
              else if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) void save()
            }}
          />
          <div className="mt-1.5 flex justify-end gap-1.5">
            <Button
              variant="outline"
              size="sm"
              className="h-6 px-2 text-[11px]"
              onClick={() => setEditing(false)}
            >
              Cancel
            </Button>
            <Button
              size="sm"
              className="h-6 px-2 text-[11px]"
              disabled={busy || !draft.trim()}
              onClick={() => void save()}
            >
              Save
            </Button>
          </div>
        </div>
      ) : folded ? null : (
        <div className={cn('mt-1 text-xs', !comment.body.trim() && 'italic text-muted-foreground')}>
          {comment.body.trim() ? <PrMarkdown>{comment.body}</PrMarkdown> : 'No content'}
        </div>
      )}
    </div>
  )
}
