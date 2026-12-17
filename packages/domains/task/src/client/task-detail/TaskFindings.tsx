import { useQuery } from '@slayzone/transport/client/pane-queries'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import {
  Bot,
  Check,
  ChevronRight,
  CircleDot,
  FolderGit2,
  GitBranch,
  GitPullRequest,
  Globe,
  Link2,
  Sparkles,
  X
} from 'lucide-react'
import { useState, type ReactNode } from 'react'
import { findingsSummary, type TaskFinding } from '@slayzone/task-contracts'
import { cn, toast } from '@slayzone/ui'
import { useTRPC } from '../trpc'
import { useHubHasFeature } from '../useHubHasFeature'

/**
 * Task findings in the task's title row and above its panels (`@slayzone/task-contracts`
 * findings.ts): what the task's agents did outside SlayZone (a PR they opened, …),
 * offered for linking.
 *
 * - `TaskFindingsBadge`: after the title chips, "PR · 2 links found", yellow. A click
 *   opens or closes the card.
 * - `TaskFindingsCard`: a yellow card, full width above the panels. Each finding is one
 *   row with its actions side by side (the main one first, then Let agent decide) and
 *   ✕ to dismiss it for good. With two or more, a header names them, hands them all to
 *   the agent, and closes the card. Links come last; links that are no local server,
 *   issue or PR ("other links") sit collapsed in one row.
 */

/**
 * The task's findings the card shows (open, or handed to its agent), and `record` for a
 * finding the page itself notices. Only on a hub with the 'task-findings' feature: an
 * older hub has no `findings.*`, so it shows none and records nothing.
 */
export function useTaskFindings(taskId: string, enabled: boolean) {
  const trpc = useTRPC()
  const available = useHubHasFeature('task-findings') === true
  const query = useQuery(
    trpc.findings.listForTask.queryOptions({ taskId }, { enabled: enabled && available })
  )
  const { mutate } = useMutation(trpc.findings.record.mutationOptions())
  const findings = available ? (query.data ?? []) : []
  return {
    findings,
    summary: findingsSummary(findings),
    /** A finding that should open the card by itself (a shared folder switched branch). */
    urgent: findings.some((f) => f.kind === 'branch_switch' && f.state === 'open'),
    record: (finding: Parameters<typeof mutate>[0]['finding']): void => {
      if (available && taskId) mutate({ taskId, finding })
    }
  }
}

export function TaskFindingsBadge({
  summary,
  urgent,
  open,
  onToggle
}: {
  summary: string
  urgent: boolean
  open: boolean
  onToggle: () => void
}) {
  if (!summary) return null
  return (
    <button
      type="button"
      onClick={onToggle}
      aria-pressed={open}
      title={`${open ? 'Hide' : 'Show'} what the agent did outside SlayZone`}
      data-testid="task-header-findings"
      className={cn(
        'ml-1.5 inline-flex shrink-0 items-center gap-1.5 rounded-full border px-2 py-0.5 text-[11px] leading-4 text-warning transition-colors cursor-pointer',
        'border-warning/40 bg-warning/10 hover:bg-warning/15',
        open && 'border-warning/65 bg-warning/20',
        urgent && 'border-warning'
      )}
    >
      <Sparkles aria-hidden className="size-3 shrink-0" />
      <span className="whitespace-nowrap">{summary} found</span>
    </button>
  )
}

interface FindingAction {
  label: string
  icon?: ReactNode
  run: () => void
}

/** One button group: the finding's actions side by side. */
function ActionGroup({ actions }: { actions: FindingAction[] }) {
  return (
    <span className="inline-flex shrink-0 overflow-hidden rounded-md border border-warning/40 text-[11.5px] leading-5 text-warning">
      {actions.map((a, i) => (
        <button
          key={a.label}
          type="button"
          onClick={a.run}
          className={cn(
            'inline-flex items-center gap-1.5 px-2.5 py-px whitespace-nowrap hover:bg-warning/15 cursor-pointer',
            i > 0 && 'border-l border-warning/40'
          )}
        >
          {a.icon}
          {a.label}
        </button>
      ))}
    </span>
  )
}

function DismissButton({ title, onClick }: { title: string; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      title={title}
      aria-label={title}
      className="grid size-5 shrink-0 place-items-center rounded text-muted-foreground hover:bg-foreground/10 hover:text-foreground cursor-pointer"
    >
      <X className="size-3.5" />
    </button>
  )
}

function findingIcon(f: TaskFinding): ReactNode {
  const cls = 'size-3.5 shrink-0 text-muted-foreground'
  switch (f.kind) {
    case 'pr':
      return <GitPullRequest aria-hidden className={cls} />
    case 'branch_switch':
      return <GitBranch aria-hidden className={cn(cls, 'text-warning')} />
    case 'worktree':
      return <FolderGit2 aria-hidden className={cls} />
    case 'url':
      switch (f.payload.category) {
        case 'local':
          return <Globe aria-hidden className={cls} />
        case 'issue':
          return <CircleDot aria-hidden className={cls} />
        case 'pr':
          return <GitPullRequest aria-hidden className={cls} />
        default:
          return <Link2 aria-hidden className={cls} />
      }
  }
}

const URL_DETAIL = {
  local: 'local server',
  issue: 'issue',
  pr: 'pull request',
  other: 'link'
} as const

/** What the row says, and the short detail after it. */
function findingText(f: TaskFinding): { label: ReactNode; detail: string } {
  switch (f.kind) {
    case 'pr':
      return {
        label: (
          <>
            PR <b className="font-semibold">#{f.payload.number}</b>
            {f.payload.title ? ` · ${f.payload.title}` : ''}
          </>
        ),
        detail:
          f.source === 'hook' ? 'opened by the agent' : `branch ${f.payload.branch ?? ''}`.trim()
      }
    case 'branch_switch':
      return {
        label: (
          <>
            Project folder switched to{' '}
            <code className="font-mono text-[11px]">{f.payload.branch}</code>
          </>
        ),
        detail: f.payload.from ? `from ${f.payload.from}` : 'shared folder'
      }
    case 'worktree':
      return {
        label: (
          <>
            Worktree <code className="font-mono text-[11px]">{f.payload.path}</code>
          </>
        ),
        detail: f.payload.branch ? `branch ${f.payload.branch}` : 'linked to no task'
      }
    case 'url':
      return {
        label: <code className="font-mono text-[11px]">{f.payload.url}</code>,
        detail: f.payload.title ?? URL_DETAIL[f.payload.category]
      }
  }
}

export interface TaskFindingsCardProps {
  taskId: string
  findings: TaskFinding[]
  summary: string
  onClose: () => void
  /** Link a PR to the task (the task update that sets `pr_url`). */
  onLinkPr: (url: string) => Promise<void>
  /** Link an existing worktree as the task's (the git panel's "Link to task"). */
  onLinkWorktree: (path: string, parentBranch: string | null) => Promise<void>
  /** Link the issue the task works on (the task update that sets `issue_url`). */
  onLinkIssue: (url: string) => Promise<void>
  /** Open a URL in the task's browser panel. */
  onOpenUrl: (url: string) => void
}

export function TaskFindingsCard({
  taskId,
  findings,
  summary,
  onClose,
  onLinkPr,
  onLinkWorktree,
  onLinkIssue,
  onOpenUrl
}: TaskFindingsCardProps) {
  const trpc = useTRPC()
  const queryClient = useQueryClient()
  const refresh = () =>
    queryClient.invalidateQueries(trpc.findings.listForTask.queryFilter({ taskId }))
  const dismiss = useMutation(trpc.findings.dismiss.mutationOptions({ onSettled: refresh }))
  const resolve = useMutation(trpc.findings.resolve.mutationOptions({ onSettled: refresh }))
  const [othersOpen, setOthersOpen] = useState(false)
  const delegate = useMutation(
    trpc.findings.delegate.mutationOptions({
      onSuccess: (r) => {
        if (r.delivered) toast('Sent to the agent')
        else toast.error(r.deliveryError ?? 'The agent could not be reached')
      },
      onSettled: refresh
    })
  )
  const failed = (err: unknown) => toast.error(err instanceof Error ? err.message : String(err))
  const switchBack = useMutation(
    trpc.findings.switchBack.mutationOptions({ onError: failed, onSettled: refresh })
  )
  const move = useMutation(
    trpc.findings.moveToWorktree.mutationOptions({
      onSuccess: (r) => {
        setPicker(null)
        if (r && !r.carryUndone)
          toast('Moved. The carried files are in a "SlayZone: carry…" commit on the branch')
        else toast('Moved to a task worktree')
      },
      onError: failed,
      onSettled: refresh
    })
  )
  /** Move to task worktree's file picker: the folder's uncommitted files, ticked ones go. */
  const [picker, setPicker] = useState<{
    id: string
    files: { path: string; status: string }[]
    picked: string[]
  } | null>(null)
  const startMove = (id: string) =>
    void queryClient
      .fetchQuery(trpc.findings.changedFiles.queryOptions({ taskId, id }, { staleTime: 0 }))
      .then((files) => {
        if (files.length === 0) move.mutate({ taskId, id, files: [] })
        else setPicker({ id, files, picked: [] })
      }, failed)

  if (findings.length === 0) return null
  const pending = findings.filter((f) => f.state === 'open')
  const askAgent = (ids?: string[]) => delegate.mutate({ taskId, ...(ids ? { ids } : {}) })

  const actionsOf = (f: TaskFinding): FindingAction[] => {
    const agent: FindingAction = {
      label: 'Let agent decide',
      icon: <Bot aria-hidden className="size-3" />,
      run: () => askAgent([f.id])
    }
    switch (f.kind) {
      case 'pr':
        return [
          {
            label: 'Link to task',
            run: () => void onLinkPr(f.payload.url).then(refresh, failed)
          },
          agent
        ]
      case 'branch_switch':
        return [
          { label: 'Move to task worktree', run: () => startMove(f.id) },
          ...(f.payload.from
            ? [
                {
                  label: `Switch back to ${f.payload.from}`,
                  run: () => switchBack.mutate({ taskId, id: f.id })
                }
              ]
            : []),
          agent
        ]
      case 'worktree':
        return [
          {
            label: 'Use as task worktree',
            run: () =>
              void onLinkWorktree(f.payload.path, f.payload.parent ?? null).then(refresh, failed)
          },
          agent
        ]
      case 'url': {
        const { url, category } = f.payload
        const open: FindingAction = {
          label: 'Open',
          run: () => onOpenUrl(url)
        }
        // A local server or a plain link is done with once opened.
        const openAndResolve: FindingAction = {
          label: category === 'local' ? 'Open in browser' : 'Open',
          run: () => {
            onOpenUrl(url)
            resolve.mutate({ taskId, ids: [f.id] })
          }
        }
        if (category === 'issue')
          return [
            { label: 'Link to task', run: () => void onLinkIssue(url).then(refresh, failed) },
            open,
            agent
          ]
        if (category === 'pr')
          return [
            { label: 'Link to task', run: () => void onLinkPr(url).then(refresh, failed) },
            open,
            agent
          ]
        return [openAndResolve, agent]
      }
    }
  }

  const isOther = (f: TaskFinding) => f.kind === 'url' && f.payload.category === 'other'
  // Links last, other links at the very end (collapsed).
  const rank = (f: TaskFinding) => (f.kind !== 'url' ? 0 : isOther(f) ? 2 : 1)
  const ordered = [...findings].sort((a, b) => rank(a) - rank(b))
  const others = ordered.filter(isOther)
  const shown = ordered.filter((f) => !isOther(f) || othersOpen || others.length === 1)

  return (
    <div
      data-testid="task-findings-card"
      className="mx-4 mt-3 shrink-0 rounded-lg border border-warning/45 bg-warning/[0.07] px-1.5 py-1"
    >
      {findings.length > 1 && (
        <div className="-mx-1.5 mb-1 flex items-center gap-2 border-b border-warning/30 px-3 pt-0.5 pb-1.5">
          <Sparkles aria-hidden className="size-3.5 shrink-0 text-warning" />
          <span className="min-w-0 truncate text-xs font-semibold text-warning">
            {summary} found · not linked to this task
          </span>
          <span className="flex-1" />
          {pending.length > 1 && (
            <ActionGroup
              actions={[
                {
                  label: 'Let agent decide',
                  icon: <Bot aria-hidden className="size-3" />,
                  run: () => askAgent()
                }
              ]}
            />
          )}
          <DismissButton title="Close (the badge reopens it)" onClick={onClose} />
        </div>
      )}
      {shown.map((f) => {
        const { label, detail } = findingText(f)
        const busy =
          (move.isPending && move.variables?.id === f.id) ||
          (switchBack.isPending && switchBack.variables?.id === f.id)
        return (
          <div key={f.id}>
            <div
              key={f.id}
              data-testid="task-finding"
              data-kind={f.kind}
              className={cn(
                'flex min-h-7 items-center gap-2.5 rounded-md px-1.5 py-0.5 text-[12.5px] hover:bg-warning/[0.06]',
                f.kind === 'branch_switch' &&
                  f.state === 'open' &&
                  'bg-warning/10 shadow-[inset_2px_0_0_var(--color-warning)]'
              )}
            >
              {findingIcon(f)}
              <span className="min-w-0 truncate">{label}</span>
              <span className="shrink-0 text-[10.5px] text-muted-foreground">{detail}</span>
              <span className="flex-1" />
              {f.state === 'delegated' ? (
                <span className="inline-flex items-center gap-1.5 text-[11px] text-warning">
                  <span className="size-1.5 animate-pulse rounded-full bg-warning" />
                  Agent deciding…
                </span>
              ) : busy ? (
                <span className="text-[11px] text-warning">Working…</span>
              ) : (
                <ActionGroup actions={actionsOf(f)} />
              )}
              <DismissButton
                title="Dismiss: never suggested again"
                onClick={() => dismiss.mutate({ taskId, ids: [f.id] })}
              />
            </div>
            {picker?.id === f.id && (
              <MovePicker
                files={picker.files}
                picked={picker.picked}
                onPick={(picked) => setPicker({ ...picker, picked })}
                moving={move.isPending}
                onMove={() => move.mutate({ taskId, id: f.id, files: picker.picked })}
                onAskAgent={() => {
                  setPicker(null)
                  askAgent([f.id])
                }}
                onCancel={() => setPicker(null)}
              />
            )}
          </div>
        )
      })}
      {others.length > 1 && (
        <div
          data-testid="task-findings-other-links"
          className="flex min-h-7 items-center gap-2.5 rounded-md px-1.5 py-0.5 text-[12.5px] hover:bg-warning/[0.06]"
        >
          <button
            type="button"
            aria-expanded={othersOpen}
            onClick={() => setOthersOpen(!othersOpen)}
            className="inline-flex min-w-0 items-center gap-2.5 text-muted-foreground hover:text-foreground cursor-pointer"
          >
            <ChevronRight
              aria-hidden
              className={cn('size-3.5 shrink-0 transition-transform', othersOpen && 'rotate-90')}
            />
            {othersOpen ? 'Hide' : `${others.length} other links`}
          </button>
          <span className="flex-1" />
          <DismissButton
            title="Dismiss all other links: never suggested again"
            onClick={() => dismiss.mutate({ taskId, ids: others.map((f) => f.id) })}
          />
        </div>
      )}
    </div>
  )
}

/**
 * Which uncommitted files go along to the task worktree. None ticked at first: the
 * folder is shared, so only the user (or the agent) can tell whose changes they are.
 */
function MovePicker({
  files,
  picked,
  onPick,
  moving,
  onMove,
  onAskAgent,
  onCancel
}: {
  files: { path: string; status: string }[]
  picked: string[]
  onPick: (picked: string[]) => void
  moving: boolean
  onMove: () => void
  onAskAgent: () => void
  onCancel: () => void
}) {
  const all = picked.length === files.length
  const toggle = (path: string) =>
    onPick(picked.includes(path) ? picked.filter((p) => p !== path) : [...picked, path])
  return (
    <div data-testid="task-finding-move-picker" className="mb-1 ml-7 mr-1.5 mt-0.5 text-[12px]">
      <div className="mb-1 flex items-center gap-2 text-[11px] text-muted-foreground">
        <span>The folder has unsaved edits. Tick the ones that come along; the rest stay.</span>
        <span className="flex-1" />
        <button
          type="button"
          className="text-warning hover:underline cursor-pointer"
          onClick={() => onPick(all ? [] : files.map((f) => f.path))}
        >
          {all ? 'Select none' : 'Select all'}
        </button>
      </div>
      <div className="max-h-40 overflow-auto rounded-md border border-warning/25">
        {files.map((f) => {
          const on = picked.includes(f.path)
          return (
            <button
              key={f.path}
              type="button"
              role="checkbox"
              aria-checked={on}
              onClick={() => toggle(f.path)}
              className="flex w-full items-center gap-2 px-2 py-0.5 text-left hover:bg-warning/[0.06] cursor-pointer"
            >
              <span
                className={cn(
                  'grid size-3.5 shrink-0 place-items-center rounded-[3px] border border-warning/50',
                  on && 'bg-warning text-warning-foreground'
                )}
              >
                {on && <Check className="size-2.5" />}
              </span>
              <span className="w-5 shrink-0 font-mono text-[10.5px] text-muted-foreground">
                {f.status}
              </span>
              <span className="min-w-0 truncate font-mono text-[11px]">{f.path}</span>
            </button>
          )
        })}
      </div>
      <div className="mt-1.5 flex items-center gap-2">
        <span className="flex-1" />
        <button
          type="button"
          onClick={onCancel}
          className="text-[11.5px] text-muted-foreground hover:text-foreground cursor-pointer"
        >
          Cancel
        </button>
        {moving ? (
          <span className="text-[11px] text-warning">Moving…</span>
        ) : (
          <ActionGroup
            actions={[
              {
                label: picked.length
                  ? `Move with ${picked.length} file${picked.length > 1 ? 's' : ''}`
                  : 'Move without them',
                run: onMove
              },
              {
                label: 'Let agent decide',
                icon: <Bot aria-hidden className="size-3" />,
                run: onAskAgent
              }
            ]}
          />
        )}
      </div>
    </div>
  )
}
