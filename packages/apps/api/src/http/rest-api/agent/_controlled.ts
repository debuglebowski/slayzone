/**
 * `GET /api/agent/:id/controlled/wait` — an orchestrator's wait (`slay agent wait
 * --controlled`): block until the main agent of a task that `:id` controls settles —
 * its turn ended (`idle`), failed (`error`), it exited mid-turn (`dead`) — or waits on a
 * prompt (`prompt`).
 *
 * Turn ends come from the agent state history (`controlledSettles`, after `since`), so
 * one that ended between two waits is found by the next: the response's `since` is the
 * cursor to pass back. A prompt is what the agent waits on NOW (the live session: a
 * terminal's `awaitingUser` / `waitingOn`, a chat's pending prompts), reported on every
 * wait until it is answered (`slay agent send`, `slay chat respond`), like `slay agent
 * wait` does for one task. An exit read from the history is confirmed against the live
 * agent where the hub can see it (a hub restart also ends open spans).
 *
 * Polled once a second: one indexed read plus the hub's session list; a chat's turn
 * status (a round trip to its computer) is read only for a chat that just settled, and
 * once per chat at the start for prompts already pending.
 */
import type { Request, Response } from 'express'
import { controlledBy, controlledSettles, type ControlledSettle } from '@slayzone/task/server'
import { isSessionBlocked } from '@slayzone/terminal-contracts'
import type { PtyInfo } from '@slayzone/terminal-contracts'
import type { RestApiDeps } from '../types'
import { isResolveFailure, resolveByIdPrefix } from '../resolve'
import { ChatRouteError, sendChatError, turnStatus, type ChatTarget } from '../chat/_chat'

export type ControlledOutcome = 'idle' | 'prompt' | 'error' | 'dead'

export interface ControlledEvent {
  taskId: string
  taskTitle: string
  outcome: ControlledOutcome
  /** When it settled (ISO, the hub's clock); for a prompt, when the wait saw it. */
  at: string
}

export interface ControlledWaitResult {
  /** Most urgent first: prompts, then errors and exits, then turn ends; each by time. */
  events: ControlledEvent[]
  /** Pass back as `since` to the next wait: nothing found is lost between waits. */
  since: string
  /** `timeout`: nothing settled in time (`events` is empty). */
  outcome: ControlledOutcome | 'timeout'
}

const POLL_MS = 1000
const URGENCY: Record<ControlledOutcome, number> = { prompt: 0, error: 1, dead: 1, idle: 2 }

/** The task's main agent as the hub sees it live; null when it cannot tell (standalone). */
type LiveAgent =
  | { kind: 'chat'; target: ChatTarget }
  | { kind: 'pty'; sessionId: string }
  | { kind: 'unknown' }

async function liveAgentOf(deps: RestApiDeps, taskId: string): Promise<LiveAgent> {
  if (!deps.chat) return { kind: 'unknown' }
  const launch = await deps.chat.launch(taskId).catch(() => null)
  if (!launch) return { kind: 'unknown' }
  if (launch.kind === 'chat')
    return {
      kind: 'chat',
      target: {
        taskId: launch.taskId,
        tabId: launch.tabId,
        sessionId: launch.sessionId,
        mode: launch.mode,
        isMain: true
      }
    }
  return deps.pty ? { kind: 'pty', sessionId: launch.sessionId } : { kind: 'unknown' }
}

export async function waitForControlled(
  deps: RestApiDeps,
  controllerId: string,
  opts: { since: string; timeoutMs: number; signal: AbortSignal }
): Promise<ControlledWaitResult> {
  const deadline = Date.now() + opts.timeoutMs
  const agents = new Map<string, LiveAgent>()
  const agentOf = async (taskId: string): Promise<LiveAgent> => {
    let a = agents.get(taskId)
    if (!a) {
      a = await liveAgentOf(deps, taskId)
      agents.set(taskId, a)
    }
    return a
  }
  const titles = new Map<string, string>()
  const titleOf = async (taskId: string): Promise<string> => {
    let t = titles.get(taskId)
    if (t === undefined) {
      const row = await deps.db.get<{ title: string }>('SELECT title FROM tasks WHERE id = ?', [
        taskId
      ])
      t = row?.title ?? ''
      titles.set(taskId, t)
    }
    return t
  }
  const chatPrompt = async (a: LiveAgent): Promise<boolean> => {
    if (a.kind !== 'chat' || !deps.chat) return false
    const status = await turnStatus(deps.chat, a.target).catch(() => null)
    return (status?.pendingRequestIds.length ?? 0) > 0
  }
  /** Whether an exit read from the history holds: the agent is not live now. */
  const exited = async (a: LiveAgent): Promise<boolean> => {
    if (a.kind === 'pty') return !deps.pty!.hasLivePty(a.sessionId)
    if (a.kind === 'chat' && deps.chat) {
      const status = await turnStatus(deps.chat, a.target).catch(() => null)
      return !status || status.state === 'dead' || status.state === 'not-spawned'
    }
    return true
  }

  // Chats already parked on a prompt: once, at the start (a chat that parks later
  // settles `idle` in the history and is checked then).
  const chatPrompted = new Set<string>()
  for (const taskId of await controlledBy(deps.db, controllerId)) {
    if (await chatPrompt(await agentOf(taskId))) chatPrompted.add(taskId)
  }

  for (;;) {
    const ids = await controlledBy(deps.db, controllerId)
    const now = new Date().toISOString()
    const byTask = new Map<string, ControlledEvent>()
    const put = (e: ControlledEvent): void => {
      const prev = byTask.get(e.taskId)
      if (!prev || URGENCY[e.outcome] < URGENCY[prev.outcome]) byTask.set(e.taskId, e)
    }

    // Prompts now: terminals from the session list, chats seen at the start.
    const ptys: PtyInfo[] = deps.pty ? await Promise.resolve(deps.pty.listPtys()) : []
    for (const taskId of ids) {
      const a = await agentOf(taskId)
      const blocked =
        a.kind === 'pty'
          ? ptys.some(
              (p) =>
                p.sessionId === a.sessionId &&
                deps.pty!.hasLivePty(p.sessionId) &&
                isSessionBlocked(p)
            )
          : chatPrompted.has(taskId)
      if (blocked) put({ taskId, taskTitle: await titleOf(taskId), outcome: 'prompt', at: now })
    }

    // Turn ends and exits after the cursor.
    let cursor = opts.since
    const settles: ControlledSettle[] = await controlledSettles(deps.db, controllerId, opts.since)
    for (const s of settles) {
      const a = await agentOf(s.taskId)
      if (s.state === 'dead' && !(await exited(a))) continue
      if (s.at > cursor) cursor = s.at
      let outcome: ControlledOutcome = s.state
      // A chat parked on a prompt reads idle: tell the two apart.
      if (s.state === 'idle' && (await chatPrompt(a))) outcome = 'prompt'
      put({ taskId: s.taskId, taskTitle: s.taskTitle, outcome, at: s.at })
    }

    if (byTask.size > 0) {
      const events = [...byTask.values()].sort(
        (x, y) => URGENCY[x.outcome] - URGENCY[y.outcome] || x.at.localeCompare(y.at)
      )
      return { events, since: cursor, outcome: events[0].outcome }
    }
    if (Date.now() >= deadline || opts.signal.aborted)
      return { events: [], since: opts.since, outcome: 'timeout' }
    await new Promise((r) => setTimeout(r, Math.min(POLL_MS, Math.max(0, deadline - Date.now()))))
  }
}

/** The route: `?since=<iso>` (default: now), `?timeout=<ms>` (as `/wait`). Always 200 with an outcome. */
export function controlledWaitHandler(deps: RestApiDeps, timeoutOf: (req: Request) => number) {
  return async (req: Request, res: Response): Promise<void> => {
    try {
      const task = await resolveByIdPrefix<{ id: string }>(
        deps.db,
        'tasks',
        String(req.params.id),
        'Task',
        'id'
      )
      if (isResolveFailure(task)) throw new ChatRouteError(task.status, task.error)
      if ((await controlledBy(deps.db, task.row.id)).length === 0)
        throw new ChatRouteError(
          400,
          'This task controls no tasks (slay tasks update <task> --controlled-by <this task>)'
        )
      const since =
        typeof req.query.since === 'string' && !Number.isNaN(Date.parse(req.query.since))
          ? new Date(req.query.since).toISOString()
          : new Date().toISOString()
      const abort = new AbortController()
      res.on('close', () => abort.abort())
      const result = await waitForControlled(deps, task.row.id, {
        since,
        timeoutMs: timeoutOf(req),
        signal: abort.signal
      })
      if (!abort.signal.aborted) res.json({ ok: true, data: result })
    } catch (err) {
      sendChatError(res, err)
    }
  }
}
