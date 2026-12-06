import { useState } from 'react'
import { useMutation } from '@tanstack/react-query'
import {
  ChevronDown,
  Eye,
  FileDiff,
  GitCommitHorizontal,
  GitMerge,
  Loader2,
  Send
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
import type { PrViewActions } from './usePrView'

export type PrTab = 'overview' | 'diff' | 'commits'

const STRATEGY_LABEL: Record<MergeStrategy, string> = {
  squash: 'Squash and merge',
  merge: 'Create merge commit',
  rebase: 'Rebase and merge'
}

/** `owner/repo` from a PR url; falls back to nothing when it isn't a GitHub PR url. */
function repoName(url: string): string | null {
  const m = url.match(/github\.com\/[^/]+\/([^/]+)\/pull\//)
  return m ? m[1] : null
}

export function PrHeader({
  pr,
  detail,
  tab,
  onTab,
  unresolved,
  actions,
  pending,
  onUnlink,
  onLinkOther
}: {
  pr: GhPullRequest
  detail: GhPrDetail | null
  tab: PrTab
  onTab: (tab: PrTab) => void
  unresolved: number
  actions: PrViewActions
  pending: { merge: boolean; review: boolean; autoMerge: boolean }
  onUnlink?: () => void
  onLinkOther?: () => void
}) {
  const open = pr.state === 'OPEN'
  const repo = repoName(pr.url)
  return (
    <div className="shrink-0 px-4 pt-4">
      <div className="flex items-center gap-2.5 min-w-0">
        <PrPill
          pr={pr}
          repo={repo}
          actions={actions}
          onUnlink={onUnlink}
          onLinkOther={onLinkOther}
        />
        <h2 className="flex-1 min-w-0 truncate text-[15px] font-semibold" title={pr.title}>
          {pr.title}
        </h2>
        {open && detail && (
          <div className="flex shrink-0 items-center gap-1.5">
            <AutoMergeSwitch detail={detail} actions={actions} pending={pending.autoMerge} />
            <MergeMenu detail={detail} actions={actions} pending={pending.merge} />
            <ReviewPopover detail={detail} actions={actions} pending={pending.review} />
          </div>
        )}
      </div>
      <div className="mt-1.5 flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
        <AuthorAvatar name={pr.author} size="sm" />
        <span className="text-foreground">{pr.author}</span>
        <span>·</span>
        <span className="truncate font-mono">{pr.headRefName}</span>
        <span>→</span>
        <span className="font-mono">{pr.baseRefName}</span>
        {detail && (
          <span className="ml-1.5 shrink-0 font-mono">
            <span className="text-diff-added-foreground">+{detail.additions}</span>{' '}
            <span className="text-diff-removed-foreground">−{detail.deletions}</span>
          </span>
        )}
        {onLinkOther && <span className="truncate">· detected from branch</span>}
      </div>
      <div className="mt-4 -mx-1.5 flex items-center gap-0.5 pb-2" role="tablist">
        <TabButton
          active={tab === 'overview'}
          onClick={() => onTab('overview')}
          icon={Eye}
          label="Overview"
          count={unresolved || undefined}
          attention={unresolved > 0}
          title={unresolved ? `${unresolved} unresolved` : undefined}
        />
        <TabButton
          active={tab === 'diff'}
          onClick={() => onTab('diff')}
          icon={FileDiff}
          label="Diff"
          count={detail?.changedFiles}
        />
        <TabButton
          active={tab === 'commits'}
          onClick={() => onTab('commits')}
          icon={GitCommitHorizontal}
          label="Commits"
          count={detail?.commits.length}
        />
      </div>
    </div>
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
        'inline-flex h-7 items-center gap-1.5 rounded-md px-2.5 text-xs transition-colors',
        active
          ? 'bg-accent font-medium text-foreground shadow-[inset_0_0_0_1px_var(--color-border)]'
          : 'text-muted-foreground hover:bg-accent/50 hover:text-foreground'
      )}
    >
      <Icon className="h-3.5 w-3.5" />
      <span className="@max-[420px]/pr:hidden">{label}</span>
      {count !== undefined && (
        <span
          className={cn(
            'inline-grid h-4 min-w-4 place-items-center rounded-full px-1 text-[10px] tabular-nums',
            attention ? 'bg-warning/20 text-warning' : 'bg-muted text-muted-foreground'
          )}
        >
          {count}
        </span>
      )}
    </button>
  )
}

function PrPill({
  pr,
  repo,
  actions,
  onUnlink,
  onLinkOther
}: {
  pr: GhPullRequest
  repo: string | null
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
          <button
            type="button"
            title="PR actions"
            data-testid="pr-pill"
            className="inline-flex h-7 shrink-0 items-center gap-1.5 rounded-full border border-border bg-surface-2 px-2.5 font-mono text-xs hover:bg-accent"
          >
            <PrStateIcon state={pr.state} isDraft={pr.isDraft} />
            <span>
              {repo && <span className="text-muted-foreground @max-[520px]/pr:hidden">{repo}</span>}
              #{pr.number}
            </span>
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" className="w-56">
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

function AutoMergeSwitch({
  detail,
  actions,
  pending
}: {
  detail: GhPrDetail
  actions: PrViewActions
  pending: boolean
}) {
  const on = detail.autoMerge !== null
  return (
    <label
      className="inline-flex h-7 cursor-pointer items-center gap-2 rounded-md border border-input px-2 text-xs dark:bg-input/30"
      title={
        on
          ? `Auto-merge on (${detail.autoMerge?.method}) — merges once checks pass and it's approved`
          : 'Merge automatically once checks pass and the PR is approved'
      }
    >
      <span className="@max-[640px]/pr:hidden">Auto merge</span>
      <Switch
        checked={on}
        disabled={pending}
        aria-label="Auto merge"
        onCheckedChange={(v) => void actions.setAutoMerge(v, detail.autoMerge?.method ?? 'squash')}
      />
    </label>
  )
}

function MergeMenu({
  detail,
  actions,
  pending
}: {
  detail: GhPrDetail
  actions: PrViewActions
  pending: boolean
}) {
  const [deleteBranch, setDeleteBranch] = useState(true)
  const [confirm, setConfirm] = useState<MergeStrategy | null>(null)
  const blocked = detail.mergeable === 'CONFLICTING' || detail.isDraft
  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            variant="outline"
            size="sm"
            className="h-7 gap-1.5 px-2 text-xs"
            disabled={pending}
            title={blocked ? 'Not mergeable' : 'Merge'}
          >
            {pending ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <GitMerge className="h-3.5 w-3.5" />
            )}
            <span className="@max-[640px]/pr:hidden">Merge</span>
            <ChevronDown className="h-3 w-3 opacity-60" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-56">
          {(['squash', 'merge', 'rebase'] as const).map((s) => (
            <DropdownMenuItem key={s} disabled={blocked} onSelect={() => setConfirm(s)}>
              {STRATEGY_LABEL[s]}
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
  actions,
  pending
}: {
  detail: GhPrDetail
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
        <Button size="sm" className="h-7 gap-1.5 px-2.5 text-xs" title="Submit review">
          <Send className="h-3.5 w-3.5" />
          <span className="@max-[640px]/pr:hidden">Submit review</span>
        </Button>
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
