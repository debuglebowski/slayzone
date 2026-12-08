/**
 * Task findings derived from hooks, on the computer (`@slayzone/task-contracts`
 * findings.ts): git work an agent did outside SlayZone's own flow, offered to the user
 * for linking.
 *
 * - Claude `Bash` running `gh pr create` (PostToolUse) whose output holds the new PR's
 *   URL → a `pr` finding (its title read from `--title` / `-t` when given).
 * - Claude `Bash` running `git checkout` / `git switch` (PostToolUse) that left its
 *   folder on another branch than the one it was on → a `branch_switch` finding. The
 *   branch is read in the agent's folder when each turn begins (UserPromptSubmit) and
 *   after each such command; the hub drops it for a task with its own worktree (only a
 *   SHARED folder switching branch is a finding).
 *
 * The command and its output stay on the computer; only the finding crosses to the hub
 * (`agent-findings` events), which validates it against `findingInput`.
 */
import { execFile } from 'node:child_process'
import type { ResolvedAgentHook } from '@slayzone/terminal-contracts'

/** A `FindingInput` (task-contracts), as far as this side builds one. */
export type HookFinding =
  | {
      kind: 'pr'
      source: 'hook'
      payload: { url: string; number: number; repo: string; title?: string }
    }
  | {
      kind: 'branch_switch'
      source: 'hook'
      payload: { branch: string; from?: string; folder: string }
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

const GIT_SWITCH = /(?:^|[\s;&|(])git\s+(?:-C\s+\S+\s+)?(?:checkout|switch)\b/

/** A folder's branch now, and the one it was on before (`@{-1}`); null = unknown. */
export type BranchReader = (
  cwd: string
) => Promise<{ current: string | null; previous: string | null }>

/** The branch each agent folder was last seen on: `<task>\0<cwd>` → branch. */
export type BranchMemory = Map<string, string>
const MAX_BRANCH_FOLDERS = 1000

export function createBranchMemory(): BranchMemory {
  return new Map()
}

function remember(memory: BranchMemory, key: string, branch: string): void {
  memory.delete(key)
  memory.set(key, branch)
  if (memory.size > MAX_BRANCH_FOLDERS) memory.delete(memory.keys().next().value as string)
}

/**
 * A branch switch the agent made in its folder (see the module comment). `read` runs
 * git in the folder; it is called only at a turn's start and after a `git checkout` /
 * `git switch`, never on any other tool call.
 */
export async function branchSwitchFromHook(
  hook: ResolvedAgentHook,
  memory: BranchMemory,
  read: BranchReader
): Promise<HookFinding[]> {
  if (!hook.taskId || hook.agentId !== 'claude-code' || !hook.cwd) return []
  const key = `${hook.taskId}\0${hook.cwd}`
  if (hook.hookEvent === 'UserPromptSubmit') {
    const { current } = await read(hook.cwd)
    if (current && current !== 'HEAD') remember(memory, key, current)
    return []
  }
  if (hook.hookEvent !== 'PostToolUse') return []
  const raw = hook.raw as BashHookRaw | undefined
  if (!raw || typeof raw !== 'object' || raw.tool_name !== 'Bash') return []
  const command = typeof raw.tool_input?.command === 'string' ? raw.tool_input.command : ''
  if (!GIT_SWITCH.test(command)) return []
  const { current, previous } = await read(hook.cwd)
  // Detached (`HEAD`) or unreadable: no branch to offer.
  if (!current || current === 'HEAD') return []
  const before = memory.get(key) ?? (previous && previous !== 'HEAD' ? previous : null)
  remember(memory, key, current)
  if (!before || before === current) return []
  return [
    {
      kind: 'branch_switch',
      source: 'hook',
      payload: { branch: current.slice(0, 300), from: before.slice(0, 300), folder: hook.cwd }
    }
  ]
}

/** `git rev-parse --abbrev-ref <rev>` in `cwd`, or null (not a repo, no such ref, slow). */
function abbrevRef(cwd: string, rev: string): Promise<string | null> {
  return new Promise((resolve) => {
    execFile(
      'git',
      ['rev-parse', '--abbrev-ref', rev],
      { cwd, timeout: 3000, windowsHide: true },
      (err, stdout) => resolve(err ? null : stdout.trim() || null)
    )
  })
}

/** The {@link BranchReader} the computer uses: git, in the agent's own folder. */
export const gitBranchReader: BranchReader = async (cwd) => {
  const [current, previous] = await Promise.all([abbrevRef(cwd, 'HEAD'), abbrevRef(cwd, '@{-1}')])
  return { current, previous }
}
