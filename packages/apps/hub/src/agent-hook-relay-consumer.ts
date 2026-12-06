import type { HookOrigin, RestApiDeps, TerminalStateBridge } from '@slayzone/api'
import { decideAgentNudge, decideAgentStop, getAuthGate, processAgentHook } from '@slayzone/api'
import {
  AGENT_HOOK_EVENT_NAME,
  agentHookFromWarmSchema,
  type AgentNudgeDecisionParams,
  type AgentNudgeDecisionResult,
  type AgentStopDecisionParams,
  type AgentStopDecisionResult
} from '@slayzone/computer-transport/shared'
import { REPORT_NUDGE_INTERVAL_MS, resolveAgentHook } from '@slayzone/terminal-contracts'
import { runWithSecurityContext } from '@slayzone/platform/security-log'

/**
 * Minimal slice of the hub computer gateway this consumer needs: subscribe to the
 * generic computer→hub `event` notification. Kept structural so the unit test can
 * drive it with a tiny fake instead of a full `createHubComputerGateway`.
 */
export interface AgentHookRelayGateway {
  events: {
    on(
      event: 'event',
      listener: (payload: { computerId: string; name: string; payload?: unknown }) => void
    ): void
  }
}

/**
 * The user a computer reports as: its owner (`computers.owner_user_id`), or null for
 * an unowned or unknown computer. `computerId` is the gateway's authenticated
 * connection id (hub-gateway.ts), never a field of the relayed payload.
 */
export async function computerOwnerOf(
  db: RestApiDeps['db'],
  computerId: string
): Promise<string | null> {
  const row = await db.get<{ owner_user_id: string | null }>(
    'SELECT owner_user_id FROM computers WHERE id = ?',
    [computerId]
  )
  return row?.owner_user_id ?? null
}

/**
 * Wire the hub-side consumer for computer-RELAYED agent hooks (hub/computer split).
 *
 * A computer-routed pty posts its lifecycle hook to the COMPUTER's OWN loopback
 * `/api/agent-hook`; the computer forwards the raw envelope to the hub over its
 * authenticated ws channel as a generic `event` with `name: 'agent-hook'`. This
 * feeds that envelope through the SAME `processAgentHook` authority the local
 * loopback HTTP route uses — identical field resolution, state machine, prompt
 * capture, and conversation-id persistence — so a remote hook and a local hook
 * are byte-for-byte equivalent from the server's point of view.
 *
 * On a hub with login (T-18) the event is reported AS THE COMPUTER'S OWNER: it is
 * processed under that user's security context (its refresh pings reach only their
 * streams), and `processAgentHook` drops — with one audit line — an event naming a
 * task or session that owner may not touch. So a computer reports only for the
 * sessions it runs for its owner, and an unowned computer for nobody. Without login
 * (the desktop app's hub) nothing is looked up: as before.
 *
 * Extracted from the composition root so it is directly unit-testable (the
 * composition root's async gateway init is not). Best-effort by contract: a
 * non-matching event is ignored, and a malformed/failing relayed hook must NEVER
 * throw out of the gateway's event loop (that would destabilize every computer).
 */
export function attachAgentHookRelayConsumer(
  gateway: AgentHookRelayGateway,
  deps: RestApiDeps,
  bridge: TerminalStateBridge | undefined
): void {
  gateway.events.on('event', (evt) => {
    if (evt.name !== AGENT_HOOK_EVENT_NAME) return
    void relayAgentHook(evt.computerId, evt.payload, deps, bridge).catch(() => {
      /* best-effort — a relayed hook never destabilizes the gateway */
    })
  })
}

/**
 * What the computer itself says about the event: `fromWarm` (computer-transport
 * `agentHookFromWarmSchema`) when it came from a warm agent the computer holds or
 * held unadopted. A malformed claim counts as none.
 */
function originOf(payload: unknown): HookOrigin | undefined {
  const claim =
    payload && typeof payload === 'object'
      ? (payload as { fromWarm?: unknown }).fromWarm
      : undefined
  const parsed = agentHookFromWarmSchema.safeParse(claim)
  return parsed.success ? { warmId: parsed.data.warmId } : undefined
}

/** One relayed envelope, reported as the computer's owner on a hub with login. */
export async function relayAgentHook(
  computerId: string,
  payload: unknown,
  deps: RestApiDeps,
  bridge: TerminalStateBridge | undefined
): ReturnType<typeof processAgentHook> {
  const origin = originOf(payload)
  if (!getAuthGate()) return processAgentHook(payload, deps, bridge, undefined, origin)
  const owner = await computerOwnerOf(deps.db, computerId)
  return runWithSecurityContext({ actor: owner, ip: null, route: 'computer agent-hook' }, () =>
    processAgentHook(payload, deps, bridge, { userId: owner, computerId }, origin)
  )
}

/**
 * `agentHook.stopDecision` (computer-transport frames.ts): the report-before-you-stop
 * gate for a Stop hook a computer relays, before its loopback answers the agent. Same
 * hook shape and trust model as {@link relayAgentHook}: on a hub with login it is
 * decided for the computer's owner, and the computer's `fromWarm` claim marks a
 * warm agent's hook (never blocked). The turn is timed by the computer (`turnAgeMs`).
 */
export async function relayAgentStopDecision(
  computerId: string,
  params: AgentStopDecisionParams,
  deps: Pick<RestApiDeps, 'db'>
): Promise<AgentStopDecisionResult> {
  const hook = resolveAgentHook(params.hook)
  if (!hook) return { output: null }
  const warmId = originOf(params.hook)?.warmId
  const reporter = getAuthGate()
    ? { userId: await computerOwnerOf(deps.db, computerId), computerId }
    : undefined
  const output = await decideAgentStop(hook, deps, params.turnAgeMs, {
    ...(reporter ? { reporter } : {}),
    ...(warmId ? { warmId } : {})
  })
  return { output }
}

/**
 * `agentHook.nudgeDecision` (computer-transport frames.ts): the mid-turn report nudge
 * for a PostToolUse hook a computer relays, asked when its turn clock says the session
 * is due. Same trust model as {@link relayAgentStopDecision}; the turn is timed by the
 * computer (`turnAgeMs`).
 */
export async function relayAgentNudgeDecision(
  computerId: string,
  params: AgentNudgeDecisionParams,
  deps: Pick<RestApiDeps, 'db'>
): Promise<AgentNudgeDecisionResult> {
  const hook = resolveAgentHook(params.hook)
  if (!hook) return { output: null, recheckInMs: REPORT_NUDGE_INTERVAL_MS }
  const warmId = originOf(params.hook)?.warmId
  const reporter = getAuthGate()
    ? { userId: await computerOwnerOf(deps.db, computerId), computerId }
    : undefined
  const decision = await decideAgentNudge(hook, deps, params.turnAgeMs, {
    ...(reporter ? { reporter } : {}),
    ...(warmId ? { warmId } : {})
  })
  return { output: decision.output, recheckInMs: Math.round(decision.recheckInMs) }
}
