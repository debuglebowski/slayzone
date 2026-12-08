import { useState } from 'react'
import { useMutation } from '@tanstack/react-query'
import {
  Check,
  ChevronRight,
  CircleDashed,
  CircleSlash,
  Loader2,
  MinusCircle,
  Plus,
  RotateCcw,
  X
} from 'lucide-react'
import { Button, Input, Popover, PopoverContent, PopoverTrigger, cn } from '@slayzone/ui'
import { useTRPC } from '../trpc'
import type { GhPrCheck, GhPrDetail, GhPrReviewer } from '../../shared/types'
import { AuthorAvatar } from '../pr-avatars'
import {
  branchSummary,
  canReapprove,
  checkDuration,
  checksSummary,
  orderChecks,
  prStatus,
  type SinceReviewRange,
  type Tone
} from './pr-view-model'
import { NewSinceReviewBadge } from './SinceReview'
import type { PrViewActions } from './usePrView'
import { SectionToggle } from './PrSection'

export const TONE_TEXT: Record<Tone, string> = {
  ok: 'text-success',
  warn: 'text-warning',
  bad: 'text-destructive',
  muted: 'text-muted-foreground',
  merged: 'text-primary'
}
const TONE_TAG: Record<Tone, string> = {
  ok: 'bg-success/15 text-success',
  warn: 'bg-warning/15 text-warning',
  bad: 'bg-destructive/15 text-destructive',
  muted: 'bg-muted text-muted-foreground',
  merged: 'bg-primary/15 text-primary'
}

/**
 * Status, reviewers, checks and branch. Beside the content when the panel is
 * wide; above it, as a collapsible "Details" section, when narrow.
 */
export function PrSidebar({
  detail,
  since,
  actions,
  updatingBranch,
  open,
  onToggle
}: {
  detail: GhPrDetail
  /** What changed since the viewer's last review (re-approve badge). */
  since: SinceReviewRange | null
  actions: PrViewActions
  updatingBranch: boolean
  /** Narrow only: Details expanded. */
  open: boolean
  onToggle: () => void
}) {
  const status = prStatus(detail)
  return (
    <aside
      data-testid="pr-sidebar"
      className={cn(
        'flex flex-col gap-6 border-l border-border px-5 py-6',
        // Narrow: a full-width collapsible block above the content.
        '@max-[640px]/pr:order-first @max-[640px]/pr:border-l-0',
        '@max-[640px]/pr:grid @max-[640px]/pr:grid-cols-[repeat(auto-fill,minmax(200px,1fr))] @max-[640px]/pr:gap-x-6 @max-[640px]/pr:gap-y-5',
        '@max-[640px]/pr:mx-4 @max-[640px]/pr:px-0 @max-[640px]/pr:pt-3 @max-[640px]/pr:pb-4 @max-[640px]/pr:border-b',
        !open && '@max-[640px]/pr:pb-2'
      )}
    >
      <div className="hidden @max-[640px]/pr:block @max-[640px]/pr:col-span-full">
        <SectionToggle label="Details" open={open} onToggle={onToggle} />
      </div>
      <div className={cn('contents', !open && '@max-[640px]/pr:hidden')}>
        <SidebarSection title="Status">
          <div className="flex min-h-6 items-center gap-2 text-[13px]">
            <span>{status.label}</span>
            {status.detail && (
              <span
                className={cn(
                  'rounded-full px-2.5 py-0.5 text-[11.5px] font-semibold',
                  TONE_TAG[status.tone]
                )}
              >
                {status.detail}
              </span>
            )}
          </div>
        </SidebarSection>
        <SidebarSection
          title="Reviewers"
          action={detail.state === 'OPEN' ? <RequestReviewer actions={actions} /> : undefined}
        >
          <Reviewers detail={detail} since={since} actions={actions} />
        </SidebarSection>
        <SidebarSection title="Checks">
          <Checks checks={detail.checks} />
        </SidebarSection>
        <SidebarSection title="Branch">
          <BranchRow detail={detail} actions={actions} updating={updatingBranch} />
        </SidebarSection>
        {detail.labels.length > 0 && (
          <SidebarSection title="Labels">
            <div className="flex flex-wrap gap-1">
              {detail.labels.map((l) => (
                <span
                  key={l}
                  className="rounded-full border border-border px-2 py-0.5 text-xs text-muted-foreground"
                >
                  {l}
                </span>
              ))}
            </div>
          </SidebarSection>
        )}
      </div>
    </aside>
  )
}

/** A sidebar block: a small title (with an optional action) over its content. */
export function SidebarSection({
  title,
  action,
  children
}: {
  title: string
  action?: React.ReactNode
  children: React.ReactNode
}) {
  return (
    <section className="min-w-0">
      <h4 className="mb-2 flex min-h-5 items-center justify-between text-xs font-semibold text-muted-foreground">
        {title}
        {action}
      </h4>
      {children}
    </section>
  )
}

export const REVIEW_STATE_LABEL: Record<GhPrReviewer['state'], string> = {
  REQUESTED: 'requested',
  APPROVED: 'approved',
  CHANGES_REQUESTED: 'changes requested',
  COMMENTED: 'commented',
  DISMISSED: 'dismissed'
}
export const REVIEW_STATE_TONE: Record<GhPrReviewer['state'], Tone> = {
  REQUESTED: 'muted',
  APPROVED: 'ok',
  CHANGES_REQUESTED: 'bad',
  COMMENTED: 'muted',
  DISMISSED: 'muted'
}

function Reviewers({
  detail,
  since,
  actions
}: {
  detail: GhPrDetail
  since: SinceReviewRange | null
  actions: PrViewActions
}) {
  const viewer = detail.viewerLogin
  // Approved before, commits landed since: approve again.
  const reapprove = canReapprove(detail, since)
  const canApprove =
    reapprove ||
    (detail.state === 'OPEN' &&
      viewer !== detail.author &&
      !detail.reviewers.some((r) => r.login === viewer && r.state === 'APPROVED'))
  const rows = [...detail.reviewers]
  if (canApprove && !rows.some((r) => r.login === viewer)) {
    rows.push({ login: viewer, requestAs: viewer, isTeam: false, state: 'REQUESTED' })
  }
  if (rows.length === 0) return <p className="text-[13px] text-muted-foreground">None</p>
  return (
    <div className="space-y-1">
      {rows.map((r) => {
        const isViewer = r.login === viewer
        const unrequested = isViewer && !detail.reviewers.some((x) => x.login === viewer)
        return (
          <div key={r.requestAs} className="flex min-h-7 min-w-0 items-center gap-2 text-[13px]">
            <AuthorAvatar name={r.login} size="sm" />
            <span className="min-w-0 flex-1 truncate">
              {r.login}
              {isViewer && <span className="text-muted-foreground"> (you)</span>}
            </span>
            {isViewer && canApprove ? (
              <>
                {since && <NewSinceReviewBadge since={since} />}
                <Button
                  variant="outline"
                  size="sm"
                  className="h-6 px-2 text-xs"
                  data-testid="pr-approve"
                  onClick={() => void actions.review('APPROVE', '', detail.headRefOid)}
                >
                  {reapprove ? 'Re-approve' : 'Approve'}
                </Button>
              </>
            ) : (
              !unrequested && (
                <span className={cn('text-xs', TONE_TEXT[REVIEW_STATE_TONE[r.state]])}>
                  {REVIEW_STATE_LABEL[r.state]}
                </span>
              )
            )}
            {detail.state === 'OPEN' && !isViewer && r.state !== 'REQUESTED' && (
              <ReRequestReview reviewer={r} actions={actions} />
            )}
          </div>
        )
      })}
    </div>
  )
}

/** Ask a reviewer who already reviewed to review again (GitHub's re-request). */
function ReRequestReview({
  reviewer,
  actions
}: {
  reviewer: GhPrReviewer
  actions: PrViewActions
}) {
  const [pending, setPending] = useState(false)
  const label = `Re-request review from ${reviewer.login}`
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      disabled={pending}
      onClick={() => {
        setPending(true)
        void actions.requestReviewers([reviewer.requestAs]).then(() => setPending(false))
      }}
      className="grid h-6 w-6 shrink-0 place-items-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground disabled:opacity-50"
    >
      {pending ? (
        <Loader2 className="h-3.5 w-3.5 animate-spin" />
      ) : (
        <RotateCcw className="h-3.5 w-3.5" />
      )}
    </button>
  )
}

function RequestReviewer({ actions }: { actions: PrViewActions }) {
  const [open, setOpen] = useState(false)
  const [value, setValue] = useState('')
  const submit = async () => {
    const logins = value
      .split(/[\s,]+/)
      .map((l) => l.replace(/^@/, ''))
      .filter(Boolean)
    if (logins.length === 0) return
    if (await actions.requestReviewers(logins)) {
      setValue('')
      setOpen(false)
    }
  }
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          title="Request review"
          aria-label="Request review"
          className="grid h-6 w-6 place-items-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground"
        >
          <Plus className="h-4 w-4" />
        </button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-64 space-y-2 p-2.5">
        <Input
          autoFocus
          value={value}
          onChange={(e) => setValue(e.target.value)}
          placeholder="Usernames or org/team"
          className="h-7 text-xs"
          onKeyDown={(e) => {
            if (e.key === 'Enter') void submit()
          }}
        />
        <div className="flex justify-end">
          <Button size="sm" className="h-7 text-xs" onClick={() => void submit()}>
            Request
          </Button>
        </div>
      </PopoverContent>
    </Popover>
  )
}

function CheckIcon({ state }: { state: GhPrCheck['state'] }) {
  const cls = 'h-3.5 w-3.5 shrink-0'
  switch (state) {
    case 'SUCCESS':
      return <Check className={cn(cls, 'text-success')} />
    case 'FAILURE':
      return <X className={cn(cls, 'text-destructive')} />
    case 'PENDING':
      return <Loader2 className={cn(cls, 'animate-spin text-warning')} />
    case 'CANCELLED':
      return <CircleSlash className={cn(cls, 'text-muted-foreground')} />
    case 'SKIPPED':
      return <MinusCircle className={cn(cls, 'text-muted-foreground')} />
    default:
      return <CircleDashed className={cn(cls, 'text-muted-foreground')} />
  }
}

function Checks({ checks }: { checks: GhPrCheck[] }) {
  const trpc = useTRPC()
  const openExternal = useMutation(trpc.app.shell.openExternal.mutationOptions())
  const summary = checksSummary(checks)
  const [expanded, setExpanded] = useState<boolean | null>(null)
  // Open by default while something fails; the user's toggle wins after that.
  const open = expanded ?? summary.tone === 'bad'
  if (checks.length === 0) return <p className="text-[13px] text-muted-foreground">No checks</p>
  return (
    <div>
      <button
        type="button"
        onClick={() => setExpanded(!open)}
        className="-mx-1.5 flex min-h-7 w-[calc(100%+0.75rem)] items-center gap-1.5 rounded-md px-1.5 text-left text-[13px] hover:bg-accent/50"
      >
        <ChevronRight
          className={cn(
            'h-3.5 w-3.5 text-muted-foreground transition-transform',
            open && 'rotate-90'
          )}
        />
        <span className={cn('flex-1', TONE_TEXT[summary.tone])}>{summary.label}</span>
        <span className="text-xs tabular-nums text-muted-foreground">
          {summary.passed}/{summary.total}
        </span>
      </button>
      {open && (
        <div className="mt-1 space-y-px">
          {orderChecks(checks).map((c, i) => (
            <button
              key={`${c.name}:${i}`}
              type="button"
              disabled={!c.url}
              onClick={() => c.url && openExternal.mutate({ url: c.url })}
              title={c.workflow ? `${c.workflow} / ${c.name}` : c.name}
              className="-mx-1.5 flex min-h-7 w-[calc(100%+0.75rem)] min-w-0 items-center gap-2 rounded-md px-1.5 text-left text-[13px] hover:bg-accent/50 disabled:hover:bg-transparent"
            >
              <CheckIcon state={c.state} />
              <span className="min-w-0 flex-1 truncate">{c.name}</span>
              <span className="text-xs tabular-nums text-muted-foreground">{checkDuration(c)}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  )
}

function BranchRow({
  detail,
  actions,
  updating
}: {
  detail: GhPrDetail
  actions: PrViewActions
  updating: boolean
}) {
  const b = branchSummary(detail)
  const canUpdate = detail.state === 'OPEN' && b.behind && detail.mergeable !== 'CONFLICTING'
  return (
    <div className="flex min-h-7 min-w-0 items-center gap-2 text-[13px]">
      <span className={cn('min-w-0 flex-1', b.behind && 'text-warning')}>{b.label}</span>
      {canUpdate && (
        <Button
          variant="outline"
          size="sm"
          className="h-7 px-2.5 text-xs"
          disabled={updating}
          title={`Merge ${detail.baseRefName} into ${detail.headRefName} (gh pr update-branch)`}
          onClick={() => void actions.updateBranch()}
        >
          {updating && <Loader2 className="h-3 w-3 animate-spin" />}
          Update
        </Button>
      )}
    </div>
  )
}
