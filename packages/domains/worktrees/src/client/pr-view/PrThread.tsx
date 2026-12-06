import { useState } from 'react'
import { Check, ChevronRight, FileCode, Loader2, Reply } from 'lucide-react'
import { Button, Textarea, cn } from '@slayzone/ui'
import { PrMarkdown } from './PrMarkdown'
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
          'flex w-full min-w-0 items-center gap-1.5 rounded-lg border border-border px-3 py-1.5 text-left text-xs text-muted-foreground hover:bg-accent/40',
          inDiff ? 'bg-surface-2' : 'bg-surface-1'
        )}
      >
        <ChevronRight className="h-3 w-3 shrink-0" />
        {thread.isResolved ? (
          <>
            <Check className="h-3 w-3 shrink-0 text-success" />
            <span className="shrink-0">Resolved</span>
          </>
        ) : (
          <FileCode className="h-3 w-3 shrink-0" />
        )}
        {!inDiff && <span className="min-w-0 truncate font-mono">{where}</span>}
        <span className="ml-auto shrink-0">
          {thread.comments.length} comment{thread.comments.length === 1 ? '' : 's'}
        </span>
      </button>
    )
  }

  return (
    <div
      className={cn(
        'overflow-hidden rounded-lg border border-border',
        inDiff ? 'bg-surface-2' : 'bg-surface-1'
      )}
      data-testid="pr-thread"
    >
      <div className="flex min-w-0 items-center gap-1.5 border-b border-border px-3 py-1.5 text-xs">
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
            <span className="min-w-0 truncate font-mono" title={where}>
              {where}
            </span>
            {thread.isOutdated && (
              <span className="shrink-0 rounded-full bg-muted px-1.5 text-[10px] text-muted-foreground">
                Outdated
              </span>
            )}
          </>
        )}
        <span className="ml-auto flex shrink-0 items-center gap-0.5">
          {onViewInDiff && !thread.isOutdated && (
            <ThreadButton onClick={onViewInDiff}>View in diff</ThreadButton>
          )}
          <ThreadButton onClick={() => setReplying(true)} disabled={busy}>
            <Reply className="h-3 w-3" />
            Reply
          </ThreadButton>
          <ThreadButton onClick={() => void resolve()} disabled={busy}>
            {busy ? <Loader2 className="h-3 w-3 animate-spin" /> : <Check className="h-3 w-3" />}
            {thread.isResolved ? 'Unresolve' : 'Resolve'}
          </ThreadButton>
        </span>
      </div>
      <div className="divide-y divide-border">
        {thread.comments.map((c) => (
          <div key={c.id} className="px-3 py-2">
            <div className="flex items-center gap-1.5 text-xs">
              <AuthorAvatar name={c.author} size="sm" />
              <span className="font-medium">{c.author}</span>
              <span className="text-muted-foreground">{formatRelativeTime(c.createdAt)}</span>
            </div>
            <div className="mt-1 text-xs">
              <PrMarkdown>{c.body}</PrMarkdown>
            </div>
          </div>
        ))}
      </div>
      {replying && (
        <div className="border-t border-border p-2">
          <Textarea
            autoFocus
            value={reply}
            onChange={(e) => setReply(e.target.value)}
            placeholder="Reply…"
            className="min-h-14 text-xs"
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
      className="grid h-4 w-4 shrink-0 place-items-center rounded text-muted-foreground hover:text-foreground"
    >
      <ChevronRight className={cn('h-3 w-3 transition-transform', !folded && 'rotate-90')} />
    </button>
  )
}

export function ThreadButton({
  onClick,
  disabled,
  children
}: {
  onClick: () => void
  disabled?: boolean
  children: React.ReactNode
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className="inline-flex h-6 items-center gap-1 rounded px-1.5 text-[11px] text-muted-foreground hover:bg-accent hover:text-foreground disabled:opacity-50"
    >
      {children}
    </button>
  )
}

/** The inline composer for a new comment on a diff line. */
export function LineCommentComposer({
  onSubmit,
  onCancel
}: {
  onSubmit: (body: string) => Promise<boolean>
  onCancel: () => void
}) {
  const [body, setBody] = useState('')
  const [busy, setBusy] = useState(false)
  const send = async () => {
    if (!body.trim()) return
    setBusy(true)
    if (await onSubmit(body.trim())) onCancel()
    setBusy(false)
  }
  return (
    <div className="rounded-lg border border-border bg-surface-2 p-2">
      <Textarea
        autoFocus
        value={body}
        onChange={(e) => setBody(e.target.value)}
        placeholder="Comment on this line…"
        className="min-h-14 text-xs"
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            e.stopPropagation()
            onCancel()
          } else if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
            e.preventDefault()
            void send()
          }
        }}
      />
      <div className="mt-1.5 flex justify-end gap-1.5">
        <Button variant="outline" size="sm" className="h-6 px-2 text-[11px]" onClick={onCancel}>
          Cancel
        </Button>
        <Button
          size="sm"
          className="h-6 px-2 text-[11px]"
          disabled={busy || !body.trim()}
          onClick={() => void send()}
        >
          {busy && <Loader2 className="h-3 w-3 animate-spin" />}
          Comment
        </Button>
      </div>
    </div>
  )
}
