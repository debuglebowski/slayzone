import { randomUUID } from 'node:crypto'
import {
  clipboard,
  Menu,
  shell,
  WebContentsView,
  session,
  webContents,
  type BrowserWindow
} from 'electron'
import { join } from 'path'
import {
  isIsolatedPartition,
  LOCAL_BROWSER_PARTITION,
  WEB_PANEL_PARTITION
} from '@slayzone/task-browser/shared'

/** The user's own browser and the web panels: the only trusted panel sessions. */
const isTrustedPanelPartition = (partition: string): boolean =>
  partition === LOCAL_BROWSER_PARTITION || partition === WEB_PANEL_PARTITION

/** Each extension host serves one of these user-owned browser sessions. */
const usesExtensions = (entry: { partition: string }): boolean =>
  entry.partition === LOCAL_BROWSER_PARTITION || entry.partition === LAUNCH_BROWSER_PARTITION
import { EventEmitter } from 'node:events'
import { recordDiagnosticEvent } from '@slayzone/diagnostics/server'
import { clientEvents } from './client-events'

// View event stream — forwarded to this app's renderers by the client-local browser
// host (`browser-host-ipc.ts`). App-menu keys pressed in a view (reload the app, go
// home, …) go onto `clientEvents`, which the client host pushes to the renderers.
export const browserViewEvents = new EventEmitter() as EventEmitter & {
  on(event: 'event', listener: (e: unknown) => void): EventEmitter
  on(event: 'shortcut', listener: (payload: unknown) => void): EventEmitter
  on(event: 'focused', listener: (payload: { viewId: string }) => void): EventEmitter
  on(
    event: 'engaged',
    listener: (payload: { taskId: string; hostWebContentsId: number | null }) => void
  ): EventEmitter
  on(event: 'create-task-from-link', listener: (intent: unknown) => void): EventEmitter
  off(event: string, listener: (...args: unknown[]) => void): EventEmitter
}
import {
  buildEmulatedMediaParams,
  buildForcedHtmlThemeScript,
  fileUrlToSlzFileUrl,
  slzFileUrlToFileUrl,
  type ForcedHtmlTheme
} from '@slayzone/platform'
import { DebuggerHolders, type DebuggerHolder } from './debugger-holders'
import { isEngagementInputType, shouldReportEngagement } from '@slayzone/terminal/server'
import type { ElectronChromeExtensions } from 'electron-chrome-extensions'
import type { BrowserCreateTaskFromLinkIntent } from '@slayzone/types'
import { stepZoom, type DesktopHandoffPolicy } from '@slayzone/task-contracts'
import { BROWSER_WHEEL_ZOOM_CHANNEL, isWheelZoomDirection } from '@slayzone/platform/wheel-zoom'
import { WEBVIEW_DESKTOP_HANDOFF_SCRIPT } from '../shared/webview-desktop-handoff-script'
import {
  buildBrowserLinkContextMenuItems,
  normalizeBrowserLinkContextMenuInput,
  type BrowserLinkContextMenuAction
} from './browser-link-context-menu'
import { classifyBrowserViewKey } from './browser-view-keys'
import {
  isBrowserAccessibleContents,
  isHumanSignInPartition,
  isHumanSignInSession
} from './human-sign-in-context'
import { focusRestoreTarget, NavFocusGuard } from './browser-view-nav-focus-guard'
import {
  isOutsideWindow,
  PARK_FALLBACK_SIZE,
  PARK_ORIGIN,
  planNativeBounds,
  type Size
} from './browser-view-park'
import {
  BROWSER_CREATE_TASK_FROM_LINK_BRIDGE_KEY,
  BROWSER_CREATE_TASK_FROM_LINK_INSTALLED_KEY,
  buildBrowserCreateTaskFromLinkCaptureScript
} from '../shared/browser-link-task-capture-script'
import { LAUNCH_BROWSER_PARTITION } from '../shared/launch-browser'

// Ensure the modified-link capture listener exists on every document swap.
const MODIFIED_LINK_CAPTURE_SCRIPT = buildBrowserCreateTaskFromLinkCaptureScript(
  BROWSER_CREATE_TASK_FROM_LINK_BRIDGE_KEY,
  BROWSER_CREATE_TASK_FROM_LINK_INSTALLED_KEY
)

export type ViewKind = 'browser-tab' | 'web-panel'

export interface CreateViewOpts {
  taskId: string
  tabId: string
  partition?: string
  url: string
  bounds: ViewBounds
  kind?: ViewKind
  desktopHandoffPolicy?: DesktopHandoffPolicy | null
}

export interface ViewBounds {
  x: number
  y: number
  width: number
  height: number
}

interface ViewEntry {
  view: WebContentsView
  taskId: string
  tabId: string
  partition: string
  bounds: ViewBounds
  visible: boolean
  lastBounds: ViewBounds | null
  lastUsed: number
  isMultiDevice: boolean
  keyboardPassthrough: boolean
  kind: ViewKind
  desktopHandoffPolicy: DesktopHandoffPolicy | null
  /** Window currently hosting this WCV. null = use the manager's mainWindow. */
  currentWindow: BrowserWindow | null
  /** Agent-lock: drop OS-origin input via CDP Input.setIgnoreInputEvents while true. */
  locked: boolean
  /** Which features are holding the CDP session open. See `debugger-holders`. */
  debuggerHolders: DebuggerHolders
  /** Forced color scheme for this view, or null to follow the OS. */
  forcedTheme: ForcedHtmlTheme | null
  /** Nav-state mirror for `state-snapshot` replay — late `onEvent` subscribers
   * (createView's loadURL races the WS round-trip) resync from these instead of
   * missing did-navigate/dom-ready and stranding the loading overlay. */
  domReady: boolean
  hasLoadedRealPage: boolean
  favicon: string | null
  lastError: { code: number; description: string; url: string } | null
  /** Size the native host last took (attach, or setBounds while overlapping
   * the window). null = unknown. See `browser-view-park`. */
  nativeSize: Size | null
  /** Background throttling is off because the view is parked yet visible. */
  parkedLive: boolean
}

interface BrowserViewEvent {
  viewId: string
  type: string
  [key: string]: unknown
}

interface BrowserCreateTaskFromLinkPayload {
  url: string
  linkText?: string
  source: BrowserCreateTaskFromLinkIntent['source']
}

interface MouseDownInputLike {
  type: 'mouseDown'
  button?: string
  x?: number
  y?: number
  alt?: boolean
  shift?: boolean
  meta?: boolean
  control?: boolean
}

function getModifiedClickPoint(input: Electron.Input): { x: number; y: number } | null {
  if (input.type !== 'mouseDown') return null
  const mouseInput = input as Electron.Input & MouseDownInputLike
  if (mouseInput.button !== 'left') return null
  if (!mouseInput.alt || !mouseInput.shift || mouseInput.meta || mouseInput.control) return null

  const x = typeof mouseInput.x === 'number' ? mouseInput.x : NaN
  const y = typeof mouseInput.y === 'number' ? mouseInput.y : NaN
  if (!Number.isFinite(x) || !Number.isFinite(y)) return null

  return { x, y }
}

const MAX_SINGLE_DEVICE_VIEWS_PER_TASK = 6

let viewCounter = 0

export class BrowserViewManager {
  private views = new Map<string, ViewEntry>()
  private mainWindow: BrowserWindow | null = null
  private sessionResolver: ((partition: string) => Electron.Session) | null = null

  // A separate instance owns private sign-in views. Generic task methods cannot
  // resolve its view IDs.
  constructor(
    private readonly launch?: { getSession: () => Electron.Session; events: EventEmitter }
  ) {}

  private get events(): EventEmitter {
    return this.launch?.events ?? browserViewEvents
  }

  /** How a partition becomes a configured session (validated by the host). */
  setSessionResolver(resolve: (partition: string) => Electron.Session): void {
    this.sessionResolver = resolve
  }
  /** Whether the user just acted in a web contents (one call per act). */
  private userActed: (webContentsId: number) => boolean = () => false
  setUserActedCheck(check: (webContentsId: number) => boolean): void {
    this.userActed = check
  }
  /** The user reloads a web contents with the reload shortcut main received in it. */
  private onUserReload: ((webContentsId: number) => void) | null = null
  setUserReloadHook(hook: (webContentsId: number) => void): void {
    this.onUserReload = hook
  }
  /** viewId → ts of the last deliberate focus request (focus API / CLI click).
   * The nav focus-steal guard treats focus gains near these as intentional. */
  private explicitFocusAt = new Map<string, number>()
  private allHidden = false
  private chromeExtensions: ElectronChromeExtensions | null = null
  private lastCreateTaskFromLinkSignature = ''
  private lastCreateTaskFromLinkAt = 0
  private onHandoffPolicyChange:
    | ((wcId: number, policy: DesktopHandoffPolicy | null) => void)
    | null = null
  /** tabId → resolver for a tab main asked the panel to open (extension chrome.tabs.create). */
  private pendingTabOpens = new Map<string, (entry: ViewEntry) => void>()

  setMainWindow(win: BrowserWindow) {
    this.mainWindow = win
  }

  setChromeExtensions(ext: ElectronChromeExtensions) {
    this.chromeExtensions = ext
  }

  setHandoffPolicyChangeCallback(cb: (wcId: number, policy: DesktopHandoffPolicy | null) => void) {
    this.onHandoffPolicyChange = cb
  }

  setHandoffPolicy(viewId: string, policy: DesktopHandoffPolicy | null): void {
    const entry = this.views.get(viewId)
    if (!entry) return
    entry.desktopHandoffPolicy = policy
    if (!entry.view.webContents.isDestroyed()) {
      this.onHandoffPolicyChange?.(entry.view.webContents.id, policy)
    }
  }

  createView(opts: CreateViewOpts, win = this.mainWindow): string | null {
    if (!win || win.isDestroyed()) {
      console.warn('[browser-view-manager] createView: mainWindow not ready')
      return null
    }

    const viewId = `bv-${++viewCounter}`
    const partition = this.launch
      ? LAUNCH_BROWSER_PARTITION
      : opts.partition || LOCAL_BROWSER_PARTITION
    if (!this.launch && isHumanSignInPartition(partition)) return null
    // Validates the partition and sets its session up (marker header, network guard).
    const viewSession =
      this.launch?.getSession() ??
      (this.sessionResolver ? this.sessionResolver(partition) : session.fromPartition(partition))
    if (isHumanSignInSession(viewSession) !== Boolean(this.launch)) return null
    const kind: ViewKind = opts.kind ?? 'browser-tab'

    // LRU eviction: enforce cap for single-device views (skip web-panel kind)
    if (kind !== 'web-panel' && !this.launch) {
      this.evictIfNeeded(opts.taskId)
    }

    const view = new WebContentsView({
      webPreferences: {
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        devTools: !this.launch,
        session: viewSession,
        preload: join(__dirname, '../preload/browser-chrome-preload.js')
      }
    })

    const initialPolicy = opts.desktopHandoffPolicy ?? null
    const entry: ViewEntry = {
      view,
      taskId: opts.taskId,
      tabId: opts.tabId,
      partition,
      bounds: opts.bounds,
      visible: true,
      lastBounds: null,
      lastUsed: Date.now(),
      isMultiDevice: false,
      keyboardPassthrough: false,
      kind,
      desktopHandoffPolicy: initialPolicy,
      currentWindow: win === this.mainWindow ? null : win,
      locked: false,
      debuggerHolders: new DebuggerHolders(),
      forcedTheme: null,
      domReady: false,
      hasLoadedRealPage: false,
      favicon: null,
      lastError: null,
      nativeSize: null,
      parkedLive: false
    }

    this.views.set(viewId, entry)
    this.pendingTabOpens.get(opts.tabId)?.(entry)

    // Always add to window first so the view is properly initialized
    this.addToWindow(entry)
    this.applyNativeBounds(entry, opts.bounds)

    if (this.allHidden) {
      // Dialog overlay is active — hide immediately, will restore via showAll
      entry.lastBounds = opts.bounds
      this.removeFromWindow(entry)
    }

    this.attachEventListeners(viewId, view)
    this.applySpoofing(view.webContents, entry)
    this.applyVisualZoomLimits(view.webContents)
    this.handleWheelZoom(view.webContents)

    // Register tab with Chrome extension system: browser tabs of the user's own
    // browser only — extensions live on that session, and the extension system throws
    // for a web contents of any other (an isolated tab, a remote hub's partition).
    if (kind !== 'web-panel' && usesExtensions(entry) && this.chromeExtensions && win) {
      this.chromeExtensions.addTab(view.webContents, win)
      if (!this.launch) this.chromeExtensions.selectTab(view.webContents)
    }

    // Mirror initial handoff policy so main-process hardening listeners see it immediately
    if (initialPolicy) {
      this.onHandoffPolicyChange?.(view.webContents.id, initialPolicy)
    }

    if (opts.url && opts.url !== 'about:blank') {
      view.webContents.loadURL(fileUrlToSlzFileUrl(opts.url))
    }

    return viewId
  }

  destroyView(viewId: string): void {
    const entry = this.views.get(viewId)
    if (!entry) return

    // Unregister from Chrome extension system before destroying (browser tabs only)
    if (
      entry.kind !== 'web-panel' &&
      usesExtensions(entry) &&
      this.chromeExtensions &&
      !entry.view.webContents.isDestroyed()
    ) {
      this.chromeExtensions.removeTab(entry.view.webContents)
    }

    // Clear handoff policy mirror
    if (!entry.view.webContents.isDestroyed()) {
      this.onHandoffPolicyChange?.(entry.view.webContents.id, null)
    }

    this.views.delete(viewId)
    this.explicitFocusAt.delete(viewId)
    this.removeFromWindow(entry)

    // Restore focus to main renderer after removing native view.
    // Skip when window is backgrounded — webContents.focus() on a non-focused
    // window can surface the app on macOS.
    if (this.mainWindow && !this.mainWindow.isDestroyed() && this.mainWindow.isFocused()) {
      this.mainWindow.webContents.focus()
    }

    if (!entry.view.webContents.isDestroyed()) {
      // Bypass beforeunload handlers that could prevent closing
      entry.view.webContents.on('will-prevent-unload', (e) => e.preventDefault())
      entry.view.webContents.close()
      // Fallback: if close() didn't kill it within 1s, force-crash the renderer
      const wc = entry.view.webContents
      setTimeout(() => {
        if (!wc.isDestroyed()) wc.forcefullyCrashRenderer()
      }, 1000)
    }
  }

  destroyAllForTask(taskId: string): void {
    for (const [viewId, entry] of this.views) {
      if (entry.taskId === taskId) {
        this.destroyView(viewId)
      }
    }
  }

  setBounds(viewId: string, bounds: ViewBounds): void {
    const entry = this.views.get(viewId)
    if (!entry) return

    entry.bounds = bounds
    if (entry.visible && !this.allHidden) {
      this.applyNativeBounds(entry, bounds)
    } else {
      entry.lastBounds = bounds
    }
  }

  setVisible(viewId: string, visible: boolean): void {
    const entry = this.views.get(viewId)
    if (!entry) return

    entry.visible = visible
    if (visible) {
      entry.lastUsed = Date.now()
      // Notify extension system of active tab change (browser tabs only)
      if (entry.kind !== 'web-panel' && usesExtensions(entry) && this.chromeExtensions) {
        this.chromeExtensions.selectTab(entry.view.webContents)
      }
    }

    if (!visible) this.setParkedLive(entry, false)

    if (this.allHidden) {
      // Store bounds for restoration when overlay closes
      if (visible) entry.lastBounds = entry.bounds
      // Don't add to window while allHidden
      this.removeFromWindow(entry)
      return
    }

    if (visible) {
      // Bounds BEFORE attach: the attach is what applies the size to the page
      // when the bounds are parked off-window (see browser-view-park).
      this.applyNativeBounds(entry, entry.bounds)
      this.addToWindow(entry)
    } else {
      this.removeFromWindow(entry)
    }
  }

  /**
   * No panel shows the view any more, but it lives on (the renderer's browser-view
   * keeper holds it for its task): move it off the window at its current size, so it
   * never covers what is on screen now and its page keeps its layout. Visibility is
   * kept, so the tab that was painting keeps painting (parked live: agents drive it).
   * Focus inside it goes back to the window.
   */
  park(viewId: string): void {
    const entry = this.views.get(viewId)
    if (!entry) return
    // The size it was last given; a view never sized yet (1x1) takes its page's size.
    const size =
      entry.bounds.width > 1 && entry.bounds.height > 1
        ? entry.bounds
        : (entry.nativeSize ?? entry.bounds)
    const width = size.width > 1 ? size.width : PARK_FALLBACK_SIZE.width
    const height = size.height > 1 ? size.height : PARK_FALLBACK_SIZE.height
    const hadFocus = !entry.view.webContents.isDestroyed() && entry.view.webContents.isFocused()
    this.setBounds(viewId, { x: PARK_ORIGIN.x, y: PARK_ORIGIN.y, width, height })
    if (
      hadFocus &&
      this.mainWindow &&
      !this.mainWindow.isDestroyed() &&
      this.mainWindow.isFocused()
    )
      this.mainWindow.webContents.focus()
  }

  /**
   * Agent lock: silence OS-origin keyboard/mouse/wheel input via CDP
   * `Input.setIgnoreInputEvents`. CDP-dispatched events and `executeJavaScript`
   * / `loadURL` bypass the gate, so agent CLI ops keep working while the user
   * cannot interact. The WCV stays visible and rendering.
   *
   * Cross-process navigation drops the CDP session and the ignore flag, so a
   * `did-navigate` / `render-process-gone` listener (in `attachEventListeners`)
   * calls `reapplyLockIfNeeded` to re-attach and re-send the ignore command.
   */
  async setLocked(viewId: string, locked: boolean): Promise<void> {
    const entry = this.views.get(viewId)
    if (!entry) return
    if (entry.locked === locked) return
    entry.locked = locked
    await this.syncLockState(entry)
  }

  /**
   * Attach the CDP session on behalf of `holder` if nothing holds it yet.
   * Returns false when no session could be had — DevTools owns it, or the
   * attach threw — so callers fall back rather than assume an override landed.
   */
  private acquireDebugger(entry: ViewEntry, holder: DebuggerHolder): boolean {
    const wc = entry.view.webContents
    if (wc.isDestroyed()) return false
    if (wc.isDevToolsOpened()) return false
    try {
      if (entry.debuggerHolders.acquire(holder, wc.debugger.isAttached())) {
        wc.debugger.attach('1.3')
      }
      return wc.debugger.isAttached()
    } catch (err) {
      console.warn('[browser-view-manager] acquireDebugger failed:', err)
      entry.debuggerHolders.reset()
      return false
    }
  }

  /** Drop `holder`'s claim, detaching only once nothing else wants the session. */
  private releaseDebugger(entry: ViewEntry, holder: DebuggerHolder): void {
    const wc = entry.view.webContents
    if (wc.isDestroyed()) return
    try {
      if (entry.debuggerHolders.release(holder) && wc.debugger.isAttached()) {
        wc.debugger.detach()
      }
    } catch {
      /* the session is already gone; nothing to detach */
    }
  }

  /**
   * Re-send every override this view still wants. CDP overrides are bound to
   * the session, so anything that drops it — a re-attach, a crash, DevTools
   * closing — needs all of them replayed, not just the one being changed.
   * Idempotent, so over-calling it from nav listeners is free.
   */
  private async reapplyDebuggerState(entry: ViewEntry): Promise<void> {
    const wc = entry.view.webContents
    if (wc.isDestroyed()) return
    if (!wc.debugger.isAttached()) return
    try {
      if (entry.locked) {
        await wc.debugger.sendCommand('Input.setIgnoreInputEvents', { ignore: true })
      }
      if (entry.forcedTheme) {
        await wc.debugger.sendCommand(
          'Emulation.setEmulatedMedia',
          buildEmulatedMediaParams(entry.forcedTheme)
        )
      }
    } catch (err) {
      console.warn('[browser-view-manager] reapplyDebuggerState failed:', err)
    }
  }

  /** Re-apply the current lock state to CDP. Idempotent; called by setLocked + nav listeners. */
  private async syncLockState(entry: ViewEntry): Promise<void> {
    const wc = entry.view.webContents
    if (wc.isDestroyed()) return

    try {
      if (entry.locked) {
        if (!this.acquireDebugger(entry, 'lock')) return
        await wc.debugger.sendCommand('Input.setIgnoreInputEvents', { ignore: true })
      } else {
        if (wc.debugger.isAttached()) {
          try {
            await wc.debugger.sendCommand('Input.setIgnoreInputEvents', { ignore: false })
          } catch {
            /* ignore */
          }
        }
        this.releaseDebugger(entry, 'lock')
      }
    } catch (err) {
      console.warn('[browser-view-manager] syncLockState failed:', err)
      this.releaseDebugger(entry, 'lock')
    }
  }

  /**
   * Force a color scheme on this view, or pass null to follow the OS again.
   *
   * Three layers, because no single one is both complete and self-sufficient:
   * `Emulation.setEmulatedMedia` is the only thing that changes what the
   * engine reports — so runtime-injected CSS obeys it too — but it needs a
   * debugger session, which DevTools can take. The injected script's
   * `color-scheme` and `data-theme` need no session, so a view being
   * inspected degrades instead of snapping back.
   */
  async setForcedTheme(viewId: string, theme: ForcedHtmlTheme | null): Promise<void> {
    const entry = this.views.get(viewId)
    if (!entry) return
    entry.forcedTheme = theme
    const wc = entry.view.webContents
    if (wc.isDestroyed()) return

    if (theme) {
      if (this.acquireDebugger(entry, 'theme')) {
        try {
          await wc.debugger.sendCommand(
            'Emulation.setEmulatedMedia',
            buildEmulatedMediaParams(theme)
          )
        } catch (err) {
          console.warn('[browser-view-manager] setForcedTheme emulation failed:', err)
        }
      }
    } else {
      if (wc.debugger.isAttached()) {
        try {
          await wc.debugger.sendCommand(
            'Emulation.setEmulatedMedia',
            buildEmulatedMediaParams(null)
          )
        } catch {
          /* ignore */
        }
      }
      this.releaseDebugger(entry, 'theme')
    }

    await this.applyForcedThemeScript(entry)
  }

  /** Layers 2 and 3 — the parts that survive without a debugger session. */
  private async applyForcedThemeScript(entry: ViewEntry): Promise<void> {
    const wc = entry.view.webContents
    if (wc.isDestroyed()) return
    try {
      await wc.mainFrame.executeJavaScript(buildForcedHtmlThemeScript(entry.forcedTheme))
    } catch {
      /* no document yet; dom-ready will re-run it */
    }
  }

  getForcedTheme(viewId: string): ForcedHtmlTheme | null {
    return this.views.get(viewId)?.forcedTheme ?? null
  }

  isLocked(viewId: string): boolean {
    return this.views.get(viewId)?.locked ?? false
  }

  hideAll(): void {
    if (this.allHidden) return
    this.allHidden = true

    for (const entry of this.views.values()) {
      // Remove ALL views from window, not just visible ones — a view might have been
      // re-added by setVisible(true) between the dialog's render and this hideAll call
      if (!entry.lastBounds) entry.lastBounds = entry.bounds
      this.removeFromWindow(entry)
    }

    // Restore focus to renderer so dialogs can receive keyboard input.
    // Skip when window is backgrounded — webContents.focus() on a non-focused
    // window can surface the app on macOS.
    if (this.mainWindow && !this.mainWindow.isDestroyed() && this.mainWindow.isFocused()) {
      this.mainWindow.webContents.focus()
    }
  }

  showAll(): void {
    if (!this.allHidden) return
    this.allHidden = false

    for (const entry of this.views.values()) {
      if (entry.visible && entry.lastBounds) {
        this.applyNativeBounds(entry, entry.lastBounds)
        this.addToWindow(entry)
        entry.lastBounds = null
      }
    }
  }

  navigate(viewId: string, url: string): void {
    const wc = this.getWebContents(viewId)
    if (!wc) return
    wc.loadURL(fileUrlToSlzFileUrl(url))
  }

  goBack(viewId: string): void {
    this.getWebContents(viewId)?.navigationHistory.goBack()
  }

  goForward(viewId: string): void {
    this.getWebContents(viewId)?.navigationHistory.goForward()
  }

  reload(viewId: string, ignoreCache?: boolean): void {
    const wc = this.getWebContents(viewId)
    if (!wc) return
    if (ignoreCache) {
      wc.reloadIgnoringCache()
    } else {
      wc.reload()
    }
  }

  stop(viewId: string): void {
    this.getWebContents(viewId)?.stop()
  }

  async executeJs(viewId: string, code: string): Promise<unknown> {
    const wc = this.getWebContents(viewId)
    if (!wc || !wc.mainFrame) return undefined
    return wc.mainFrame.executeJavaScript(code, true)
  }

  async insertCss(viewId: string, css: string): Promise<string> {
    const wc = this.getWebContents(viewId)
    if (!wc) return ''
    return wc.insertCSS(css)
  }

  async removeCss(viewId: string, key: string): Promise<void> {
    const wc = this.getWebContents(viewId)
    if (!wc) return
    await wc.removeInsertedCSS(key)
  }

  setZoom(viewId: string, factor: number): void {
    const wc = this.getWebContents(viewId)
    if (!wc) return
    wc.setZoomFactor(factor)
  }

  /** Cmd/Ctrl+wheel in the page (browser-chrome preload) steps its zoom on the app's zoom ladder. */
  private handleWheelZoom(wc: Electron.WebContents): void {
    wc.ipc.on(BROWSER_WHEEL_ZOOM_CHANNEL, (_e, direction: unknown) => {
      if (!isWheelZoomDirection(direction) || wc.isDestroyed()) return
      const pct = Math.round(wc.zoomFactor * 100)
      const next = stepZoom(pct, direction === 'in' ? 1 : -1)
      wc.setZoomFactor(next / 100)
      // The panel shows the zoom (its ⋯ Zoom row) and remembers it for the site.
      const found = this.entryForWebContents(wc)
      if (!found) return
      this.events.emit('event', {
        viewId: found[0],
        type: 'zoom-changed',
        zoomPct: next,
        url: wc.getURL()
      })
    })
  }

  private applyVisualZoomLimits(wc: Electron.WebContents): void {
    const apply = () => {
      if (wc.isDestroyed()) return
      void wc.setVisualZoomLevelLimits(1, 3).catch(() => {
        // Rejects when the frame is swapped out between the isDestroyed() check
        // and the IPC landing. Pinch-zoom limits are cosmetic — never worth a throw.
      })
    }
    apply()
    // Re-apply on each navigation — visual zoom limits are per-frame and reset
    // when a new main frame document is committed.
    wc.on('did-finish-load', apply)
    wc.on('did-frame-finish-load', (_e, isMainFrame) => {
      if (isMainFrame) apply()
    })
  }

  focus(viewId: string): void {
    const wc = this.getWebContents(viewId)
    if (!wc) return
    this.explicitFocusAt.set(viewId, Date.now())
    wc.focus()
  }

  findInPage(
    viewId: string,
    text: string,
    options?: { forward?: boolean; findNext?: boolean; matchCase?: boolean }
  ): number | null {
    const wc = this.getWebContents(viewId)
    if (!wc) return null
    return wc.findInPage(text, options)
  }

  stopFindInPage(
    viewId: string,
    action: 'clearSelection' | 'keepSelection' | 'activateSelection'
  ): void {
    const wc = this.getWebContents(viewId)
    if (!wc) return
    wc.stopFindInPage(action)
  }

  setKeyboardPassthrough(viewId: string, enabled: boolean): void {
    const entry = this.views.get(viewId)
    if (entry) entry.keyboardPassthrough = enabled
  }

  sendInputEvent(viewId: string, input: Electron.KeyboardInputEvent): void {
    const wc = this.getWebContents(viewId)
    if (!wc) return
    wc.sendInputEvent(input)
  }

  openDevTools(viewId: string, mode: 'bottom' | 'right' | 'undocked' | 'detach'): void {
    const wc = this.getWebContents(viewId)
    if (!wc) return
    wc.openDevTools({ mode })
  }

  closeDevTools(viewId: string): void {
    const wc = this.getWebContents(viewId)
    if (!wc) return
    wc.closeDevTools()
  }

  isDevToolsOpen(viewId: string): boolean {
    const wc = this.getWebContents(viewId)
    return wc?.isDevToolsOpened() ?? false
  }

  /** Event-shaped nav-state snapshot (`type: 'state-snapshot'`) for one view.
   * Replayed to new `onEvent` subscribers — a renderer subscribing after
   * createView's loadURL (WS round-trip race) resyncs from this instead of
   * missing did-navigate/dom-ready and stranding its loading overlay. */
  getStateSnapshot(viewId: string): BrowserViewEvent | null {
    const entry = this.views.get(viewId)
    const wc = this.getWebContents(viewId)
    if (!entry || !wc) return null
    return {
      viewId,
      type: 'state-snapshot',
      url: slzFileUrlToFileUrl(wc.getURL()),
      title: wc.getTitle(),
      favicon: entry.favicon,
      canGoBack: wc.navigationHistory.canGoBack(),
      canGoForward: wc.navigationHistory.canGoForward(),
      isLoading: wc.isLoading(),
      domReady: entry.domReady,
      hasLoadedRealPage: entry.hasLoadedRealPage,
      error: entry.lastError
    }
  }

  getAllStateSnapshots(): BrowserViewEvent[] {
    const snapshots: BrowserViewEvent[] = []
    for (const viewId of this.views.keys()) {
      const s = this.getStateSnapshot(viewId)
      if (s) snapshots.push(s)
    }
    return snapshots
  }

  // --- Test-only methods (registered when PLAYWRIGHT) ---

  getUrl(viewId: string): string {
    const wc = this.getWebContents(viewId)
    return wc?.getURL() ?? ''
  }

  getBounds(viewId: string): ViewBounds | null {
    const entry = this.views.get(viewId)
    return entry?.bounds ?? null
  }

  getAllViewIds(): string[] {
    return [...this.views.keys()]
  }

  getViewsForTask(taskId: string): string[] {
    const ids: string[] = []
    for (const [viewId, entry] of this.views) {
      if (entry.taskId === taskId) ids.push(viewId)
    }
    return ids
  }

  /** Diagnostic snapshot of every WCV currently registered. */
  listViews(): Array<{
    viewId: string
    taskId: string
    tabId: string
    kind: ViewKind
    visible: boolean
    nativelyAttached: boolean
    currentWindowId: number | null
    url: string
    partition: string
  }> {
    const out: ReturnType<BrowserViewManager['listViews']> = []
    for (const [viewId, entry] of this.views) {
      const contents = entry.view.webContents
      if (!contents.isDestroyed() && !isBrowserAccessibleContents(contents)) continue
      const win =
        entry.currentWindow && !entry.currentWindow.isDestroyed()
          ? entry.currentWindow
          : this.mainWindow
      let nativelyAttached = false
      try {
        nativelyAttached =
          !!win && !win.isDestroyed() && win.contentView.children.includes(entry.view)
      } catch {
        /* ignore */
      }
      let url = ''
      try {
        url = contents.isDestroyed() ? '<destroyed>' : contents.getURL()
      } catch {
        /* ignore */
      }
      out.push({
        viewId,
        taskId: entry.taskId,
        tabId: entry.tabId,
        kind: entry.kind,
        visible: entry.visible,
        nativelyAttached,
        currentWindowId: entry.currentWindow ? entry.currentWindow.webContents.id : null,
        url,
        partition: entry.partition
      })
    }
    return out
  }

  isFocused(viewId: string): boolean {
    const wc = this.getWebContents(viewId)
    return wc?.isFocused() ?? false
  }

  /** Reset all state — destroy all views and clear allHidden flag. */
  reset(): void {
    for (const viewId of [...this.views.keys()]) {
      this.destroyView(viewId)
    }
    this.allHidden = false
  }

  /** Returns the webContents of the most recently used visible view. */
  getActiveWebContents(): Electron.WebContents | null {
    let best: ViewEntry | null = null
    for (const entry of this.views.values()) {
      if (!entry.visible || !isBrowserAccessibleContents(entry.view.webContents)) continue
      if (!best || entry.lastUsed > best.lastUsed) best = entry
    }
    return best?.view.webContents ?? null
  }

  getVisibleExtensionTab(viewId: string): {
    window: BrowserWindow
    tab: Electron.WebContents
  } | null {
    const entry = this.views.get(viewId)
    if (!entry?.visible || this.allHidden || !usesExtensions(entry)) return null
    const window = this.windowFor(entry)
    const tab = this.getWebContents(viewId)
    return window && !window.isDestroyed() && tab ? { window, tab } : null
  }

  getTaskTabUrl(viewId: string, sender: Electron.WebContents): string | null {
    const entry = this.views.get(viewId)
    if (this.launch || entry?.kind !== 'browser-tab') return null
    // The panel selects the tab. Its menu can temporarily detach the native view.
    if (this.getViewOwner(viewId) !== sender) return null
    return this.getWebContents(viewId)?.getURL() ?? null
  }

  getViewOwner(viewId: string): Electron.WebContents | null {
    const entry = this.views.get(viewId)
    const window = entry ? this.windowFor(entry) : null
    return window && !window.isDestroyed() ? window.webContents : null
  }

  destroyViewsForWindow(window: BrowserWindow): void {
    for (const [viewId, entry] of this.views) {
      if ((entry.currentWindow ?? this.mainWindow) === window) this.destroyView(viewId)
    }
  }

  /** Returns the ACTUAL native view bounds (what Electron is rendering), not the bookkeeping bounds. */
  getActualNativeBounds(viewId: string): ViewBounds | null {
    const entry = this.views.get(viewId)
    if (!entry) return null
    return entry.view.getBounds()
  }

  isAllHidden(): boolean {
    return this.allHidden
  }

  getViewVisible(viewId: string): boolean {
    return this.views.get(viewId)?.visible ?? false
  }

  /** Returns the number of WebContentsView children on the main window — the REAL native state. */
  getNativeChildViewCount(): number {
    if (!this.mainWindow || this.mainWindow.isDestroyed()) return 0
    return this.mainWindow.contentView.children.length
  }

  isViewNativelyVisible(viewId: string): boolean {
    const entry = this.views.get(viewId)
    if (!entry) return false
    // entry.visible = logical state (tab active). allHidden = dialog overlay.
    // The native view is shown only when both conditions allow it.
    return entry.visible && !this.allHidden
  }

  getPartition(viewId: string): string | null {
    return this.views.get(viewId)?.partition ?? null
  }

  getWebContentsId(viewId: string): number | null {
    const wc = this.getWebContents(viewId)
    return wc?.id ?? null
  }

  getKind(viewId: string): ViewKind | null {
    return this.views.get(viewId)?.kind ?? null
  }

  getZoomFactor(viewId: string): number | null {
    const wc = this.getWebContents(viewId)
    return wc?.zoomFactor ?? null
  }

  async dispatchMouseClick(
    viewId: string,
    point: { x: number; y: number },
    modifiers: Array<'shift' | 'control' | 'alt' | 'meta'> = []
  ): Promise<boolean> {
    const wc = this.getWebContents(viewId)
    if (!wc) return false

    this.explicitFocusAt.set(viewId, Date.now())
    wc.focus()
    const modifierMask = modifiers.reduce((mask, modifier) => {
      switch (modifier) {
        case 'alt':
          return mask | 1
        case 'control':
          return mask | 2
        case 'meta':
          return mask | 4
        case 'shift':
          return mask | 8
      }
    }, 0)

    const attachedHere = !wc.debugger.isAttached()
    try {
      if (attachedHere) wc.debugger.attach('1.3')
      await wc.debugger.sendCommand('Input.dispatchMouseEvent', {
        type: 'mouseMoved',
        x: point.x,
        y: point.y,
        modifiers: modifierMask
      })
      await wc.debugger.sendCommand('Input.dispatchMouseEvent', {
        type: 'mousePressed',
        x: point.x,
        y: point.y,
        button: 'left',
        clickCount: 1,
        modifiers: modifierMask
      })
      await wc.debugger.sendCommand('Input.dispatchMouseEvent', {
        type: 'mouseReleased',
        x: point.x,
        y: point.y,
        button: 'left',
        clickCount: 1,
        modifiers: modifierMask
      })
      return true
    } finally {
      if (attachedHere && wc.debugger.isAttached()) wc.debugger.detach()
    }
  }

  emitCreateTaskFromLinkForWebContents(
    webContentsId: number,
    payload: BrowserCreateTaskFromLinkPayload
  ): boolean {
    for (const [viewId, entry] of this.views) {
      if (entry.view.webContents.id !== webContentsId) continue
      return this.emitCreateTaskFromLinkForView(viewId, payload)
    }

    return false
  }

  emitCreateTaskFromLinkForView(
    viewId: string,
    payload: BrowserCreateTaskFromLinkPayload
  ): boolean {
    const entry = this.views.get(viewId)
    if (!entry || !this.mainWindow || this.mainWindow.isDestroyed()) return false

    const signature = `${viewId}::${payload.url}::${payload.linkText ?? ''}`
    const now = Date.now()
    if (
      signature === this.lastCreateTaskFromLinkSignature &&
      now - this.lastCreateTaskFromLinkAt < 300
    ) {
      return false
    }
    this.lastCreateTaskFromLinkSignature = signature
    this.lastCreateTaskFromLinkAt = now

    const intent: BrowserCreateTaskFromLinkIntent = {
      viewId,
      taskId: entry.taskId,
      url: payload.url,
      linkText: payload.linkText,
      source: payload.source
    }

    this.events.emit('create-task-from-link', intent)
    return true
  }

  runLinkContextMenuAction(
    viewId: string,
    input: { linkURL: string; linkText: string },
    action: BrowserLinkContextMenuAction
  ): boolean {
    const entry = this.views.get(viewId)
    if (!entry) return false

    const normalizedInput = normalizeBrowserLinkContextMenuInput(input)
    const items = buildBrowserLinkContextMenuItems(normalizedInput)
    if (!items.some((item) => item.action === action)) return false

    switch (action) {
      case 'create-task-from-link':
        return this.emitCreateTaskFromLinkForView(viewId, {
          url: normalizedInput.linkURL,
          linkText: normalizedInput.linkText || undefined,
          source: 'link-context-menu'
        })
      case 'open-link-in-new-tab': {
        if (!this.mainWindow || this.mainWindow.isDestroyed()) return false
        const newTabEvent = {
          viewId,
          type: 'new-tab-request' as const,
          url: normalizedInput.linkURL,
          background: false,
          taskId: entry.taskId,
          // A tab opened from an isolated tab stays isolated.
          isolated: isIsolatedPartition(entry.partition)
        }
        this.events.emit('event', newTabEvent)
        return true
      }
      case 'copy-link':
        void clipboard.writeText(normalizedInput.linkURL)
        return true
      case 'open-link-externally':
        void shell.openExternal(normalizedInput.linkURL)
        return true
    }
  }

  private async emitCreateTaskFromLinkAtPoint(
    viewId: string,
    point: { x: number; y: number }
  ): Promise<void> {
    const wc = this.getWebContents(viewId)
    if (!wc || !wc.mainFrame) return

    const payload = await wc.mainFrame
      .executeJavaScript(
        `
      (() => {
        const element = document.elementFromPoint(${point.x}, ${point.y})
        if (!element || typeof element.closest !== 'function') return null
        const anchor = element.closest('a[href]')
        if (!anchor) return null

        const href = (typeof anchor.href === 'string' ? anchor.href : anchor.getAttribute('href') || '').trim()
        if (!/^https?:\\/\\//i.test(href)) return null

        const linkTextRaw =
          typeof anchor.innerText === 'string' && anchor.innerText.trim()
            ? anchor.innerText
            : anchor.textContent || anchor.getAttribute('aria-label') || ''
        const linkText = linkTextRaw.replace(/\\s+/g, ' ').trim()

        return {
          url: href,
          linkText: linkText || undefined,
        }
      })()
    `,
        true
      )
      .catch(() => null)

    if (!payload || typeof payload !== 'object') return
    const url = 'url' in payload && typeof payload.url === 'string' ? payload.url : ''
    if (!/^https?:\/\//i.test(url)) return
    const linkText =
      'linkText' in payload && typeof payload.linkText === 'string' ? payload.linkText : undefined

    this.emitCreateTaskFromLinkForView(viewId, {
      url,
      linkText,
      source: 'modified-link-click'
    })
  }

  // --- Internal ---

  private applySpoofing(wc: Electron.WebContents, entry: ViewEntry): void {
    // chrome.csi and chrome.loadTimes are Chrome-specific APIs that BotGuard checks.
    // The electron-chrome-extensions library provides real chrome.runtime but not these.
    const CSI_LOADTIMES_SCRIPT = `(function() {
      if (!window.chrome) window.chrome = {};
      if (!window.chrome.csi) {
        window.chrome.csi = function() { return { startE: Date.now(), onloadT: 0, pageT: performance.now(), tran: 15 }; };
      }
      if (!window.chrome.loadTimes) {
        window.chrome.loadTimes = function() { return {
          commitLoadTime: Date.now() / 1000, connectionInfo: 'h2',
          finishDocumentLoadTime: 0, finishLoadTime: 0, firstPaintAfterLoadTime: 0, firstPaintTime: 0,
          navigationType: 'Other', npnNegotiatedProtocol: 'h2',
          requestTime: Date.now() / 1000 - 0.16, startLoadTime: Date.now() / 1000 - 0.16,
          wasAlternateProtocolAvailable: false, wasFetchedViaSpdy: true, wasNpnNegotiated: true,
        }; };
      }
    })();`

    const inject = (url?: string) => {
      if (!wc.mainFrame) return
      // Inject chrome.csi/loadTimes on all pages (lightweight, no Object.defineProperty)
      wc.mainFrame.executeJavaScript(CSI_LOADTIMES_SCRIPT).catch(() => {
        // Rejects if the page navigates again before the script lands. The next
        // did-navigate re-injects, so a lost attempt costs nothing.
      })
      // Inject full desktop handoff hardening only when a policy is set (web panels with handoff)
      if (!entry.desktopHandoffPolicy) return
      try {
        if (url && new URL(url).hostname.endsWith('.google.com')) return
      } catch {
        /* invalid URL — inject */
      }
      wc.mainFrame.executeJavaScript(WEBVIEW_DESKTOP_HANDOFF_SCRIPT).catch(() => {
        // Same as above — re-injected on the next did-navigate if this one is lost.
      })
    }
    wc.on('did-navigate', (_event, url) => inject(url))
  }

  // ── Chrome-extension tab hooks (electron-chrome-extensions ChromeExtensionImpl) ──
  // Extensions (1Password's sign-in page, settings, unlock) open, focus and close
  // tabs through chrome.tabs.*. Browser-panel tabs are owned by the renderer, so
  // main asks the panel to do it (the same `onEvent` channel Cmd+Click uses) and,
  // for a new tab, waits for the tab's view to be created.

  private entryForWebContents(wc: Electron.WebContents): [string, ViewEntry] | null {
    for (const [viewId, entry] of this.views) {
      if (entry.kind === 'browser-tab' && entry.view.webContents === wc) return [viewId, entry]
    }
    return null
  }

  /** The browser tab an extension acts from: its opener tab, else the last one used. */
  private extensionSourceTab(openerTabId: number | undefined): [string, ViewEntry] | null {
    let latest: [string, ViewEntry] | null = null
    for (const [viewId, entry] of this.views) {
      if (entry.kind !== 'browser-tab' || entry.view.webContents.isDestroyed()) continue
      if (openerTabId !== undefined && entry.view.webContents.id === openerTabId) {
        return [viewId, entry]
      }
      if (!latest || entry.lastUsed > latest[1].lastUsed) latest = [viewId, entry]
    }
    return latest
  }

  /**
   * Opens a browser-panel tab for an extension, in the task of the tab it acts
   * from, and resolves once that tab's page exists. Always a foreground tab: a
   * background panel tab has no page until it is first shown, and the extension
   * needs the page back.
   */
  async createTabForExtension(details: {
    url?: string
    openerTabId?: number
  }): Promise<[Electron.WebContents, BrowserWindow]> {
    const source = this.extensionSourceTab(details.openerTabId)
    if (!source) throw new Error('No browser panel tab is open to open the extension tab next to')
    const [sourceViewId, sourceEntry] = source
    const tabId = `tab-ext-${randomUUID().slice(0, 8)}`
    const created = new Promise<ViewEntry>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pendingTabOpens.delete(tabId)
        reject(new Error('Timed out waiting for the browser panel to open the extension tab'))
      }, 15_000)
      this.pendingTabOpens.set(tabId, (entry) => {
        clearTimeout(timer)
        this.pendingTabOpens.delete(tabId)
        resolve(entry)
      })
    })
    this.events.emit('event', {
      viewId: sourceViewId,
      type: 'new-tab-request',
      url: details.url || 'about:blank',
      background: false,
      taskId: sourceEntry.taskId,
      tabId,
      isolated: isIsolatedPartition(sourceEntry.partition)
    })
    const entry = await created
    const win = this.windowFor(entry)
    if (!win) throw new Error('The browser panel window is gone')
    return [entry.view.webContents, win]
  }

  /** chrome.tabs.update({ active: true }): switch the panel to that tab. */
  selectTabForExtension(wc: Electron.WebContents): void {
    const found = this.entryForWebContents(wc)
    if (!found) return
    const [viewId, entry] = found
    this.events.emit('event', {
      viewId,
      type: 'select-tab-request',
      taskId: entry.taskId,
      tabId: entry.tabId
    })
  }

  /** chrome.tabs.remove: close that panel tab. */
  removeTabForExtension(wc: Electron.WebContents): void {
    const found = this.entryForWebContents(wc)
    if (!found) return
    const [viewId, entry] = found
    this.events.emit('event', {
      viewId,
      type: 'close-tab-request',
      taskId: entry.taskId,
      tabId: entry.tabId
    })
  }

  private getWebContents(viewId: string): Electron.WebContents | null {
    const contents = this.views.get(viewId)?.view.webContents
    if (this.launch) return contents && !contents.isDestroyed() ? contents : null
    return isBrowserAccessibleContents(contents) ? contents : null
  }

  /** Resolves the BrowserWindow currently hosting this view (defaults to mainWindow). */
  private windowFor(entry: ViewEntry): BrowserWindow | null {
    if (entry.currentWindow && !entry.currentWindow.isDestroyed()) return entry.currentWindow
    return this.mainWindow
  }

  private addToWindow(entry: ViewEntry): void {
    const win = this.windowFor(entry)
    if (!win || win.isDestroyed()) return
    try {
      // addChildView is a no-op if already a child (just reorders to top)
      win.contentView.addChildView(entry.view)
      // Attaching applies the current bounds to the native host.
      entry.nativeSize = this.currentSize(entry)
    } catch {
      /* view may be destroyed */
    }
  }

  private removeFromWindow(entry: ViewEntry): void {
    const win = this.windowFor(entry)
    if (!win || win.isDestroyed()) return
    try {
      win.contentView.removeChildView(entry.view)
    } catch {
      /* view may already be removed */
    }
  }

  /**
   * Move a WCV from its current host window to a new BrowserWindow. Used when
   * the renderer in another window claims this view (multi-window task).
   */
  reparentView(viewId: string, newWindow: BrowserWindow): boolean {
    const entry = this.views.get(viewId)
    if (!entry || newWindow.isDestroyed()) return false
    const oldWin = this.windowFor(entry)
    if (oldWin && !oldWin.isDestroyed() && oldWin !== newWindow) {
      try {
        oldWin.contentView.removeChildView(entry.view)
      } catch {
        /* ignore */
      }
    }
    entry.currentWindow = newWindow
    // Only attach when the view is logically shown. Force-attaching a hidden
    // WCV (e.g. background-task panel under display:none) on every window-focus
    // event surfaces it on top of the active task's UI.
    if (entry.visible && !this.allHidden) {
      // Detached here, so bounds first — the attach applies them (see browser-view-park).
      try {
        this.applyNativeBounds(entry, entry.bounds)
      } catch {
        /* ignore */
      }
      try {
        newWindow.contentView.addChildView(entry.view)
        entry.nativeSize = this.currentSize(entry)
      } catch {
        return false
      }
    }
    return true
  }

  /**
   * The single path that pushes bounds to a view's native host. Parked views
   * (fully off-window) need special handling, measured in `browser-view-park`:
   * a size change only reaches the page via an attach, and only while the page
   * is not hidden — so visible parked views run unthrottled.
   */
  private applyNativeBounds(entry: ViewEntry, bounds: ViewBounds): void {
    const rect = this.normalizeViewBounds(bounds)
    const win = this.windowFor(entry)
    const content = win && !win.isDestroyed() ? win.getContentBounds() : null
    const outside = content ? isOutsideWindow(rect, content) : false
    // Before any attach below: the page must be un-hidden to take the size.
    this.setParkedLive(entry, outside && entry.visible)

    const attached = this.isAttached(entry)
    if (
      planNativeBounds(rect, { attached, outside, nativeSize: entry.nativeSize }) === 'reattach'
    ) {
      this.removeFromWindow(entry)
      entry.view.setBounds(rect)
      this.addToWindow(entry)
      return
    }
    entry.view.setBounds(rect)
    if (attached && !outside) entry.nativeSize = { width: rect.width, height: rect.height }
  }

  /** Background throttling off while parked-but-visible, so the page stays
   * live (takes resizes, runs rAF, keeps painting) like an on-screen one. */
  private setParkedLive(entry: ViewEntry, live: boolean): void {
    if (entry.parkedLive === live) return
    const wc = entry.view.webContents
    if (wc.isDestroyed()) return
    entry.parkedLive = live
    wc.setBackgroundThrottling(!live)
  }

  private isAttached(entry: ViewEntry): boolean {
    const win = this.windowFor(entry)
    if (!win || win.isDestroyed()) return false
    return win.contentView.children.includes(entry.view)
  }

  private currentSize(entry: ViewEntry): Size {
    const { width, height } = entry.view.getBounds()
    return { width, height }
  }

  private normalizeViewBounds(bounds: ViewBounds): Electron.Rectangle {
    // x/y allowed negative so the renderer can park views off-screen (e.g. when
    // a hidden task tab's browser panel keeps playing video). Width/height must
    // stay ≥1 — zero size is rejected by Electron's WCV.
    return {
      x: Math.floor(bounds.x),
      y: Math.floor(bounds.y),
      width: Math.max(1, Math.floor(bounds.width)),
      height: Math.max(1, Math.floor(bounds.height))
    }
  }

  private evictIfNeeded(taskId: string): void {
    const taskViews: { viewId: string; entry: ViewEntry }[] = []
    for (const [viewId, entry] of this.views) {
      if (entry.taskId === taskId && !entry.isMultiDevice && entry.kind !== 'web-panel') {
        taskViews.push({ viewId, entry })
      }
    }

    if (taskViews.length < MAX_SINGLE_DEVICE_VIEWS_PER_TASK) return

    // Find LRU invisible view
    let oldest: { viewId: string; entry: ViewEntry } | null = null
    for (const tv of taskViews) {
      if (tv.entry.visible) continue
      if (!oldest || tv.entry.lastUsed < oldest.entry.lastUsed) {
        oldest = tv
      }
    }

    if (oldest) {
      this.destroyView(oldest.viewId)
    }
  }

  private attachEventListeners(viewId: string, view: WebContentsView): void {
    const wc = view.webContents
    const entry = this.views.get(viewId)!
    const send = (event: BrowserViewEvent) => {
      this.events.emit('event', event)
    }

    if (entry.kind === 'web-panel') {
      // Web panels: allow real popup windows (OAuth flows need BrowserWindow on
      // the same session so auth cookies propagate back). Route other popups
      // through renderer for handoff-aware routing.
      wc.setWindowOpenHandler((details) => {
        // Real popup windows (window.open with features) — allowed for OAuth on the
        // local hub's web panels. The popup inherits the WCV's session, so cookies flow
        // back. A remote hub's web panel (untrusted session) never gets a top-level
        // window of its own: the popup is routed like a link instead.
        if (
          details.disposition === 'new-window' &&
          /^https?:\/\//i.test(details.url) &&
          isTrustedPanelPartition(entry.partition)
        ) {
          return { action: 'allow', overrideBrowserWindowOptions: { autoHideMenuBar: true } }
        }
        // Link clicks and other dispositions — emit event for renderer routing. From
        // an untrusted session only on the user's own act: routing may open the system
        // browser, which a page must not do by itself.
        if (
          /^https?:\/\//i.test(details.url) &&
          (isTrustedPanelPartition(entry.partition) || this.userActed(wc.id))
        ) {
          send({
            viewId,
            type: 'web-panel:popup-request',
            url: details.url,
            disposition: details.disposition
          })
        }
        return { action: 'deny' }
      })
    } else {
      // Browser tabs: Cmd+Click → new-tab-request, window.open() with features → allow popup
      wc.setWindowOpenHandler((details) => {
        if (details.disposition === 'foreground-tab' || details.disposition === 'background-tab') {
          if (/^https?:\/\//i.test(details.url)) {
            send({
              viewId,
              type: 'new-tab-request',
              url: details.url,
              background: details.disposition === 'background-tab',
              taskId: entry.taskId,
              // A tab a page in an isolated tab opens stays isolated.
              isolated: isIsolatedPartition(entry.partition)
            })
          }
          return { action: 'deny' }
        }
        if (
          details.disposition === 'new-window' &&
          details.features &&
          /^https?:\/\//i.test(details.url)
        ) {
          // A page in an untrusted session (a remote hub's, an isolated tab) never gets
          // a top-level window of its own — address-bar-less, ideal for a fake sign-in.
          // It becomes another tab of the same kind instead.
          if (!isTrustedPanelPartition(entry.partition)) {
            send({
              viewId,
              type: 'new-tab-request',
              url: details.url,
              background: false,
              taskId: entry.taskId,
              isolated: isIsolatedPartition(entry.partition)
            })
            return { action: 'deny' }
          }
          return { action: 'allow', overrideBrowserWindowOptions: { autoHideMenuBar: true } }
        }
        return { action: 'deny' }
      })
    }

    // Track child popup windows (OAuth) for cleanup when view is destroyed
    const childWindows = new Set<Electron.BrowserWindow>()
    wc.on('did-create-window', (childWindow) => {
      childWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
      childWindows.add(childWindow)
      childWindow.on('closed', () => childWindows.delete(childWindow))
    })
    wc.once('destroyed', () => {
      for (const w of childWindows) {
        if (!w.isDestroyed()) w.close()
      }
      childWindows.clear()
    })

    // Intercept keyboard shortcuts before the page gets them.
    // When passthrough is OFF (default), Cmd/Ctrl shortcuts (and bare Escape)
    // are forwarded to the main renderer as synthetic KeyboardEvents so app
    // shortcuts (Cmd+B, browser-find Esc, etc.) work.
    // Keys that the main process handles directly (Cmd+R, Cmd+,, etc.) are sent as
    // the same IPC the main process handler would emit.
    // Modified-link task creation intentionally has two paths:
    // 1. page-side capture via injected script/bridge for real browser behavior
    // 2. main-process fallback here for Electron input cases where page capture is flaky
    // Keep both unless the e2e coverage proves one path is redundant across platforms.
    wc.on('before-input-event', (e, input) => {
      const modifiedClickPoint = getModifiedClickPoint(input)
      if (modifiedClickPoint) {
        e.preventDefault()
        void this.emitCreateTaskFromLinkAtPoint(viewId, modifiedClickPoint)
        return
      }

      if (entry.keyboardPassthrough) return
      if (input.type !== 'keyDown') return

      // Forward bare Escape so renderer-side scope-aware shortcuts (e.g.
      // browser-escape closing the find bar) fire when WCV has focus. Do NOT
      // preventDefault — the page should still see Escape natively (exit
      // fullscreen, dismiss native popups, cancel pointer lock).
      if (input.key === 'Escape' && !input.control && !input.meta && !input.alt) {
        const escapeShortcut = {
          viewId,
          key: 'Escape',
          shift: Boolean(input.shift),
          alt: false,
          meta: false,
          control: false,
          kind: entry.kind
        }
        this.events.emit('shortcut', escapeShortcut)
        return
      }

      // Native edit shortcuts (copy, paste, cut, select-all, undo, redo) pass
      // through to the webpage so clipboard/edit operations work.
      const action = classifyBrowserViewKey(input)
      if (action.kind === 'ignore' || action.kind === 'passthrough') return

      const win = this.windowFor(entry)
      if (!win || win.isDestroyed()) return

      e.preventDefault()

      // Mod+R reloads THIS browser view; Mod+Shift+R the app (renderer).
      if (action.kind === 'reload-view') {
        this.onUserReload?.(wc.id)
        wc.reload()
        return
      }
      if (action.kind === 'menu') {
        clientEvents.emit(action.event)
        return
      }

      // All other Cmd/Ctrl shortcuts — forward to renderer as synthetic KeyboardEvent.
      // Web panels forward shortcuts too so app-level hotkeys (Cmd+B, etc.) still work,
      // but the renderer's shortcut handler must not create browser tabs from web-panel views.
      const cmdShortcut = {
        viewId,
        key: input.key,
        shift: Boolean(input.shift),
        alt: Boolean(input.alt),
        meta: Boolean(input.meta),
        control: Boolean(input.control),
        kind: entry.kind
      }
      this.events.emit('shortcut', cmdShortcut)
    })

    // Navigation focus-steal guard — see browser-view-nav-focus-guard.ts.
    // A click's reclaim must cancel a hand-back still queued for the same focus.
    let pendingHandBack: NodeJS.Immediate | null = null
    const navFocusGuard = new NavFocusGuard<Electron.WebContents>({
      now: Date.now,
      viewId: wc.id,
      explicitFocusAt: () => this.explicitFocusAt.get(viewId) ?? 0,
      // Notify renderer when WebContentsView gains focus so it can
      // show the glow and update focus tracking (focusin never fires
      // in the renderer DOM when a separate web contents has focus).
      onGenuine: () => {
        // Idle-close engagement: focusing this view (e.g. opening the browser
        // panel) is genuine interaction with the task — keep its main agent's
        // idle clock fresh so it isn't hibernated out from under an active user.
        // The sessions live in the hub, which touches on this event (relayed over
        // the desktop bridge — apps/hub/src/idle-close.ts).
        this.events.emit('engaged', {
          taskId: entry.taskId,
          hostWebContentsId: this.windowFor(entry)?.webContents.id ?? null
        })
        this.events.emit('focused', { viewId })
      },
      onStolen: (owner) => {
        pendingHandBack = setImmediate(() => {
          pendingHandBack = null
          if (!owner.isDestroyed()) owner.focus()
        })
        if (!this.launch) {
          recordDiagnosticEvent({
            level: 'info',
            source: 'browser',
            event: 'browser.focus_steal_prevented',
            taskId: entry.taskId,
            payload: { viewId, kind: entry.kind, url: wc.getURL() }
          })
        }
      },
      onReclaim: () => {
        if (pendingHandBack) clearImmediate(pendingHandBack)
        pendingHandBack = null
        if (!wc.isDestroyed()) wc.focus()
        if (!this.launch) {
          recordDiagnosticEvent({
            level: 'info',
            source: 'browser',
            event: 'browser.focus_reclaimed_by_click',
            taskId: entry.taskId,
            payload: { viewId, kind: entry.kind, url: wc.getURL() }
          })
        }
      }
    })

    wc.on('did-start-navigation', (details) => {
      if (!details.isMainFrame || details.isSameDocument) return
      navFocusGuard.navigationStarted(focusRestoreTarget(webContents.getFocusedWebContents()))
    })

    wc.on('focus', () => navFocusGuard.focused())

    // Idle-close engagement (ongoing): typing / clicking / scrolling inside the
    // WebContentsView never reaches the renderer DOM, so the terminal's own
    // touch listener can't see it. Translate qualifying main-process input
    // events into a throttled touch on the task's main agent session, mirroring
    // the terminal's 4s throttle. Without this, actively using the browser panel
    // leaves the agent's "user engaged" clock stale → it hibernates while in use.
    let lastEngagementTouchAt = 0
    wc.on('input-event', (_e, input) => {
      // Real user interaction inside this view — focus gains near this are
      // genuine, so the nav focus-steal guard must not undo them.
      if (input.type === 'mouseDown' || input.type === 'rawKeyDown' || input.type === 'keyDown') {
        navFocusGuard.userInput()
      }
      if (!isEngagementInputType(input.type)) return
      const now = Date.now()
      if (!shouldReportEngagement(lastEngagementTouchAt, now)) return
      lastEngagementTouchAt = now
      this.events.emit('engaged', {
        taskId: entry.taskId,
        hostWebContentsId: this.windowFor(entry)?.webContents.id ?? null
      })
    })

    wc.on('did-navigate', (_e, url) => {
      entry.lastError = null
      send({
        viewId,
        type: 'did-navigate',
        url: slzFileUrlToFileUrl(url),
        canGoBack: wc.navigationHistory.canGoBack(),
        canGoForward: wc.navigationHistory.canGoForward()
      })
      // Cross-process navigation drops the CDP session and the ignore flag —
      // re-apply lock so OS-origin input stays blocked.
      if (entry.locked) void this.syncLockState(entry)
      // Same for a forced theme: without this the override survives only until
      // the first navigation, which is how the old per-tab theme silently
      // stopped applying after a reload.
      if (entry.forcedTheme) {
        this.acquireDebugger(entry, 'theme')
        void this.reapplyDebuggerState(entry)
      }
    })

    wc.on('did-navigate-in-page', (_e, url) => {
      send({
        viewId,
        type: 'did-navigate',
        url: slzFileUrlToFileUrl(url),
        canGoBack: wc.navigationHistory.canGoBack(),
        canGoForward: wc.navigationHistory.canGoForward()
      })
    })

    wc.on('did-start-loading', () => {
      send({ viewId, type: 'did-start-loading' })
    })

    wc.on('did-stop-loading', () => {
      // Steal guard stays armed briefly past load end (and at setVisible(true)
      // for views that reloaded while hidden).
      navFocusGuard.loadStopped()
      send({ viewId, type: 'did-stop-loading' })
    })

    wc.on('page-title-updated', (_e, title) => {
      send({ viewId, type: 'page-title-updated', title })
    })

    wc.on('page-favicon-updated', (_e, favicons) => {
      entry.favicon = favicons[0] ?? entry.favicon
      send({ viewId, type: 'page-favicon-updated', favicons })
    })

    wc.on('dom-ready', () => {
      entry.domReady = true
      const currentUrl = wc.getURL()
      if (currentUrl && currentUrl !== 'about:blank') entry.hasLoadedRealPage = true
      // Self-sufficient: the renderer must not depend on having seen did-navigate.
      send({
        viewId,
        type: 'dom-ready',
        url: slzFileUrlToFileUrl(currentUrl),
        hasLoadedRealPage: entry.hasLoadedRealPage
      })
      // Reinstall the page-side capture listener on each new document. This stays
      // separate from the before-input-event fallback above on purpose.
      wc.mainFrame.executeJavaScript(MODIFIED_LINK_CAPTURE_SCRIPT).catch(() => {
        // Rejects if the document is torn down mid-injection. The before-input-event
        // fallback still covers modified clicks until the next dom-ready reinstalls.
      })
      // Restamp color-scheme / data-theme on the new document. Cheap and
      // idempotent, and it is the only layer that works while DevTools holds
      // the CDP session.
      if (entry.forcedTheme) void this.applyForcedThemeScript(entry)
    })

    wc.on('did-fail-load', (_e, errorCode, errorDescription, validatedURL, isMainFrame) => {
      // ERR_ABORTED (-3) fires on normal navigation cancellation — ignore
      if (errorCode === -3) return
      // Sub-frame failures (e.g. third-party iframes blocked by CSP frame-ancestors
      // or X-Frame-Options) must not surface as full-page errors. Google Contacts
      // hovercard widget inside Docs/Drive intermittently hits ERR_BLOCKED_BY_RESPONSE
      // when gapi sends a stale parent origin.
      if (!isMainFrame) return
      entry.lastError = { code: errorCode, description: errorDescription, url: validatedURL }
      send({
        viewId,
        type: 'did-fail-load',
        errorCode,
        errorDescription,
        url: validatedURL
      })
    })

    wc.on('render-process-gone', () => {
      // The CDP session died with the renderer; clear the holders so the next
      // acquire re-attaches cleanly when the process recovers.
      entry.debuggerHolders.reset()
      entry.lastError = { code: -1, description: 'Renderer process crashed', url: '' }
      send({ viewId, type: 'crashed' })
    })

    // DevTools and a debugger session contend for the same agent host. If we
    // lose the session, drop the holders and keep the injected color-scheme /
    // data-theme layer doing the work until DevTools closes.
    wc.debugger.on('detach', () => {
      entry.debuggerHolders.reset()
    })

    wc.on('devtools-closed', () => {
      if (!entry.forcedTheme && !entry.locked) return
      if (entry.forcedTheme && this.acquireDebugger(entry, 'theme')) {
        void this.reapplyDebuggerState(entry)
      } else if (entry.locked) {
        void this.syncLockState(entry)
      }
    })

    wc.on('found-in-page', (_e, result) => {
      send({
        viewId,
        type: 'found-in-page',
        activeMatchOrdinal: result.activeMatchOrdinal,
        matches: result.matches,
        finalUpdate: result.finalUpdate
      })
    })

    wc.on('context-menu', (event, params) => {
      const input = {
        linkURL: params.linkURL,
        linkText: params.linkText
      }
      let items = buildBrowserLinkContextMenuItems(input)
      // Web panels have no tabs — filter out "Open in new tab"
      if (entry.kind === 'web-panel') {
        items = items.filter((item) => item.action !== 'open-link-in-new-tab')
      }
      if (items.length === 0) return

      event.preventDefault()

      const menu = Menu.buildFromTemplate(
        items.map((item) => ({
          label: item.label,
          click: () => {
            this.runLinkContextMenuAction(viewId, input, item.action)
          }
        }))
      )

      menu.popup({ window: this.mainWindow ?? undefined })
    })

    wc.on('destroyed', () => {
      this.views.delete(viewId)
      this.explicitFocusAt.delete(viewId)
    })
  }
}
