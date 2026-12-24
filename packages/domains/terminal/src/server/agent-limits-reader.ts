import { agentLimits, type AgentLimit, type ProviderUsage } from '@slayzone/terminal-contracts'

/** A new task waits at most this long for fresh usage. */
const MAX_WAIT_MS = 1_500

/**
 * Reads agents' usage limits for picking one, without holding the caller up: usage that
 * is slow or fails is answered from the last one read (its passed resets still count),
 * and with none yet, as unknown. A slow read keeps running and serves the next call.
 */
export function createAgentLimitsReader<Db>(
  fetchUsage: (db: Db) => Promise<ProviderUsage[]>,
  maxWaitMs: number = MAX_WAIT_MS
): (db: Db, agentIds: readonly string[]) => Promise<Record<string, AgentLimit>> {
  let last: ProviderUsage[] = []
  return async (db, agentIds) => {
    let timer: ReturnType<typeof setTimeout> | undefined
    const fresh = fetchUsage(db).then(
      (usage) => {
        last = usage
      },
      // The usage fetch records its own failures.
      () => undefined
    )
    await Promise.race([
      fresh,
      new Promise<void>((resolve) => {
        timer = setTimeout(resolve, maxWaitMs)
      })
    ])
    clearTimeout(timer)
    return agentLimits(agentIds, last)
  }
}
