import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import { describe, expect, it } from 'vitest'
import { needsVirtualDisplay, startVirtualDisplay } from './virtual-display'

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
    } finally {
      await display.stop()
    }
    expect(() => process.kill(display.pid, 0)).toThrow()
  })
})
