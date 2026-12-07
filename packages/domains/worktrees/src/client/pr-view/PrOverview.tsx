import { useRef, useState } from 'react'
import {
  CircleCheck,
  CircleX,
  Eye,
  FileCode,
  GitCommitHorizontal,
  Loader2,
  MoreHorizontal,
  Pencil,
  Reply,
  Send
} from 'lucide-react'
import {
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  Textarea,
  cn
} from '@slayzone/ui'
import { PrMarkdown } from './PrMarkdown'
import type { GhPrComment, GhPrDetail } from '../../shared/types'
import { AuthorAvatar } from '../pr-avatars'
import { formatRelativeTime } from '../pr-utils'
import { isFoldable, isFolded, type ActivityEntry, type ActivityFolds } from './pr-view-model'
import { FoldToggle, PrThread } from './PrThread'
import type { PrViewActions } from './usePrView'

const PAGE = 30

/**
 * The Conversation: every activity entry as a card on one rail — the opening
 * (with the description), commits, reviews, comments, line threads — then the
 * composer. Folds are owned by the caller (Collapse all sits in the header).
 */
export function PrOverview({
  detail,
  entries,
  folds,
  onFold,
  actions,
  commenting,
  onViewInDiff
}: {
  detail: GhPrDetail
  entries: ActivityEntry[]
  folds: ActivityFolds
  onFold: (key: string, folded: boolean) => void
  actions: PrViewActions
  commenting: boolean
  onViewInDiff: (path: string) => void
}) {
  const composerRef = useRef<HTMLTextAreaElement>(null)
  const [body, setBody] = useState('')
  const [limit, setLimit] = useState(PAGE)
  // The opening stays first; older entries after it page in.
  const [opening, ...rest] = entries
  const hidden = Math.max(0, rest.length - limit)
  const shown = opening ? [opening, ...rest.slice(hidden)] : []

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
    <div className="min-w-0 px-6 py-6 @max-[640px]/pr:px-4 @max-[640px]/pr:py-4">
      <div className="max-w-[820px]">
        <ol className="relative space-y-4 before:absolute before:top-4 before:bottom-4 before:left-[15px] before:w-0.5 before:bg-border">
          {shown.map((e, i) => (
            <li key={e.key} className="relative pl-11">
              {i === 1 && hidden > 0 && (
                <button
                  type="button"
                  onClick={() => setLimit((l) => l + PAGE)}
                  className="mb-4 text-xs text-muted-foreground hover:text-foreground"
                >
                  Show {Math.min(PAGE, hidden)} older
                </button>
              )}
              <Entry
                entry={e}
                folded={isFolded(e, folds)}
                onFold={isFoldable(e) ? (f) => onFold(e.key, f) : undefined}
                detail={detail}
                actions={actions}
                onQuote={quote}
                onViewInDiff={onViewInDiff}
              />
            </li>
          ))}
        </ol>
        <div className="relative mt-5 pl-11">
          <Marker>
            <AuthorAvatar name={detail.viewerLogin} />
          </Marker>
          <div className="overflow-hidden rounded-xl border border-input bg-surface-2 focus-within:ring-1 focus-within:ring-ring">
            <Textarea
              ref={composerRef}
              value={body}
              onChange={(e) => setBody(e.target.value)}
              placeholder="Leave a comment…"
              className="min-h-20 resize-none rounded-none border-0 bg-transparent px-3.5 py-3 text-[13px] shadow-none focus-visible:ring-0 dark:bg-transparent"
              onKeyDown={(e) => {
                if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
                  e.preventDefault()
                  void send()
                }
              }}
            />
            <div className="flex items-center justify-between border-t border-border px-3.5 py-2">
              <span className="text-xs text-muted-foreground">Markdown · ⌘↵ to send</span>
              <Button
                variant="outline"
                size="sm"
                className="h-7 gap-1.5 px-2.5 text-xs"
                disabled={commenting || !body.trim()}
                onClick={() => void send()}
              >
                {commenting ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Send className="h-3.5 w-3.5" />
                )}
                Comment
              </Button>
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}

/** The entry's dot on the rail: an avatar, or an icon in a ring. */
export function Marker({ children, icon }: { children: React.ReactNode; icon?: boolean }) {
  return (
    <span
      className={cn(
        'absolute top-1 left-1 grid h-6 w-6 place-items-center rounded-full ring-4 ring-surface-1',
        icon && 'border border-border bg-surface-1 text-muted-foreground'
      )}
    >
      {children}
    </span>
  )
}

/**
 * One activity card: a header (who did what, when, tools, fold) and an
 * optional body. Folded = header only.
 */
export function ActivityCard({
  testId,
  title,
  at,
  tools,
  folded,
  onFold,
  children
}: {
  testId?: string
  title: React.ReactNode
  /** When it happened; omitted when unknown. */
  at?: string
  tools?: React.ReactNode
  folded: boolean
  onFold?: (folded: boolean) => void
  children?: React.ReactNode
}) {
  const body = children && !folded
  return (
    <div
      data-testid={testId}
      className="overflow-hidden rounded-xl border border-border bg-surface-2"
    >
      <div
        className={cn(
          'flex min-h-10 min-w-0 items-center gap-2 bg-surface-1 px-3.5 py-1.5 text-[13px]',
          body && 'border-b border-border'
        )}
      >
        <span className="min-w-0 truncate">{title}</span>
        {at && (
          <span className="shrink-0 text-xs text-muted-foreground">{formatRelativeTime(at)}</span>
        )}
        <span className="ml-auto flex shrink-0 items-center gap-0.5">
          {!folded && tools}
          {onFold && <FoldToggle folded={folded} onToggle={() => onFold(!folded)} />}
        </span>
      </div>
      {body && <div className="px-3.5 py-3 text-[13px]">{children}</div>}
    </div>
  )
}

export function Who({ name, children }: { name: string; children: React.ReactNode }) {
  return (
    <>
      <b className="font-semibold">{name}</b>{' '}
      <span className="text-muted-foreground">{children}</span>
    </>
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
  onFold?: (folded: boolean) => void
  detail: GhPrDetail
  actions: PrViewActions
  onQuote: (c: GhPrComment) => void
  onViewInDiff: (path: string) => void
}) {
  switch (entry.kind) {
    case 'opened':
      return (
        <>
          <Marker>
            <AuthorAvatar name={entry.author} />
          </Marker>
          <ActivityCard
            testId="pr-card-opened"
            title={<Who name={entry.author}>opened this pull request</Who>}
            at={entry.at}
            folded={folded}
            onFold={onFold}
          >
            {detail.body.trim() ? (
              <PrMarkdown>{detail.body}</PrMarkdown>
            ) : (
              <p className="italic text-muted-foreground">No description provided.</p>
            )}
          </ActivityCard>
        </>
      )
    case 'commits':
      return (
        <>
          <Marker icon>
            <GitCommitHorizontal className="h-3.5 w-3.5" />
          </Marker>
          <ActivityCard
            title={
              <Who name={entry.author}>
                added {entry.commits.length} commit{entry.commits.length === 1 ? '' : 's'}
              </Who>
            }
            at={entry.at}
            folded={false}
          >
            <ul className="space-y-1.5">
              {entry.commits.map((c) => (
                <li key={c.oid} className="flex min-w-0 items-center gap-2">
                  <span className="min-w-0 truncate">{c.messageHeadline}</span>
                  <span className="ml-auto shrink-0 rounded-md bg-surface-3 px-1.5 font-mono text-[11px] text-muted-foreground">
                    {c.oid.slice(0, 7)}
                  </span>
                </li>
              ))}
            </ul>
          </ActivityCard>
        </>
      )
    case 'review': {
      const e = entry.event
      const state = e.reviewState ?? 'COMMENTED'
      const icon =
        state === 'APPROVED' ? (
          <CircleCheck className="h-3.5 w-3.5 text-success" />
        ) : state === 'CHANGES_REQUESTED' ? (
          <CircleX className="h-3.5 w-3.5 text-destructive" />
        ) : (
          <Eye className="h-3.5 w-3.5" />
        )
      return (
        <>
          <Marker>
            <AuthorAvatar name={e.author} />
          </Marker>
          <ActivityCard
            title={
              <span className="inline-flex items-center gap-1.5">
                <b className="font-semibold">{e.author}</b>
                {icon}
                <span className="text-muted-foreground">{REVIEW_VERB[state] ?? 'reviewed'}</span>
              </span>
            }
            at={entry.at}
            folded={folded}
            onFold={onFold}
          >
            {e.body.trim() ? <PrMarkdown>{e.body}</PrMarkdown> : null}
          </ActivityCard>
        </>
      )
    }
    case 'comment':
      return (
        <>
          <Marker>
            <AuthorAvatar name={entry.event.author} />
          </Marker>
          <CommentCard
            comment={entry.event}
            own={entry.event.author === detail.viewerLogin}
            folded={folded}
            onFold={onFold}
            actions={actions}
            onQuote={onQuote}
          />
        </>
      )
    case 'thread':
      return (
        <>
          <Marker icon>
            <FileCode className="h-3.5 w-3.5" />
          </Marker>
          <PrThread
            thread={entry.thread}
            folded={folded}
            onFold={onFold}
            actions={actions}
            onViewInDiff={() => onViewInDiff(entry.thread.path)}
          />
        </>
      )
  }
}

/** A general (non-line) comment: Quote reply / Edit in its menu. */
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
  onFold?: (folded: boolean) => void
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
    <ActivityCard
      title={<Who name={comment.author}>commented</Who>}
      at={comment.createdAt}
      folded={folded && !editing}
      onFold={editing ? undefined : onFold}
      tools={
        !editing && (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <button
                type="button"
                title="Comment actions"
                aria-label="Comment actions"
                className="grid h-6 w-6 place-items-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground"
              >
                <MoreHorizontal className="h-4 w-4" />
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-44">
              <DropdownMenuItem onSelect={() => onQuote(comment)}>
                <Reply className="h-4 w-4" />
                Quote reply
              </DropdownMenuItem>
              {own && (
                <DropdownMenuItem
                  onSelect={() => {
                    setDraft(comment.body)
                    onFold?.(false)
                    setEditing(true)
                  }}
                >
                  <Pencil className="h-4 w-4" />
                  Edit
                </DropdownMenuItem>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
        )
      }
    >
      {editing ? (
        <div>
          <Textarea
            autoFocus
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            className="min-h-20 text-[13px]"
            onKeyDown={(e) => {
              if (e.key === 'Escape') setEditing(false)
              else if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) void save()
            }}
          />
          <div className="mt-2 flex justify-end gap-1.5">
            <Button
              variant="outline"
              size="sm"
              className="h-7 px-2.5 text-xs"
              onClick={() => setEditing(false)}
            >
              Cancel
            </Button>
            <Button
              size="sm"
              className="h-7 px-2.5 text-xs"
              disabled={busy || !draft.trim()}
              onClick={() => void save()}
            >
              Save
            </Button>
          </div>
        </div>
      ) : comment.body.trim() ? (
        <PrMarkdown>{comment.body}</PrMarkdown>
      ) : (
        <p className="italic text-muted-foreground">No content</p>
      )}
    </ActivityCard>
  )
}
