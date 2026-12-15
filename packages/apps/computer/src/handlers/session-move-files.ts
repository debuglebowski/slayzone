/**
 * The files outside the chat store that a moved task's sessions leave on a computer
 * (cross-hub move, slice 4a-2): Claude Code's session transcripts and the task's
 * terminal scrollback. The chat itself and its ledger travel as transfers
 * (chat-runtime `session-moves`); these are plain files, copied the way a move copies
 * artifact files — a manifest, chunked reads on the source, staged chunked writes on
 * the target, a sha-256 over each file.
 *
 *  - A Claude transcript (`<CLAUDE_CONFIG_DIR>/projects/<encoded folder>/<id>.jsonl`)
 *    is found by its session id wherever the CLI left it (the default config folder
 *    or a CCS profile's), and written under the project folder the task has on the
 *    TARGET computer, in the same profile's config folder there, so
 *    `claude --resume <id>` (or `ccs <profile> --resume <id>`) from there finds it. The transcript only grows: an older copy already there is
 *    replaced; a copy that is not a prefix of the incoming one is left alone.
 *  - A Codex rollout (`<CODEX_HOME or ~/.codex>/sessions/YYYY/MM/DD/rollout-<time>-<id>.jsonl`)
 *    is found by its thread id and written at the same place under the target's Codex
 *    home: `thread/resume` finds a rollout by id wherever its date folder is. It only
 *    grows, like a transcript.
 *  - Terminal scrollback (`<stateDir>/computer-runtime/pty-history/<hub>/<task>/*.txt`)
 *    is named by a hash of the terminal's session id, which a move keeps (task and
 *    tab ids stay), so each file keeps its name. The incoming copy is the task's
 *    latest: it replaces what an earlier stay left.
 *
 * Which session ids exist comes from the task's ledger (the runtime), so only
 * sessions this task knows are read. Nothing outside the CLI's own folder, this
 * hub's scrollback folder and the staging files beside the targets is touched.
 *
 * @module computer/handlers/session-move-files
 */

import { createHash } from 'node:crypto'
import { homedir } from 'node:os'
import {
  closeSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  readSync,
  renameSync,
  rmSync,
  statSync,
  truncateSync,
  writeSync
} from 'node:fs'
import { dirname, join } from 'node:path'
import { claudeTranscriptPath, locateClaudeTranscript } from '@slayzone/terminal/claude-transcripts'
import { ccsInstanceDir } from '@slayzone/terminal/ccs-instances'
import { ptyHistoryDir } from '../pty-history'

const SAFE_SESSION_ID = /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/
const SAFE_TASK_ID = /^[A-Za-z0-9][A-Za-z0-9-]{0,127}$/
const SCROLLBACK_NAME = /^[a-f0-9]{40}\.txt$/
const ROLLOUT_NAME = /^rollout-[A-Za-z0-9._:-]{1,120}\.jsonl$/
const ROLLOUT_DATE = /^\d{4}\/\d{2}\/\d{2}$/

export { sessionMoveFileRefSchema, type SessionMoveFileRef } from '@slayzone/chat-runtime/server'
import { type SessionMoveFileRef } from '@slayzone/chat-runtime/server'

export interface SessionMoveFileEntry {
  ref: SessionMoveFileRef
  size: number
  hash: string
}

/** Where Codex keeps its state: `CODEX_HOME` when set, else `~/.codex`. Read per call. */
const codexHome = (): string => process.env.CODEX_HOME || join(homedir(), '.codex')

/** The rollout of Codex thread `sessionId` on this computer, by its place in the date folders. */
function findCodexRollout(sessionId: string): { date: string; name: string; path: string } | null {
  const root = join(codexHome(), 'sessions')
  const dirs = (path: string): string[] => {
    try {
      return readdirSync(path)
    } catch {
      return []
    }
  }
  let best: { date: string; name: string; path: string; mtime: number } | null = null
  for (const year of dirs(root))
    for (const month of dirs(join(root, year)))
      for (const day of dirs(join(root, year, month)))
        for (const name of dirs(join(root, year, month, day))) {
          if (!name.endsWith(`-${sessionId}.jsonl`) || !ROLLOUT_NAME.test(name)) continue
          const path = join(root, year, month, day, name)
          const mtime = statSync(path).mtimeMs
          if (!best || mtime > best.mtime)
            best = { date: `${year}/${month}/${day}`, name, path, mtime }
        }
  return best && ROLLOUT_DATE.test(best.date)
    ? { date: best.date, name: best.name, path: best.path }
    : null
}

const sha256File = (path: string): string => {
  const hash = createHash('sha256')
  const fd = openSync(path, 'r')
  try {
    const buffer = Buffer.allocUnsafe(1024 * 1024)
    let n: number
    while ((n = readSync(fd, buffer, 0, buffer.length, null)) > 0)
      hash.update(buffer.subarray(0, n))
  } finally {
    closeSync(fd)
  }
  return hash.digest('hex')
}

/** Whether the file at `prefix` is the start of the file at `whole`. */
function isPrefixOf(prefix: string, whole: string): boolean {
  const size = statSync(prefix).size
  if (size > statSync(whole).size) return false
  const a = openSync(prefix, 'r')
  const b = openSync(whole, 'r')
  try {
    const x = Buffer.allocUnsafe(1024 * 1024)
    const y = Buffer.allocUnsafe(1024 * 1024)
    let at = 0
    while (at < size) {
      const n = readSync(a, x, 0, Math.min(x.length, size - at), at)
      const m = readSync(b, y, 0, n, at)
      if (n === 0 || m !== n || !x.subarray(0, n).equals(y.subarray(0, n))) return false
      at += n
    }
    return true
  } finally {
    closeSync(a)
    closeSync(b)
  }
}

/** Keep Claude --resume working when the cwd-encoded transcript folder changes. */
export async function relocateClaudeTranscript(
  sessionId: string,
  sourceCwd: string,
  targetCwd: string
): Promise<void> {
  if (!SAFE_SESSION_ID.test(sessionId) || sourceCwd === targetCwd) return
  const found = await locateClaudeTranscript(sessionId, sourceCwd)
  if (!found) return
  const source = found.path
  // Same config folder (a CCS profile's stays its): the CLI resuming it runs with it.
  const target = claudeTranscriptPath(targetCwd, sessionId, found.root.dir)
  if (source === target) return
  if (existsSync(target)) {
    if (isPrefixOf(source, target)) return
    if (!isPrefixOf(target, source))
      throw new Error('Claude session copies diverged. Resolve them before relocating the project.')
  }
  mkdirSync(dirname(target), { recursive: true, mode: 0o700 })
  const staging = `${target}.relocation-tmp`
  copyFileSync(source, staging)
  renameSync(staging, target)
}

export function createSessionMoveFiles(opts: {
  stateDir: string
  hubScope: string
  /** The folder the task's sessions run in here (its worktree, else the project's), or null. */
  projectFolder(projectId: string, taskId?: string): string | null | Promise<string | null>
  /** The Claude session ids the task's ledger knows. */
  sessionIds(taskId: string): string[] | Promise<string[]>
}) {
  const historyDir = ptyHistoryDir(opts.stateDir, opts.hubScope)
  const scrollbackDir = (taskId: string): string => {
    if (!SAFE_TASK_ID.test(taskId)) throw new Error('Invalid task id')
    return join(historyDir, taskId)
  }

  /** Where `ref` lives on THIS computer for reading (null = not here). */
  async function sourcePath(
    taskId: string,
    projectId: string,
    ref: SessionMoveFileRef
  ): Promise<string | null> {
    if (ref.kind === 'pty-history') {
      const path = join(scrollbackDir(taskId), ref.name)
      return existsSync(path) ? path : null
    }
    if (ref.kind === 'codex-rollout') {
      const found = findCodexRollout(ref.sessionId)
      return found && found.name === ref.name && found.date === ref.date ? found.path : null
    }
    return (await locateClaudeSource(taskId, projectId, ref.sessionId))?.path ?? null
  }

  async function locateClaudeSource(taskId: string, projectId: string, sessionId: string) {
    return locateClaudeTranscript(sessionId, (await opts.projectFolder(projectId, taskId)) ?? '')
  }

  /** Where `ref` goes on THIS computer (null = no place for it here). */
  async function targetPath(
    taskId: string,
    projectId: string,
    ref: SessionMoveFileRef
  ): Promise<string | null> {
    if (ref.kind === 'pty-history') return join(scrollbackDir(taskId), ref.name)
    if (ref.kind === 'codex-rollout') return join(codexHome(), 'sessions', ref.date, ref.name)
    const folder = await opts.projectFolder(projectId, taskId)
    if (!folder) return null
    // A CCS profile's transcript goes to that profile's folder here; no such
    // profile here = no place for it (its chat cannot resume here anyway).
    if (ref.ccsProfile == null) return claudeTranscriptPath(folder, ref.sessionId)
    const configDir = await ccsInstanceDir(ref.ccsProfile)
    return configDir ? claudeTranscriptPath(folder, ref.sessionId, configDir) : null
  }

  const stagingOf = (target: string): string => `${target}.slz-move.tmp`

  return {
    /** Everything of the task's sessions that is a file here. */
    async list(taskId: string, projectId: string): Promise<SessionMoveFileEntry[]> {
      const entries: SessionMoveFileEntry[] = []
      const dir = scrollbackDir(taskId)
      if (existsSync(dir))
        for (const name of readdirSync(dir).sort()) {
          if (!SCROLLBACK_NAME.test(name)) continue
          const path = join(dir, name)
          entries.push({
            ref: { kind: 'pty-history', name },
            size: statSync(path).size,
            hash: sha256File(path)
          })
        }
      for (const sessionId of [...new Set(await opts.sessionIds(taskId))].sort()) {
        if (!SAFE_SESSION_ID.test(sessionId)) continue
        const found = await locateClaudeSource(taskId, projectId, sessionId)
        if (!found) continue
        const { path, root } = found
        entries.push({
          ref: {
            kind: 'claude-transcript',
            sessionId,
            ...(root.ccsProfile != null ? { ccsProfile: root.ccsProfile } : {})
          },
          size: statSync(path).size,
          hash: sha256File(path)
        })
      }
      // A Codex thread id names its rollout the same way: found by the id, wherever dated.
      for (const sessionId of [...new Set(await opts.sessionIds(taskId))].sort()) {
        if (!SAFE_SESSION_ID.test(sessionId)) continue
        const found = findCodexRollout(sessionId)
        if (!found) continue
        entries.push({
          ref: { kind: 'codex-rollout', sessionId, date: found.date, name: found.name },
          size: statSync(found.path).size,
          hash: sha256File(found.path)
        })
      }
      return entries
    },

    /** Bytes `[offset, offset + length)` of a file, base64, and whether it ends there. */
    async read(
      taskId: string,
      projectId: string,
      ref: SessionMoveFileRef,
      offset: number,
      length: number
    ): Promise<{ data: string; eof: boolean }> {
      const path = await sourcePath(taskId, projectId, ref)
      if (!path) throw new Error('That session file is not on this computer')
      const size = statSync(path).size
      const buffer = Buffer.allocUnsafe(Math.max(0, Math.min(length, size - offset)))
      const fd = openSync(path, 'r')
      try {
        let read = 0
        while (read < buffer.length) {
          const n = readSync(fd, buffer, read, buffer.length - read, offset + read)
          if (n === 0) break
          read += n
        }
        return {
          data: buffer.subarray(0, read).toString('base64'),
          eof: offset + read >= size
        }
      } finally {
        closeSync(fd)
      }
    },

    /**
     * Of `entries`, the ones this computer lacks (or holds a different copy of) and
     * where its staged copy stands. A file with no place here (a transcript when the
     * task's project has no folder on this computer) is not asked for.
     */
    async missing(
      taskId: string,
      projectId: string,
      entries: SessionMoveFileEntry[]
    ): Promise<Array<SessionMoveFileEntry & { offset: number }>> {
      const out: Array<SessionMoveFileEntry & { offset: number }> = []
      for (const entry of entries) {
        const target = await targetPath(taskId, projectId, entry.ref)
        if (!target) continue
        if (
          existsSync(target) &&
          statSync(target).size === entry.size &&
          sha256File(target) === entry.hash
        )
          continue
        const staging = stagingOf(target)
        const offset = existsSync(staging) ? Math.min(statSync(staging).size, entry.size) : 0
        out.push({ ...entry, offset })
      }
      return out
    },

    /** A chunk at `offset`; the last one (`complete`) checks the whole and puts it in place. */
    async write(input: {
      taskId: string
      projectId: string
      ref: SessionMoveFileRef
      offset: number
      data: string
      complete?: { size: number; hash: string }
    }): Promise<{ placed: boolean }> {
      const target = await targetPath(input.taskId, input.projectId, input.ref)
      if (!target) throw new Error('This computer has no place for that session file')
      mkdirSync(dirname(target), { recursive: true, mode: 0o700 })
      const staging = stagingOf(target)
      const have = existsSync(staging) ? statSync(staging).size : 0
      if (input.offset > have) throw new Error(`Chunk at ${input.offset}, staged ${have}`)
      if (input.offset < have) truncateSync(staging, input.offset)
      const fd = openSync(staging, 'a', 0o600)
      try {
        writeSync(fd, Buffer.from(input.data, 'base64'))
      } finally {
        closeSync(fd)
      }
      if (!input.complete) return { placed: false }
      if (
        statSync(staging).size !== input.complete.size ||
        sha256File(staging) !== input.complete.hash
      ) {
        rmSync(staging, { force: true })
        throw new Error('The copied session file does not match its hash')
      }
      // A transcript or rollout only grows: replace an older copy; leave one that is not
      // the start of this (the two diverged — which is right is not ours to say).
      if (
        (input.ref.kind === 'claude-transcript' || input.ref.kind === 'codex-rollout') &&
        existsSync(target) &&
        !isPrefixOf(target, staging)
      ) {
        rmSync(staging, { force: true })
        return { placed: false }
      }
      renameSync(staging, target)
      return { placed: true }
    },

    /** The task's terminal scrollback goes (its sessions live elsewhere now). Idempotent. */
    forgetScrollback(taskId: string): void {
      rmSync(scrollbackDir(taskId), { recursive: true, force: true })
    },

    /** Drop staged copies of files a move will not finish (canceled). */
    async discardStaging(
      taskId: string,
      projectId: string,
      refs: SessionMoveFileRef[]
    ): Promise<void> {
      for (const ref of refs) {
        const target = await targetPath(taskId, projectId, ref)
        if (target) rmSync(stagingOf(target), { force: true })
      }
    },

    /** For tests and diagnostics: the text of a file in place. */
    async readPlaced(
      taskId: string,
      projectId: string,
      ref: SessionMoveFileRef
    ): Promise<string | null> {
      const target = await targetPath(taskId, projectId, ref)
      return target && existsSync(target) ? readFileSync(target, 'utf8') : null
    }
  }
}

export type SessionMoveFiles = ReturnType<typeof createSessionMoveFiles>
