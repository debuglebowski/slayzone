import type { RestApiDeps } from '@slayzone/api'
import { AGENT_REPORTS_EVENT_NAME } from '@slayzone/computer-transport/shared'
import { reportInput } from '@slayzone/task-contracts'
import { addReport, askIdByHookKey, ReportError } from '@slayzone/task/server'
import type { AgentHookRelayGateway } from './agent-hook-relay-consumer.js'

/**
 * Agent reports a computer derived from hooks (`agent-reports` events; the computer's
 * `handlers/agent-reports.ts`): an agent's TodoWrite, AskUserQuestion, permission
 * prompts and MCP elicitations, stored as reports by `hook`. An answer names its ask by
 * the hook key (`payload.hookKey`), and is not delivered back: the agent already has
 * it. Same trust model as relayed hooks (agent-hook-relay-consumer.ts): only an
 * enrolled computer reaches this channel.
 *
 * Stored one event at a time, in the order they came: an ask's answer may follow it
 * within moments (a prompt the agent left at once), and must find it stored.
 */
export function attachAgentReportsRelayConsumer(
  gateway: AgentHookRelayGateway,
  deps: Pick<RestApiDeps, 'db' | 'notifyRenderer'>
): void {
  let queue: Promise<unknown> = Promise.resolve()
  gateway.events.on('event', (evt) => {
    if (evt.name !== AGENT_REPORTS_EVENT_NAME) return
    queue = queue.then(() =>
      storeRelayedReports(evt.payload, deps).catch(() => {
        /* best-effort: a relayed report never destabilizes the gateway */
      })
    )
  })
}

export async function storeRelayedReports(
  payload: unknown,
  deps: Pick<RestApiDeps, 'db' | 'notifyRenderer'>
): Promise<number> {
  const p = payload as { taskId?: unknown; agentId?: unknown; reports?: unknown } | null
  if (!p || typeof p.taskId !== 'string' || !Array.isArray(p.reports)) return 0
  const taskId = p.taskId
  const task = await deps.db.get<{ id: string }>('SELECT id FROM tasks WHERE id = ?', [taskId])
  if (!task) return 0
  const author = { type: 'hook' as const, id: typeof p.agentId === 'string' ? p.agentId : null }
  let stored = 0
  for (const raw of p.reports.slice(0, 50)) {
    const parsed = reportInput.safeParse(raw)
    if (!parsed.success) continue
    const input = { ...parsed.data }
    if (input.type === 'answer' && !input.ref) {
      const key = input.payload?.hookKey
      const ref = typeof key === 'string' ? await askIdByHookKey(deps.db, taskId, key) : null
      if (!ref) continue
      input.ref = ref
    }
    try {
      await addReport(deps.db, taskId, input, author)
      stored++
    } catch (err) {
      // Already answered (e.g. from the app first), or a stale ask: nothing to store.
      if (!(err instanceof ReportError)) throw err
    }
  }
  if (stored > 0) deps.notifyRenderer({ taskIds: [taskId] })
  return stored
}
