import { useState } from 'react'
import { Check, ChevronRight, FileCode, FileDiff, Loader2, Reply, Trash2 } from 'lucide-react'
import { Button, Textarea, cn } from '@slayzone/ui'
import { PrMarkdown } from './PrMarkdown'
import { isDraftOnly } from './pr-view-model'
import type { GhPrReviewThread } from '../../shared/types'
import { AuthorAvatar } from '../pr-avatars'
import { formatRelativeTime } from '../pr-utils'
import type { PrViewActions } from './usePrView'

/**
 * A line-anchored review thread: its comments, Reply (an inline input, only
 * while replying) and Resolve. A folded thread is one row; resolved threads
 * start folded. `inDiff` = shown under its line in the Diff tab (no file
 * header there). `folded` + `onFold` = the fold is owned by the caller.
 */
export function PrThread({
  thread,
  actions,
  inDiff,
  onViewInDiff,
  folded: foldedProp,
  onFold
}: {
  thread: GhPrReviewThread
  actions: PrViewActions
  inDiff?: boolean
  onViewInDiff?: () => void
  folded?: boolean
  onFold?: (folded: boolean) => void
}) {
  const [expanded, setExpanded] = useState(false)
  const [replying, setReplying] = useState(false)
  const [reply, setReply] = useState('')
  const [busy, setBusy] = useState(false)
  const folded = foldedProp ?? (thread.isResolved && !expanded)
  const setFolded = onFold ?? ((f: boolean) => setExpanded(!f))
  const where = `${thread.path}${thread.line ? `:${thread.line}` : ''}`
  // Only drafts: nobody else sees it yet, so nothing to reply to or resolve.
  const draftOnly = isDraftOnly(thread)
  const removeDraft = async (commentId: string) => {
    setBusy(true)
    await actions.deleteDraft(commentId)
    setBusy(false)
  }

  const send = async () => {
    if (!reply.trim()) return
    setBusy(true)
    if (await actions.replyThread(thread.id, reply.trim())) {
      setReply('')
      setReplying(false)
    }
    setBusy(false)
  }
  const resolve = async () => {
    setBusy(true)
    await actions.resolveThread(thread.id, !thread.isResolved)
    setBusy(false)
  }

  if (folded) {
    return (
      <button
        type="button"
        onClick={() => setFolded(false)}
        aria-expanded={false}
        data-testid="pr-thread-folded"
        className={cn(
          'flex min-h-10 w-full min-w-0 items-center gap-2 rounded-xl border border-border px-3.5 py-2 text-left text-[13px] text-muted-foreground hover:bg-accent/40',
          inDiff ? 'bg-surface-2' : 'bg-surface-1'
        )}
      >
        <ChevronRight className="h-4 w-4 shrink-0" />
        {thread.isResolved ? (
          <>
            <Check className="h-3.5 w-3.5 shrink-0 text-success" />
            <span className="shrink-0">Resolved</span>
          </>
        ) : (
          <FileCode className="h-3.5 w-3.5 shrink-0" />
        )}
        {!inDiff && <span className="min-w-0 truncate font-mono text-xs">{where}</span>}
        <span className="ml-auto shrink-0">
          {thread.comments.length} comment{thread.comments.length === 1 ? '' : 's'}
        </span>
      </button>
    )
  }

  return (
    <div
      className="@container/thread overflow-hidden rounded-xl border border-border bg-surface-2"
      data-testid="pr-thread"
    >
      <div className="flex min-h-10 min-w-0 items-center gap-2 border-b border-border bg-surface-1 px-3.5 py-1.5 text-[13px]">
        {(thread.isResolved || onFold) && (
          <FoldToggle folded={false} onToggle={() => setFolded(true)} />
        )}
        {inDiff ? (
          <span className="text-muted-foreground">
            {thread.comments.length} comment{thread.comments.length === 1 ? '' : 's'}
          </span>
        ) : (
          <>
            <FileCode className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
            <span className="min-w-0 truncate font-mono text-xs" title={where}>
              {where}
            </span>
            {thread.isOutdated && (
              <span className="shrink-0 rounded-full bg-muted px-2 text-[11px] text-muted-foreground">
                Outdated
              </span>
            )}
          </>
        )}
        <span className="ml-auto flex shrink-0 items-center gap-0.5">
          {onViewInDiff && !thread.isOutdated && (
            <ThreadButton icon={<FileDiff />} label="View in diff" onClick={onViewInDiff} />
          )}
          {!draftOnly && (
            <>
              <ThreadButton
                icon={<Reply />}
                label="Reply"
                onClick={() => setReplying(true)}
                disabled={busy}
              />
              <ThreadButton
                icon={busy ? <Loader2 className="animate-spin" /> : <Check />}
                label={thread.isResolved ? 'Unresolve' : 'Resolve'}
                onClick={() => void resolve()}
                disabled={busy}
              />
            </>
          )}
        </span>
      </div>
      <div className="divide-y divide-border">
        {thread.comments.map((c) => (
          <div
            key={c.id}
            className="flex gap-2.5 px-3.5 py-3"
            data-pending={c.pending ? 'true' : undefined}
          >
            <AuthorAvatar name={c.author} />
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2 text-[13px]">
                <span className="font-semibold">{c.author}</span>
                <span className="text-xs text-muted-foreground">
                  {formatRelativeTime(c.createdAt)}
                </span>
                {c.pending && (
                  <>
                    <span
                      className="rounded-full bg-warning/15 px-1.5 text-[10px] text-warning"
                      title="In your pending review: only you see it until you submit the review"
                      data-testid="pr-comment-pending"
                    >
                      Pending
                    </span>
                    <span className="ml-auto">
                      <ThreadButton
                        icon={<Trash2 />}
                        label="Delete"
                        onClick={() => void removeDraft(c.id)}
                        disabled={busy}
                      />
                    </span>
                  </>
                )}
              </div>
              <div className="mt-0.5 text-[13px]">
                <PrMarkdown>{c.body}</PrMarkdown>
              </div>
            </div>
          </div>
        ))}
      </div>
      {replying && (
        <div className="border-t border-border p-3">
          <Textarea
            autoFocus
            value={reply}
            onChange={(e) => setReply(e.target.value)}
            placeholder="Reply…"
            className="min-h-16 text-[13px]"
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                e.stopPropagation()
                setReplying(false)
              } else if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault()
                void send()
              }
            }}
          />
          <div className="mt-1.5 flex items-center justify-between">
            <span className="text-[10px] text-muted-foreground">
              Enter to send · Shift+Enter new line · Esc to cancel
            </span>
            <div className="flex gap-1.5">
              <Button
                variant="outline"
                size="sm"
                className="h-6 px-2 text-[11px]"
                onClick={() => setReplying(false)}
              >
                Cancel
              </Button>
              <Button
                size="sm"
                className="h-6 px-2 text-[11px]"
                disabled={busy || !reply.trim()}
                onClick={() => void send()}
              >
                Reply
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

/** Chevron that folds an activity card to its header (right = folded). */
export function FoldToggle({ folded, onToggle }: { folded: boolean; onToggle: () => void }) {
  return (
    <button
      type="button"
      onClick={onToggle}
      title={folded ? 'Expand' : 'Collapse'}
      aria-label={folded ? 'Expand' : 'Collapse'}
      aria-expanded={!folded}
      className="grid h-6 w-6 shrink-0 place-items-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground"
    >
      <ChevronRight className={cn('h-4 w-4 transition-transform', !folded && 'rotate-90')} />
    </button>
  )
}

/** A thread header action; its label hides (kept for screen readers) when the card is narrow. */
export function ThreadButton({
  icon,
  label,
  onClick,
  disabled
}: {
  icon: React.ReactNode
  label: string
  onClick: () => void
  disabled?: boolean
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      title={label}
      className="inline-flex h-7 items-center gap-1.5 rounded-md px-2 text-xs text-muted-foreground hover:bg-accent hover:text-foreground disabled:opacity-50 [&_svg]:h-3.5 [&_svg]:w-3.5"
    >
      {icon}
      <span className="@max-[480px]/thread:sr-only">{label}</span>
    </button>
  )
}

/**
 * The inline composer for a new comment on a diff line. Primary: hold it in the user's
 * pending review ("Start a review", then "Add review comment") — sent together when they
 * submit. Without a pending review it can also go out at once ("Add single comment").
 */
export function LineCommentComposer({
  reviewing,
  onSubmit,
  onCancel
}: {
  /** The user has a pending review: comments join it. */
  reviewing: boolean
  onSubmit: (body: string, mode: 'draft' | 'single') => Promise<boolean>
  onCancel: () => void
}) {
  const [body, setBody] = useState('')
  const [busy, setBusy] = useState<'draft' | 'single' | null>(null)
  const send = async (mode: 'draft' | 'single') => {
    if (!body.trim()) return
    setBusy(mode)
    if (await onSubmit(body.trim(), mode)) onCancel()
    setBusy(null)
  }
  return (
    <div className="rounded-xl border border-border bg-surface-2 p-3">
      <Textarea
        autoFocus
        value={body}
        onChange={(e) => setBody(e.target.value)}
        placeholder="Comment on this line…"
        className="min-h-16 text-[13px]"
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            e.stopPropagation()
            onCancel()
          } else if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
            e.preventDefault()
            void send('draft')
          }
        }}
      />
      <div className="mt-1.5 flex justify-end gap-1.5">
        <Button variant="outline" size="sm" className="h-6 px-2 text-[11px]" onClick={onCancel}>
          Cancel
        </Button>
        {!reviewing && (
          <Button
            variant="outline"
            size="sm"
            className="h-6 px-2 text-[11px]"
            disabled={busy !== null || !body.trim()}
            onClick={() => void send('single')}
            title="Post this comment now, on its own"
            data-testid="pr-line-comment-single"
          >
            {busy === 'single' && <Loader2 className="h-3 w-3 animate-spin" />}
            Add single comment
          </Button>
        )}
        <Button
          size="sm"
          className="h-6 px-2 text-[11px]"
          disabled={busy !== null || !body.trim()}
          onClick={() => void send('draft')}
          title="Held in your review until you submit it (⌘↵)"
          data-testid="pr-line-comment-draft"
        >
          {busy === 'draft' && <Loader2 className="h-3 w-3 animate-spin" />}
          {reviewing ? 'Add review comment' : 'Start a review'}
        </Button>
      </div>
    </div>
  )
}
