/**
 * Which hub → computer calls the security audit log records (T-03), and the part of
 * their params that is safe to write.
 *
 * Every privileged act the hub performs on a computer — a pty or process spawned, a
 * file written, deleted or renamed, a git or `gh` command, the computer's path-jail
 * changed — leaves through ONE door, `HubComputerGateway.request`, which writes the
 * line. The acting user comes from the request context the tRPC/REST entry point set
 * (`runWithSecurityContext`); a call the hub makes on its own behalf has none.
 *
 * {@link HUB_CALL_AUDIT} classifies EVERY method in `HubToComputerMethods`, typed
 * exhaustively: a new method does not compile until someone decides whether it is
 * audited. `null` = not audited — a read, a stream, terminal input (content, and one
 * frame per keystroke), or bookkeeping.
 *
 * The detail picks ids, paths and program names only — never `args` (an agent's
 * prompt rides there), `env`, `stdin`, `data` or file `content`.
 *
 * A rule may mark some calls `aggregate` (read-only `gh`: a PR panel polls all day).
 * Those are never dropped: the gateway counts them per user + computer and writes
 * one line per window with the counts by command ({@link createReadAuditAggregator}).
 *
 * @module computer/server/hub-audit
 */
import type { SecurityEventInput, SecurityEventName } from '@slayzone/platform/security-log'
import type { HubToComputerMethods } from '../shared/frames'

type HubMethod = (typeof HubToComputerMethods)[keyof typeof HubToComputerMethods]
type Params = Record<string, unknown>

interface AuditRule {
  event: SecurityEventName
  detail: (p: Params) => Record<string, unknown>
  /** Audited only when this holds (a method that carries reads and writes). */
  when?: (p: Params) => boolean
  /** Counted into one line per user + computer per window instead of a line each. */
  aggregate?: (p: Params) => boolean
}

/** The repo a `git.op` acts on: the first path field its input names. */
function gitOpRepo(input: unknown): unknown {
  if (input === null || typeof input !== 'object') return null
  const i = input as Params
  return i.path ?? i.repoPath ?? i.projectPath ?? i.targetPath ?? null
}

/**
 * The program a spawn runs — `zsh` for `/bin/zsh` — never its arguments, and nothing
 * that is not a plain file name: a shell string's first word can be `TOKEN=…`.
 */
function programName(command: unknown): string | null {
  if (typeof command !== 'string') return null
  const first = command.trim().split(/\s+/)[0] ?? ''
  const base = first.split(/[\\/]/).pop() ?? ''
  return /^[A-Za-z0-9._+-]{1,64}$/.test(base) ? base : null
}

/** `gh pr create …` → `pr create`: leading subcommand words only, no flags or values. */
function ghSubcommand(args: unknown): string | null {
  if (!Array.isArray(args)) return null
  const words: string[] = []
  for (const a of args.slice(0, 2)) {
    if (typeof a !== 'string' || !/^[a-z][a-z-]{0,31}$/.test(a)) break
    words.push(a)
  }
  return words.length > 0 ? words.join(' ') : null
}

/** `gh <a> <b>` commands that only read (GitHub and local state alike). */
const READ_ONLY_GH = new Set([
  'auth status',
  'pr view',
  'pr list',
  'pr status',
  'pr checks',
  'pr diff',
  'issue view',
  'issue list',
  'issue status',
  'repo view',
  'repo list',
  'run view',
  'run list',
  'release view',
  'release list',
  'label list',
  'workflow view',
  'workflow list',
  'search repos',
  'search issues',
  'search prs',
  'search code',
  'search commits'
])

/** `gh api` flags that take a value, by every spelling gh accepts. */
const GH_API_VALUE_FLAGS: Record<string, string> = {
  '-X': 'method',
  '--method': 'method',
  '-f': 'raw-field',
  '--raw-field': 'raw-field',
  '-F': 'field',
  '--field': 'field',
  '-H': 'header',
  '--header': 'header',
  '--input': 'input',
  '-q': 'jq',
  '--jq': 'jq',
  '-t': 'template',
  '--template': 'template',
  '--hostname': 'hostname',
  '--cache': 'cache',
  '-p': 'preview',
  '--preview': 'preview'
}
const GH_API_BOOLEAN_FLAGS = new Set([
  '--paginate',
  '--slurp',
  '-i',
  '--include',
  '--silent',
  '--verbose'
])

/**
 * Whether a `gh api` call only reads: GET (gh's default without fields), or a GraphQL
 * query written inline with no mutation in it. Anything this parser does not know
 * (an unknown flag, a body from a file, `--input`) is NOT a read.
 */
function isReadOnlyGhApi(rest: readonly string[]): boolean {
  let method: string | null = null
  let endpoint: string | null = null
  const fields: Array<{ name: string; value: string; typed: boolean }> = []
  for (let i = 0; i < rest.length; i++) {
    const arg = rest[i] as string
    if (!arg.startsWith('-')) {
      if (endpoint !== null) return false
      endpoint = arg
      continue
    }
    if (GH_API_BOOLEAN_FLAGS.has(arg)) continue
    let flag = arg
    let value: string | undefined
    const eq = arg.indexOf('=')
    if (arg.startsWith('--') && eq > 0) {
      flag = arg.slice(0, eq)
      value = arg.slice(eq + 1)
    } else if (!arg.startsWith('--') && arg.length > 2) {
      flag = arg.slice(0, 2)
      value = arg.slice(2)
    }
    const kind = GH_API_VALUE_FLAGS[flag]
    if (!kind) return false
    if (value === undefined) {
      value = rest[++i]
      if (value === undefined) return false
    }
    if (kind === 'input') return false
    if (kind === 'method') method = value.toUpperCase()
    if (kind === 'raw-field' || kind === 'field') {
      const at = value.indexOf('=')
      if (at <= 0) return false
      fields.push({ name: value.slice(0, at), value: value.slice(at + 1), typed: kind === 'field' })
    }
  }
  if (endpoint === null) return false
  if (endpoint === 'graphql') {
    if (method !== null && method !== 'POST') return false
    const query = fields.find((f) => f.name === 'query')
    // `-F query=@file` reads the document from a file: not inspectable here.
    if (!query || (query.typed && query.value.startsWith('@'))) return false
    return !/\b(mutation|subscription)\b/i.test(query.value)
  }
  // With fields and no method gh sends a POST.
  return method === null ? fields.length === 0 : method === 'GET'
}

/** Whether a `gh` argv only reads: audited in aggregate, not a line per call. */
export function isReadOnlyGh(args: unknown): boolean {
  if (!Array.isArray(args) || !args.every((a) => typeof a === 'string')) return false
  const argv = args as string[]
  if (argv.length === 1 && argv[0] === '--version') return true
  if (argv[0] === 'api') return isReadOnlyGhApi(argv.slice(1))
  return argv.length >= 2 && READ_ONLY_GH.has(`${argv[0]} ${argv[1]}`)
}

const spawn: AuditRule['detail'] = (p) => ({
  sessionId: p.sessionId,
  projectId: p.projectId,
  program: programName(p.command)
})

export const HUB_CALL_AUDIT: Record<HubMethod, AuditRule | null> = {
  // Chat bodies are conversation content; never include them in the hub audit.
  'chat.request': null,
  // Workspace manifests and bytes are user content.
  'workspace.move': null,
  // Observations only; no source bytes, diffs, or per-turn read noise in the audit log.
  'workspaceChanges.begin': null,
  'workspaceChanges.finish': null,
  'workspaceChanges.discard': null,
  'pty.spawn': { event: 'computer.pty.spawn', detail: spawn },
  'pty.warmSpawn': {
    event: 'computer.pty.spawn',
    detail: (p) => ({ warmId: p.warmId, program: programName(p.command), warm: true })
  },
  'pty.kill': { event: 'computer.pty.kill', detail: (p) => ({ sessionId: p.sessionId }) },
  'pty.warmKill': { event: 'computer.pty.kill', detail: (p) => ({ warmId: p.warmId, warm: true }) },
  'pty.resize': null,
  'pty.write': null,
  // Appearance only (OSC colour-query answers); no session, nothing started.
  'pty.setTheme': null,
  'pty.getBufferSince': null,
  'pty.getReplay': null,
  'pty.relay': null,
  'proc.stats': null,
  // Empties a session's scrollback (the terminal's "clear"); starts nothing.
  'pty.clearBuffer': null,
  'pty.list': null,
  'pty.prioritize': null,
  // An ordering hint for a queued chat agent start; starts nothing by itself.
  'proc.prioritize': null,
  'pty.backgroundJobs': null,
  'pty.doctor': null,
  // Runs `<binary> --version` on the computer; starts no session, changes nothing.
  'pty.cliVersion': null,
  // Deletes a deleted tab's saved scrollback on the computer — housekeeping the
  // hub does for the user's own delete, which is audited where it happened.
  'pty.forget': null,
  'pty.warmAdopt': null,
  // Re-attaches a running session to this hub (after a hub restart); starts nothing.
  'pty.adopt': null,
  'pty.warmList': null,
  // AI-config files: its writes (instructions, skills, MCP config) are audited, its
  // reads are not.
  'agentConfig.fs': {
    event: 'computer.fs.write',
    when: (p) => ['writeFile', 'mkdir', 'unlink', 'rmdir', 'rename'].includes(String(p.op)),
    detail: (p) => ({ op: p.op, path: p.path, ...(p.to ? { to: p.to } : {}) })
  },
  // Reads the agents' own usage logs; changes nothing.
  'usage.collect': null,
  // Lists file names; reads no content, changes nothing.
  'testPanel.scan': null,
  // An automation's shell command: the program, never the command line (it can
  // carry a templated prompt).
  'exec.run': {
    event: 'computer.proc.spawn',
    detail: (p) => ({ projectId: p.projectId, program: programName(p.command), oneShot: true })
  },
  'proc.spawn': {
    event: 'computer.proc.spawn',
    detail: (p) => ({ ...spawn(p), shell: p.shell === true })
  },
  'proc.kill': { event: 'computer.proc.kill', detail: (p) => ({ sessionId: p.sessionId }) },
  'proc.write': null,
  'proc.getBufferSince': null,
  'proc.list': null,
  'fs.writeFile': {
    event: 'computer.fs.write',
    detail: (p) => ({ rootPath: p.rootPath, path: p.filePath })
  },
  'fs.createFile': {
    event: 'computer.fs.write',
    detail: (p) => ({ rootPath: p.rootPath, path: p.filePath })
  },
  'fs.createDir': {
    event: 'computer.fs.write',
    detail: (p) => ({ rootPath: p.rootPath, path: p.dirPath })
  },
  'fs.mkdir': { event: 'computer.fs.write', detail: (p) => ({ path: p.path }) },
  'fs.copyIn': {
    event: 'computer.fs.write',
    detail: (p) => ({ rootPath: p.rootPath, from: p.absoluteSrc, path: p.targetDir })
  },
  'fs.copy': {
    event: 'computer.fs.write',
    detail: (p) => ({ rootPath: p.rootPath, from: p.srcPath, path: p.destPath })
  },
  'fs.delete': {
    event: 'computer.fs.delete',
    detail: (p) => ({ rootPath: p.rootPath, path: p.targetPath })
  },
  'fs.removeDir': { event: 'computer.fs.delete', detail: (p) => ({ path: p.path }) },
  'fs.rename': {
    event: 'computer.fs.rename',
    detail: (p) => ({ rootPath: p.rootPath, from: p.oldPath, path: p.newPath })
  },
  'slay.checkConfigured': null,
  'slay.setup': {
    event: 'computer.proc.spawn',
    detail: (p) => ({ program: 'slay', projectId: p.projectId, path: p.projectPath })
  },
  'fs.pathExists': null,
  'fs.listRoots': null,
  'fs.listDir': null,
  'fs.readDir': null,
  'fs.readFile': null,
  'fs.readBytes': null,
  'fs.gitStatus': null,
  'fs.searchFiles': null,
  'fs.listAllFiles': null,
  'fs.discoverRepos': null,
  'fs.watchStart': null,
  'fs.watchStop': null,
  'git.createWorktree': {
    event: 'computer.git',
    detail: (p) => ({ repoPath: p.repoPath, worktreePath: p.worktreePath, branch: p.branch })
  },
  'git.removeWorktree': {
    event: 'computer.git',
    detail: (p) => ({ repoPath: p.projectPath, worktreePath: p.worktreePath })
  },
  'git.runWorktreeSetupScript': {
    event: 'computer.git',
    detail: (p) => ({ repoPath: p.repoPath, worktreePath: p.worktreePath })
  },
  'git.copyIgnoredFiles': {
    event: 'computer.git',
    detail: (p) => ({ repoPath: p.repoPath, worktreePath: p.worktreePath })
  },
  'git.isGitRepo': null,
  // A watch reads; it changes nothing.
  'git.watchStart': null,
  // Turn snapshots: the hub's own bookkeeping refs on every agent turn (reads and
  // `refs/slayzone/turns/*` writes) — not a user's act, so not audited.
  'git.turnOp': null,
  'git.watchStop': null,
  'git.getCurrentBranch': null,
  // The git panel: its writes (stage, commit, push, checkout, …) are audited, its
  // constant reads (status, diffs, log) are not.
  'git.op': {
    event: 'computer.git',
    when: (p) => p.mutates === true,
    detail: (p) => ({ op: p.op, repoPath: gitOpRepo(p.input) })
  },
  // A write is a line of its own; a read (the PR panel's polls) is counted per minute.
  'gh.exec': {
    event: 'computer.gh',
    detail: (p) => ({ subcommand: ghSubcommand(p.args) }),
    aggregate: (p) => isReadOnlyGh(p.args)
  },
  // Account-level `gh api` (the review inbox's search): audited like any gh run.
  'gh.account': {
    event: 'computer.gh',
    detail: (p) => ({ subcommand: ghSubcommand(p.args) }),
    aggregate: (p) => isReadOnlyGh(p.args)
  },
  // Read-only, like the fs reads.
  'claudeSession.read': null,
  'claudeSession.locate': null,
  'computer.setAllowedRoots': {
    event: 'computer.allowed_roots.set',
    detail: (p) => ({ roots: p.roots })
  },
  'computer.shutdown': { event: 'computer.shutdown', detail: (p) => ({ reason: p.reason }) },
  'project.resolvePath': null,
  'project.setPath': null,
  'project.relocate': {
    event: 'computer.fs.rename',
    detail: (p) => ({ projectId: p.projectId, from: p.sourcePath, path: p.path, mode: p.mode })
  },
  'project.origin': null,
  // A clone writes a whole checkout onto the computer, fetched from `url`.
  'project.clone': {
    event: 'computer.git',
    detail: (p) => ({
      projectId: p.projectId,
      path: p.path,
      op: 'clone',
      // Never a token embedded in the address.
      url: typeof p.url === 'string' ? p.url.replace(/\/\/[^/@]*@/, '//') : undefined
    })
  },
  'project.forgetPath': null,
  'project.list': null,
  ping: null,
  // Direct link: the hub's issuance service writes its own `computer.direct_grant_*`
  // lines (it knows the resource and the reason); a second line here would only
  // duplicate them. Params carry a token HASH, never the token.
  'direct.grant': null,
  'direct.revoke': null,
  'direct.reset': null,
  // A renewal of a grant already audited at issue: a line each would restate it.
  'direct.extend': null,
  // The hub writes `computer.direct_rtc_signal` itself (it knows the caller).
  'direct.rtcOffer': null
}

/** The audit event for a hub → computer call, or null when the method is not audited. */
export function auditedHubCall(
  method: string,
  params: unknown
): { event: SecurityEventName; detail: Record<string, unknown>; aggregate?: true } | null {
  const rule = (HUB_CALL_AUDIT as Record<string, AuditRule | null | undefined>)[method]
  if (!rule) return null
  const p = params !== null && typeof params === 'object' ? (params as Params) : {}
  if (rule.when && !rule.when(p)) return null
  return {
    event: rule.event,
    detail: { method, ...rule.detail(p) },
    ...(rule.aggregate?.(p) ? { aggregate: true as const } : {})
  }
}

/** Distinct commands one aggregate line names; the rest count as `other`. */
const MAX_AGGREGATED_COMMANDS = 20

export interface ReadAuditAggregator {
  /** Count one successful read. Its line is written when its window ends. */
  add(read: {
    event: SecurityEventName
    actor: string | null
    ip: string | null
    computerId: string
    command: string | null
  }): void
  /** Write every pending window now (the gateway closing). */
  flush(): void
}

/**
 * Successful reads, one line per event + user + computer per window: `reads` (the
 * total) and `commands` (counts by command). A window opens at its first read and
 * is written when it ends, or at {@link ReadAuditAggregator.flush}.
 */
export function createReadAuditAggregator(options: {
  windowMs: number
  emit: (input: SecurityEventInput) => void
}): ReadAuditAggregator {
  interface Window {
    event: SecurityEventName
    actor: string | null
    ip: string | null
    computerId: string
    reads: number
    commands: Map<string, number>
    timer: ReturnType<typeof setTimeout>
  }
  const windows = new Map<string, Window>()
  const write = (key: string, w: Window): void => {
    windows.delete(key)
    clearTimeout(w.timer)
    options.emit({
      event: w.event,
      outcome: 'success',
      actor: w.actor,
      ip: w.ip,
      route: null,
      targetKind: 'computer',
      targetId: w.computerId,
      detail: {
        reads: w.reads,
        commands: Object.fromEntries(w.commands),
        windowSec: Math.round(options.windowMs / 1000)
      }
    })
  }
  return {
    add(read) {
      const key = JSON.stringify([read.event, read.actor, read.computerId])
      let w = windows.get(key)
      if (!w) {
        const timer = setTimeout(() => {
          const open = windows.get(key)
          if (open) write(key, open)
        }, options.windowMs)
        timer.unref?.()
        w = { ...read, reads: 0, commands: new Map(), timer }
        windows.set(key, w)
      }
      w.reads++
      let command = read.command ?? 'other'
      if (!w.commands.has(command) && w.commands.size >= MAX_AGGREGATED_COMMANDS) command = 'other'
      w.commands.set(command, (w.commands.get(command) ?? 0) + 1)
    },
    flush() {
      for (const [key, w] of [...windows]) write(key, w)
    }
  }
}
