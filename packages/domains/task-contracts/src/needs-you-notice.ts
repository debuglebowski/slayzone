import type { TerminalState } from '@slayzone/terminal-contracts'
import { heldScope, taskAgentGroup, type AgentGroupTask, type TaskStage } from './agent-group'
import type { NeedsYouScope } from './needs-you-rules'
import type { Task } from './types'

/**
 * Whether a task stands in Needs you, for whoever tells the user about it from outside
 * the app — the hub's phone notifications (`@slayzone/push` attention-push.ts) and the
 * phone's tray that keeps them. A notification is sent as a task ENTERS Needs you and
 * withdrawn as it LEAVES it, so this reads the shared group (`taskAgentGroup`), and adds
 * only what an edge needs on top of it:
 *
 * - `in`: the group is Needs you.
 * - `out`: it is not, for a reason the user can see — outside the Needs you rules
 *   (`scope`), the main agent working with nothing asking, snoozed, blocked with
 *   nothing asking, done, archived, deleted.
 *   A new task nobody touched yet (`untouched`) tells no one either: it is in Needs
 *   you, but there is no news in it (the user or an agent just made it) — unless an
 *   agent of it is blocked on the user.
 * - `held`: the rules hold for it stopped, but the main agent is not live: no session
 *   known (a hub that just started, a computer reconnecting), `starting` (a spawn or
 *   resume), hibernated, or gone (`dead`: exited, killed). Its lifecycle is not the user's news,
 *   so neither an entry nor a leave: the verdict the task had stands. Without it every
 *   resumed agent would buzz the phone again, and every hub restart would withdraw what
 *   is still waiting.
 */
export type NeedsYouVerdict = 'in' | 'out' | 'held'

export type NeedsYouTask = AgentGroupTask &
  Pick<Task, 'archived_at'> &
  Partial<Pick<Task, 'untouched'>>

/** Main-agent states that are no live verdict of the user's (see {@link NeedsYouVerdict}). */
const NOT_LIVE: ReadonlySet<TerminalState | undefined> = new Set<TerminalState | undefined>([
  undefined,
  'starting',
  'hibernated',
  'dead'
])

/** Of {@link NOT_LIVE}, the ones in Needs you by the rules: no agent at all. */
const NO_AGENT: ReadonlySet<TerminalState | undefined> = new Set<TerminalState | undefined>([
  undefined,
  'dead'
])

/**
 * `task`: its row (null: deleted or unknown). `mainState`: its MAIN agent's state.
 * `blocked`: any agent session of it is clearly blocked on the user (`isSessionBlocked`
 * over its sessions). `stage`: where its status puts it (`taskStage`; done: a terminal
 * column of its project, `isTerminalStatus`). `scope`: what the Needs you rules say of
 * it (`taskNeedsYouScope`).
 */
export function needsYouVerdict(
  task: NeedsYouTask | null,
  mainState: TerminalState | undefined,
  blocked: boolean,
  stage: TaskStage,
  scope: NeedsYouScope,
  now: number = Date.now()
): NeedsYouVerdict {
  if (!task || task.archived_at || stage === 'done') return 'out'
  // A new task nobody touched yet: no news, whatever its agent does, unless blocked.
  if (task.untouched && !blocked) return 'out'
  if (taskAgentGroup(task, mainState, blocked, stage, scope, now) === 'needs-you') {
    // In the group by a blocker (never while snoozed: the group drops it then).
    if (blocked) return 'in'
    return NO_AGENT.has(mainState) ? 'held' : 'in'
  }
  if (!heldScope(task, scope, now).stopped) return 'out'
  return NOT_LIVE.has(mainState) ? 'held' : 'out'
}

/**
 * What a task in Needs you is told as: `asks` — an agent waits for the user's answer
 * (a question, a permission prompt; the name predates the removal of report asks and
 * stays: it is on the wire to the phone); `error` — its main agent stopped on
 * an error; `ready` — it finished its turn.
 */
export type NeedsYouNoticeKind = 'asks' | 'ready' | 'error'

export function needsYouNoticeKind(
  mainState: TerminalState | undefined,
  blocked: boolean
): NeedsYouNoticeKind {
  if (blocked) return 'asks'
  return mainState === 'error' ? 'error' : 'ready'
}
