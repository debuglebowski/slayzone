import type { TerminalState } from '@slayzone/terminal-contracts'
import { isAcknowledged, taskAgentGroup, type AgentGroupTask } from './agent-group'
import type { Task } from './types'

/**
 * Whether a task stands in Needs you, for whoever tells the user about it from outside
 * the app — the hub's phone notifications (`@slayzone/push` attention-push.ts) and the
 * phone's tray that keeps them. A notification is sent as a task ENTERS Needs you and
 * withdrawn as it LEAVES it, so this reads the shared group (`taskAgentGroup`), and adds
 * only what an edge needs on top of it:
 *
 * - `in`: the group is Needs you.
 * - `out`: it is not, for a reason the user can see — acknowledged, the main agent
 *   working with nothing blocking, the agent gone (`dead`), snoozed, done, archived,
 *   deleted.
 * - `held`: not acknowledged, but the main agent is not live: no session known (a hub
 *   that just started, a computer reconnecting), `starting` (a spawn or resume) or
 *   hibernated. Its lifecycle is not the user's doing, so neither an entry nor a leave:
 *   the verdict the task had stands. Without it every resumed agent would buzz the
 *   phone again, and every hub restart would withdraw what is still waiting.
 */
export type NeedsYouVerdict = 'in' | 'out' | 'held'

export type NeedsYouTask = AgentGroupTask & Pick<Task, 'archived_at'>

/** Main-agent states that are no live verdict of the user's (see {@link NeedsYouVerdict}). */
const NOT_LIVE: ReadonlySet<TerminalState | undefined> = new Set<TerminalState | undefined>([
  undefined,
  'starting',
  'hibernated'
])

/**
 * `task`: its row (null: deleted or unknown). `mainState`: its MAIN agent's state.
 * `blocked`: any agent session of it is clearly blocked on the user (`isSessionBlocked`
 * over its sessions). `done`: its status
 * is a done column of its project (`isTerminalStatus`).
 */
export function needsYouVerdict(
  task: NeedsYouTask | null,
  mainState: TerminalState | undefined,
  blocked: boolean,
  done: boolean,
  now: number = Date.now()
): NeedsYouVerdict {
  if (!task || task.archived_at || done) return 'out'
  if (taskAgentGroup(task, mainState, blocked, false, now) === 'needs-you') return 'in'
  if (isAcknowledged(task, now)) return 'out'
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
