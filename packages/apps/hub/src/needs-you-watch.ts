import type { SlayzoneDb } from '@slayzone/platform'
import { needsYouScopesOf, taskStageOfRow } from '@slayzone/task/server'
import {
  isTaskHeld,
  needsYouNoticeKind,
  needsYouVerdict,
  OUT_OF_NEEDS_YOU,
  type NeedsYouNoticeKind,
  type NeedsYouTask
} from '@slayzone/task-contracts'
import {
  isSessionBlocked,
  type AgentWaitingOn,
  type TerminalState
} from '@slayzone/terminal-contracts'

/**
 * Where the hub follows which tasks stand in Needs you — the shared rule
 * (`taskAgentGroup` via `needsYouVerdict`, `@slayzone/task-contracts`), evaluated here
 * from what the hub holds: the main agent's state and every session's blockers
 * (`awaitingUser` + `waitingOn`, the session registry: terminal and chat, local and on
 * computers) — agent state only, never a report — the task row (snoozed, blocked,
 * archived, deleted) and what its person's Needs you rules say of it
 * (`needsYouScopesOf`). It reports the edges — a task ENTERING Needs you, a task LEAVING
 * it — once each; the phone notifications follow them (`@slayzone/push`).
 *
 * Only news enters loudly: an agent stopping or asking, or the task waking (its snooze
 * or block over). A task the rules take in for another reason — the user moving it to
 * another column, tagging it, changing the rules — joins quietly: the user did it, so
 * there is nothing to tell them. Leaving is always reported (a notice may stand).
 *
 * The caller runs {@link NeedsYouWatch.check} on every change that can move a task: a
 * state change (after the attention flags are written), a waiting-on change, a task
 * write (`tasks-changed`). Checks run one at a time, in order.
 *
 * `held` verdicts (the main agent not live: no session, starting, hibernated) keep what
 * the task had, so an agent resuming never re-enters nor leaves.
 *
 * Boot: every open task is judged and what stands in Needs you or is held is seeded,
 * telling no one (its agent may not be back yet). So a hub restart re-tells nothing, and
 * a leave after it is still reported (`onSeed` names them: whoever told phones about
 * them before the restart may need to withdraw it).
 */
export interface NeedsYouSession {
  sessionId: string
  state: TerminalState
  waitingOn?: AgentWaitingOn
  awaitingUser?: boolean
}

export interface NeedsYouEntry {
  taskId: string
  /** The tab whose agent it is about: the blocked one, else the main tab. */
  tabId: string
  kind: NeedsYouNoticeKind
}

export interface NeedsYouWatch {
  /** Boot's seed is in. */
  ready: Promise<void>
  /** Evaluate these tasks again (undefined: every one that can stand in Needs you). */
  check(taskIds: readonly string[] | undefined, options?: NeedsYouCheckOptions): Promise<void>
  /** Whether the task stands in Needs you, as last evaluated. */
  isIn(taskId: string): boolean
}

export interface NeedsYouCheckOptions {
  /**
   * The change is no news: an agent settling at its prompt, no real turn (`attention.ts`:
   * its start-up, a respawn). A task it brings in joins quietly, unless an agent of it
   * asks.
   */
  quiet?: boolean
}

interface TaskRow {
  id: string
  main_agent_tab_id: string | null
  untouched: number | null
  is_blocked: number
  blocked_now: number | null
  needs_attention: number
  snoozed_until: string | null
  archived_at: string | null
  status: string
  columns_config: string | null
}

const taskIdOf = (sessionId: string): string => {
  const at = sessionId.indexOf(':')
  return at === -1 ? sessionId : sessionId.slice(0, at)
}
const tabIdOf = (sessionId: string): string => {
  const at = sessionId.indexOf(':')
  return at === -1 ? sessionId : sessionId.slice(at + 1)
}

export function createNeedsYouWatch(deps: {
  db: SlayzoneDb
  /** Every live session, terminal and chat (`listSessions`). */
  sessions: () => Promise<readonly NeedsYouSession[]>
  onEnter: (entry: NeedsYouEntry) => void
  onLeave: (taskId: string) => void
  /** Boot: the tasks seeded as in Needs you. */
  onSeed?: (taskIds: readonly string[]) => void
  onError?: (err: unknown) => void
  now?: () => number
}): NeedsYouWatch {
  const now = deps.now ?? Date.now
  const inside = new Set<string>()

  async function rowsOf(ids: readonly string[] | undefined): Promise<Map<string, TaskRow>> {
    const cols = `t.id, t.main_agent_tab_id, t.untouched, t.is_blocked, t.blocked_now, t.needs_attention, t.snoozed_until,
      t.archived_at,
      t.status, p.columns_config`
    const from = 'tasks t LEFT JOIN projects p ON p.id = t.project_id'
    const rows = ids
      ? ids.length === 0
        ? []
        : await deps.db.all<TaskRow>(
            `SELECT ${cols} FROM ${from} WHERE t.deleted_at IS NULL AND t.id IN (${ids.map(() => '?').join(', ')})`,
            [...ids]
          )
      : await deps.db.all<TaskRow>(
          `SELECT ${cols} FROM ${from}
            WHERE t.deleted_at IS NULL AND t.archived_at IS NULL`
        )
    return new Map(rows.map((r) => [r.id, r]))
  }

  const asTask = (r: TaskRow): NeedsYouTask => ({
    untouched: !!r.untouched,
    is_blocked: !!r.is_blocked,
    blocked_now: r.blocked_now === null ? undefined : !!r.blocked_now,
    snoozed_until: r.snoozed_until,
    archived_at: r.archived_at
  })

  /** What an entry can be news of, as last judged: the agent, and whether it was held. */
  const lastSeen = new Map<string, string>()
  const seenKey = (mainState: TerminalState | undefined, blocked: boolean, held: boolean) =>
    `${mainState ?? '-'}|${blocked ? 1 : 0}|${held ? 1 : 0}`

  /** Each task's verdict, with what an entry tells. */
  async function evaluate(ids: readonly string[] | undefined) {
    const sessions = await deps.sessions()
    const candidates = ids
      ? [...new Set(ids)]
      : [...new Set([...inside, ...sessions.map((s) => taskIdOf(s.sessionId))])]
    const rows = await rowsOf(candidates)
    const scopes = await needsYouScopesOf(deps.db, [...rows.keys()])
    const t = now()
    return candidates.map((taskId) => {
      const own = sessions.filter((s) => taskIdOf(s.sessionId) === taskId)
      const row = rows.get(taskId)
      const mainTabId = row?.main_agent_tab_id ?? taskId
      const mainState = own.find((s) => tabIdOf(s.sessionId) === mainTabId)?.state
      const blockedSession = own.find((s) => isSessionBlocked(s))
      const blocked = !!blockedSession
      const task = row ? asTask(row) : null
      const seen = seenKey(mainState, blocked, !!task && isTaskHeld(task, t))
      return {
        taskId,
        verdict: needsYouVerdict(
          task,
          mainState,
          blocked,
          row ? taskStageOfRow(row) : 'open',
          scopes.get(taskId) ?? OUT_OF_NEEDS_YOU,
          t
        ),
        seen,
        entry: {
          taskId,
          tabId: blockedSession ? tabIdOf(blockedSession.sessionId) : mainTabId,
          kind: needsYouNoticeKind(mainState, blocked)
        } satisfies NeedsYouEntry
      }
    })
  }

  async function seed(): Promise<void> {
    // Every open task (its agent may not be back yet) and every task with a live session
    // (one may be blocked on the user): what stands in Needs you, or is held, after a
    // restart.
    const open = [...(await rowsOf(undefined)).keys()]
    const live = (await deps.sessions()).map((s) => taskIdOf(s.sessionId))
    const verdicts = await evaluate([...new Set([...open, ...live])])
    for (const v of verdicts) {
      lastSeen.set(v.taskId, v.seen)
      if (v.verdict !== 'out') inside.add(v.taskId)
    }
    if (inside.size > 0) deps.onSeed?.([...inside])
  }

  async function run(ids: readonly string[] | undefined, quiet: boolean): Promise<void> {
    for (const { taskId, verdict, entry, seen } of await evaluate(ids)) {
      const before = lastSeen.get(taskId)
      lastSeen.set(taskId, seen)
      if (verdict === 'in' && !inside.has(taskId)) {
        inside.add(taskId)
        // News only: its agent or its hold changed (or it is new to the watch). The rules
        // taking it in as it stood (a move, a tag, new rules) is the user's own doing; an
        // agent settling at its prompt (`quiet`) is no news either, unless it asks.
        if (before !== seen && (!quiet || entry.kind === 'asks')) deps.onEnter(entry)
      } else if (verdict === 'out' && inside.has(taskId)) {
        inside.delete(taskId)
        deps.onLeave(taskId)
      }
    }
  }

  const fail = (err: unknown): void => deps.onError?.(err)
  const ready = seed().catch(fail)
  let queue: Promise<void> = ready

  return {
    ready,
    check(ids, options) {
      queue = queue.then(() => run(ids, !!options?.quiet)).catch(fail)
      return queue
    },
    isIn: (taskId) => inside.has(taskId)
  }
}
