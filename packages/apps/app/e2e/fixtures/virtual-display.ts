/**
 * A private X server for e2e runs on a headless Linux box.
 *
 * Electron needs a window server. macOS and Windows always have one; a Linux box
 * reached over SSH (the remote dev computer, a container) has neither `DISPLAY`
 * nor `WAYLAND_DISPLAY`, and every launch dies at once with "Missing X server or
 * $DISPLAY" — 3 attempts each, so the whole suite reads as ~430 unrelated
 * "Electron failed to launch" failures.
 *
 * Global setup starts one Xvfb per Playwright process and exports its `DISPLAY`;
 * workers inherit the runner's env and `fixtures/electron.ts` passes it on. Each
 * runner gets its own server (`-displayfd` lets Xvfb pick a free display number),
 * so concurrent shards and concurrent suites never share or race for one.
 *
 * The window is mapped there (`onPrivateDisplay`, fixtures/electron.ts): the app
 * keeps its main window hidden under Playwright so it never pops over a
 * developer's screen, but an UNMAPPED X11 window that is resized (the
 * `mainWindow` fixture's `setSize`) can fall to ~1 frame a second for good —
 * Chromium's frame pacing waits on a window the server never draws. Every
 * `requestAnimationFrame`-batched update then lands a second apart (chat
 * streaming coalesced to a handful of paints, 165-chat-long-session). Nobody sees
 * a private server, so the hidden-window rule has nothing to protect there.
 *
 * The server carries the e2e markers (`PLAYWRIGHT=1` + the owner pid), so if the
 * runner dies without its teardown, the next global setup reaps it exactly like
 * an orphaned app (stale-processes.ts) — a dev's own X server never matches.
 */
import { execFileSync, spawn } from 'node:child_process'
import { readdirSync, readFileSync, readlinkSync } from 'node:fs'
import type { Readable } from 'node:stream'
import {
  E2E_MARKER,
  E2E_OWNER,
  E2E_OWNER_ENV,
  parsePgrepOutput,
  readProcessEnviron
} from './stale-processes'

/** Linux without any display: the only case Electron cannot open a window. */
export function needsVirtualDisplay(
  platform: NodeJS.Platform,
  env: Readonly<Record<string, string | undefined>>
): boolean {
  if (platform !== 'linux') return false
  return !env.DISPLAY && !env.WAYLAND_DISPLAY
}

export type VirtualDisplay = {
  /** `:N`, ready for `DISPLAY`. */
  display: string
  pid: number
  stop: () => Promise<void>
}

const START_TIMEOUT_MS = 15_000

/** What {@link onPrivateDisplay} reads; injected by the unit test. */
export type ProcReader = {
  /** `/proc/net/unix`. */
  netUnix: () => string
  /** Pids of running `Xvfb` processes. */
  xvfbPids: () => number[]
  /** `socket:[inode]` targets of a process's open fds. */
  socketLinks: (pid: number) => string[]
  /** A process's environment as one blob (stale-processes.ts). */
  environ: (pid: number) => string
}

const linuxProc: ProcReader = {
  netUnix: () => readFileSync('/proc/net/unix', 'utf8'),
  xvfbPids: () =>
    parsePgrepOutput(
      (() => {
        try {
          return execFileSync('pgrep', ['-ax', 'Xvfb'], {
            encoding: 'utf8',
            timeout: 5_000,
            stdio: ['ignore', 'pipe', 'ignore']
          })
        } catch {
          return '' // exit 1: none running
        }
      })()
    ).map((c) => c.pid),
  socketLinks: (pid) => {
    const dir = `/proc/${pid}/fd`
    const links: string[] = []
    for (const fd of readdirSync(dir)) {
      try {
        links.push(readlinkSync(`${dir}/${fd}`))
      } catch {
        /* closed meanwhile */
      }
    }
    return links
  },
  environ: readProcessEnviron
}

/** Inodes of the sockets listening at the X socket of display `:n` (path or abstract). */
function listeningXSocketInodes(netUnix: string, n: string): Set<string> {
  const paths = new Set([`/tmp/.X11-unix/X${n}`, `@/tmp/.X11-unix/X${n}`])
  const inodes = new Set<string>()
  for (const line of netUnix.split('\n').slice(1)) {
    // Num RefCount Protocol Flags Type St Inode Path
    const cols = line.trim().split(/\s+/)
    if (cols.length < 8 || !paths.has(cols[7])) continue
    // __SO_ACCEPTCON: a listening socket, not a client's connection to it.
    if ((Number.parseInt(cols[3], 16) & 0x10000) === 0) continue
    inodes.add(cols[6])
  }
  return inodes
}

/**
 * Whether `DISPLAY` is served by an Xvfb an e2e global setup started — a private
 * server no one looks at — rather than a developer's own display. Decided from the
 * server process itself (it carries the e2e markers, see {@link startVirtualDisplay}):
 * an env flag from global setup would not reach the workers, whose config strips every
 * inherited `SLAYZONE_*` (caller-env.ts). Fails closed: anything unreadable, a
 * Wayland session (Electron opens its windows there, not on X), or a non-Linux box is not private.
 */
export function onPrivateDisplay(
  env: Readonly<Record<string, string | undefined>>,
  platform: NodeJS.Platform = process.platform,
  proc: ProcReader = linuxProc
): boolean {
  if (platform !== 'linux' || env.WAYLAND_DISPLAY) return false
  const n = /^:(\d+)(?:\.\d+)?$/.exec(env.DISPLAY ?? '')?.[1]
  if (!n) return false
  try {
    const inodes = listeningXSocketInodes(proc.netUnix(), n)
    if (inodes.size === 0) return false
    for (const pid of proc.xvfbPids()) {
      const serves = proc.socketLinks(pid).some((link) => {
        const inode = /^socket:\[(\d+)\]$/.exec(link)?.[1]
        return inode !== undefined && inodes.has(inode)
      })
      if (!serves) continue
      const environ = proc.environ(pid)
      return E2E_MARKER.test(environ) && E2E_OWNER.test(environ)
    }
    return false
  } catch {
    return false
  }
}

export async function startVirtualDisplay(opts: { ownerPid: number }): Promise<VirtualDisplay> {
  // -displayfd 3: Xvfb picks a free display number and writes it to fd 3 once it
  // accepts connections, so "started" and "ready" are the same event.
  // 1920x1080: specs that measure layout assume a desktop-sized screen.
  const child = spawn(
    'Xvfb',
    ['-displayfd', '3', '-screen', '0', '1920x1080x24', '-nolisten', 'tcp', '-noreset'],
    {
      stdio: ['ignore', 'ignore', 'pipe', 'pipe'],
      env: { ...process.env, PLAYWRIGHT: '1', [E2E_OWNER_ENV]: String(opts.ownerPid) }
    }
  )

  const display = await new Promise<string>((resolve, reject) => {
    let out = ''
    let err = ''
    const fail = (why: string) => {
      clearTimeout(timer)
      child.kill('SIGKILL')
      reject(
        new Error(
          `Could not start Xvfb for the e2e run (${why}). Electron needs a display on Linux: ` +
            `install Xvfb (apt install xvfb) or run with DISPLAY set.${err ? `\n${err.trim()}` : ''}`
        )
      )
    }
    const timer = setTimeout(() => fail(`no display after ${START_TIMEOUT_MS}ms`), START_TIMEOUT_MS)
    child.stderr?.on('data', (chunk: Buffer) => {
      err = (err + chunk.toString()).slice(-4_000)
    })
    ;(child.stdio[3] as Readable).on('data', (chunk: Buffer) => {
      out += chunk.toString()
      const m = /^(\d+)\n/.exec(out)
      if (!m) return
      clearTimeout(timer)
      resolve(`:${m[1]}`)
    })
    child.once('error', (e) => fail(e.message))
    child.once('exit', (code, signal) => fail(`exited with ${signal ?? code} before it was ready`))
  })

  // Past the handshake the pipes are only noise; never let them hold the runner open.
  child.stderr?.destroy()
  ;(child.stdio[3] as Readable).destroy()
  child.removeAllListeners('exit')
  child.unref()

  const pid = child.pid!
  return {
    display,
    pid,
    // ref() first: Playwright awaits the teardown with nothing else on its event
    // loop, and waiting on an unref'd child lets Node exit 0 mid-await — the run
    // then ends with no summary and no JSON report, its failures unreported.
    stop: () =>
      new Promise<void>((resolve) => {
        if (child.exitCode !== null || child.signalCode !== null) return resolve()
        child.ref()
        const force = setTimeout(() => child.kill('SIGKILL'), 5_000)
        child.once('exit', () => {
          clearTimeout(force)
          resolve()
        })
        child.kill('SIGTERM')
      })
  }
}
