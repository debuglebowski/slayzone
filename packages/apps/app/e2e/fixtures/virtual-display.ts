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
 * The server carries the e2e markers (`PLAYWRIGHT=1` + the owner pid), so if the
 * runner dies without its teardown, the next global setup reaps it exactly like
 * an orphaned app (stale-processes.ts) — a dev's own X server never matches.
 */
import { spawn } from 'node:child_process'
import type { Readable } from 'node:stream'
import { E2E_OWNER_ENV } from './stale-processes'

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
