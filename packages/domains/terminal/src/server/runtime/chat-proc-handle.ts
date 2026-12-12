/**
 * The chat spawn seam — the ONE piece a remote computer replaces.
 *
 * Mirrors the role `PtyBackend`/`PtyHandle` play for terminal (PTY) tabs
 * (`runtime/pty-backend.ts`): the transport owns every bit of session logic
 * (buffering, persistence, broadcast, the state machine, and the protocol
 * driver), and the backend owns only "start this OS process and move bytes".
 *
 * Why a handle rather than `ChildProcess`: a routed spawn has no local
 * `ChildProcess` to hand back — no real streams, no fd. Everything the chat
 * transport actually needs from a subprocess is the six members below, so the
 * seam is narrowed to exactly those. A local spawn is adapted onto it by
 * {@link childProcessToHandle} and behaves identically to before.
 *
 * Line framing deliberately stays HUB-side (see {@link createLineSplitter}): the
 * computer is a byte pipe, and `ChatSessionDriver` — handshake, NDJSON parsing,
 * request correlation — remains the hub's sole responsibility, exactly as
 * `pty-manager` keeps all session logic for routed ptys.
 *
 * @module terminal/server/runtime/chat-proc-handle
 */

import { spawn as realSpawn, type ChildProcess } from 'node:child_process'
import { statSync } from 'node:fs'
import { StringDecoder } from 'node:string_decoder'
import { childProcessEnv } from '@slayzone/platform'
import { assertHubProcessesEnabled } from '@slayzone/platform/hub-switch-refusal'

/** Unsubscribe token (mirrors node-pty's `IDisposable`). */
export interface ChatDisposable {
  dispose(): void
}

/**
 * Why an agent process could not be started at all:
 *   - `cli-not-installed` — the binary is not on the PATH of the machine that runs it;
 *   - `cwd-missing` — the folder it runs in (a deleted worktree) is gone there;
 *   - `spawn-refused` — that machine refused the start (path jail, policy, no computer);
 *   - `spawn-failed` — anything else that kept the process from running;
 *   - `conversation-in-use` — the terminal runs this conversation (chat A, plan 3.10).
 */
export type ChatSpawnFailureCode =
  | 'cli-not-installed'
  | 'cwd-missing'
  | 'spawn-refused'
  | 'spawn-failed'
  | 'conversation-in-use'

/** A start failure with a code the chat can show a fix for. */
export interface ChatSpawnError extends Error {
  readonly code: ChatSpawnFailureCode
  /** The binary that is missing (`cli-not-installed`). */
  readonly binary?: string
  /** The folder that is gone (`cwd-missing`). */
  readonly path?: string
}

export function chatSpawnError(
  code: ChatSpawnFailureCode,
  message: string,
  binary?: string,
  path?: string
): ChatSpawnError {
  return Object.assign(new Error(message), {
    name: 'ChatSpawnError',
    code,
    ...(binary ? { binary } : {}),
    ...(path ? { path } : {})
  }) as ChatSpawnError
}

/** `cwd` is a folder an agent can run in (false: gone, not a folder, unreadable). */
export function isChatFolder(cwd: string): boolean {
  try {
    return statSync(cwd, { throwIfNoEntry: false })?.isDirectory() === true
  } catch {
    return false
  }
}

/**
 * Refuse a start whose folder is gone (a deleted worktree the task still names):
 * Node would answer `spawn <cmd> ENOENT`, which reads as a missing binary.
 */
export function assertChatCwdExists(cwd: string | undefined): void {
  if (!cwd) return
  if (!isChatFolder(cwd)) {
    throw chatSpawnError(
      'cwd-missing',
      `working folder ${cwd} no longer exists on this computer`,
      undefined,
      cwd
    )
  }
}

export function isChatSpawnError(err: unknown): err is ChatSpawnError {
  return (
    err instanceof Error &&
    err.name === 'ChatSpawnError' &&
    typeof (err as { code?: unknown }).code === 'string'
  )
}

/**
 * Why a write did not reach the process:
 *   - `link-down` — the machine running it is unreachable right now; the process
 *     may still be alive, so the same write may be retried (same `writeId`);
 *   - `not-delivered` — the process is gone, replaced, or its stdin is closed.
 */
export type ChatWriteFailureCode = 'link-down' | 'not-delivered'

export interface ChatWriteError extends Error {
  readonly code: ChatWriteFailureCode
}

export function chatWriteError(code: ChatWriteFailureCode, message: string): ChatWriteError {
  return Object.assign(new Error(message), { name: 'ChatWriteError', code }) as ChatWriteError
}

export function isChatWriteError(err: unknown): err is ChatWriteError {
  return (
    err instanceof Error &&
    err.name === 'ChatWriteError' &&
    typeof (err as { code?: unknown }).code === 'string'
  )
}

export interface ChatWriteOptions {
  /**
   * Idempotency key: retrying a write whose outcome is unknown (its confirmation
   * was lost with the link) never delivers it twice.
   */
  writeId?: string
}

/**
 * Everything the chat transport needs from one agent subprocess, local or
 * routed. `onStdout`/`onStderr` deliver RAW chunks (not lines) — framing is the
 * hub's job, so a routed chunk boundary can differ from a local one without
 * changing behavior.
 */
export interface ChatProcHandle {
  /** OS pid, or 0 for a routed spawn until the remote reply lands. */
  readonly pid: number
  /**
   * Process confirmed alive — the canonical "ready" signal, independent of what
   * the agent chooses to emit. Locally this is `ChildProcess`'s `'spawn'` (the
   * kernel has a pid); for a routed spawn it is the remote `proc.spawn` reply.
   * The transport promotes `starting → idle` and starts the protocol driver here,
   * so a handle that never fires it leaves the session stuck until the watchdog
   * reaps it.
   */
  onSpawn(cb: () => void): ChatDisposable
  onStdout(cb: (chunk: string) => void): ChatDisposable
  onStderr(cb: (chunk: string) => void): ChatDisposable
  /**
   * stdout was lost for good between two chunks (a routed process whose computer no
   * longer held the frames; seqs `fromSeq..toSeq`). Fires in order with `onStdout`:
   * the chunks before and after are halves of different lines. Absent: never (local).
   */
  onGap?(cb: (gap: { fromSeq: number; toSeq: number }) => void): ChatDisposable
  /**
   * The process's computer acks writes without confirming them (a release older than
   * confirmed writes): a message lost on the way is not detected. Once per process.
   * Absent: writes are always confirmed (local).
   */
  onWritesUnconfirmed?(cb: (info: { computerId: string }) => void): ChatDisposable
  /** Fires once with the process's terminal status. */
  onExit(cb: (e: { code: number | null; signal: string | null }) => void): ChatDisposable
  /** OS exit, before a paused stdout/stderr tail drains. Local/host bridges provide this. */
  onPhysicalExit?(cb: () => void): ChatDisposable
  /**
   * Fires when the process could not be started at all — a {@link ChatSpawnError}
   * when the cause is known. `onExit` may or may not follow; `onSpawn` never does.
   */
  onError(cb: (err: Error) => void): ChatDisposable
  /**
   * Write raw text to stdin; the caller appends any newline it needs. Resolves once
   * the bytes reached the process, rejects with a {@link ChatWriteError} when they
   * did not — never silently drops.
   */
  write(data: string, opts?: ChatWriteOptions): Promise<void>
  /** Pause physical input until one bounded async output spill write completes.
   * Never hold this for SQLite: protocol responses share the provider pipe. */
  setOutputPaused?(paused: boolean): void
  kill(signal?: string): void
}

/** Everything the exec side needs to start one chat agent process. */
export interface ChatSpawnSpec {
  /** `${taskId}:${tabId}`-scoped session key; a routed backend keys by this. */
  sessionId: string
  taskId: string
  /** `null` means "run on the hub". A routing backend reads this to dispatch. */
  computerId: string | null
  /**
   * The provider's binary NAME (e.g. `claude`), not an absolute path. Resolution
   * is the responsibility of whoever will run it — the hub's `whichBinary` runs a
   * LOCAL login shell, so a hub-resolved absolute path is meaningless on a
   * computer's filesystem.
   */
  binaryName: string
  args: string[]
  /**
   * Absolute cwd, or empty to let the COMPUTER resolve it from `projectId`. The
   * hub cannot: it held one path column covering every computer, so it could only
   * ever be right about one of them.
   */
  cwd: string
  /** Lets the computer resolve its own cwd when `cwd` is empty. */
  projectId?: string | null
  /** Identity/MCP env overlay for this spawn. */
  env: Record<string, string>
  /**
   * Agent-start admission lane on the computer (`foreground` = a user action,
   * `background` = a restore). Absent: foreground.
   */
  admission?: 'foreground' | 'background'
}

export interface ChatBackend {
  spawn(spec: ChatSpawnSpec): ChatProcHandle | Promise<ChatProcHandle>
  /**
   * Someone is waiting on this agent now: if its spawn is still queued for an
   * agent-start slot on its computer, start it next. Best-effort; absent = FIFO.
   */
  prioritize?(sessionId: string): void
}

/**
 * Split a raw chunk stream into lines, buffering partial tails.
 *
 * Replaces `readline.createInterface({ crlfDelay: Infinity })`, which needs a
 * real stream. Same contract: emit on `\n` or `\r\n`, never emit a partial line,
 * and hold an unterminated tail until more bytes arrive. A provider's NDJSON
 * line can exceed one chunk, so dropping the tail would corrupt the protocol.
 */
/** Feeds stdout chunks; `gap()` says output was lost before the next chunk. */
export interface LineSplitter {
  (chunk: string): void
  /**
   * Bytes were lost here: the unterminated tail so far and the next chunk's text up
   * to its first line end are halves of different lines — both are dropped, never
   * joined into one (corrupt) line.
   */
  gap(): void
}

export function createLineSplitter(onLine: (line: string) => void): LineSplitter {
  // The unterminated tail, as the chunks it arrived in: only each NEW chunk is
  // searched for '\n', so a line of tens of MB (an echoed attachment) costs
  // its length once, not its length per chunk.
  let pending: string[] = []
  // After a gap: drop text until the next line end (the lost line's own tail).
  let torn = false
  const feed = (chunk: string) => {
    let start = 0
    let index = chunk.indexOf('\n')
    if (torn) {
      if (index === -1) return
      torn = false
      start = index + 1
      index = chunk.indexOf('\n', start)
    }
    while (index !== -1) {
      pending.push(chunk.slice(start, index))
      let line = pending.length === 1 ? pending[0] : pending.join('')
      pending = []
      if (line.endsWith('\r')) line = line.slice(0, -1)
      onLine(line)
      start = index + 1
      index = chunk.indexOf('\n', start)
    }
    if (start < chunk.length) pending.push(start === 0 ? chunk : chunk.slice(start))
  }
  return Object.assign(feed, {
    gap: () => {
      pending = []
      torn = true
    }
  })
}

/**
 * Adapt a local `ChildProcess` onto {@link ChatProcHandle}. Keeps the in-process
 * path byte-identical to the pre-seam behavior — including tolerating a stdio
 * stream being absent, which the fake children in the transport tests rely on.
 */
export function childProcessToHandle(child: ChildProcess): ChatProcHandle {
  // Without a listener a broken pipe is an unhandled 'error' event that ends the
  // hub. Remembered so later writes are refused instead of attempted.
  let stdinBroken: string | null = null
  child.stdin?.on?.('error', (err: Error) => {
    stdinBroken = err.message
  })
  let exited = false
  child.on('exit', () => {
    exited = true
  })
  const attach = (
    stream: { on(ev: 'data', cb: (c: Buffer | string) => void): unknown; off?: unknown } | null,
    cb: (chunk: string) => void
  ): ChatDisposable => {
    if (!stream)
      return {
        dispose: () => {
          // Nothing was ever attached — this stdio stream is absent on the child.
        }
      }
    // One decoder per subscription: a character split across two reads is held
    // until its last byte arrives, never emitted as U+FFFD.
    const decoder = new StringDecoder('utf8')
    const listener = (c: Buffer | string): void => {
      const text = typeof c === 'string' ? c : decoder.write(c)
      if (text) cb(text)
    }
    stream.on('data', listener)
    return {
      dispose: () => {
        const off = (stream as { off?: (ev: string, l: unknown) => void }).off
        if (typeof off === 'function') off.call(stream, 'data', listener)
      }
    }
  }

  return {
    get pid(): number {
      return child.pid ?? 0
    },
    onSpawn: (cb) => {
      child.on('spawn', cb)
      return { dispose: () => void child.off?.('spawn', cb) }
    },
    onStdout: (cb) => attach(child.stdout as never, cb),
    onStderr: (cb) => attach(child.stderr as never, cb),
    setOutputPaused: (paused) => {
      for (const stream of [child.stdout, child.stderr]) {
        if (paused) stream?.pause?.()
        else stream?.resume?.()
      }
    },
    onPhysicalExit: (cb) => {
      if (exited) queueMicrotask(cb)
      else child.once('exit', cb)
      return { dispose: () => void child.off?.('exit', cb) }
    },
    onExit: (cb) => {
      const listener = (code: number | null, signal: NodeJS.Signals | null): void =>
        cb({ code, signal: signal != null ? String(signal) : null })
      // Physical exit can precede a paused pipe's final bytes. A generation ends
      // only after stdio closes, so its retained tail cannot become stale output.
      child.on('close', listener)
      return { dispose: () => void child.off?.('close', listener) }
    },
    onError: (cb) => {
      // ENOENT/EACCES on exec: the binary is not there (or not runnable).
      const listener = (err: NodeJS.ErrnoException): void =>
        cb(
          err.code === 'ENOENT'
            ? chatSpawnError('cli-not-installed', err.message, err.path)
            : err.syscall?.startsWith('spawn')
              ? chatSpawnError('spawn-failed', err.message)
              : err
        )
      child.on('error', listener)
      return { dispose: () => void child.off?.('error', listener) }
    },
    write: (data) => {
      const stdin = child.stdin
      if (!stdin || exited || stdinBroken !== null || stdin.destroyed || stdin.writableEnded) {
        return Promise.reject(
          chatWriteError(
            'not-delivered',
            `stdin is closed${stdinBroken ? ` (${stdinBroken})` : exited ? ' (process exited)' : ''}`
          )
        )
      }
      return new Promise<void>((resolve, reject) => {
        const fail = (err: unknown): void => {
          const message = err instanceof Error ? err.message : String(err)
          stdinBroken ??= message
          reject(chatWriteError('not-delivered', message))
        }
        try {
          stdin.write(data, (err) => (err ? fail(err) : resolve()))
        } catch (err) {
          fail(err)
        }
      })
    },
    kill: (signal) => {
      try {
        child.kill(signal as NodeJS.Signals | undefined)
      } catch {
        /* already gone */
      }
    }
  }
}

/**
 * The in-process `ChatBackend` — spawn the agent on THIS machine.
 *
 * Used as the `local` fallback of the routing chat backend, and it is the exact
 * behavior the transport had before the seam existed: resolve the binary on this
 * machine's PATH, sanitize the inherited env, overlay the per-spawn identity env.
 *
 * `whichBinary` is injected rather than imported so this module stays free of the
 * shell-probing machinery (and so tests can resolve without touching a shell).
 */
export function createLocalChatBackend(deps: {
  whichBinary: (name: string) => Promise<string | null>
  spawn?: typeof realSpawn
}): ChatBackend {
  const spawnFn = deps.spawn ?? realSpawn
  return {
    async spawn(spec: ChatSpawnSpec): Promise<ChatProcHandle> {
      // In-process spawn: refused on a hub with processes switched off.
      assertHubProcessesEnabled('hub.process.spawn', {
        op: 'chat.spawn',
        detail: { sessionId: spec.sessionId, taskId: spec.taskId }
      })
      assertChatCwdExists(spec.cwd)
      const binary = await deps.whichBinary(spec.binaryName)
      if (!binary) {
        throw chatSpawnError(
          'cli-not-installed',
          `Binary "${spec.binaryName}" not found on PATH. Install it or fix your shell's PATH.`,
          spec.binaryName
        )
      }
      return childProcessToHandle(
        spawnFn(binary, spec.args, {
          cwd: spec.cwd,
          env: childProcessEnv(spec.env),
          stdio: ['pipe', 'pipe', 'pipe'],
          shell: false
        })
      )
    }
  }
}
