import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { resolveShortcutKeys, toElectronAccelerator } from '@slayzone/shortcuts'

type Bounds = { x: number; y: number; width: number; height: number }

const fx = await vi.hoisted(async () => {
  const { EventEmitter } = await import('node:events')
  let nextWcId = 1

  class FakeWindow extends EventEmitter {
    bounds: Bounds
    destroyed = false
    visible = false
    resizable = false
    minimumSize: [number, number] = [0, 0]
    readonly webContents = { id: nextWcId++, send: vi.fn() }
    readonly loadURL = vi.fn(async () => undefined)
    readonly setAlwaysOnTop = vi.fn()
    constructor(opts?: { width?: number; height?: number }) {
      super()
      this.bounds = { x: 0, y: 0, width: opts?.width ?? 800, height: opts?.height ?? 600 }
      state.windows.push(this)
    }
    isDestroyed(): boolean {
      return this.destroyed
    }
    destroy(): void {
      this.destroyed = true
      this.emit('closed')
    }
    getBounds(): Bounds {
      return { ...this.bounds }
    }
    getSize(): [number, number] {
      return [this.bounds.width, this.bounds.height]
    }
    /** Like macOS: our own setBounds is reported as a resize too. */
    setBounds(next: Bounds): void {
      this.bounds = { ...next }
      this.emit('resize')
    }
    /** What a drag by the person looks like from the main process. */
    userResize(width: number, height: number): void {
      this.bounds = { ...this.bounds, width, height }
      this.emit('resize')
    }
    isResizable(): boolean {
      return this.resizable
    }
    setResizable(value: boolean): void {
      this.resizable = value
    }
    setMinimumSize(width: number, height: number): void {
      this.minimumSize = [width, height]
    }
    showInactive(): void {
      this.visible = true
    }
    hide(): void {
      this.visible = false
    }
  }

  const state = {
    windows: [] as FakeWindow[],
    app: new EventEmitter(),
    shortcuts: new Map<string, () => void>(),
    stored: {} as Record<string, unknown>,
    workArea: { x: 0, y: 25, width: 1440, height: 875 } as Bounds
  }
  return { FakeWindow, state, updateClientSettings: vi.fn() }
})

vi.mock('electron', () => ({
  BrowserWindow: fx.FakeWindow,
  app: Object.assign(fx.state.app, { isPackaged: true }),
  ipcMain: { handle: vi.fn() },
  globalShortcut: {
    register: vi.fn((acc: string, cb: () => void) => {
      fx.state.shortcuts.set(acc, cb)
      return true
    }),
    unregister: vi.fn((acc: string) => fx.state.shortcuts.delete(acc))
  },
  screen: {
    getDisplayNearestPoint: () => ({ workArea: fx.state.workArea }),
    getCursorScreenPoint: () => ({ x: 0, y: 0 })
  }
}))
vi.mock('@slayzone/platform/client-settings', () => ({
  readClientSettings: () => ({ floatingAgentPanel: fx.state.stored }),
  updateClientSettings: fx.updateClientSettings
}))
vi.mock('@slayzone/diagnostics/server', () => ({ recordDiagnosticEvent: vi.fn() }))
vi.mock('@slayzone/terminal/electron', () => ({
  redirectSessionWindow: vi.fn(() => true),
  getBufferSince: vi.fn(async () => null),
  ptyEvents: { emit: vi.fn() }
}))

type Panel = typeof import('./floating-global-agent-panel')

/** A fresh module (its state is module-level) with a main window, detached once. */
async function detachedPanel(stored: Record<string, unknown> = {}) {
  vi.resetModules()
  fx.state.windows.length = 0
  fx.state.shortcuts.clear()
  fx.state.app.removeAllListeners()
  fx.state.stored = stored
  const panel: Panel = await import('./floating-global-agent-panel')
  const main = new fx.FakeWindow({ width: 1200, height: 800 })
  panel.attachFloatingGlobalAgentPanel(main as never)
  panel.setupFloatingGlobalAgentPanel(() => ({}), { enableIpcHandlers: false })
  const ops = panel.floatingGlobalAgentPanelOps
  ops.setEnabled(true)
  ops.setPanelOpen(true)
  ops.setSessionId('session-1', { cwd: '/repo', mode: 'codex', hubId: null })
  ops.detach()
  const floating = fx.state.windows[1]
  return { panel, ops, main, floating }
}

const area = { x: 100, y: 50, width: 1000, height: 800 }

beforeEach(() => {
  vi.useFakeTimers()
  fx.updateClientSettings.mockReset()
  fx.updateClientSettings.mockImplementation(async () => ({}))
})
afterEach(() => {
  vi.useRealTimers()
})

describe('geometry', () => {
  it('pins each position flush to the work-area edge(s)', async () => {
    const { anchoredBounds } = await import('./floating-global-agent-panel')
    const size = { width: 200, height: 100 }
    const expected: Record<string, [number, number]> = {
      'top-left': [100, 50],
      'top-right': [900, 50],
      'bottom-left': [100, 750],
      'bottom-right': [900, 750],
      'center-bottom': [500, 750],
      'center-left': [100, 400],
      'center-right': [900, 400]
    }
    for (const [position, [x, y]] of Object.entries(expected)) {
      expect(anchoredBounds(area, size, position as never)).toEqual({ x, y, ...size })
    }
  })

  it('collapses to a bar for `widget` and a small square for `icon`', async () => {
    const { collapsedSizeFor } = await import('./floating-global-agent-panel')
    expect(collapsedSizeFor('widget')).toEqual({ width: 220, height: 80 })
    expect(collapsedSizeFor('icon')).toEqual({ width: 60, height: 60 })
  })

  it('reads stored config field by field, defaults for the rest', async () => {
    const { parseWidgetConfig } = await import('./floating-global-agent-panel')
    expect(parseWidgetConfig(undefined)).toEqual({ style: 'widget', position: 'bottom-right' })
    expect(parseWidgetConfig({ style: 'icon', position: 'nowhere' })).toEqual({
      style: 'icon',
      position: 'bottom-right'
    })
  })
})

describe('sizing a detached panel', () => {
  it('opens collapsed at the configured corner, without taking focus', async () => {
    const { floating, ops } = await detachedPanel({
      config: { style: 'icon', position: 'top-left' }
    })
    expect(floating.getBounds()).toEqual({ x: 0, y: 25, width: 60, height: 60 })
    expect(floating.visible).toBe(true)
    expect(ops.getState()).toMatchObject({ kind: 'detached', mode: 'manual', hasCustomSize: false })
    expect(ops.getSession()).toEqual({
      sessionId: 'session-1',
      cwd: '/repo',
      mode: 'codex',
      hubId: null
    })
  })

  it('expands to a narrow half-height panel by default', async () => {
    const { floating, ops } = await detachedPanel()
    expect(ops.toggleCollapse()).toEqual({ kind: 'detached', collapsed: false })
    expect(floating.getBounds()).toEqual({
      x: 1440 - 360,
      y: 25 + 875 - 438,
      width: 360,
      height: 438
    })
    expect(floating.resizable).toBe(true)
    ops.toggleCollapse()
    expect(floating.minimumSize).toEqual([0, 0])
  })

  it('expands to the saved size, which is not a customisation of this session', async () => {
    const { floating, ops } = await detachedPanel({ expandedSize: { width: 500, height: 600 } })
    ops.toggleCollapse()
    expect(floating.getSize()).toEqual([500, 600])
    expect(ops.getState().hasCustomSize).toBe(false)
  })
})

describe('remembering a drag-resize', () => {
  it('counts the person’s resize, saves it after a pause, keeps the config', async () => {
    const config = { style: 'widget', position: 'bottom-left' }
    const { floating, ops, panel } = await detachedPanel({ config })
    const states: boolean[] = []
    panel.floatingGlobalAgentPanelEvents.on('state', (s) => states.push(s.hasCustomSize))
    ops.toggleCollapse()
    vi.advanceTimersByTime(1000)

    floating.userResize(480, 520)
    expect(ops.getState().hasCustomSize).toBe(true)
    expect(states).toEqual([true])
    expect(fx.updateClientSettings).not.toHaveBeenCalled()
    vi.advanceTimersByTime(250)
    expect(fx.updateClientSettings).toHaveBeenCalledWith({
      floatingAgentPanel: { config, expandedSize: { width: 480, height: 520 } }
    })
  })

  it('ignores the resizes our own (animated) placement reports', async () => {
    const { floating, ops } = await detachedPanel()
    ops.toggleCollapse()
    floating.userResize(400, 401) // mid-animation frame
    vi.advanceTimersByTime(1000)
    expect(ops.getState().hasCustomSize).toBe(false)
    expect(fx.updateClientSettings).not.toHaveBeenCalled()
  })

  it('reset forgets the size in memory and on disk, keeping the config', async () => {
    const config = { style: 'widget', position: 'top-right' }
    const { floating, ops } = await detachedPanel({ config })
    ops.toggleCollapse()
    vi.advanceTimersByTime(1000)
    floating.userResize(480, 520)
    ops.resetSize()
    vi.advanceTimersByTime(1000)
    expect(ops.getState().hasCustomSize).toBe(false)
    expect(fx.updateClientSettings).toHaveBeenCalledTimes(1)
    expect(fx.updateClientSettings).toHaveBeenCalledWith({ floatingAgentPanel: { config } })
    expect(floating.getSize()).toEqual([360, 438])
  })
})

describe('global shortcut', () => {
  const accelerator = toElectronAccelerator(resolveShortcutKeys({}, 'global-agent-panel'))

  it('toggles collapse only while detached, and is released on reattach and quit', async () => {
    const { ops } = await detachedPanel()
    const press = fx.state.shortcuts.get(accelerator as string)
    expect(press).toBeDefined()
    press?.()
    expect(ops.toggleCollapse().collapsed).toBe(true) // the press expanded it; this collapses

    ops.reattach()
    expect(fx.state.shortcuts.size).toBe(0)
    press?.()
    expect(ops.getState().kind).toBe('attached')

    ops.detach()
    expect(fx.state.shortcuts.size).toBe(1)
    fx.state.app.emit('will-quit')
    expect(fx.state.shortcuts.size).toBe(0)
  })
})
