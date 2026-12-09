const AGENT_IDS = ['claude-code', 'codex', 'gemini', 'antigravity', 'opencode'] as const
export type HookAgentId = (typeof AGENT_IDS)[number]
export interface ResolvedAgentHook {
  agentId: HookAgentId
  mode: string
  hookEvent: string
  taskId?: string
  sessionId?: string
  spawnToken?: string
  /** The agent's own terminal tab (hook context). Routes the event to that tab's
   *  PTY; never provenance — the spawn token names the spawn, its row the tab. */
  tabId?: string
  source?: string
  cwd?: string
  raw?: unknown
  releaseChannel?: string
  /**
   * The computer's key for the warm (pre-booted) process that fired this hook, stamped
   * into the context at warm spawn (`stampWarmHookContext`). Agent-supplied, so only
   * the computer that stamped it may act on it — it is never relayed to the hub
   * (`sanitizeAgentHook`); the computer asserts warm origin itself instead.
   */
  warmId?: string
}
const record = (v: unknown): Record<string, unknown> | undefined =>
  v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : undefined
const str = (v: unknown) => (typeof v === 'string' ? v : undefined)
/** Shared parser for legacy flat hooks, context envelopes and argv-based agents. */
export function resolveAgentHook(input: unknown): ResolvedAgentHook | null {
  const body = record(input)
  if (!body) return null
  const ctx = record(body.ctx),
    agent = body.agentId ?? ctx?.agentId
  if (!AGENT_IDS.includes(agent as HookAgentId)) return null
  let raw = record(body.raw)
  const arg = str(body.arg),
    argJson = arg?.trimStart().startsWith('{')
  if (!raw && argJson) {
    try {
      raw = record(JSON.parse(arg!))
    } catch {
      // An invalid JSON argument is not a usable raw hook envelope.
    }
  }
  const hookEvent =
    str(body.hookEvent) ??
    (!argJson && arg ? arg : undefined) ??
    str(raw?.hook_event_name) ??
    str(raw?.type)
  if (!hookEvent) return null
  return {
    agentId: agent as HookAgentId,
    mode: str(ctx?.mode) || String(agent),
    hookEvent,
    taskId: str(body.taskId) ?? str(ctx?.taskId),
    sessionId: str(body.sessionId) ?? str(raw?.session_id) ?? str(raw?.conversationId),
    spawnToken: str(ctx?.spawnToken),
    tabId: str(ctx?.tabId),
    source: str(raw?.source),
    cwd: str(body.cwd) ?? str(raw?.cwd),
    raw: raw ?? body.raw,
    releaseChannel: str(ctx?.releaseChannel),
    warmId: str(ctx?.warmId)
  }
}

/** The env var carrying the opaque hook identity blob (see mcp-env.ts). */
const HOOK_CONTEXT_ENV = 'SLAYZONE_AGENT_HOOK_CONTEXT'

/**
 * Stamp a warm process's id (`warmId`) into its hook identity blob, so the computer
 * running it can tell its hooks from those of any later process booted with the
 * same task id (a warm agent killed at claim is replaced by a cold one under that id).
 * Returns the env with the stamp — the input is not mutated — and the task id the
 * agent boots with. No context (a hook-incapable mode) or a malformed one: the env is
 * returned as given and nothing can be attributed.
 */
export function stampWarmHookContext<E extends Record<string, string> | undefined>(
  env: E,
  warmId: string
): { env: E; bootTaskId?: string } {
  const blob = env?.[HOOK_CONTEXT_ENV]
  if (!blob) return { env }
  let ctx: Record<string, unknown> | undefined
  try {
    ctx = record(JSON.parse(blob))
  } catch {
    return { env }
  }
  if (!ctx) return { env }
  const bootTaskId = str(ctx.taskId)
  return {
    env: { ...env, [HOOK_CONTEXT_ENV]: JSON.stringify({ ...ctx, warmId }) },
    ...(bootTaskId ? { bootTaskId } : {})
  }
}
/** Preserve lifecycle facts. Prompt text, tool arguments and tool output stay local. */
export function sanitizeAgentHook(hook: ResolvedAgentHook) {
  const r = record(hook.raw) ?? {},
    raw: Record<string, unknown> = {}
  // `notification_type` / `mcp_server_name`: what the agent waits on (agent-tree
  // `waitingOn`). Never `message` / `title` / `url` — those are content.
  for (const key of [
    'tool_name',
    'agent_id',
    'agent_type',
    'source',
    'notification_type',
    'mcp_server_name'
  ])
    if (typeof r[key] === 'string') raw[key] = r[key]
  if (typeof r.stop_hook_active === 'boolean') raw.stop_hook_active = r.stop_hook_active
  if (['Bash', 'Monitor', 'TaskStop', 'KillShell'].includes(String(r.tool_name))) {
    const input = record(r.tool_input),
      response = record(r.tool_response),
      safeInput: Record<string, unknown> = {},
      safeResponse: Record<string, unknown> = {}
    for (const key of ['task_id', 'shell_id'])
      if (typeof input?.[key] === 'string') safeInput[key] = input[key]
    // Monitor stdout is a pipe; its command is needed transiently for liveness probes.
    // The hub must never log or persist this lifecycle payload.
    if (r.tool_name === 'Monitor' && typeof input?.command === 'string')
      safeInput.command = input.command
    for (const key of ['task_id', 'taskId', 'backgroundTaskId'])
      if (typeof response?.[key] === 'string') safeResponse[key] = response[key]
    if (Object.keys(safeInput).length) raw.tool_input = safeInput
    if (Object.keys(safeResponse).length) raw.tool_response = safeResponse
  }
  return {
    agentId: hook.agentId,
    hookEvent: hook.hookEvent,
    taskId: hook.taskId,
    sessionId: hook.sessionId,
    cwd: hook.cwd,
    ctx: {
      mode: hook.mode,
      spawnToken: hook.spawnToken,
      tabId: hook.tabId,
      releaseChannel: hook.releaseChannel
    },
    raw
  }
}
export function agentHookPrompt(hook: ResolvedAgentHook): string | null {
  if (
    hook.hookEvent
      .trim()
      .toLowerCase()
      .replace(/[_\-\s]/g, '') !== 'userpromptsubmit'
  )
    return null
  const raw = record(hook.raw)
  if (!raw) return null
  for (const key of ['prompt', 'user_prompt', 'userPrompt', 'message', 'input', 'text']) {
    const v = raw[key]
    if (typeof v === 'string' && v.trim()) return v
  }
  return null
}
