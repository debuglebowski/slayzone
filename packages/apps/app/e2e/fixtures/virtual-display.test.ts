import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { build } from 'esbuild'
import { describe, expect, it } from 'vitest'
import {
  needsVirtualDisplay,
  onPrivateDisplay,
  startVirtualDisplay,
  type ProcReader
} from './virtual-display'

describe('needsVirtualDisplay', () => {
  it('is needed on Linux with neither an X nor a Wayland display', () => {
    expect(needsVirtualDisplay('linux', {})).toBe(true)
    expect(needsVirtualDisplay('linux', { DISPLAY: '' })).toBe(true)
  })

  it('keeps the display the caller already has', () => {
    expect(needsVirtualDisplay('linux', { DISPLAY: ':0' })).toBe(false)
    expect(needsVirtualDisplay('linux', { WAYLAND_DISPLAY: 'wayland-0' })).toBe(false)
  })

  it('is never needed off Linux: macOS and Windows always have a window server', () => {
    expect(needsVirtualDisplay('darwin', {})).toBe(false)
    expect(needsVirtualDisplay('win32', {})).toBe(false)
  })
})

describe('onPrivateDisplay', () => {
  // `/proc/net/unix`: the listening X socket of :42 (inode 111, path and abstract)
  // and a client's connection to it (inode 999, not listening).
  const netUnix = [
    'Num       RefCount Protocol Flags    Type St Inode Path',
    '0000000000000000: 00000002 00000000 00010000 0001 01 111 /tmp/.X11-unix/X42',
    '0000000000000000: 00000002 00000000 00010000 0001 01 112 @/tmp/.X11-unix/X42',
    '0000000000000000: 00000003 00000000 00000000 0001 03 999 /tmp/.X11-unix/X42'
  ].join('\n')
  const e2eEnviron = 'PATH=/usr/bin PLAYWRIGHT=1 SLAYZONE_E2E_OWNER_PID=4242'
  const proc = (over: Partial<ProcReader> = {}): ProcReader => ({
    netUnix: () => netUnix,
    xvfbPids: () => [7, 8],
    socketLinks: (pid) => (pid === 8 ? ['pipe:[5]', 'socket:[111]'] : ['socket:[999]']),
    environ: () => e2eEnviron,
    ...over
  })

  it('is the Xvfb an e2e global setup started', () => {
    expect(onPrivateDisplay({ DISPLAY: ':42' }, 'linux', proc())).toBe(true)
    expect(onPrivateDisplay({ DISPLAY: ':42.0' }, 'linux', proc())).toBe(true)
  })

  it("is never a developer's own display", () => {
    // An Xvfb without the e2e markers (xvfb-run by hand, a dev's own server).
    expect(onPrivateDisplay({ DISPLAY: ':42' }, 'linux', proc({ environ: () => 'PATH=/x' }))).toBe(
      false
    )
    // Another display than the e2e one, or none, or a remote one.
    expect(onPrivateDisplay({ DISPLAY: ':0' }, 'linux', proc())).toBe(false)
    expect(onPrivateDisplay({}, 'linux', proc())).toBe(false)
    expect(onPrivateDisplay({ DISPLAY: 'host:42' }, 'linux', proc())).toBe(false)
    // Only a client of :42 is an Xvfb: someone else serves it.
    expect(
      onPrivateDisplay({ DISPLAY: ':42' }, 'linux', proc({ socketLinks: () => ['socket:[999]'] }))
    ).toBe(false)
    // Electron opens on Wayland when there is one.
    expect(
      onPrivateDisplay({ DISPLAY: ':42', WAYLAND_DISPLAY: 'wayland-0' }, 'linux', proc())
    ).toBe(false)
    expect(onPrivateDisplay({ DISPLAY: ':42' }, 'darwin', proc())).toBe(false)
  })

  it('fails closed when the server cannot be read', () => {
    const unreadable = () => {
      throw new Error('EACCES')
    }
    expect(onPrivateDisplay({ DISPLAY: ':42' }, 'linux', proc({ environ: unreadable }))).toBe(false)
    expect(onPrivateDisplay({ DISPLAY: ':42' }, 'linux', proc({ netUnix: unreadable }))).toBe(false)
  })
})

const hasXvfb = (() => {
  try {
    execFileSync('which', ['Xvfb'], { stdio: 'ignore' })
    return true
  } catch {
    return false
  }
})()

describe.runIf(process.platform === 'linux' && hasXvfb)('startVirtualDisplay', () => {
  it('starts a private X server, names its display, and stops it', async () => {
    const display = await startVirtualDisplay({ ownerPid: process.pid })
    try {
      expect(display.display).toMatch(/^:\d+$/)
      // The server is up and owns its socket.
      const n = display.display.slice(1)
      expect(fs.existsSync(`/tmp/.X11-unix/X${n}`)).toBe(true)
      // It carries the e2e markers, so a later global setup reaps it if orphaned.
      const environ = fs.readFileSync(`/proc/${display.pid}/environ`, 'utf8')
      expect(environ).toContain('PLAYWRIGHT=1')
      expect(environ).toContain(`SLAYZONE_E2E_OWNER_PID=${process.pid}`)
      // …which is what tells the e2e window it may map there (fixtures/electron.ts).
      expect(onPrivateDisplay({ DISPLAY: display.display })).toBe(true)
    } finally {
      await display.stop()
    }
    expect(() => process.kill(display.pid, 0)).toThrow()
  })

  // Playwright awaits the teardown with nothing else on its event loop. A stop that
  // waits on an unref'd child lets Node exit 0 mid-await: no summary, no JSON
  // report, and every failure of the run reported as a pass.
  it('stop() holds the event loop until the server is gone', async () => {
    // Plain Node, bundled: a TS loader (tsx) keeps its own handles open and would
    // hide exactly the empty-loop exit this guards against.
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'slz-vdisplay-'))
    try {
      const entry = path.join(dir, 'entry.ts')
      fs.writeFileSync(
        entry,
        `import { startVirtualDisplay } from ${JSON.stringify(path.join(__dirname, 'virtual-display.ts'))}
         const d = await startVirtualDisplay({ ownerPid: process.pid })
         await d.stop()
         console.log('stopped ' + d.pid)`
      )
      const bundle = path.join(dir, 'entry.mjs')
      await build({
        entryPoints: [entry],
        outfile: bundle,
        bundle: true,
        platform: 'node',
        format: 'esm'
      })
      const out = execFileSync(process.execPath, [bundle], { encoding: 'utf8', timeout: 30_000 })
      const pid = Number(/stopped (\d+)/.exec(out)?.[1])
      expect(pid).toBeGreaterThan(0)
      expect(() => process.kill(pid, 0)).toThrow()
    } finally {
      fs.rmSync(dir, { recursive: true, force: true })
    }
  })
})
