import type { ReactNode } from 'react'
import {
  AlertTriangle,
  Check,
  Circle,
  FolderGit2,
  GitBranch,
  GitPullRequest,
  GitPullRequestDraft,
  Loader2,
  X
} from 'lucide-react'
import type { CompletionLinkedChoice } from '@slayzone/dialogs'
import {
  prCanMerge,
  worktreeBranchNote,
  worktreeLosesWork,
  worktreeLossText,
  type CompletePrDefault,
  type CompleteWorktreeDefault,
  type CompletionLinks,
  type CompletionPrLink,
  type CompletionWorktreeLink,
  type PrChoice,
  type PrMergeStrategy
} from '@slayzone/task-contracts'
import { Checkbox, SegmentedControl, cn } from '@slayzone/ui'

const WORKTREE_CHOICES: ReadonlyArray<readonly ['keep' | 'remove', string]> = [
  ['keep', 'Keep'],
  ['remove', 'Remove']
]

const PR_CHOICES: ReadonlyArray<readonly [PrChoice, string]> = [
  ['keep', 'Keep'],
  ['close', 'Close'],
  ['merge', 'Merge']
]
const STRATEGIES: ReadonlyArray<readonly [PrMergeStrategy, string]> = [
  ['squash', 'Squash'],
  ['merge', 'Merge commit'],
  ['rebase', 'Rebase']
]

/** Each task's choices as the dialog opens, from the user's defaults and the links' state. */
export function initialLinkedChoices(
  links: readonly CompletionLinks[],
  worktree: CompleteWorktreeDefault,
  pr: CompletePrDefault
): CompletionLinkedChoice[] {
  return links.map((l) => {
    const w = l.worktree
    const p = l.pr
    const canMerge = p ? prCanMerge(p) : false
    return {
      taskId: l.taskId,
      // A clean worktree: removed unless the user keeps them; one that loses work: kept.
      removeWorktree: !!w && !w.shared && worktree !== 'keep' && !worktreeLosesWork(w),
      discardChanges: false,
      pr: p?.state === 'OPEN' && (pr === 'close' || (pr === 'merge' && canMerge)) ? pr : 'keep'
    }
  })
}

/**
 * The Complete dialog's "When it's done" box: per task a worktree row (Keep / Remove,
 * with whether removing it loses work) and a PR row (Keep / Close / Merge, with its
 * state and checks). Each row: icon, name, a one-line status, notes, the choice.
 */
export function CompleteLinkedSection({
  links,
  titles,
  choices,
  onChoice,
  strategy,
  onStrategy,
  remember,
  onRemember
}: {
  links: CompletionLinks[] | 'loading'
  /** Task titles by id: shown when several tasks are completed. */
  titles: Map<string, string> | null
  choices: CompletionLinkedChoice[]
  onChoice: (taskId: string, patch: Partial<CompletionLinkedChoice>) => void
  strategy: PrMergeStrategy
  onStrategy: (s: PrMergeStrategy) => void
  remember: boolean
  onRemember: (on: boolean) => void
}) {
  if (links === 'loading')
    return (
      <div
        className="flex items-center gap-2 rounded-lg border border-border px-3 py-2.5 text-sm text-muted-foreground"
        data-testid="complete-linked-loading"
      >
        <Loader2 className="size-4 animate-spin" />
        Checking worktree and pull request…
      </div>
    )
  const shown = links.filter((l) => l.worktree || l.pr || l.prError)
  if (shown.length === 0) return null

  return (
    <div
      className="min-w-0 overflow-hidden rounded-lg border border-border"
      data-testid="complete-linked"
    >
      <div className="flex min-w-0 items-center gap-2 border-b border-border bg-surface-1 py-1.5 pr-3 pl-3 text-sm">
        <span className="min-w-0 flex-1 truncate font-medium">When it's done</span>
        <label className="flex shrink-0 cursor-pointer items-center gap-2 text-xs text-muted-foreground">
          <Checkbox
            checked={remember}
            onCheckedChange={(on) => onRemember(on === true)}
            data-testid="complete-linked-remember"
          />
          Don't ask again
        </label>
      </div>
      <ul className="divide-y divide-border">
        {shown.map((l) => {
          const choice = choices.find((c) => c.taskId === l.taskId)
          if (!choice) return null
          const w = l.worktree
          return (
            <li key={l.taskId} className="divide-y divide-border">
              {titles && (
                <div className="truncate bg-surface-1/50 px-3 py-1 text-xs font-medium text-muted-foreground">
                  {titles.get(l.taskId)}
                </div>
              )}
              {w && (
                <WorktreeRow
                  worktree={w}
                  remove={choice.removeWorktree}
                  onChange={(remove) =>
                    onChoice(l.taskId, {
                      removeWorktree: remove,
                      // Removing one that loses work is the user agreeing to lose it.
                      discardChanges: remove && worktreeLosesWork(w)
                    })
                  }
                  taskId={l.taskId}
                />
              )}
              {l.pr && (
                <PrRow
                  pr={l.pr}
                  value={choice.pr}
                  onChange={(pr) => onChoice(l.taskId, { pr })}
                  strategy={strategy}
                  onStrategy={onStrategy}
                  taskId={l.taskId}
                />
              )}
              {!l.pr && l.prError && (
                <div className="truncate px-3 py-2 text-xs text-muted-foreground">
                  Couldn't read the pull request: {l.prError}
                </div>
              )}
            </li>
          )
        })}
      </ul>
    </div>
  )
}

/** One row: icon tile, name, status line and notes, the choice on the right. */
function LinkedRow({
  icon,
  name,
  status,
  notes,
  choice,
  danger,
  testId
}: {
  icon: ReactNode
  name: ReactNode
  status: ReactNode
  notes?: ReactNode
  choice: ReactNode
  danger?: boolean
  testId: string
}) {
  return (
    <div
      className={cn('flex min-w-0 items-start gap-3 px-3 py-2.5', danger && 'bg-destructive/5')}
      data-testid={testId}
    >
      <div className="grid size-7 shrink-0 place-items-center rounded-md bg-surface-2 [&>svg]:size-4">
        {icon}
      </div>
      <div className="min-w-0 flex-1">
        <div className="flex min-w-0 items-baseline gap-1.5 text-sm">{name}</div>
        <div
          className="mt-0.5 flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-0.5 text-xs text-muted-foreground [&_svg]:size-3"
          data-testid={`${testId.replace(/-(?=[^-]+$)/, '-status-')}`}
        >
          {status}
        </div>
        {notes}
      </div>
      <div className="shrink-0">{choice}</div>
    </div>
  )
}

function Dot({ className }: { className: string }) {
  return <span className={cn('inline-block size-1.5 shrink-0 rounded-full', className)} />
}

function Note({
  tone,
  children,
  testId
}: {
  tone: 'danger' | 'warning'
  children: ReactNode
  testId?: string
}) {
  return (
    <div
      className={cn(
        'mt-2 flex min-w-0 items-start gap-1.5 rounded-md px-2 py-1.5 text-xs',
        tone === 'danger'
          ? 'bg-destructive/10 text-destructive'
          : 'bg-warning/10 text-warning-foreground'
      )}
      data-testid={testId}
    >
      <AlertTriangle className="mt-px size-3.5 shrink-0" />
      <div className="min-w-0">{children}</div>
    </div>
  )
}

const capitalize = (s: string) => s.charAt(0).toUpperCase() + s.slice(1)

function WorktreeRow({
  worktree: w,
  remove,
  onChange,
  taskId
}: {
  worktree: CompletionWorktreeLink
  remove: boolean
  onChange: (remove: boolean) => void
  taskId: string
}) {
  const loss = worktreeLossText(w)
  const unsafe = worktreeLosesWork(w)
  const branchNote = worktreeBranchNote(w)
  const name = w.path.split(/[\\/]/).filter(Boolean).pop() ?? w.path
  const files = w.uncommitted.files
  const fileCount = w.uncommitted.staged + w.uncommitted.unstaged + w.uncommitted.untracked
  const notPushed = w.unpushedCommits > 0 || w.unmergedCommits > 0

  const [label, dot, tone] = w.shared
    ? ['Used by another open task', 'bg-muted-foreground', '']
    : !w.exists
      ? ['Already gone from disk', 'bg-muted-foreground', '']
      : unsafe
        ? ['Uncommitted work', 'bg-destructive', 'text-destructive']
        : notPushed
          ? [
              w.unpushedCommits > 0 ? 'Not pushed' : 'Not merged',
              'bg-warning-foreground',
              'text-warning-foreground'
            ]
          : ['Clean', 'bg-success-foreground', 'text-success-foreground']

  return (
    <LinkedRow
      testId={`complete-worktree-${taskId}`}
      danger={remove && unsafe}
      icon={<FolderGit2 className="text-muted-foreground" />}
      name={
        <>
          <span className="shrink-0">Worktree</span>
          <span className="min-w-0 truncate font-mono text-xs text-muted-foreground" title={w.path}>
            {name}
          </span>
        </>
      }
      status={
        <>
          <span className={cn('inline-flex items-center gap-1.5', tone)}>
            <Dot className={dot} />
            {label}
          </span>
          {/* A folder named after its branch shows the name once. */}
          {w.exists && (!w.branch || w.branch !== name) && (
            <span className="inline-flex min-w-0 items-center gap-1" title="Branch">
              <GitBranch />
              <span className="truncate">{w.branch ?? 'detached'}</span>
            </span>
          )}
        </>
      }
      notes={
        <>
          {!w.shared && unsafe && loss && (
            <Note tone="danger" testId={`complete-worktree-loss-${taskId}`}>
              {remove
                ? `Removing it deletes ${loss}.`
                : `${capitalize(loss)}: kept unless you remove it.`}
              {files.length > 0 && (
                <span className="block truncate font-mono opacity-80" title={files.join('\n')}>
                  {files.slice(0, 4).join(', ')}
                  {fileCount > 4 && ', …'}
                </span>
              )}
            </Note>
          )}
          {!w.shared && !unsafe && branchNote && remove && (
            <Note tone="warning" testId={`complete-worktree-branch-${taskId}`}>
              {capitalize(branchNote)}.
            </Note>
          )}
        </>
      }
      choice={
        <SegmentedControl
          label="Worktree"
          value={remove ? 'remove' : 'keep'}
          options={WORKTREE_CHOICES}
          onChange={(v) => onChange(v === 'remove')}
          disabled={w.shared ? ['remove'] : undefined}
          testIdPrefix={`complete-worktree-choice-${taskId}`}
        />
      }
    />
  )
}

function PrRow({
  pr,
  value,
  onChange,
  strategy,
  onStrategy,
  taskId
}: {
  pr: CompletionPrLink
  value: PrChoice
  onChange: (choice: PrChoice) => void
  strategy: PrMergeStrategy
  onStrategy: (s: PrMergeStrategy) => void
  taskId: string
}) {
  const open = pr.state === 'OPEN'
  const c = pr.checks
  const [label, dot, tone] = !open
    ? [pr.state === 'MERGED' ? 'Merged' : 'Closed', 'bg-muted-foreground', '']
    : pr.isDraft
      ? ['Draft', 'bg-muted-foreground', '']
      : ['Open', 'bg-success-foreground', 'text-success-foreground']
  const Icon = pr.isDraft ? GitPullRequestDraft : GitPullRequest

  return (
    <LinkedRow
      testId={`complete-pr-${taskId}`}
      icon={
        <Icon
          className={open && !pr.isDraft ? 'text-success-foreground' : 'text-muted-foreground'}
        />
      }
      name={
        <span className="min-w-0 truncate" title={pr.title}>
          <span className="text-muted-foreground">#{pr.number}</span> {pr.title}
        </span>
      }
      status={
        <>
          <span className={cn('inline-flex items-center gap-1.5', tone)}>
            <Dot className={dot} />
            {label}
          </span>
          {open &&
            (c.total === 0 ? (
              <span>No checks</span>
            ) : (
              <>
                {c.passed > 0 && (
                  <span
                    className="inline-flex items-center gap-1 text-success-foreground"
                    title="Checks passed"
                  >
                    <Check />
                    {c.passed}
                  </span>
                )}
                {c.failed > 0 && (
                  <span className="inline-flex items-center gap-1 text-destructive">
                    <X />
                    {c.failed} failing
                  </span>
                )}
                {c.pending > 0 && (
                  <span className="inline-flex items-center gap-1">
                    <Circle />
                    {c.pending} pending
                  </span>
                )}
              </>
            ))}
          {open && pr.mergeable === 'CONFLICTING' && (
            <span className="text-destructive">Conflicts</span>
          )}
        </>
      }
      notes={
        value === 'merge' && (
          <>
            <div className="mt-2 flex min-w-0 flex-wrap items-center gap-2 text-xs text-muted-foreground">
              Merge as
              <SegmentedControl
                label="Merge method"
                value={strategy}
                options={STRATEGIES}
                onChange={onStrategy}
                testIdPrefix={`complete-merge-strategy-${taskId}`}
              />
            </div>
            {c.failed > 0 && <Note tone="warning">Merging with failing checks.</Note>}
          </>
        )
      }
      choice={
        open && (
          <SegmentedControl
            label="Pull request"
            value={value}
            options={PR_CHOICES}
            onChange={onChange}
            disabled={prCanMerge(pr) ? undefined : ['merge']}
            testIdPrefix={`complete-pr-choice-${taskId}`}
          />
        )
      }
    />
  )
}
