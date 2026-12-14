/**
 * The git and gh work a Done's linked worktree and PR need (`CompletionLinksAdapter`,
 * task/server complete-links.ts), each on the computer holding the task's checkout:
 *
 *  - what removing the worktree would lose: the routed git op `getWorktreeLossReport`;
 *  - the task's PR — its linked one, else its own checkout's branch's (the PR panel's
 *    precedence, `runGhPerTask`) — with its checks and whether it can merge;
 *  - closing / merging it: `gh pr close|merge <url>`, never deleting its branch.
 */
import type { SlayzoneDb } from '@slayzone/platform'
import type { CompletionLinksAdapter, LinkedTaskRef } from '@slayzone/task/server'
import type { CompletionPrChecks, CompletionPrLink } from '@slayzone/task-contracts'
import { executeGitOp } from './git-op-routing'
import { runGhPerTask, type PrObserveDeps } from './pr-merge-done-gh'

const PR_FIELDS = 'url,number,title,state,isDraft,mergeable,statusCheckRollup'
const STRATEGIES = { squash: '--squash', merge: '--merge', rebase: '--rebase' } as const

export interface CompletionLinksDeps extends Omit<PrObserveDeps, 'concurrency'> {
  db: SlayzoneDb
  /** Session ids of the task's agents whose process is alive (PTYs + chats). */
  liveAgentSessionIds(taskId: string): Promise<string[]>
}

const asWatchTask = (t: LinkedTaskRef) => ({
  id: t.id,
  projectId: t.projectId,
  prUrl: t.prUrl,
  hasOwnCheckout: t.hasOwnCheckout
})

export function createCompletionLinksAdapter(deps: CompletionLinksDeps): CompletionLinksAdapter {
  /** Run one gh command for `task`, in its folder, on its computer. */
  const ghFor = async (task: LinkedTaskRef, args: (pr: string) => string[], url: string) => {
    const [result] = await runGhPerTask([asWatchTask(task)], deps, async (_t, _cwd, gh) =>
      gh(args(url))
    )
    if ('error' in result) throw result.error
    if (result.status !== 0) throw new Error(result.stderr?.trim() || `gh exited ${result.status}`)
  }

  return {
    worktreeLossReport: (taskId, worktreePath) =>
      executeGitOp(
        'getWorktreeLossReport',
        { path: worktreePath, target: { taskId } },
        false,
        deps.db
      ),

    readPrs: async (tasks) => {
      const results = await runGhPerTask(tasks.map(asWatchTask), deps, async (task, cwd, gh) => {
        if (!cwd && !task.prUrl) return { taskId: task.id, pr: null }
        const args = task.prUrl
          ? ['pr', 'view', task.prUrl, '--json', PR_FIELDS]
          : ['pr', 'view', '--json', PR_FIELDS]
        const r = await gh(args)
        // gh says no PR for the branch: none, not an error.
        return {
          taskId: task.id,
          pr: r.status === 0 ? parseCompletionPr(r.stdout, task.prUrl ? 'linked' : 'branch') : null
        }
      })
      return Object.fromEntries(
        results.map((r) =>
          'error' in r
            ? [
                r.taskId,
                { pr: null, error: r.error instanceof Error ? r.error.message : String(r.error) }
              ]
            : [r.taskId, { pr: r.pr }]
        )
      )
    },

    closePr: (task, pr) => ghFor(task, (url) => ['pr', 'close', url], pr.url),

    // No --delete-branch: a Done never deletes a branch.
    mergePr: (task, pr, strategy) =>
      ghFor(task, (url) => ['pr', 'merge', url, STRATEGIES[strategy]], pr.url),

    liveAgentSessionIds: deps.liveAgentSessionIds
  }
}

type RawCheck = { __typename?: string; status?: string; conclusion?: string; state?: string }

const PASSED = new Set(['SUCCESS', 'NEUTRAL', 'SKIPPED'])
const PENDING = new Set(['PENDING', 'EXPECTED', 'QUEUED', 'IN_PROGRESS', 'WAITING', 'REQUESTED'])

/** gh's `statusCheckRollup` (check runs and commit statuses) as counts. */
export function summarizeChecks(rollup: unknown): CompletionPrChecks {
  const checks: CompletionPrChecks = { passed: 0, failed: 0, pending: 0, total: 0 }
  if (!Array.isArray(rollup)) return checks
  for (const c of rollup as RawCheck[]) {
    checks.total++
    // A check run is pending until COMPLETED, then judged by its conclusion; a commit
    // status by its state.
    const isRun = c.__typename === 'CheckRun' || c.conclusion !== undefined
    const value = (
      isRun ? (c.status && c.status !== 'COMPLETED' ? 'PENDING' : c.conclusion) : c.state
    )?.toUpperCase()
    if (!value || PENDING.has(value)) checks.pending++
    else if (PASSED.has(value)) checks.passed++
    else checks.failed++
  }
  return checks
}

export function parseCompletionPr(
  stdout: string,
  source: CompletionPrLink['source']
): CompletionPrLink | null {
  let raw: Record<string, unknown>
  try {
    raw = JSON.parse(stdout) as Record<string, unknown>
  } catch {
    return null
  }
  if (!raw || typeof raw.url !== 'string' || typeof raw.number !== 'number') return null
  const state = String(raw.state ?? '').toUpperCase()
  if (state !== 'OPEN' && state !== 'CLOSED' && state !== 'MERGED') return null
  const mergeable = String(raw.mergeable ?? '').toUpperCase()
  return {
    url: raw.url,
    number: raw.number,
    title: typeof raw.title === 'string' ? raw.title : '',
    state,
    isDraft: raw.isDraft === true,
    mergeable: mergeable === 'MERGEABLE' || mergeable === 'CONFLICTING' ? mergeable : 'UNKNOWN',
    checks: summarizeChecks(raw.statusCheckRollup),
    source
  }
}
