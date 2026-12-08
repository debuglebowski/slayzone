/** Computer-local hook capture. Only lifecycle facts cross the authenticated hub link. */
import http from 'node:http'
import {
  AGENT_HOOK_OUTPUT_CONTENT_TYPE,
  createAgentTurnClock,
  isGatedNudge,
  isGatedStop,
  REPORT_NUDGE_INTERVAL_MS,
  resolveAgentHook,
  sanitizeAgentHook,
  type ResolvedAgentHook
} from '@slayzone/terminal-contracts'
import {
  AGENT_HOOK_EVENT_NAME,
  AGENT_REPORTS_EVENT_NAME,
  AGENT_FINDINGS_EVENT_NAME,
  ComputerNotificationMethods,
  ComputerToHubMethods,
  agentStopDecisionResultSchema,
  agentNudgeDecisionResultSchema,
  type AgentHookFromWarm
} from '@slayzone/computer-transport/shared'
import type { HandlerContext } from './types'
import { createHookReportsMemory, reportsFromHook } from './agent-reports'
import {
  branchSwitchFromHook,
  createBranchMemory,
  createWorktreeMemory,
  findingsFromHook,
  urlsFromHook,
  gitBranchReader,
  gitWorktreeLister,
  worktreesFromHook,
  type HookFinding,
  type LinkedWorktrees
} from './agent-findings'

/** Loopback path the overlaid SLAYZONE_AGENT_HOOK_URL points at. */
const AGENT_HOOK_PATH = '/api/agent-hook'

/** Cap the body we buffer — a SessionStart payload can carry the full tool list,
 *  but anything past ~2 MiB is not a real hook and we drop it rather than buffer
 *  unbounded. Mirrors the server route's generous-but-bounded 1mb+ limit. */
const MAX_BODY_BYTES = 2 * 1024 * 1024

/**
 * How long a Stop hook waits for the hub's report-before-you-stop decision. Inside
 * notify.sh's 5 s curl budget; past it the agent simply stops (no block).
 */
const STOP_DECISION_TIMEOUT_MS = 3_000

export interface AgentHookServer {
  /** `http://127.0.0.1:<port>/api/agent-hook` — inject as SLAYZONE_AGENT_HOOK_URL. */
  url: string
  /** Stop the listener (called on computer shutdown). */
  close(): Promise<void>
}

/**
 * Start the computer's loopback agent-hook relay. Binds `127.0.0.1:0` (ephemeral
 * port) so it never collides, and resolves once the port is bound.
 */
export function createAgentHookServer(
  ctx: HandlerContext,
  onHook?: (hook: ResolvedAgentHook) => unknown | Promise<unknown>,
  /**
   * The warm (unadopted) process this computer holds that `hook` came from, or null
   * (pty handlers' `warmHookOrigin`). Relayed as `fromWarm`: the hub may have forgotten
   * that agent (killed it, or restarted), and drops such a hook quietly. Computed here,
   * before the event is journaled, so a replay after reconnect still carries it.
   */
  warmOriginOf?: (hook: ResolvedAgentHook) => string | null,
  /**
   * `now`: the turn clock's time source (tests step through the nudge window).
   * `linkedWorktrees`: the tasks this computer's worktrees belong to (task findings
   * never offer a worktree a task already links).
   */
  opts: { now?: () => number; linkedWorktrees?: LinkedWorktrees } = {}
): Promise<AgentHookServer> {
  // Each task's last todo list (a TodoWrite reports only what changed), and the
  // native prompts each agent still shows (closed when it moves on).
  const reportsMemory = createHookReportsMemory()
  // The branch each agent's folder was on (task findings: a branch switch).
  const branchMemory = createBranchMemory()
  // The worktrees each agent's repo had when its turn began (task findings).
  const worktreeMemory = createWorktreeMemory()
  const linkedWorktrees: LinkedWorktrees = opts.linkedWorktrees ?? (async () => ({}))
  // When each session's current turn began (its latest UserPromptSubmit), on THIS
  // computer's clock: the hub is sent the turn's age, so skew cannot matter.
  const turnClock = createAgentTurnClock(opts.now ? { now: opts.now } : {})
  /**
   * The hub's report-before-you-stop decision (terminal-contracts agent-stop-gate.ts)
   * as the hook output body to hand the agent, or null. Offline, slow, or a hub from
   * before the gate (method not found): null — the agent stops as it always did.
   */
  const stopDecision = async (hook: unknown, turnAgeMs: number): Promise<string | null> => {
    if (!ctx.dialer.request) return null
    try {
      const result = agentStopDecisionResultSchema.safeParse(
        await ctx.dialer.request(
          ComputerToHubMethods.agentStopDecision,
          { hook, turnAgeMs },
          STOP_DECISION_TIMEOUT_MS
        )
      )
      return result.success && result.data.output ? JSON.stringify(result.data.output) : null
    } catch {
      return null
    }
  }
  /**
   * The hub's mid-turn report nudge (terminal-contracts agent-stop-gate.ts) as the hook
   * output body to hand the agent, or null; the turn clock is deferred by the hub's
   * `recheckInMs` (a full window when the hub is offline, slow, or from before the
   * nudge), so the per-tool hot path asks at most once per window.
   */
  const nudgeDecision = async (
    hook: ResolvedAgentHook,
    relayed: unknown,
    turnAgeMs: number
  ): Promise<string | null> => {
    let recheckInMs = REPORT_NUDGE_INTERVAL_MS
    let body: string | null = null
    try {
      if (ctx.dialer.request) {
        const result = agentNudgeDecisionResultSchema.safeParse(
          await ctx.dialer.request(
            ComputerToHubMethods.agentNudgeDecision,
            { hook: relayed, turnAgeMs },
            STOP_DECISION_TIMEOUT_MS
          )
        )
        if (result.success) {
          recheckInMs = result.data.recheckInMs
          body = result.data.output ? JSON.stringify(result.data.output) : null
        }
      }
    } catch {
      body = null
    }
    turnClock.deferNudge(hook, recheckInMs)
    return body
  }
  const server = http.createServer((req, res) => {
    // Only the hook path + POST are meaningful; everything else is a fast 404.
    if (req.method !== 'POST' || (req.url ?? '').split('?')[0] !== AGENT_HOOK_PATH) {
      res.writeHead(404).end()
      return
    }

    const chunks: Buffer[] = []
    let total = 0
    let aborted = false
    req.on('data', (c: Buffer) => {
      if (aborted) return
      total += c.length
      if (total > MAX_BODY_BYTES) {
        aborted = true
        // Still answer 200 (fire-and-forget contract) but skip the relay.
        res.writeHead(200, { 'content-type': 'application/json' }).end('{}')
        req.destroy()
        return
      }
      chunks.push(c)
    })
    req.on('end', async () => {
      if (aborted) return

      const bodyText = Buffer.concat(chunks).toString('utf8')
      // Parse locally; malformed bodies never cross the hub link.
      let payload: unknown
      try {
        payload = bodyText.length > 0 ? JSON.parse(bodyText) : {}
      } catch {
        payload = bodyText
      }
      const hook = resolveAgentHook(payload)
      if (!hook) {
        res.writeHead(200, { 'content-type': 'application/json' }).end('{}')
        return
      }
      turnClock.observe(hook)
      try {
        await onHook?.(hook)
      } catch {
        if (!res.writableEnded && !res.destroyed)
          res
            .writeHead(503, { 'content-type': 'application/json' })
            .end('{"error":"Local prompt storage unavailable"}')
        return
      }
      // A Stop the gate may block, in a turn this computer saw begin, or a PostToolUse
      // whose turn is due a report nudge: the agent waits for the hub's decision. Every
      // other hook is answered at once, as always.
      const gatedStop = isGatedStop(hook)
      const nudge = !gatedStop && isGatedNudge(hook) && turnClock.nudgeDue(hook)
      // Deferred now, so concurrent tool hooks of the same turn do not ask again.
      if (nudge) turnClock.deferNudge(hook, STOP_DECISION_TIMEOUT_MS)
      const turnAgeMs = gatedStop || nudge ? turnClock.ageMs(hook) : null
      const answer = (body: string | null): void => {
        if (res.writableEnded || res.destroyed) return
        if (body) res.writeHead(200, { 'content-type': AGENT_HOOK_OUTPUT_CONTENT_TYPE }).end(body)
        else res.writeHead(200, { 'content-type': 'application/json' }).end('{}')
      }
      if (turnAgeMs === null) answer(null)
      let relayed: Record<string, unknown> | null = null
      try {
        const warmId = warmOriginOf?.(hook) ?? null
        const fromWarm: AgentHookFromWarm | null = warmId ? { warmId } : null
        relayed = { ...sanitizeAgentHook(hook), ...(fromWarm ? { fromWarm } : {}) }
        ctx.dialer.notify(ComputerNotificationMethods.event, {
          name: AGENT_HOOK_EVENT_NAME,
          payload: relayed
        })
      } catch {
        ctx.log('agent-hook relay failed')
      }
      // The agent's own questions, prompts and todo tools, as reports (./agent-reports).
      try {
        const reports = reportsFromHook(hook, reportsMemory)
        if (reports.length > 0 && hook.taskId)
          ctx.dialer.notify(ComputerNotificationMethods.event, {
            name: AGENT_REPORTS_EVENT_NAME,
            payload: { taskId: hook.taskId, agentId: hook.agentId, reports }
          })
      } catch {
        ctx.log('agent-reports relay failed')
      }
      // Git work the agent did outside SlayZone (a PR it opened, a branch switch), as
      // findings. The branch is read with git, so it never holds up the answer.
      const relayFindings = (findings: HookFinding[]): void => {
        if (findings.length > 0 && hook.taskId)
          ctx.dialer.notify(ComputerNotificationMethods.event, {
            name: AGENT_FINDINGS_EVENT_NAME,
            payload: { taskId: hook.taskId, findings }
          })
      }
      try {
        const opened = findingsFromHook(hook)
        const printed = urlsFromHook(
          hook,
          opened.flatMap((f) => (f.kind === 'pr' ? [f.payload.url] : []))
        )
        relayFindings([...opened, ...printed])
      } catch {
        ctx.log('agent-findings relay failed')
      }
      void branchSwitchFromHook(hook, branchMemory, gitBranchReader)
        .then(relayFindings)
        .catch(() => ctx.log('agent-findings branch read failed'))
      void worktreesFromHook(hook, worktreeMemory, gitWorktreeLister, linkedWorktrees)
        .then(relayFindings)
        .catch(() => ctx.log('agent-findings worktree read failed'))
      if (turnAgeMs !== null && nudge)
        answer(relayed ? await nudgeDecision(hook, relayed, turnAgeMs) : null)
      else if (turnAgeMs !== null) answer(relayed ? await stopDecision(relayed, turnAgeMs) : null)
    })
    req.on('error', () => {
      if (!res.headersSent) res.writeHead(200, { 'content-type': 'application/json' }).end('{}')
    })
  })

  return new Promise<AgentHookServer>((resolve, reject) => {
    server.on('error', reject)
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address()
      const port = typeof addr === 'object' && addr ? addr.port : 0
      ctx.log('agent-hook loopback relay listening', { port })
      resolve({
        url: `http://127.0.0.1:${port}${AGENT_HOOK_PATH}`,
        close: () =>
          new Promise<void>((r) => {
            server.close(() => r())
          })
      })
    })
  })
}
