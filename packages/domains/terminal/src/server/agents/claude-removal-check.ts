/**
 * Claude Code's removal check: the safety check that asks before a Bash
 * command that might delete something it can't vet (its `dangerousRemoval`
 * circuit breaker — an unparsable line, rm on a variable or `$(…)`, a glob
 * after `cd`, a `bash -c` script running rm). Every permission mode asks,
 * bypass included.
 *
 * In the terminal, an unanswered removal check in bypass or auto mode is
 * declined after 2 minutes so an unattended session doesn't stall (Claude Code
 * 2.1.337, `tengu_splendid_horizon`: `timeoutMs` 120000). Chat gets the same
 * from `ClaudeSessionDriver`; the stdio prompt protocol doesn't carry the
 * breaker, so the ask is recognised by its reason.
 *
 * @module agents/claude-removal-check
 */

/** How long the terminal waits before declining an unanswered removal check. */
export const REMOVAL_CHECK_TIMEOUT_MS = 120_000

/** Modes in which the terminal declines an unanswered removal check. */
export const REMOVAL_CHECK_TIMEOUT_MODES: ReadonlySet<string> = new Set([
  'bypassPermissions',
  'auto'
])

/** Reason types of the CLI's own checks (a single command, or a compound one's parts). */
const SAFETY_CHECK_TYPES = new Set(['safetyCheck', 'subcommandResults'])

/**
 * Every reason the removal check gives (Claude Code 2.1.337): `Dangerous <op>
 * operation …` for a vetted target, the unparsable-line wording, and the two
 * unchecked `shell -c` scripts.
 */
const REMOVAL_REASONS = [
  /\bDangerous \S+ operation\b/,
  /can't rule out a dangerous removal/,
  /This shell -c script runs rm and could not be checked/,
  /A permission rule denies a command in this shell -c script/
]

/** Whether a `can_use_tool` ask is Claude Code's removal check. */
export function isClaudeRemovalCheck(
  decisionReasonType: string | undefined,
  decisionReason: string | undefined
): boolean {
  if (!decisionReasonType || !SAFETY_CHECK_TYPES.has(decisionReasonType)) return false
  if (!decisionReason) return false
  return REMOVAL_REASONS.some((re) => re.test(decisionReason))
}

/**
 * What the agent reads when nobody answered in time. Same instructions as the
 * terminal's own timeout message: nothing ran, don't work around the check,
 * rewrite only what deletes nothing.
 */
export function removalCheckTimeoutMessage(decisionReason: string | undefined): string {
  return [
    'Nobody answered the permission prompt for this command within 2 minutes, so SlayZone declined it (the same timeout Claude Code applies in the terminal). This was a built-in Claude Code safety check, not a decision by the user.',
    'The command was NOT run; do not claim it succeeded.',
    'If the command deletes nothing, send it again in plain syntax that bash and zsh both read.',
    'If it deletes or empties anything, do not work around the check by splitting, scripting, or re-issuing the removal through another tool or shell: finish the rest of the task without it, tell the user what you wanted to delete and why, and leave the removal to them.',
    ...(decisionReason ? [`What Claude Code flagged: ${decisionReason}`] : [])
  ].join(' ')
}
