/**
 * Floating global agent panel — the Electron side.
 *
 * While the sidebar's Global Agent panel is open and the person switches to another
 * app, the agent's live terminal moves into a small always-on-top window so its
 * progress stays in view; returning to SlayZone moves it back. It can also be
 * detached (and closed) by hand.
 *
 * WHAT happens is decided by the pure reducer in `./floating-global-agent-panel/
 * state-machine`. This module owns everything impure: the native window, the
 * session's output routing, geometry, the OS-wide shortcut, client-settings
 * persistence, and the IPC/tRPC surface. It feeds the reducer lifecycle events and
 * runs every action the reducer returns.
 */
import { app, BrowserWindow, globalShortcut, ipcMain, screen } from 'electron'
import { EventEmitter } from 'node:events'
import { join } from 'node:path'
import { recordDiagnosticEvent } from '@slayzone/diagnostics/server'
import { readClientSettings, updateClientSettings } from '@slayzone/platform/client-settings'
import { resolveShortcutKeys, toElectronAccelerator } from '@slayzone/shortcuts'
import { getBufferSince, ptyEvents, redirectSessionWindow } from '@slayzone/terminal/electron'
import {
  reduce,
  type Action,
  type Context,
  type Event,
  type State
} from './floating-global-agent-panel/state-machine'

// ---------------------------------------------------------------------------
// Public shapes
// ---------------------------------------------------------------------------

export type FloatingWidgetStyle = 'widget' | 'icon'
export type FloatingWidgetPosition =
  | 'bottom-right'
  | 'bottom-left'
  | 'top-right'
  | 'top-left'
  | 'center-bottom'
  | 'center-left'
  | 'center-right'

export interface FloatingWidgetConfig {
  style: FloatingWidgetStyle
  position: FloatingWidgetPosition
}

/** What `getState()` answers and the `state` event carries. */
export interface FloatingPanelStatePayload {
  kind: string
  sessionId: string | null
  mode: 'auto' | 'manual' | null
  hasCustomSize: boolean
}

/** The session the floating window renders. */
export interface FloatingPanelSession {
  sessionId: string
  cwd: string
  mode: string
  hubId: string | null
}

type SessionMeta = { cwd?: string; mode?: string; hubId?: string | null }
type Size = { width: number; height: number }
type Rect = Size & { x: number; y: number }

export const floatingGlobalAgentPanelEvents = new EventEmitter() as EventEmitter & {
  on(event: 'state', listener: (payload: FloatingPanelStatePayload) => void): EventEmitter
  on(event: 'session-changed', listener: () => void): EventEmitter
  on(event: 'collapse-changed', listener: (collapsed: boolean) => void): EventEmitter
  off(event: string, listener: (...args: unknown[]) => void): EventEmitter
}

// ---------------------------------------------------------------------------
// Geometry (pure — exported for tests)
// ---------------------------------------------------------------------------

const DEFAULT_CONFIG: FloatingWidgetConfig = { style: 'widget', position: 'bottom-right' }

const STYLES: readonly FloatingWidgetStyle[] = ['widget', 'icon']

type Align = 'start' | 'middle' | 'end'

/** Where each position pins the window: [horizontal, vertical]. */
const ANCHORS: Record<FloatingWidgetPosition, readonly [Align, Align]> = {
  'top-left': ['start', 'start'],
  'top-right': ['end', 'start'],
  'bottom-left': ['start', 'end'],
  'bottom-right': ['end', 'end'],
  'center-bottom': ['middle', 'end'],
  'center-left': ['start', 'middle'],
  'center-right': ['end', 'middle']
}

const COLLAPSED_SIZES: Record<FloatingWidgetStyle, Size> = {
  widget: { width: 220, height: 80 },
  icon: { width: 60, height: 60 }
}

/** Expanded and resizable: the smallest the person may drag it to. */
const EXPANDED_MIN_SIZE: Size = { width: 300, height: 200 }
const DEFAULT_EXPANDED_WIDTH = 360

export function collapsedSizeFor(style: FloatingWidgetStyle): Size {
  return { ...COLLAPSED_SIZES[style] }
}

export function defaultExpandedSize(workArea: Rect): Size {
  return {
    width: Math.min(DEFAULT_EXPANDED_WIDTH, workArea.width),
    height: Math.round(workArea.height / 2)
  }
}

function alignOnAxis(origin: number, span: number, length: number, align: Align): number {
  if (align === 'start') return origin
  if (align === 'end') return origin + span - length
  return origin + Math.round((span - length) / 2)
}

/** The window's bounds, flush with the work area's edge(s) for `position`. */
export function anchoredBounds(
  workArea: Rect,
  requested: Size,
  position: FloatingWidgetPosition
): Rect {
  const width = Math.min(requested.width, workArea.width)
  const height = Math.min(requested.height, workArea.height)
  const [horizontal, vertical] = ANCHORS[position]
  return {
    x: alignOnAxis(workArea.x, workArea.width, width, horizontal),
    y: alignOnAxis(workArea.y, workArea.height, height, vertical),
    width,
    height
  }
}

function isPosition(value: unknown): value is FloatingWidgetPosition {
  return typeof value === 'string' && Object.hasOwn(ANCHORS, value)
}

function isStyle(value: unknown): value is FloatingWidgetStyle {
  return typeof value === 'string' && (STYLES as readonly string[]).includes(value)
}

/** Stored fields win field by field; anything unreadable is the default. */
export function parseWidgetConfig(stored: unknown): FloatingWidgetConfig {
  if (stored === null || typeof stored !== 'object') return { ...DEFAULT_CONFIG }
  const fields = stored as Record<string, unknown>
  return {
    style: isStyle(fields.style) ? fields.style : DEFAULT_CONFIG.style,
    position: isPosition(fields.position) ? fields.position : DEFAULT_CONFIG.position
  }
}

// ---------------------------------------------------------------------------
// Module state
// ---------------------------------------------------------------------------

const CHANNEL = 'floating-global-agent-panel'
const SHORTCUT_ID = 'global-agent-panel'
/** Quiet period after the last drag-resize before the size is written to disk. */
const SIZE_SAVE_DELAY_MS = 200
/** How long resize reports are attributed to our own setBounds (macOS animates it). */
const OWN_RESIZE_WINDOW_MS = { animated: 600, instant: 80 }

let state: State = { kind: 'disabled' }
const ctx: Context = { enabled: false, panelOpen: false, sessionId: null, collapsed: true }

let mainWindow: BrowserWindow | null = null
let floatingWindow: BrowserWindow | null = null
/** What the floating window renders now; null when no window shows anything. */
let showing: FloatingPanelSession | null = null
/** The newest session metadata a caller pushed (it may not be detached yet). */
let pushed: FloatingPanelSession | null = null

let widgetConfig: FloatingWidgetConfig = { ...DEFAULT_CONFIG }
/** The expanded size to use (the person's, from this run or a saved one). */
let expandedSize: Size | null = null
/** The person resized it THIS run: the reset button shows. */
let resizedThisSession = false
let sizeSaveTimer: ReturnType<typeof setTimeout> | null = null
/** Bounds we last applied, and until when resize reports may still be ours. */
let appliedSize: Size | null = null
let ownResizeUntil = 0

let readOverrides: () => Record<string, string | null> = () => ({})
let boundAccelerator: string | null = null
let setUpOnce = false

// ---------------------------------------------------------------------------
// Small helpers
// ---------------------------------------------------------------------------

function alive(win: BrowserWindow | null): win is BrowserWindow {
  return win !== null && !win.isDestroyed()
}

function sendTo(win: BrowserWindow | null, channel: string, ...args: unknown[]): void {
  if (!alive(win)) return
  try {
    win.webContents.send(channel, ...args)
  } catch {
    // Torn down between the check and the send.
  }
}

function statePayload(): FloatingPanelStatePayload {
  const detached = state.kind === 'detached' ? state : null
  return {
    kind: state.kind,
    sessionId: detached ? detached.sessionId : null,
    mode: detached ? detached.mode : null,
    hasCustomSize: resizedThisSession
  }
}

function publishState(): void {
  const payload = statePayload()
  sendTo(mainWindow, `${CHANNEL}:state`, payload)
  sendTo(floatingWindow, `${CHANNEL}:state`, payload)
  floatingGlobalAgentPanelEvents.emit('state', payload)
}

function announceSession(): void {
  sendTo(floatingWindow, `${CHANNEL}:session-changed`)
  floatingGlobalAgentPanelEvents.emit('session-changed')
}

function sessionFrom(sessionId: string, meta: SessionMeta | undefined): FloatingPanelSession {
  return {
    sessionId,
    cwd: meta?.cwd ?? '',
    mode: meta?.mode ?? 'claude-code',
    hubId: meta?.hubId ?? null
  }
}

function sameSession(a: FloatingPanelSession, b: FloatingPanelSession): boolean {
  return a.sessionId === b.sessionId && a.cwd === b.cwd && a.mode === b.mode && a.hubId === b.hubId
}

function storedPanelSettings(): { config?: unknown; expandedSize?: Size } {
  try {
    return readClientSettings().floatingAgentPanel ?? {}
  } catch {
    return {}
  }
}

function loadPersisted(): void {
  const stored = storedPanelSettings()
  widgetConfig = parseWidgetConfig(stored.config)
  // A size from an earlier run is used, but is not "customised this session".
  if (!resizedThisSession) expandedSize = stored.expandedSize ? { ...stored.expandedSize } : null
}

function writePanelSettings(next: { config?: unknown; expandedSize?: Size }): void {
  void updateClientSettings({ floatingAgentPanel: next }).catch(() => {
    // Not persisted: the in-memory value still holds for this run.
  })
}

function cancelSizeSave(): void {
  if (sizeSaveTimer === null) return
  clearTimeout(sizeSaveTimer)
  sizeSaveTimer = null
}

function scheduleSizeSave(): void {
  cancelSizeSave()
  sizeSaveTimer = setTimeout(() => {
    sizeSaveTimer = null
    if (!expandedSize) return
    const { config } = storedPanelSettings()
    writePanelSettings({ config, expandedSize: { ...expandedSize } })
  }, SIZE_SAVE_DELAY_MS)
}

/** The display the widget belongs on: the main window's, never "wherever the mouse is". */
function homeWorkArea(): Rect {
  if (alive(mainWindow)) {
    const b = mainWindow.getBounds()
    const centre = { x: b.x + Math.round(b.width / 2), y: b.y + Math.round(b.height / 2) }
    return screen.getDisplayNearestPoint(centre).workArea
  }
  return screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).workArea
}

function targetBounds(): Rect {
  const area = homeWorkArea()
  const size = ctx.collapsed
    ? collapsedSizeFor(widgetConfig.style)
    : (expandedSize ?? defaultExpandedSize(area))
  return anchoredBounds(area, size, widgetConfig.position)
}

// ---------------------------------------------------------------------------
// The floating window
// ---------------------------------------------------------------------------

function rendererUrl(): string {
  const query = new URLSearchParams({ floating: 'global-agent-panel' }).toString()
  const devServer = process.env['ELECTRON_RENDERER_URL']
  if (!app.isPackaged && devServer) return `${devServer}?${query}`
  return `file://${join(__dirname, '../renderer/index.html')}?${query}`
}

/** A size change the person made by dragging (not our own setBounds). */
function onFloatingResize(win: BrowserWindow): void {
  if (floatingWindow !== win || ctx.collapsed || !win.isResizable()) return
  const [width, height] = win.getSize()
  const ours =
    Date.now() < ownResizeUntil ||
    (appliedSize !== null && appliedSize.width === width && appliedSize.height === height)
  if (ours) return
  expandedSize = { width, height }
  const firstThisSession = !resizedThisSession
  resizedThisSession = true
  if (firstThisSession) publishState()
  scheduleSizeSave()
}

function buildFloatingWindow(): BrowserWindow {
  const initial = collapsedSizeFor(widgetConfig.style)
  const win = new BrowserWindow({
    width: initial.width,
    height: initial.height,
    show: false,
    frame: false,
    roundedCorners: true,
    hasShadow: true,
    backgroundColor: '#0b0b0c',
    skipTaskbar: true,
    hiddenInMissionControl: true,
    resizable: false,
    maximizable: false,
    fullscreenable: false,
    alwaysOnTop: true,
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false
    }
  })
  // Above ordinary floating windows (other apps' palettes, our own popovers).
  win.setAlwaysOnTop(true, 'pop-up-menu')

  win.on('focus', () => dispatch({ kind: 'floating-focus' }))
  win.on('blur', () => dispatch({ kind: 'floating-blur' }))
  win.on('resize', () => onFloatingResize(win))
  win.on('closed', () => {
    // Our own destroy clears `floatingWindow` first; anything else closed it.
    if (floatingWindow !== win) return
    floatingWindow = null
    showing = null
    dispatch({ kind: 'floating-window-closed' })
  })

  void win.loadURL(rendererUrl()).catch(() => {
    // The renderer reports its own boot failure (`:boot-failed`).
  })
  return win
}

// ---------------------------------------------------------------------------
// Reducer plumbing
// ---------------------------------------------------------------------------

const pendingEvents: Event[] = []
let draining = false

/**
 * Feed one event to the reducer and run its actions. Re-entrant safe: an event
 * raised while actions run (a window closing, a focus change) waits its turn, so
 * every action list runs against the state it was computed for.
 */
function dispatch(event: Event): void {
  pendingEvents.push(event)
  if (draining) return
  draining = true
  try {
    for (let next = pendingEvents.shift(); next; next = pendingEvents.shift()) {
      const result = reduce(state, next, ctx)
      state = result.state
      for (const action of result.actions) runAction(action)
    }
  } finally {
    draining = false
  }
}

type ActionOf<K extends Action['kind']> = Extract<Action, { kind: K }>
type Effects = { [K in Action['kind']]: (action: ActionOf<K>) => void }

const effects: Effects = {
  'create-floating-window': () => {
    loadPersisted()
    if (!alive(floatingWindow)) floatingWindow = buildFloatingWindow()
  },

  'destroy-floating-window': () => {
    const win = floatingWindow
    floatingWindow = null
    showing = null
    if (alive(win)) win.destroy()
  },

  'redirect-session-to-floating': ({ sessionId }) => {
    if (!alive(floatingWindow)) return
    // No local pty is fine: a hub-hosted session streams to whichever window
    // subscribes, so the window shows the session either way.
    redirectSessionWindow(sessionId, floatingWindow)
    showing =
      pushed && pushed.sessionId === sessionId ? { ...pushed } : sessionFrom(sessionId, undefined)
    announceSession()
  },

  'redirect-session-to-main': ({ sessionId }) => {
    if (alive(mainWindow)) redirectSessionWindow(sessionId, mainWindow)
  },

  'replay-buffer-to-main': ({ sessionId }) => {
    void getBufferSince(sessionId, -1)
      .then((replay) => {
        if (!replay) return
        const ordered = [...replay.chunks].sort((a, b) => a.seq - b.seq)
        for (const chunk of ordered) {
          if (!alive(mainWindow)) return
          sendTo(mainWindow, 'pty:data', sessionId, chunk.data, chunk.seq)
        }
      })
      .catch(() => {
        // Nothing to replay; the main terminal re-syncs on its own.
      })
  },

  'request-resize-main': ({ sessionId }) => {
    sendTo(mainWindow, 'pty:resize-needed', sessionId)
    ptyEvents.emit('resize-needed', sessionId)
  },

  // Never steal focus: activating the app would reattach the panel at once.
  'show-floating': () => {
    if (alive(floatingWindow)) floatingWindow.showInactive()
  },

  'hide-floating': () => {
    if (alive(floatingWindow)) floatingWindow.hide()
  },

  'apply-floating-bounds': ({ animate }) => {
    if (!alive(floatingWindow)) return
    const bounds = targetBounds()
    appliedSize = { width: bounds.width, height: bounds.height }
    ownResizeUntil =
      Date.now() + (animate ? OWN_RESIZE_WINDOW_MS.animated : OWN_RESIZE_WINDOW_MS.instant)
    floatingWindow.setBounds(bounds, animate)
  },

  'broadcast-state': () => publishState(),

  'log-diagnostic': ({ event, payload }) => {
    recordDiagnosticEvent({
      level: 'info',
      source: 'pty',
      event,
      payload: { stateKind: state.kind, ...payload }
    })
  },

  'register-floating-shortcut': () => bindShortcut(),

  'unregister-floating-shortcut': () => unbindShortcut(),

  'send-collapse-changed': ({ collapsed }) => {
    sendTo(floatingWindow, `${CHANNEL}:collapse-changed`, collapsed)
    floatingGlobalAgentPanelEvents.emit('collapse-changed', collapsed)
  },

  'set-collapsed': ({ collapsed }) => {
    ctx.collapsed = collapsed
  },

  'set-resizable': ({ resizable }) => {
    if (!alive(floatingWindow)) return
    floatingWindow.setResizable(resizable)
    // Collapsed is smaller than the expanded minimum: drop it or it clamps.
    if (resizable) floatingWindow.setMinimumSize(EXPANDED_MIN_SIZE.width, EXPANDED_MIN_SIZE.height)
    else floatingWindow.setMinimumSize(0, 0)
  },

  'clear-expanded-size': () => {
    cancelSizeSave()
    expandedSize = null
    resizedThisSession = false
    const { config } = storedPanelSettings()
    writePanelSettings(config === undefined ? {} : { config })
    publishState()
  }
}

function runAction(action: Action): void {
  const run = effects[action.kind] as (a: Action) => void
  run(action)
}

// ---------------------------------------------------------------------------
// Global shortcut
// ---------------------------------------------------------------------------

function onShortcutPressed(): void {
  if (state.kind === 'detached') dispatch({ kind: 'user-toggle-collapse' })
}

function bindShortcut(): void {
  let accelerator: string | null = null
  try {
    accelerator = toElectronAccelerator(resolveShortcutKeys(readOverrides(), SHORTCUT_ID))
  } catch {
    accelerator = null
  }
  if (accelerator === boundAccelerator) return
  unbindShortcut()
  if (!accelerator) return
  try {
    if (globalShortcut.register(accelerator, onShortcutPressed)) boundAccelerator = accelerator
  } catch {
    // Taken by another app or not a valid accelerator: the panel still works.
  }
}

function unbindShortcut(): void {
  const accelerator = boundAccelerator
  boundAccelerator = null
  if (!accelerator) return
  try {
    globalShortcut.unregister(accelerator)
  } catch {
    // Already gone.
  }
}

// ---------------------------------------------------------------------------
// Operations (behind both the IPC handlers and the `app.floatingAgent` router)
// ---------------------------------------------------------------------------

export const floatingGlobalAgentPanelOps = {
  setEnabled(enabled: boolean): { kind: string } {
    ctx.enabled = enabled
    dispatch({ kind: 'user-set-enabled', enabled })
    return { kind: state.kind }
  },

  setSessionId(sessionId: string | null, meta?: SessionMeta): { kind: string } {
    pushed = sessionId === null ? null : sessionFrom(sessionId, meta)
    ctx.sessionId = sessionId
    dispatch({ kind: 'session-id-changed', sessionId })
    // Same session, newer facts (folder, agent, hub): the window follows them.
    if (
      pushed &&
      showing &&
      showing.sessionId === pushed.sessionId &&
      !sameSession(showing, pushed)
    ) {
      showing = { ...pushed }
      announceSession()
    }
    return { kind: state.kind }
  },

  setPanelOpen(isOpen: boolean): { kind: string } {
    ctx.panelOpen = isOpen
    dispatch({ kind: 'panel-open-changed', isOpen })
    return { kind: state.kind }
  },

  toggleCollapse(): { kind: string; collapsed: boolean } {
    dispatch({ kind: 'user-toggle-collapse' })
    return { kind: state.kind, collapsed: ctx.collapsed }
  },

  resetSize(): { kind: string } {
    dispatch({ kind: 'user-reset-size' })
    return { kind: state.kind }
  },

  bootFailed(): void {
    dispatch({ kind: 'floating-boot-failed' })
  },

  detach(): FloatingPanelStatePayload {
    dispatch({ kind: 'user-detach' })
    return statePayload()
  },

  reattach(): FloatingPanelStatePayload {
    dispatch({ kind: 'user-reattach' })
    return statePayload()
  },

  getState(): FloatingPanelStatePayload {
    return statePayload()
  },

  getSession(): FloatingPanelSession | null {
    return showing ? { ...showing } : null
  },

  getConfig(): FloatingWidgetConfig {
    return { ...widgetConfig }
  }
}

// ---------------------------------------------------------------------------
// Wiring
// ---------------------------------------------------------------------------

export function isFloatingGlobalAgentPanelWebContents(wc: { id: number }): boolean {
  return alive(floatingWindow) && floatingWindow.webContents.id === wc.id
}

/** Register the main window: focusing it is what reattaches an auto-detached panel. */
export function attachFloatingGlobalAgentPanel(win: BrowserWindow): void {
  mainWindow = win
  win.on('focus', () => {
    if (mainWindow === win) dispatch({ kind: 'main-focus' })
  })
  win.on('closed', () => {
    if (mainWindow === win) mainWindow = null
  })
}

export function setupFloatingGlobalAgentPanel(
  overridesGetter?: () => Record<string, string | null>,
  options?: { enableIpcHandlers?: boolean }
): void {
  if (overridesGetter) readOverrides = overridesGetter
  if (setUpOnce) return
  setUpOnce = true
  loadPersisted()

  // Leaving the app entirely is the detach signal. `did-become-active` is NOT the
  // reattach signal: it fires before window focus settles, so a click on the
  // widget itself would reattach it — the main window's own focus is used.
  app.on('did-resign-active', () => dispatch({ kind: 'app-resign-active' }))
  app.on('will-quit', () => unbindShortcut())

  // The floating renderer reports a failed boot on every build (it is not a tRPC op).
  ipcMain.handle(`${CHANNEL}:boot-failed`, () => floatingGlobalAgentPanelOps.bootFailed())
  if (options?.enableIpcHandlers === false) return

  const ops = floatingGlobalAgentPanelOps
  const handlers: Record<string, (...args: unknown[]) => unknown> = {
    'set-enabled': (enabled) => ops.setEnabled(enabled === true),
    'set-session-id': (sessionId) =>
      ops.setSessionId(typeof sessionId === 'string' ? sessionId : null),
    'set-panel-open': (isOpen) => ops.setPanelOpen(isOpen === true),
    'toggle-collapse': () => ops.toggleCollapse(),
    'reset-size': () => ops.resetSize(),
    detach: () => ops.detach(),
    reattach: () => ops.reattach(),
    'get-state': () => ops.getState(),
    'get-session': () => ops.getSession(),
    'get-config': () => ops.getConfig()
  }
  for (const [name, handle] of Object.entries(handlers)) {
    ipcMain.handle(`${CHANNEL}:${name}`, (_event, ...args: unknown[]) => handle(...args))
  }
}
