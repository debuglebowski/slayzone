import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Bot, FolderGit2, GitBranch, GitPullRequest, Link2, Sparkles, X } from 'lucide-react'
import type { ReactNode } from 'react'
import { findingsSummary, type TaskFinding } from '@slayzone/task-contracts'
import { cn, toast } from '@slayzone/ui'
import { useTRPC } from '../trpc'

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
 *   the agent, and closes the card.
 */

/** The task's findings the card shows (open, or handed to its agent). */
export function useTaskFindings(taskId: string, enabled: boolean) {
  const trpc = useTRPC()
  const query = useQuery(trpc.findings.listForTask.queryOptions({ taskId }, { enabled }))
  const findings = query.data ?? []
  return {
    findings,
    summary: findingsSummary(findings),
    /** A finding that should open the card by itself (a shared folder switched branch). */
    urgent: findings.some((f) => f.kind === 'branch_switch' && f.state === 'open')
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
      return <Link2 aria-hidden className={cls} />
  }
}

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
        detail: f.payload.title ?? f.payload.category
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
}

export function TaskFindingsCard({
  taskId,
  findings,
  summary,
  onClose,
  onLinkPr
}: TaskFindingsCardProps) {
  const trpc = useTRPC()
  const queryClient = useQueryClient()
  const refresh = () =>
    queryClient.invalidateQueries(trpc.findings.listForTask.queryFilter({ taskId }))
  const dismiss = useMutation(trpc.findings.dismiss.mutationOptions({ onSettled: refresh }))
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
      default:
        return [agent]
    }
  }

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
      {findings.map((f) => {
        const { label, detail } = findingText(f)
        return (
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
            ) : (
              <ActionGroup actions={actionsOf(f)} />
            )}
            <DismissButton
              title="Dismiss: never suggested again"
              onClick={() => dismiss.mutate({ taskId, ids: [f.id] })}
            />
          </div>
        )
      })}
    </div>
  )
}
