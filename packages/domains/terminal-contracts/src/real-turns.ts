import { chatBaseMode } from './types'

/**
 * Agents whose main-agent states come only from turns the agent really runs, never
 * from its process starting, resuming or redrawing: claude, terminal (`claude-code`)
 * and chat (`claude-chat`). A terminal claude is fully hook-driven — `running` only
 * from its UserPromptSubmit / PreToolUse hooks, `idle` from Stop (`HOOK_DRIVEN_MODES`);
 * a chat claude opens a turn only when a message is written to it or the CLI starts
 * one itself (`opensAgentTurn` in the chat transport), never at spawn or resume. A spawn / resume settles `starting → idle` and is no turn either way.
 *
 * So a claude turn needs no proof of user input to count (`@slayzone/task` attention.ts):
 * one the agent starts by itself — woken by a finished background job — or one after
 * an app restart (the user-input marks live in memory) is as real as a typed prompt.
 * Every other agent keeps that gate: their states also come from output heuristics or
 * from hooks not vetted against spawn / resume noise.
 */
const REAL_TURN_MODES: ReadonlySet<string> = new Set(['claude-code', 'claude-chat'])

/** Whether every `running` of this agent mode's main agent is a real turn. */
export function reportsOnlyRealTurns(mode: string | null | undefined): boolean {
  return !!mode && REAL_TURN_MODES.has(chatBaseMode(mode) ?? mode)
}
