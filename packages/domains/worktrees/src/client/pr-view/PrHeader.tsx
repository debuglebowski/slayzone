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
  ExternalLink,
  FileDiff,
  GitCommitHorizontal,
  GitMerge,
  Loader2,
  MessageSquare,
  MessagesSquare,
  MoreHorizontal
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
  Popover,
  PopoverContent,
  PopoverTrigger,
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
  pending: { merge: boolean; review: boolean; autoMerge: boolean }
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
        <div className="flex shrink-0 flex-wrap items-center gap-1">
          {taskId && <WatchPrToggle taskId={taskId} />}
          <OpenInGitHub url={pr.url} />
          {open && detail && (
            <ReviewPopover
              detail={detail}
              since={since ?? null}
              actions={actions}
              pending={pending.review}
            />
          )}
          <MoreMenu pr={pr} actions={actions} onUnlink={onUnlink} onLinkOther={onLinkOther} />
          {open && detail && <MergeAction detail={detail} actions={actions} pending={pending} />}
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
      title={label}
      aria-label={label}
      className="text-muted-foreground hover:text-foreground"
      {...rest}
    >
      {children}
    </Button>
  )
}

function OpenInGitHub({ url }: { url: string }) {
  const trpc = useTRPC()
  const openExternal = useMutation(trpc.app.shell.openExternal.mutationOptions())
  return (
    <HeaderIconButton label="Open in GitHub" onClick={() => openExternal.mutate({ url })}>
      <ExternalLink className="h-4 w-4" />
    </HeaderIconButton>
  )
}

function MoreMenu({
  pr,
  actions,
  onUnlink,
  onLinkOther
}: {
  pr: GhPullRequest
  actions: PrViewActions
  onUnlink?: () => void
  onLinkOther?: () => void
}) {
  const trpc = useTRPC()
  const openExternal = useMutation(trpc.app.shell.openExternal.mutationOptions())
  const [unlinkOpen, setUnlinkOpen] = useState(false)
  const copy = (text: string, what: string) => {
    void safeClipboardWriteText(text).then(() => toast.success(`Copied ${what}`))
  }
  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <HeaderIconButton label="PR actions" data-testid="pr-more">
            <MoreHorizontal className="h-4 w-4" />
          </HeaderIconButton>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-56">
          <DropdownMenuItem onSelect={() => openExternal.mutate({ url: pr.url })}>
            Open in GitHub
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={() => copy(pr.url, 'GitHub URL')}>
            Copy GitHub URL
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem onSelect={() => copy(pr.headRefName, 'branch name')}>
            Copy branch name
          </DropdownMenuItem>
          <DropdownMenuItem
            onSelect={() => copy(`gh pr checkout ${pr.number}`, 'checkout command')}
          >
            Copy checkout command
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={() => copy(String(pr.number), 'PR number')}>
            Copy PR number
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem onSelect={() => void actions.refresh({ pr: true })}>
            Refresh
          </DropdownMenuItem>
          {onLinkOther && (
            <DropdownMenuItem onSelect={onLinkOther}>Link a different PR</DropdownMenuItem>
          )}
          {onUnlink && (
            <DropdownMenuItem onSelect={() => setUnlinkOpen(true)}>Unlink PR</DropdownMenuItem>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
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

/**
 * The header's primary action. Ready → a split "Squash and merge" (the chosen
 * strategy, confirmed). Otherwise "Merge when ready" (auto-merge), or its
 * "Auto-merge on" state, which cancels it. The chevron always offers merging
 * now with any strategy (GitHub may still allow it, e.g. for admins), deleting
 * the branch after, and auto-merge.
 */
function MergeAction({
  detail,
  actions,
  pending
}: {
  detail: GhPrDetail
  actions: PrViewActions
  pending: { merge: boolean; autoMerge: boolean }
}) {
  const [strategy, setStrategy] = useState<MergeStrategy>(detail.autoMerge?.method ?? 'squash')
  const [deleteBranch, setDeleteBranch] = useState(true)
  const [confirm, setConfirm] = useState<MergeStrategy | null>(null)
  const blocked = detail.mergeable === 'CONFLICTING' || detail.isDraft
  const ready = readyToMerge(detail)
  const autoOn = detail.autoMerge !== null
  const toggleAuto = () => void actions.setAutoMerge(!autoOn, detail.autoMerge?.method ?? strategy)
  const tone = ready
    ? 'bg-success-emphasis text-success-contrast hover:bg-success-emphasis/90'
    : autoOn
      ? 'border border-input bg-transparent text-foreground hover:bg-accent dark:bg-input/30'
      : undefined
  return (
    <>
      <div className="inline-flex shrink-0">
        {ready ? (
          <Button
            size="sm"
            className={cn('rounded-r-none', tone)}
            disabled={pending.merge}
            onClick={() => setConfirm(strategy)}
          >
            {pending.merge ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <GitMerge className="h-4 w-4" />
            )}
            <span className="@max-[520px]/pr:hidden">{STRATEGY_LABEL[strategy]}</span>
          </Button>
        ) : (
          <Button
            size="sm"
            className={cn('rounded-r-none', tone)}
            disabled={pending.autoMerge}
            onClick={toggleAuto}
            title={
              autoOn
                ? `Auto-merge on (${detail.autoMerge?.method}) — click to cancel`
                : 'Merge automatically once checks pass and the PR is approved'
            }
          >
            {pending.autoMerge ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <Clock className={cn('h-4 w-4', autoOn && 'text-success')} />
            )}
            <span className="@max-[520px]/pr:hidden">
              {autoOn ? 'Auto-merge on' : 'Merge when ready'}
            </span>
          </Button>
        )}
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              size="sm"
              aria-label="Merge options"
              title="Merge options"
              disabled={pending.merge}
              className={cn('rounded-l-none border-l border-l-background/25 px-2', tone)}
            >
              <ChevronDown className="h-4 w-4" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-60">
            {(['squash', 'merge', 'rebase'] as const).map((s) => (
              <DropdownMenuItem
                key={s}
                disabled={blocked}
                onSelect={() => {
                  setStrategy(s)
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
            <DropdownMenuCheckboxItem
              checked={autoOn}
              disabled={pending.autoMerge}
              onCheckedChange={toggleAuto}
            >
              Auto-merge when ready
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

function ReviewPopover({
  detail,
  since,
  actions,
  pending
}: {
  detail: GhPrDetail
  since: SinceReviewRange | null
  actions: PrViewActions
  pending: boolean
}) {
  const [open, setOpen] = useState(false)
  const [event, setEvent] = useState<GhPrReviewEvent>('COMMENT')
  const [body, setBody] = useState('')
  const own = detail.viewerLogin === detail.author
  const needsBody = event !== 'APPROVE'
  const submit = async () => {
    if (await actions.review(event, body.trim())) {
      setBody('')
      setOpen(false)
    }
  }
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <HeaderIconButton label="Submit review">
          <MessageSquare className="h-4 w-4" />
        </HeaderIconButton>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-80 space-y-2 p-3">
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
                  {o.event === 'APPROVE' && (
                    <NewSinceReviewBadge since={since} className="ml-1.5" />
                  )}
                  <span className="block text-[11px] text-muted-foreground">{o.hint}</span>
                </span>
              </button>
            )
          })}
        </div>
        <div className="flex justify-end gap-1.5">
          <Button
            variant="outline"
            size="sm"
            className="h-7 text-xs"
            onClick={() => setOpen(false)}
          >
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
      </PopoverContent>
    </Popover>
  )
}
