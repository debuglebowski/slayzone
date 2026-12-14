import { AlertTriangle, Check, Circle, FolderGit2, GitPullRequest, Loader2, X } from 'lucide-react'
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
 * The Complete dialog's worktree and PR rows: remove the worktree (on when nothing is
 * lost; what would be lost said in red, commits only on its branch in yellow), and
 * keep / close / merge the PR with its state and checks.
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
  const anyMerge = choices.some((c) => c.pr === 'merge')

  return (
    <div
      className="min-w-0 overflow-hidden rounded-lg border border-border"
      data-testid="complete-linked"
    >
      <ul className="divide-y divide-border">
        {shown.map((l) => {
          const choice = choices.find((c) => c.taskId === l.taskId)
          if (!choice) return null
          const w = l.worktree
          return (
            <li key={l.taskId} className="space-y-2 px-3 py-2.5">
              {titles && (
                <div className="truncate text-xs font-medium text-muted-foreground">
                  {titles.get(l.taskId)}
                </div>
              )}
              {w && (
                <WorktreeRow
                  worktree={w}
                  checked={choice.removeWorktree}
                  onChange={(on) =>
                    onChoice(l.taskId, {
                      removeWorktree: on,
                      // Ticking one that loses work is the user agreeing to lose it.
                      discardChanges: on && worktreeLosesWork(w)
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
                  taskId={l.taskId}
                />
              )}
              {!l.pr && l.prError && (
                <div className="truncate text-xs text-muted-foreground">
                  Couldn't read the pull request: {l.prError}
                </div>
              )}
            </li>
          )
        })}
      </ul>
      <div className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-2 border-t border-border bg-surface-1 px-3 py-2">
        <label className="flex cursor-pointer items-center gap-2 text-xs text-muted-foreground">
          <Checkbox
            checked={remember}
            onCheckedChange={(on) => onRemember(on === true)}
            data-testid="complete-linked-remember"
          />
          Don't ask again
        </label>
        {anyMerge && (
          <>
            <span className="flex-1" />
            <SegmentedControl
              label="Merge method"
              value={strategy}
              options={STRATEGIES}
              onChange={onStrategy}
              testIdPrefix="complete-merge-strategy"
            />
          </>
        )}
      </div>
    </div>
  )
}

function WorktreeRow({
  worktree: w,
  checked,
  onChange,
  taskId
}: {
  worktree: CompletionWorktreeLink
  checked: boolean
  onChange: (on: boolean) => void
  taskId: string
}) {
  const loss = worktreeLossText(w)
  const unsafe = worktreeLosesWork(w)
  const branchNote = worktreeBranchNote(w)
  const name = w.path.split(/[\\/]/).filter(Boolean).pop() ?? w.path
  const files = w.uncommitted.files
  return (
    <div className="space-y-1.5">
      <label
        className={cn(
          'flex min-w-0 items-center gap-2.5 text-sm',
          w.shared ? 'cursor-default text-muted-foreground' : 'cursor-pointer'
        )}
        data-testid={`complete-worktree-${taskId}`}
      >
        <Checkbox
          checked={checked}
          disabled={w.shared}
          onCheckedChange={(on) => onChange(on === true)}
        />
        <FolderGit2 className="size-4 shrink-0 text-muted-foreground" />
        <span className="shrink-0">Remove worktree</span>
        <span className="min-w-0 truncate font-mono text-xs text-muted-foreground" title={w.path}>
          {name}
          {/* A folder named after its branch shows the name once. */}
          {!w.branch ? ' · detached' : w.branch !== name ? ` · ${w.branch}` : null}
        </span>
      </label>
      {w.shared && (
        <div className="pl-[26px] text-xs text-muted-foreground">
          Kept: another open task uses it.
        </div>
      )}
      {!w.shared && !w.exists && (
        <div className="pl-[26px] text-xs text-muted-foreground">
          Already gone from disk: only the link is removed.
        </div>
      )}
      {!w.shared && unsafe && loss && (
        <div
          className="flex items-start gap-1.5 rounded-md bg-destructive/10 px-2 py-1.5 text-xs text-destructive"
          data-testid={`complete-worktree-loss-${taskId}`}
        >
          <AlertTriangle className="mt-px size-3.5 shrink-0" />
          <span className="min-w-0">
            Removing it loses {loss}.
            {files.length > 0 && (
              <span className="block truncate font-mono opacity-80" title={files.join('\n')}>
                {files.slice(0, 4).join(', ')}
                {w.uncommitted.staged + w.uncommitted.unstaged + w.uncommitted.untracked > 4 &&
                  ', …'}
              </span>
            )}
          </span>
        </div>
      )}
      {!w.shared && !unsafe && branchNote && (
        <div
          className="flex items-start gap-1.5 rounded-md bg-warning/10 px-2 py-1.5 text-xs"
          data-testid={`complete-worktree-branch-${taskId}`}
        >
          <AlertTriangle className="mt-px size-3.5 shrink-0 text-warning-foreground" />
          <span className="min-w-0">{branchNote}</span>
        </div>
      )}
    </div>
  )
}

function PrRow({
  pr,
  value,
  onChange,
  taskId
}: {
  pr: CompletionPrLink
  value: PrChoice
  onChange: (choice: PrChoice) => void
  taskId: string
}) {
  const open = pr.state === 'OPEN'
  const c = pr.checks
  const stateLabel = !open
    ? pr.state === 'MERGED'
      ? 'Merged'
      : 'Closed'
    : pr.isDraft
      ? 'Draft'
      : 'Open'
  return (
    <div className="space-y-1.5" data-testid={`complete-pr-${taskId}`}>
      <div className="flex min-w-0 items-center gap-2.5 text-sm">
        <GitPullRequest className="ml-[26px] size-4 shrink-0 text-muted-foreground" />
        <span className="min-w-0 flex-1 truncate" title={pr.title}>
          <span className="text-muted-foreground">#{pr.number}</span> {pr.title}
        </span>
        <span className="shrink-0 rounded bg-muted px-1.5 py-0.5 text-xs text-muted-foreground">
          {stateLabel}
        </span>
        {open && (
          <SegmentedControl
            label="Pull request"
            value={value}
            options={PR_CHOICES}
            onChange={onChange}
            disabled={prCanMerge(pr) ? undefined : ['merge']}
            testIdPrefix={`complete-pr-choice-${taskId}`}
          />
        )}
      </div>
      {open && (
        <div className="flex items-center gap-3 pl-[50px] text-xs text-muted-foreground">
          {c.total === 0 ? (
            <span>No checks</span>
          ) : (
            <>
              {c.passed > 0 && (
                <span className="inline-flex items-center gap-1" title="Checks passed">
                  <Check className="size-3" />
                  {c.passed}
                </span>
              )}
              {c.failed > 0 && (
                <span
                  className="inline-flex items-center gap-1 text-destructive"
                  title="Checks failed"
                >
                  <X className="size-3" />
                  {c.failed}
                </span>
              )}
              {c.pending > 0 && (
                <span className="inline-flex items-center gap-1" title="Checks running">
                  <Circle className="size-2.5" />
                  {c.pending}
                </span>
              )}
            </>
          )}
          {pr.mergeable === 'CONFLICTING' && <span className="text-destructive">Conflicts</span>}
          {pr.isDraft && <span>Drafts can't be merged</span>}
          {value === 'merge' && c.failed > 0 && (
            <span className="text-destructive">Merging with failing checks</span>
          )}
        </div>
      )}
    </div>
  )
}
