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
 * - Claude `Bash` running `git worktree add`, or Claude's own `EnterWorktree` tool
 *   (PostToolUse) → a `worktree` finding for each worktree of the repo that was not
 *   there when the turn began, and that no task here links. Worktrees of Claude's
 *   Agent tool (`.claude/worktrees/agent-*`) are throwaway and never offered.
 *
 * - The links the agent gave the user (its last message of a turn: the `Stop` hook's
 *   `last_assistant_message`, Codex's `last-assistant-message`) → a `url` finding each:
 *   a local server, an issue, a PR, or any other link.
 * - Claude `Bash` output holding a local server, issue or PR link (`gh issue create`, a
 *   dev server started in the background) → a `url` finding each. Other links in
 *   command output (install logs, docs) are noise, never offered.
 *
 * The command and its output stay on the computer; only the finding crosses to the hub
 * (`agent-findings` events), which validates it against `findingInput`.
 */
import { execFile } from 'node:child_process'
import { gitCommand } from '@slayzone/platform'
import { classifyUrl, extractUrls, type UrlCategory } from '@slayzone/task-contracts'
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
  | {
      kind: 'worktree'
      source: 'hook'
      payload: { path: string; branch?: string; parent?: string }
    }
  | {
      kind: 'url'
      source: 'hook'
      payload: { url: string; category: UrlCategory }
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
      // By absolute path (cached): a bare `git` searches every PATH entry per spawn.
      gitCommand(process.env),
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

/** One `git worktree list` entry; the first is the repo's main checkout. */
export interface WorktreeEntry {
  path: string
  branch?: string
  isMain?: boolean
}
export type WorktreeLister = (cwd: string) => Promise<WorktreeEntry[] | null>
/** The task each of `paths` is the worktree of, here (this computer's task paths). */
export type LinkedWorktrees = (paths: string[]) => Promise<Record<string, string>>
/** The worktrees each agent folder's repo had at its turn's start: `<task>\0<cwd>`. */
export type WorktreeMemory = Map<string, Set<string>>

export function createWorktreeMemory(): WorktreeMemory {
  return new Map()
}

const GIT_WORKTREE_ADD = /(?:^|[\s;&|(])git\s+(?:-C\s+\S+\s+)?worktree\s+add\b/
/** Claude's Agent tool isolates subagents in throwaway worktrees named `agent-<id>`. */
const AGENT_TOOL_WORKTREE = /[\\/]\.claude[\\/]worktrees[\\/]agent-[^\\/]+$/

const basename = (p: string) =>
  p
    .replace(/[\\/]+$/, '')
    .split(/[\\/]/)
    .pop() ?? p

export async function worktreesFromHook(
  hook: ResolvedAgentHook,
  memory: WorktreeMemory,
  list: WorktreeLister,
  linked: LinkedWorktrees
): Promise<HookFinding[]> {
  if (!hook.taskId || hook.agentId !== 'claude-code' || !hook.cwd) return []
  const key = `${hook.taskId}\0${hook.cwd}`
  if (hook.hookEvent === 'UserPromptSubmit') {
    const entries = await list(hook.cwd)
    if (entries) {
      memory.delete(key)
      memory.set(key, new Set(entries.map((e) => e.path)))
      if (memory.size > MAX_BRANCH_FOLDERS) memory.delete(memory.keys().next().value as string)
    }
    return []
  }
  if (hook.hookEvent !== 'PostToolUse') return []
  const raw = hook.raw as BashHookRaw | undefined
  if (!raw || typeof raw !== 'object') return []
  const command =
    raw.tool_name === 'Bash' && typeof raw.tool_input?.command === 'string'
      ? raw.tool_input.command
      : ''
  if (raw.tool_name !== 'EnterWorktree' && !GIT_WORKTREE_ADD.test(command)) return []
  const entries = await list(hook.cwd)
  if (!entries) return []
  const before = memory.get(key)
  memory.set(key, new Set(entries.map((e) => e.path)))
  const main = entries.find((e) => e.isMain)
  const fresh = entries.filter(
    (e) =>
      !e.isMain &&
      !AGENT_TOOL_WORKTREE.test(e.path) &&
      // Without the turn's starting list, only what the command itself names.
      (before ? !before.has(e.path) : command.includes(basename(e.path)))
  )
  if (!fresh.length) return []
  const taken = await linked(fresh.map((e) => e.path))
  return fresh
    .filter((e) => !taken[e.path])
    .map((e) => ({
      kind: 'worktree' as const,
      source: 'hook' as const,
      payload: {
        path: e.path.slice(0, 2000),
        ...(e.branch ? { branch: e.branch.slice(0, 300) } : {}),
        ...(main?.branch ? { parent: main.branch.slice(0, 300) } : {})
      }
    }))
}

/** `git worktree list --porcelain` in `cwd`, or null (not a repo, slow). */
export const gitWorktreeLister: WorktreeLister = (cwd) =>
  new Promise((resolve) => {
    execFile(
      // By absolute path (cached): a bare `git` searches every PATH entry per spawn.
      gitCommand(process.env),
      ['worktree', 'list', '--porcelain'],
      { cwd, timeout: 5000, windowsHide: true, maxBuffer: 4 * 1024 * 1024 },
      (err, stdout) => {
        if (err) return resolve(null)
        const out: WorktreeEntry[] = []
        for (const block of stdout.split(/\n\n+/)) {
          const path = /^worktree (.+)$/m.exec(block)?.[1]
          if (!path) continue
          const branch = /^branch refs\/heads\/(.+)$/m.exec(block)?.[1]
          out.push({
            path,
            ...(branch ? { branch } : {}),
            ...(out.length === 0 ? { isMain: true } : {})
          })
        }
        resolve(out)
      }
    )
  })

/** How many links one hook may offer: a message listing more is a reference list. */
const MAX_URLS_PER_HOOK = 20

const urlFinding = (url: string, category: UrlCategory): HookFinding => ({
  kind: 'url',
  source: 'hook',
  payload: { url, category }
})

/**
 * The links an agent printed (see the module comment). A PR link that `findingsFromHook`
 * already offers as the PR the agent opened is left out (`skip`).
 */
export function urlsFromHook(hook: ResolvedAgentHook, skip: readonly string[] = []): HookFinding[] {
  if (!hook.taskId || !hook.raw || typeof hook.raw !== 'object') return []
  const raw = hook.raw as Record<string, unknown> & BashHookRaw
  let text = ''
  let wanted: (category: UrlCategory) => boolean = () => true
  if (hook.hookEvent === 'Stop' || hook.hookEvent === 'agent-turn-complete') {
    const message = raw.last_assistant_message ?? raw['last-assistant-message']
    if (typeof message === 'string') text = message
  } else if (
    hook.agentId === 'claude-code' &&
    hook.hookEvent === 'PostToolUse' &&
    raw.tool_name === 'Bash'
  ) {
    text = outputOf(raw.tool_response)
    wanted = (category) => category !== 'other'
  }
  if (!text) return []
  const out: HookFinding[] = []
  for (const url of extractUrls(text, MAX_URLS_PER_HOOK)) {
    if (skip.includes(url)) continue
    const category = classifyUrl(url)
    if (wanted(category)) out.push(urlFinding(url, category))
  }
  return out
}
