import type { RestApiDeps } from '@slayzone/api'
import { AGENT_FINDINGS_EVENT_NAME } from '@slayzone/computer-transport/shared'
import { recordFindings } from '@slayzone/task/server'
import type { AgentHookRelayGateway } from './agent-hook-relay-consumer.js'

/**
 * Task findings a computer derived from hooks (`agent-findings` events; the computer's
 * `handlers/agent-findings.ts`): git work an agent did outside SlayZone, such as a PR it
 * opened. Stored once per (task, kind, key) by `recordFindings`, which validates each
 * against `findingInput`; a new one refreshes the task (its badge). Same trust model as
 * relayed reports (agent-reports-relay-consumer.ts): only an enrolled computer reaches
 * this channel.
 */
export function attachAgentFindingsRelayConsumer(
  gateway: AgentHookRelayGateway,
  deps: Pick<RestApiDeps, 'db' | 'notifyRenderer'>
): void {
  let queue: Promise<unknown> = Promise.resolve()
  gateway.events.on('event', (evt) => {
    if (evt.name !== AGENT_FINDINGS_EVENT_NAME) return
    queue = queue.then(() =>
      storeRelayedFindings(evt.payload, deps).catch(() => {
        /* best-effort: a relayed finding never destabilizes the gateway */
      })
    )
  })
}

export async function storeRelayedFindings(
  payload: unknown,
  deps: Pick<RestApiDeps, 'db' | 'notifyRenderer'>
): Promise<number> {
  const p = payload as { taskId?: unknown; findings?: unknown } | null
  if (!p || typeof p.taskId !== 'string' || !Array.isArray(p.findings)) return 0
  const added = await recordFindings(deps.db, p.taskId, p.findings)
  if (added > 0) deps.notifyRenderer({ taskIds: [p.taskId], kinds: ['findings'] })
  return added
}
