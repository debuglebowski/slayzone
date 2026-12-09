/**
 * What a chat tab waits on the user for, in the shape a terminal agent publishes
 * (`'waiting-on'` → `pty.onWaitingOn`, `pty.sessionList`): `awaitingUser` (the main
 * loop is parked on a prompt) and `waitingOn` (which prompt, and the subagents with
 * one of their own). Source: the tab's pending `permission-request` prompts — the
 * same set that parks the turn and gates the queue — never the transcript's text.
 */
import type { AgentEvent, AgentWaitingOn } from '@slayzone/terminal-contracts'

/** Codex asks for MCP input with this server request (`codex-chat-session.ts`).
 *  Claude chat answers MCP elicitations itself (`host-control-request`). */
const CODEX_ELICITATION = 'mcpServer/elicitation/request'

/** One prompt the agent is parked on, as recorded when it arrived. */
export type PendingPrompt = (
  | { kind: 'permission'; toolName: string | null }
  | { kind: 'elicitation'; server?: string }
) & {
  /** Epoch ms the prompt was saved. */
  since: number
  /** The subagent that raised it (claude `agent_id`, a codex sub-agent thread's
   *  spawning call); absent = the main loop. */
  subagent?: string
}

/** The published pair. `waitingOn` absent = nothing (never `{}`). */
export interface ChatWaiting {
  waitingOn?: AgentWaitingOn
  awaitingUser: boolean
}

export const NOT_WAITING: ChatWaiting = { awaitingUser: false }

/** Record a `permission-request` (claude `can_use_tool`, any codex approval /
 *  question / elicitation) saved at `at`. */
export function pendingPromptOf(
  event: Extract<AgentEvent, { kind: 'permission-request' }>,
  at: number
): PendingPrompt {
  const subagent = event.agentId || event.parentToolUseId
  const base = { since: at, ...(subagent ? { subagent } : {}) }
  if (event.toolName === CODEX_ELICITATION)
    return {
      kind: 'elicitation',
      ...(event.mcpServer?.name ? { server: event.mcpServer.name } : {}),
      ...base
    }
  return { kind: 'permission', toolName: event.toolName || null, ...base }
}

/**
 * The tab's waiting pair from its pending prompt ids (oldest first) and what was
 * recorded of each. A main-loop prompt blocks the agent (`awaitingUser`); the
 * oldest main-loop permission / elicitation is named. A pending id with no record
 * still reads as the main loop blocked: a prompt the user must answer is never
 * hidden for want of its details.
 */
export function chatWaitingOf(
  pendingIds: readonly string[],
  prompts: ReadonlyMap<string, PendingPrompt>
): ChatWaiting {
  let awaitingUser = false
  const waitingOn: AgentWaitingOn = {}
  const subagents: string[] = []
  const main: PendingPrompt[] = []
  for (const id of pendingIds) {
    const prompt = prompts.get(id)
    if (!prompt) {
      awaitingUser = true
      continue
    }
    if (prompt.subagent) {
      if (!subagents.includes(prompt.subagent)) subagents.push(prompt.subagent)
      continue
    }
    awaitingUser = true
    main.push(prompt)
  }
  main.sort((a, b) => a.since - b.since)
  for (const prompt of main) {
    if (prompt.kind === 'permission' && !waitingOn.permission)
      waitingOn.permission = { toolName: prompt.toolName, since: prompt.since }
    if (prompt.kind === 'elicitation' && !waitingOn.elicitation)
      waitingOn.elicitation = {
        ...(prompt.server ? { server: prompt.server } : {}),
        since: prompt.since
      }
  }
  if (subagents.length > 0) waitingOn.subagents = subagents
  return Object.keys(waitingOn).length > 0 ? { waitingOn, awaitingUser } : { awaitingUser }
}

/** Same published facts (both built in one fixed key order by `chatWaitingOf`). */
export function sameChatWaiting(a: ChatWaiting, b: ChatWaiting): boolean {
  return JSON.stringify(a) === JSON.stringify(b)
}
