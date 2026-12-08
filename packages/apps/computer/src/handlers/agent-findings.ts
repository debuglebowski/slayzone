/**
 * Task findings derived from hooks, on the computer (`@slayzone/task-contracts`
 * findings.ts): git work an agent did outside SlayZone's own flow, offered to the user
 * for linking.
 *
 * - Claude `Bash` running `gh pr create` (PostToolUse) whose output holds the new PR's
 *   URL → a `pr` finding (its title read from `--title` / `-t` when given).
 *
 * The command and its output stay on the computer; only the finding crosses to the hub
 * (`agent-findings` events), which validates it against `findingInput`.
 */
import type { ResolvedAgentHook } from '@slayzone/terminal-contracts'

/** A `FindingInput` (task-contracts), as far as this side builds one. */
export interface HookFinding {
  kind: 'pr'
  source: 'hook'
  payload: { url: string; number: number; repo: string; title?: string }
}

interface BashHookRaw {
  tool_name?: unknown
  tool_input?: { command?: unknown } | null
  tool_response?: unknown
}

const GH_PR_CREATE = /(?:^|[\s;&|(])gh\s+pr\s+create\b/
const PR_URL = /https:\/\/github\.com\/([\w.-]+\/[\w.-]+)\/pull\/(\d+)/

/** The text a Bash tool returned: its stdout (and stderr), or a plain string. */
function outputOf(response: unknown): string {
  if (typeof response === 'string') return response
  if (!response || typeof response !== 'object') return ''
  const r = response as { stdout?: unknown; stderr?: unknown; output?: unknown }
  return [r.stdout, r.output, r.stderr].filter((s) => typeof s === 'string').join('\n')
}

/** `--title "x"`, `--title='x'`, `-t x`: the PR title the command gave, if any. */
function titleOf(command: string): string | undefined {
  const m = /(?:--title[=\s]|-t\s)\s*(?:"((?:[^"\\]|\\.)*)"|'([^']*)'|(\S+))/.exec(command)
  const title = (m?.[1] ?? m?.[2] ?? m?.[3])?.replace(/\\"/g, '"').trim()
  return title ? title.slice(0, 500) : undefined
}

export function findingsFromHook(hook: ResolvedAgentHook): HookFinding[] {
  if (!hook.taskId || hook.agentId !== 'claude-code' || hook.hookEvent !== 'PostToolUse') return []
  const raw = hook.raw as BashHookRaw | undefined
  if (!raw || typeof raw !== 'object' || raw.tool_name !== 'Bash') return []
  const command = typeof raw.tool_input?.command === 'string' ? raw.tool_input.command : ''
  if (!GH_PR_CREATE.test(command)) return []
  const m = PR_URL.exec(outputOf(raw.tool_response))
  if (!m) return []
  const number = Number(m[2])
  const title = titleOf(command)
  return [
    {
      kind: 'pr',
      source: 'hook',
      payload: {
        url: `https://github.com/${m[1]}/pull/${number}`,
        number,
        repo: m[1],
        ...(title ? { title } : {})
      }
    }
  ]
}
