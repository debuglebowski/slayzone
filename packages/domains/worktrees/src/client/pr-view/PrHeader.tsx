import { useState } from 'react'
import { useMutation } from '@tanstack/react-query'
import {
  AlertTriangle,
  Check,
  ChevronDown,
  ChevronRight,
  ChevronsDownUp,
  ChevronsUpDown,
  CircleCheck,
  Clock,
  Copy,
  ExternalLink,
  FileDiff,
  GitBranch,
  GitCommitHorizontal,
  GitMerge,
  GitPullRequest,
  Hash,
  Link2,
  Loader2,
  MessageSquare,
  MessagesSquare,
  MoreHorizontal,
  RefreshCw,
  Send,
  SquareTerminal,
  Unlink
} from 'lucide-react'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  Button,
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  IconTip,
  Popover,
  PopoverAnchor,
  PopoverContent,
  Switch,
  Textarea,
  cn,
  safeClipboardWriteText,
  toast
} from '@slayzone/ui'
import { useTRPC } from '../trpc'
import type { GhPrDetail, GhPrReviewEvent, GhPullRequest, MergeStrategy } from '../../shared/types'
import { AuthorAvatar } from '../pr-avatars'
import { PrStateIcon } from '../pr-state-icon'
import { formatRelativeTime } from '../pr-utils'
import { diffBars, prStatus, readyToMerge, type Tone } from './pr-view-model'
import type { PrViewActions } from './usePrView'
import { WatchPrToggle } from './WatchPrToggle'
import type { SinceReviewRange } from './pr-view-model'
import { NewSinceReviewBadge } from './SinceReview'

export type PrTab = 'overview' | 'diff' | 'commits'

const STRATEGY_LABEL: Record<MergeStrategy, string> = {
  squash: 'Squash and merge',
  merge: 'Create merge commit',
  rebase: 'Rebase and merge'
}

const STATE_PILL: Record<'open' | 'draft' | 'merged' | 'closed', { label: string; cls: string }> = {
  open: { label: 'Open', cls: 'bg-success/15 text-success' },
  draft: { label: 'Draft', cls: 'bg-muted text-muted-foreground' },
  merged: { label: 'Merged', cls: 'bg-primary/15 text-primary' },
  closed: { label: 'Closed', cls: 'bg-destructive/15 text-destructive' }
}

const TONE_TEXT: Record<Tone, string> = {
  ok: 'text-success',
  warn: 'text-warning',
  bad: 'text-destructive',
  muted: 'text-muted-foreground',
  merged: 'text-primary'
}

/** Collapse all / Expand all for the Conversation cards, shown beside the tabs. */
export interface FoldControl {
  anyOpen: boolean
  onToggle: () => void
}

/**
 * Title, state and refs; actions (GitHub, review, more, the merge action);
 * tabs with the cards' fold control and the PR's status beside them.
 */
export function PrHeader({
  pr,
  detail,
  tab,
  onTab,
  unresolved,
  since,
  foldControl,
  partial = null,
  actions,
  pending,
  onUnlink,
  onLinkOther,
  taskId
}: {
  pr: GhPullRequest
  detail: GhPrDetail | null
  tab: PrTab
  onTab: (tab: PrTab) => void
  unresolved: number
  /** What changed since the viewer's last review (badge on the review's Approve). */
  since?: SinceReviewRange | null
  foldControl: FoldControl | null
  /** A big PR's first read is showing: its long lists fill in when the full read lands. */
  partial?: { error: { message: string } | null } | null
  actions: PrViewActions
  pending: { merge: boolean; review: boolean; autoMerge: boolean; markReady: boolean }
  onUnlink?: () => void
  onLinkOther?: () => void
  /** The task the PR is its: offers Watch PR (wake its agent on changes). */
  taskId?: string
}) {
  const open = pr.state === 'OPEN'
  const status = detail && open ? prStatus(detail) : null
  return (
    <div className="shrink-0 px-6 pt-5 @max-[640px]/pr:px-4 @max-[640px]/pr:pt-4">
      <div className="flex min-w-0 items-start gap-4 @max-[640px]/pr:flex-col @max-[640px]/pr:items-stretch @max-[640px]/pr:gap-3">
        <PrTitleBlock
          pr={pr}
          diff={detail}
          meta={
            <>
              <span>· opened {formatRelativeTime(pr.createdAt)}</span>
              {onLinkOther && <span>· detected from branch</span>}
            </>
          }
        />
        <div className="flex shrink-0 flex-wrap items-center gap-1.5">
          {taskId && <WatchPrToggle taskId={taskId} />}
          {open &&
            detail &&
            (detail.isDraft ? (
              <ReadyForReview actions={actions} pending={pending.markReady} />
            ) : (
              <MergeControls detail={detail} actions={actions} pending={pending} />
            ))}
          <MoreMenu
            pr={pr}
            review={open && detail ? { detail, since: since ?? null } : null}
            actions={actions}
            reviewPending={pending.review}
            onUnlink={onUnlink}
            onLinkOther={onLinkOther}
          />
        </div>
      </div>
      <div
        className="mt-4 flex items-end gap-5 border-b border-border @max-[640px]/pr:mt-3"
        role="tablist"
      >
        <TabButton
          active={tab === 'overview'}
          onClick={() => onTab('overview')}
          icon={MessagesSquare}
          label="Conversation"
          count={unresolved || undefined}
          attention={unresolved > 0}
          title={unresolved ? `${unresolved} unresolved` : undefined}
        />
        <TabButton
          active={tab === 'commits'}
          onClick={() => onTab('commits')}
          icon={GitCommitHorizontal}
          label="Commits"
          count={detail?.commits.length}
        />
        <TabButton
          active={tab === 'diff'}
          onClick={() => onTab('diff')}
          icon={FileDiff}
          label="Files"
          count={detail?.changedFiles}
        />
        <div className="ml-auto flex min-w-0 items-center gap-3 self-center">
          {partial && (
            <span
              data-testid="pr-view-partial"
              className="inline-flex items-center gap-1.5 text-xs text-muted-foreground"
              title={
                partial.error
                  ? `Couldn't load the rest of this pull request: ${partial.error.message}`
                  : 'Loading the rest of this pull request'
              }
            >
              {partial.error ? (
                <AlertTriangle className="h-3.5 w-3.5 text-warning" />
              ) : (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              )}
              <span className="@max-[520px]/pr:hidden">
                {partial.error ? 'Partly loaded' : 'Loading more…'}
              </span>
            </span>
          )}
          {foldControl && (
            <Button
              variant="ghost"
              size="sm"
              className="h-7 gap-1.5 px-2 text-xs text-muted-foreground"
              onClick={foldControl.onToggle}
            >
              {foldControl.anyOpen ? (
                <ChevronsDownUp className="h-3.5 w-3.5" />
              ) : (
                <ChevronsUpDown className="h-3.5 w-3.5" />
              )}
              <span className="@max-[520px]/pr:hidden">
                {foldControl.anyOpen ? 'Collapse all' : 'Expand all'}
              </span>
            </Button>
          )}
          {status && (
            <span
              className={cn(
                'inline-flex min-w-0 items-center gap-1.5 text-[13px] @max-[520px]/pr:hidden',
                TONE_TEXT[status.tone]
              )}
            >
              <StatusIcon tone={status.tone} running={status.detail === 'Checks running'} />
              <span className="truncate">{status.detail}</span>
            </span>
          )}
        </div>
      </div>
    </div>
  )
}

/**
 * The PR's title and number, then its state pill, author, head › base and diff
 * stat; `meta` follows (when it was opened, how it was found).
 */
export function PrTitleBlock({
  pr,
  diff,
  meta
}: {
  pr: Pick<
    GhPullRequest,
    'title' | 'number' | 'state' | 'isDraft' | 'author' | 'headRefName' | 'baseRefName'
  >
  diff: { additions: number; deletions: number } | null
  meta?: React.ReactNode
}) {
  const pill =
    STATE_PILL[
      pr.state === 'MERGED'
        ? 'merged'
        : pr.state === 'CLOSED'
          ? 'closed'
          : pr.isDraft
            ? 'draft'
            : 'open'
    ]
  return (
    <div className="min-w-0 flex-1">
      <h2 className="text-lg font-semibold leading-snug [overflow-wrap:anywhere]" title={pr.title}>
        {pr.title}
        <span data-testid="pr-number" className="ml-1.5 font-medium text-muted-foreground">
          #{pr.number}
        </span>
      </h2>
      <div className="mt-2 flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1.5 text-[13px] text-muted-foreground">
        <span
          className={cn(
            'inline-flex h-6 shrink-0 items-center gap-1.5 rounded-full px-2.5 text-xs font-semibold',
            pill.cls
          )}
        >
          <PrStateIcon state={pr.state} isDraft={pr.isDraft} className="text-current" />
          {pill.label}
        </span>
        <AuthorAvatar name={pr.author} size="sm" />
        <span className="text-foreground">{pr.author}</span>
        <span>wants to merge</span>
        <Ref>{pr.headRefName}</Ref>
        <ChevronRight className="h-3.5 w-3.5 shrink-0" />
        <Ref>{pr.baseRefName}</Ref>
        {diff && <DiffStat additions={diff.additions} deletions={diff.deletions} />}
        {meta}
      </div>
    </div>
  )
}

function StatusIcon({ tone, running }: { tone: Tone; running: boolean }) {
  const cls = 'h-3.5 w-3.5 shrink-0'
  if (running) return <Loader2 className={cn(cls, 'animate-spin')} />
  if (tone === 'ok') return <CircleCheck className={cls} />
  if (tone === 'warn' || tone === 'muted') return <Clock className={cls} />
  return <AlertTriangle className={cls} />
}

function Ref({ children }: { children: string }) {
  return (
    <span
      className="min-w-0 max-w-[24ch] truncate rounded-md bg-surface-3 px-1.5 py-px font-mono text-xs text-foreground"
      title={children}
    >
      {children}
    </span>
  )
}

function DiffStat({ additions, deletions }: { additions: number; deletions: number }) {
  return (
    <span
      className="inline-flex shrink-0 items-center gap-1.5 font-mono text-xs"
      title={`${additions} additions, ${deletions} deletions`}
    >
      <span className="text-diff-added-foreground">+{additions}</span>
      <span className="text-diff-removed-foreground">−{deletions}</span>
      <span className="inline-flex gap-0.5">
        {diffBars(additions, deletions).map((b, i) => (
          <i
            key={i}
            className={cn(
              'h-2 w-2 rounded-[2px]',
              b === 'add'
                ? 'bg-diff-added-foreground'
                : b === 'del'
                  ? 'bg-diff-removed-foreground'
                  : 'bg-surface-3'
            )}
          />
        ))}
      </span>
    </span>
  )
}

function TabButton({
  active,
  onClick,
  icon: Icon,
  label,
  count,
  attention,
  title
}: {
  active: boolean
  onClick: () => void
  icon: React.ComponentType<{ className?: string }>
  label: string
  count?: number
  attention?: boolean
  title?: string
}) {
  return (
    <button
      type="button"
      role="tab"
      aria-selected={active}
      onClick={onClick}
      title={title ?? label}
      className={cn(
        '-mb-px inline-flex h-10 items-center gap-1.5 border-b-2 text-[13px] transition-colors',
        active
          ? 'border-foreground font-semibold text-foreground'
          : 'border-transparent text-muted-foreground hover:text-foreground'
      )}
    >
      <Icon className="h-4 w-4" />
      <span className="@max-[420px]/pr:hidden">{label}</span>
      {count !== undefined && (
        <span
          className={cn(
            'inline-grid h-[18px] min-w-[18px] place-items-center rounded-full px-1.5 text-[11px] font-normal tabular-nums',
            attention ? 'bg-warning/20 text-warning' : 'bg-surface-3 text-muted-foreground'
          )}
        >
          {count}
        </span>
      )}
    </button>
  )
}

function HeaderIconButton({
  label,
  children,
  ...rest
}: { label: string } & React.ComponentProps<'button'>) {
  return (
    <Button
      variant="ghost"
      size="icon-sm"
      aria-label={label}
      className="text-muted-foreground hover:text-foreground"
      {...rest}
    >
      {children}
    </Button>
  )
}

/**
 * ⋯: GitHub, review (a popover anchored here), copy helpers, refresh, link / unlink.
 * `review` is null when the PR can't take one (not open, or its detail not loaded).
 */
function MoreMenu({
  pr,
  review,
  actions,
  reviewPending,
  onUnlink,
  onLinkOther
}: {
  pr: GhPullRequest
  review: { detail: GhPrDetail; since: SinceReviewRange | null } | null
  actions: PrViewActions
  reviewPending: boolean
  onUnlink?: () => void
  onLinkOther?: () => void
}) {
  const trpc = useTRPC()
  const openExternal = useMutation(trpc.app.shell.openExternal.mutationOptions())
  const [unlinkOpen, setUnlinkOpen] = useState(false)
  const [reviewOpen, setReviewOpen] = useState(false)
  const copy = (text: string, what: string) => {
    void safeClipboardWriteText(text).then(() => toast.success(`Copied ${what}`))
  }
  // Draft line comments wait in the viewer's pending review: finishing it is the next step.
  const drafts = review?.detail.pendingReview?.comments ?? 0
  return (
    <>
      {review && drafts > 0 && (
        <Button
          size="sm"
          className="h-7 gap-1.5 px-2.5 text-xs"
          onClick={() => setReviewOpen(true)}
          title={`Submit your review with its ${drafts} pending comment${drafts === 1 ? '' : 's'}`}
          data-testid="pr-review-finish"
        >
          <Send className="h-3.5 w-3.5" />
          <span className="@max-[640px]/pr:hidden">Finish review</span>
          <span
            className="inline-grid h-4 min-w-4 place-items-center rounded-full bg-primary-foreground/20 px-1 text-[10px] tabular-nums"
            data-testid="pr-review-pending-count"
          >
            {drafts}
          </span>
        </Button>
      )}
      <Popover open={reviewOpen && review !== null} onOpenChange={setReviewOpen}>
        <DropdownMenu>
          <PopoverAnchor asChild>
            <span className="inline-flex">
              <IconTip label="PR actions">
                <DropdownMenuTrigger asChild>
                  <HeaderIconButton label="PR actions" data-testid="pr-more">
                    <MoreHorizontal className="h-4 w-4" />
                  </HeaderIconButton>
                </DropdownMenuTrigger>
              </IconTip>
            </span>
          </PopoverAnchor>
          <DropdownMenuContent
            align="end"
            className="w-64"
            // The review popover takes focus; handing it back to ⋯ would close it.
            onCloseAutoFocus={(e) => {
              if (reviewOpen) e.preventDefault()
            }}
          >
            <DropdownMenuItem onSelect={() => openExternal.mutate({ url: pr.url })}>
              <ExternalLink className="h-4 w-4" />
              Open in GitHub
            </DropdownMenuItem>
            {review && (
              <DropdownMenuItem onSelect={() => setReviewOpen(true)}>
                <MessageSquare className="h-4 w-4" />
                {drafts > 0 ? `Submit review (${drafts} pending)…` : 'Submit review…'}
              </DropdownMenuItem>
            )}
            <DropdownMenuSeparator />
            <DropdownMenuItem onSelect={() => copy(pr.url, 'GitHub URL')}>
              <Copy className="h-4 w-4" />
              Copy GitHub URL
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => copy(pr.headRefName, 'branch name')}>
              <GitBranch className="h-4 w-4" />
              Copy branch name
            </DropdownMenuItem>
            <DropdownMenuItem
              onSelect={() => copy(`gh pr checkout ${pr.number}`, 'checkout command')}
            >
              <SquareTerminal className="h-4 w-4" />
              Copy checkout command
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => copy(String(pr.number), 'PR number')}>
              <Hash className="h-4 w-4" />
              Copy PR number
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem onSelect={() => void actions.refresh({ pr: true })}>
              <RefreshCw className="h-4 w-4" />
              Refresh
            </DropdownMenuItem>
            {onLinkOther && (
              <DropdownMenuItem onSelect={onLinkOther}>
                <Link2 className="h-4 w-4" />
                Link a different PR
              </DropdownMenuItem>
            )}
            {onUnlink && (
              <DropdownMenuItem onSelect={() => setUnlinkOpen(true)}>
                <Unlink className="h-4 w-4" />
                Unlink PR
              </DropdownMenuItem>
            )}
          </DropdownMenuContent>
        </DropdownMenu>
        {review && (
          <PopoverContent align="end" className="w-80 space-y-2 p-3">
            <ReviewForm
              detail={review.detail}
              since={review.since}
              actions={actions}
              pending={reviewPending}
              onDone={() => setReviewOpen(false)}
            />
          </PopoverContent>
        )}
      </Popover>
      <AlertDialog open={unlinkOpen} onOpenChange={setUnlinkOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Unlink Pull Request</AlertDialogTitle>
            <AlertDialogDescription>
              Remove the link between this task and PR #{pr.number}? The pull request itself won't
              be affected.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={() => onUnlink?.()}>Unlink</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  )
}

/** A draft's action: take it out of draft. Merging and auto-merge wait until then. */
function ReadyForReview({ actions, pending }: { actions: PrViewActions; pending: boolean }) {
  return (
    <IconTip label="Take it out of draft so it can be reviewed and merged">
      <Button
        variant="outline"
        size="sm"
        disabled={pending}
        onClick={() => void actions.markReady()}
      >
        {pending ? (
          <Loader2 className="h-4 w-4 animate-spin" />
        ) : (
          <GitPullRequest className="h-4 w-4" />
        )}
        Ready for review
      </Button>
    </IconTip>
  )
}

/**
 * An open, non-draft PR's merge controls: the Auto merge switch and the split merge
 * button, sharing the chosen strategy (auto-merge uses it when turned on).
 */
function MergeControls({
  detail,
  actions,
  pending
}: {
  detail: GhPrDetail
  actions: PrViewActions
  pending: { merge: boolean; autoMerge: boolean }
}) {
  const [strategy, setStrategy] = useState<MergeStrategy>(detail.autoMerge?.method ?? 'squash')
  return (
    <>
      <AutoMergeSwitch
        detail={detail}
        strategy={strategy}
        actions={actions}
        pending={pending.autoMerge}
      />
      <MergeAction
        detail={detail}
        strategy={strategy}
        onStrategy={setStrategy}
        actions={actions}
        pending={pending.merge}
      />
    </>
  )
}

function AutoMergeSwitch({
  detail,
  strategy,
  actions,
  pending
}: {
  detail: GhPrDetail
  strategy: MergeStrategy
  actions: PrViewActions
  pending: boolean
}) {
  const on = detail.autoMerge !== null
  return (
    <IconTip
      label={
        on
          ? `Auto-merge on (${STRATEGY_LABEL[detail.autoMerge?.method ?? strategy].toLowerCase()}): merges once checks pass and it's approved`
          : `Merge automatically (${STRATEGY_LABEL[strategy].toLowerCase()}) once checks pass and it's approved`
      }
    >
      <label className="inline-flex h-8 cursor-pointer items-center gap-2 rounded-md border border-input px-2.5 text-xs dark:bg-input/30">
        <span className="@max-[640px]/pr:hidden">Auto merge</span>
        <Switch
          checked={on}
          disabled={pending}
          aria-label="Auto merge"
          onCheckedChange={(v) =>
            void actions.setAutoMerge(v, detail.autoMerge?.method ?? strategy)
          }
        />
      </label>
    </IconTip>
  )
}

/**
 * The split merge button: the chosen strategy, confirmed. Green when nothing is in the
 * way; otherwise outlined, still offered (GitHub may allow it, e.g. for admins), and
 * off for a conflicting PR. The chevron picks the strategy and whether the branch is
 * deleted after.
 */
function MergeAction({
  detail,
  strategy,
  onStrategy,
  actions,
  pending
}: {
  detail: GhPrDetail
  strategy: MergeStrategy
  onStrategy: (s: MergeStrategy) => void
  actions: PrViewActions
  pending: boolean
}) {
  const [deleteBranch, setDeleteBranch] = useState(true)
  const [confirm, setConfirm] = useState<MergeStrategy | null>(null)
  const blocked = detail.mergeable === 'CONFLICTING'
  const ready = readyToMerge(detail)
  const tone = ready
    ? 'bg-success-emphasis text-success-contrast hover:bg-success-emphasis/90'
    : 'border border-input bg-transparent text-foreground hover:bg-accent dark:bg-input/30'
  const status = prStatus(detail)
  return (
    <>
      <div className="inline-flex shrink-0">
        <IconTip
          label={
            blocked
              ? 'Resolve the merge conflicts first'
              : ready
                ? `${STRATEGY_LABEL[strategy]} into ${detail.baseRefName}`
                : `${status.detail}: GitHub may refuse the merge`
          }
        >
          <Button
            size="sm"
            className={cn('rounded-r-none', tone)}
            disabled={pending || blocked}
            onClick={() => setConfirm(strategy)}
          >
            {pending ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <GitMerge className="h-4 w-4" />
            )}
            <span className="@max-[520px]/pr:hidden">{STRATEGY_LABEL[strategy]}</span>
          </Button>
        </IconTip>
        <DropdownMenu>
          <IconTip label="Merge options">
            <DropdownMenuTrigger asChild>
              <Button
                size="sm"
                aria-label="Merge options"
                disabled={pending}
                className={cn(
                  'rounded-l-none border-l px-2',
                  ready ? 'border-l-background/25' : 'border-l-0',
                  tone
                )}
              >
                <ChevronDown className="h-4 w-4" />
              </Button>
            </DropdownMenuTrigger>
          </IconTip>
          <DropdownMenuContent align="end" className="w-60">
            {(['squash', 'merge', 'rebase'] as const).map((s) => (
              <DropdownMenuItem
                key={s}
                disabled={blocked}
                onSelect={() => {
                  onStrategy(s)
                  setConfirm(s)
                }}
              >
                {STRATEGY_LABEL[s]}
                {strategy === s && <Check className="ml-auto h-4 w-4" />}
              </DropdownMenuItem>
            ))}
            <DropdownMenuSeparator />
            <DropdownMenuCheckboxItem
              checked={deleteBranch}
              onCheckedChange={(v) => setDeleteBranch(!!v)}
              onSelect={(e) => e.preventDefault()}
            >
              Delete branch after merge
            </DropdownMenuCheckboxItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
      <AlertDialog open={confirm !== null} onOpenChange={(o) => !o && setConfirm(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {confirm ? STRATEGY_LABEL[confirm] : ''} #{detail.number}?
            </AlertDialogTitle>
            <AlertDialogDescription>
              Into <span className="font-mono">{detail.baseRefName}</span>
              {deleteBranch ? ', then delete ' : ''}
              {deleteBranch && <span className="font-mono">{detail.headRefName}</span>}.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                if (confirm) void actions.merge(confirm, deleteBranch)
              }}
            >
              Merge
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  )
}

const REVIEW_OPTIONS: Array<{ event: GhPrReviewEvent; label: string; hint: string }> = [
  { event: 'COMMENT', label: 'Comment', hint: 'General feedback, no approval' },
  { event: 'APPROVE', label: 'Approve', hint: 'Ready to merge' },
  { event: 'REQUEST_CHANGES', label: 'Request changes', hint: 'Must be addressed before merge' }
]

function ReviewForm({
  detail,
  since,
  actions,
  pending,
  onDone
}: {
  detail: GhPrDetail
  since: SinceReviewRange | null
  actions: PrViewActions
  pending: boolean
  onDone: () => void
}) {
  const [event, setEvent] = useState<GhPrReviewEvent>('COMMENT')
  const [body, setBody] = useState('')
  const [discarding, setDiscarding] = useState(false)
  const own = detail.viewerLogin === detail.author
  const drafts = detail.pendingReview?.comments ?? 0
  // The drafts are the review's content: no summary needed then.
  const needsBody = event !== 'APPROVE' && drafts === 0
  const submit = async () => {
    // Recorded on the head shown here: commits pushed meanwhile stay "new since my review".
    if (await actions.review(event, body.trim(), detail.headRefOid)) {
      setBody('')
      onDone()
    }
  }
  const discard = async () => {
    setDiscarding(true)
    await actions.discardReview()
    setDiscarding(false)
  }
  return (
    <>
      {detail.pendingReview && (
        <div
          className="flex items-center gap-2 rounded-md bg-surface-2 px-2 py-1.5 text-[11px] text-muted-foreground"
          data-testid="pr-review-pending"
        >
          <span className="flex-1">
            {drafts} pending comment{drafts === 1 ? '' : 's'} will be submitted with this review
          </span>
          <Button
            variant="link"
            size="sm"
            className="h-auto p-0 text-[11px] text-muted-foreground"
            disabled={discarding || pending}
            onClick={() => void discard()}
            title="Delete your pending review and every comment in it"
            data-testid="pr-review-discard"
          >
            {discarding && <Loader2 className="h-3 w-3 animate-spin" />}
            Discard
          </Button>
        </div>
      )}
      <Textarea
        value={body}
        onChange={(e) => setBody(e.target.value)}
        placeholder={needsBody ? 'Leave a comment' : 'Leave a comment (optional)'}
        className="min-h-20 text-xs"
        onKeyDown={(e) => {
          if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) void submit()
        }}
      />
      <div className="space-y-0.5" role="radiogroup">
        {REVIEW_OPTIONS.map((o) => {
          const disabled = own && o.event !== 'COMMENT'
          return (
            <button
              key={o.event}
              type="button"
              role="radio"
              aria-checked={event === o.event}
              disabled={disabled}
              onClick={() => setEvent(o.event)}
              title={disabled ? "You can't approve or request changes on your own PR" : undefined}
              className="flex w-full items-start gap-2 rounded-md px-2 py-1.5 text-left hover:bg-accent disabled:opacity-50 disabled:hover:bg-transparent"
            >
              <span
                className={cn(
                  'mt-0.5 grid h-3.5 w-3.5 shrink-0 place-items-center rounded-full border border-input',
                  event === o.event && 'border-primary'
                )}
              >
                {event === o.event && <span className="h-1.5 w-1.5 rounded-full bg-primary" />}
              </span>
              <span className="text-xs">
                {o.label}
                {o.event === 'APPROVE' && <NewSinceReviewBadge since={since} className="ml-1.5" />}
                <span className="block text-[11px] text-muted-foreground">{o.hint}</span>
              </span>
            </button>
          )
        })}
      </div>
      <div className="flex justify-end gap-1.5">
        <Button variant="outline" size="sm" className="h-7 text-xs" onClick={onDone}>
          Cancel
        </Button>
        <Button
          size="sm"
          className="h-7 text-xs"
          disabled={pending || (needsBody && !body.trim())}
          onClick={() => void submit()}
        >
          {pending && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
          Submit
        </Button>
      </div>
    </>
  )
}
