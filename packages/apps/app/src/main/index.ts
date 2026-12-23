// Raise RLIMIT_NOFILE before anything else can spawn a child so every
// descendant (PTYs, ripgrep, git, renderer helpers) inherits a high soft
// limit. Best-effort: logs and continues on failure — the per-PTY sh wrapper
// in shell-env.ts still protects terminal sessions if the native addon
// can't load.
import { raiseFdLimit } from './raise-fd-limit'

const fdLimitResult = raiseFdLimit()
console.log('[fd-limit]', JSON.stringify(fdLimitResult))

import {
  app,
  shell,
  BrowserWindow,
  ipcMain,
  nativeTheme,
  session,
  webContents,
  dialog,
  Menu,
  protocol,
  screen,
  crashReporter,
  nativeImage,
  powerMonitor
} from 'electron'
import { readSystemLocale } from './system-locale'
import { join, sep, resolve } from 'path'
import { pathToFileURL } from 'url'
import { homedir, hostname } from 'os'
import { randomUUID } from 'node:crypto'
import { EventEmitter } from 'node:events'
import { readFileSync, promises as fsp, mkdirSync, appendFileSync, existsSync } from 'fs'
import { ElectronChromeExtensions, setSessionPartitionResolver } from 'electron-chrome-extensions'
import { installChromeWebStore, uninstallExtension } from 'electron-chrome-web-store'
import { initializeOnePasswordPilot } from './one-password-pilot'
import { isOnePasswordPreview, onePasswordTestRoot } from './one-password-pilot-profile'
import {
  enableTouchIdPasskeys,
  installWebAuthnAccountPicker,
  readSignedEntitlements
} from './browser-webauthn'

import {
  registerBrowserTab,
  unregisterBrowserTab,
  setActiveBrowserTab,
  clearBrowserRegistry,
  setBrowserNetworkPolicy,
  browserExecJs,
  browserLoadUrl,
  browserGetUrl,
  browserCapturePng
} from './browser-registry'
import { isAppRenderer, registerBrowserHostIpc, type BrowserHostImpl } from './browser-host-ipc'
import {
  activateExtensionAction,
  createBrowserExtensionHost,
  EXTENSION_CATALOG,
  initializeBrowserExtension
} from './browser-extension-host'
import { ONE_PASSWORD_ID } from './verified-extension-store'
import { registerClientHostIpc } from './client-host-ipc'
import { oauthLoopback } from './oauth-loopback'
import { registerVoiceHostIpc, stopVoiceEngine } from './voice-host'
import { linkBridgeAllowed, UserGestureTracker, type LinkBridgeKind } from './panel-link-bridge'
import {
  PanelNetworkPolicy,
  panelMarkerNeeded,
  untrustedPermissionAllowed,
  UserLocalAccess,
  type PanelRequest
} from './browser-panel-policy'
import { BROWSER_PANEL_REQUEST_HEADER } from '@slayzone/platform/browser-network'
import { USER_LINK_ACTIVATION_CHANNEL } from '../shared/browser-link-activation-channel'
import {
  LOCAL_BROWSER_PARTITION,
  WEB_PANEL_PARTITION,
  isBrowserPanelPartition,
  isIsolatedPartition,
  isRemoteUserBrowserPartition,
  type BrowserExtensionKey,
  type BrowserViewEvent
} from '@slayzone/task-browser/shared'
import {
  BrowserViewManager,
  browserViewEvents,
  type CreateViewOpts,
  type ViewBounds
} from './browser-view-manager'
import { attachRendererCsp, hubConnectSources } from './renderer-csp'
import { createDirectLinkGate } from './direct-link-gate'
import { fetchIssuedDirectAddresses } from './direct-link-issued'
import { DIRECT_LINK_DEFAULT_HUB_ID } from '@slayzone/platform/direct-link'
import { attachHubSocketOriginStrip } from './hub-socket-origin'
import { applyAppBadge, parseAppBadgePayload } from './app-badge'
import {
  probeRemoteHealth,
  hubLogin,
  hubDeviceCode,
  isHubOwnPage,
  waitForHubDeviceToken,
  readBootConfig,
  writeBootSettings,
  resolveHubRegistry,
  resolveDefaultHubId,
  normalizeRemoteUrl,
  toHubOrigin,
  LOCAL_HUB_ID
} from './boot-config'
import { checkHubSession } from '@slayzone/hub-auth/client'
import { nodeHubTransport } from '@slayzone/hub-auth/client-node'
import { probeHubSocketStatus } from './hub-socket-status'
import type { HubEntry, LocalComputerStatus } from '@slayzone/types'
import {
  setHubTokenCipher,
  createHubTokenStore,
  getAllHubTokens,
  onHubTokenChanged
} from './hub-tokens'
import { listFederationHubs } from './federation-hubs'
import { createSlzFileHandler } from './slz-file-handler'
import { createArtifactDevicePreviews } from './artifact-device-preview'
import { ARTIFACT_DEVICE_PARTITION } from '@slayzone/platform/preview-devices'
import { SLZ_ARTIFACT_SCHEME } from '@slayzone/platform/slz-file-url'
import {
  BLOCKED_EXTERNAL_PROTOCOLS,
  isBlockedExternalProtocolUrl,
  isEncodedDesktopHandoffUrl,
  isLoopbackHost,
  isLoopbackUrl,
  isUrlWithinHostScope,
  normalizeDesktopHostScope,
  normalizeDesktopProtocol,
  type DesktopHandoffPolicy
} from '@slayzone/task-contracts'
import {
  toElectronAccelerator,
  matchesElectronInput,
  resolveShortcutKeys,
  normalizeShortcutOverrides,
  MENU_SHORTCUT_DEFAULTS,
  type ElectronInput
} from '@slayzone/shortcuts'
import {
  LAB_FLAGS,
  type ClientSettingsSnapshot,
  type LabFlag
} from '@slayzone/platform/client-host'

// Mutable shortcut overrides — from client.config.json, refreshed by the client
// host's `shortcuts.set`.
// Module-scope so both createMainWindow (before-input-event) and app.whenReady (menu) can access.
let currentOverrides: Record<string, string | null> = {}

/**
 * Resolves the in-process tRPC WS port once the server is listening, or 0
 * after `timeoutMs`. The port is published on `globalThis.__trpcPort` by
 * startTrpcServer; it lands shortly after boot since the server starts off
 * the critical path. Consumed by the `app:get-trpc-port` IPC and the renderer
 * CSP header builder.
 */
function awaitTrpcPort(timeoutMs = 5000): Promise<number> {
  const existing = (globalThis as Record<string, unknown>).__trpcPort
  if (typeof existing === 'number') return Promise.resolve(existing)
  return new Promise<number>((resolve) => {
    const start = Date.now()
    const check = (): void => {
      const port = (globalThis as Record<string, unknown>).__trpcPort
      if (typeof port === 'number') resolve(port)
      else if (Date.now() - start > timeoutMs) resolve(0)
      else setTimeout(check, 25)
    }
    check()
  })
}

// Custom protocol for serving local files in browser panel webviews
// (must be registered before app ready — Chromium blocks file:// in webviews)
// External app protocols registered here so Chromium routes them through our session handler
// instead of passing them to the OS (which would launch desktop apps like Figma, Slack, etc.)
protocol.registerSchemesAsPrivileged([
  // Browser-panel MV3 extensions: Chrome registers chrome-extension:// as a standard,
  // secure scheme; Electron does not, so Blink refuses the origin private file
  // system (navigator.storage.getDirectory → SecurityError) in extension pages and
  // service workers. 1Password keeps its database there ("db-unknown" without it).
  {
    scheme: 'chrome-extension',
    privileges: { standard: true, secure: true }
  },
  {
    scheme: 'slz-file',
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      stream: true,
      bypassCSP: true
    }
  },
  {
    scheme: SLZ_ARTIFACT_SCHEME,
    privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true }
  },
  ...BLOCKED_EXTERNAL_PROTOCOLS.map((scheme) => ({
    scheme,
    privileges: { standard: true, secure: true }
  }))
])

// Use consistent app name for userData path (paired with legacy DB migration)
const testRoot = onePasswordTestRoot()
const onePasswordPreview = isOnePasswordPreview()
const pilotRoot = onePasswordPreview ? null : testRoot
if (!testRoot) app.name = 'slayzone'
const isPlaywright = process.env.PLAYWRIGHT === '1'
/**
 * Running under `pnpm dev` (electron-vite dev via dev.mjs). Lifecycle is tied
 * to the launcher there: the app quits on last-window-close on every platform,
 * so closing the app always ends the dev server too, and a relaunch goes
 * through the launcher (see relaunchApp) instead of a detached `app.relaunch()`
 * that would outlive it.
 */
const isViteDev = !app.isPackaged && !isPlaywright && !!process.env['ELECTRON_RENDERER_URL']
const onePasswordStartup = onePasswordStartupPolicy(isViteDev)
/** Must match DEV_RELAUNCH_EXIT_CODE in packages/apps/app/dev.mjs. */
const DEV_RELAUNCH_EXIT_CODE = 75
function relaunchApp(exitCode?: number): void {
  // app.exit skips will-quit: remove open downloads' partials here.
  abortAllSaveTargetsNow()
  if (isViteDev) {
    app.exit(DEV_RELAUNCH_EXIT_CODE)
    return
  }
  app.relaunch()
  app.exit(exitCode)
}

// Start crash reporter before any windows or native modules can fault.
// Local-only: minidumps land in app.getPath('crashDumps'); next boot scans + logs them.
crashReporter.start({
  uploadToServer: false,
  productName: 'slayzone',
  companyName: 'slayzone',
  ignoreSystemCrashHandler: false
})

// Strip Electron/app tokens from the global UA fallback so ALL sessions, popups, and
// subrequests present as vanilla Chromium — not just the explicitly-configured sessions.
app.userAgentFallback = app.userAgentFallback
  .replace(/\s*Electron\/\S+/i, '')
  .replace(/\s*slayzone\/\S+/i, '')

// Use macOS/system CA for TLS instead of Chromium's bundled CA.
// This makes the TLS fingerprint match system browsers more closely.
app.commandLine.appendSwitch('tls-use-system-ca')

// Prevent navigator.webdriver=true — Electron sets this by default which is
// the #1 signal BotGuard uses to block Google sign-in.
app.commandLine.appendSwitch('disable-blink-features', 'AutomationControlled')

// Port 0 is OS-assigned. Private sign-in requires a process without Chromium debugging.
if (onePasswordStartup.addDevDebuggingPort) {
  app.commandLine.appendSwitch('remote-debugging-port', '0')
}

// e2e never touches the developer's real login keychain: safeStorage (hub tokens,
// integration credentials) runs on Chromium's in-memory mock keychain instead.
// Without it, a new Electron binary (every Electron bump) blocks the main process
// on a macOS "allow keychain access" prompt nobody is there to answer, and the
// suite hangs at boot. Same isolation rule as the profile and hook paths below.
if (isPlaywright) {
  app.commandLine.appendSwitch('use-mock-keychain')
}

// Raise renderer V8 heap. React 19 dev-mode `logComponentRender` calls
// performance.measure(name, { detail: fiber }) — with big in-memory state
// (1000+ tasks, many open tabs) the structured-clone of detail OOMs the
// renderer, which then crashes and triggers a full reload via the
// render-process-gone handler. 8 GB buys headroom until hidden tabs unmount.
if (!app.isPackaged) {
  app.commandLine.appendSwitch('js-flags', '--max-old-space-size=8192')
}

// GPU compositor flags — smoother raster on M-series Macs.
app.commandLine.appendSwitch('enable-gpu-rasterization')
app.commandLine.appendSwitch('enable-zero-copy')
app.commandLine.appendSwitch('enable-features', 'CanvasOopRasterization')

// Linux XDG Base Directory compliance: move state data from ~/.config to ~/.local/state
import {
  migrateXdgIfNeeded,
  migrateCliBinIfNeeded,
  getStateDir,
  installCli,
  checkCliInstalled,
  refreshInstalledCliSync,
  getCliBinTarget,
  getManualInstallHint,
  getSupervisedRoot,
  SIDECAR_FIXED_PORT,
  fileUrlToSlzFileUrl
} from '@slayzone/platform'
import { initStorageDir, getStorageDir, resolveLegacyStateDir } from './data-paths'
import { StorageImportError } from './copy-utils'
if (process.platform === 'linux') {
  const result = migrateXdgIfNeeded()
  if (!result.failed) {
    // Redirect userData on Linux — fresh install, post-migration, or already migrated.
    // Skip only if migration failed (old dir exists but copy failed) — fall back to Electron default.
    const stateDir = getStateDir()
    mkdirSync(stateDir, { recursive: true })
    app.setPath('userData', stateDir)
  }
}

// Every main-process file dialog goes through this so one opened without a
// `defaultPath` starts in the last folder used (Electron 43+ would open Downloads).
// Lazy: userData is swapped to the e2e/dev profile during boot, after module load.
let rememberingDialog: ReturnType<typeof createRememberingDialogForElectron> | null = null
function createRememberingDialogForElectron() {
  return createRememberingDialog<
    BrowserWindow,
    Electron.OpenDialogOptions,
    Electron.SaveDialogOptions
  >(
    {
      showOpenDialog: (win, options) =>
        win ? dialog.showOpenDialog(win, options) : dialog.showOpenDialog(options),
      showSaveDialog: (win, options) =>
        win ? dialog.showSaveDialog(win, options) : dialog.showSaveDialog(options)
    },
    createLastDirStore(join(app.getPath('userData'), 'dialog-last-dir.json'))
  )
}
function fileDialog() {
  rememberingDialog ??= createRememberingDialogForElectron()
  return rememberingDialog
}

// The legacy state location = userData BEFORE any dev/e2e profile swap below.
// This is the migration source (our DB/artifacts historically lived here). A
// Playwright worker reads its own sandbox instead — never the developer's real
// userData (see resolveLegacyStateDir).
const legacyStateDir = resolveLegacyStateDir(app.getPath('userData'), {
  isPlaywright,
  sandboxDir: process.env.SLAYZONE_USER_DATA_DIR
})

if (isPlaywright && process.env.SLAYZONE_USER_DATA_DIR) {
  // Playwright runs alongside the user's dev app, so isolate the entire
  // Electron profile instead of only redirecting the SQLite DB path.
  mkdirSync(process.env.SLAYZONE_USER_DATA_DIR, { recursive: true })
  app.setPath('userData', process.env.SLAYZONE_USER_DATA_DIR)
} else if (!app.isPackaged) {
  // Dev runs alongside the packaged app. Two Chromium instances sharing one
  // profile corrupts partition storage (wedged IndexedDB/quota service,
  // "Database IO error" on service worker DB), so isolate dev's Electron
  // profile the same way Playwright does above. Only the Chromium profile
  // (Partitions, storage, caches) moves; our DB/artifacts are anchored to this
  // app's channel-scoped hub root below.
  const devProfileDir = `${legacyStateDir}-dev`
  mkdirSync(devProfileDir, { recursive: true })
  app.setPath('userData', devProfileDir)
}

// Release channel → env. Must run BEFORE initStorageDir below: getSupervisedRoot()
// (which resolves this app's own storage root) reads it via
// getSlayzoneReleaseChannel() to pick the dev-vs-stable bucket, so deriving it
// later would anchor every boot to `stable` regardless of build.
//
// Also read later, BEFORE the sidecar/pty env is built: `buildMcpEnv` (in the
// electron-free terminal domain) packs it into the opaque
// SLAYZONE_AGENT_HOOK_CONTEXT blob, so the server logs which release channel a
// hook came from. The shared ~/.slayzone/hooks/notify.sh is NOT
// release-channel-scoped (prod + dev share one file); recording the release
// channel makes a future cross-release-channel clobber visible in Diagnostics
// instead of silent.
// Derivation: dev (unpackaged) vs beta (prerelease tag) vs stable. Note the
// storage bucket folds beta into stable — see getSupervisedRoot's doc comment.
if (!process.env.SLAYZONE_RELEASE_CHANNEL) {
  process.env.SLAYZONE_RELEASE_CHANNEL = !app.isPackaged
    ? 'dev'
    : app.getVersion().includes('-')
      ? 'beta'
      : 'stable'
}

// Anchor all our state (DB, artifacts, recent backups, logs) under this app's
// CHANNEL-SCOPED HUB ROOT — ~/.slayzone/<dev|stable>/hub — running the two
// one-time COPY migrations that feed it: out of the legacy flat ~/.slayzone
// layout, and out of the legacy Electron userData dir (Electron keeps its own
// profile there). Uses the pre-swap userData as the second migration's SOURCE so
// the dev profile-swap above doesn't hide the legacy data.
//
// This app IS the hub role. The sidecar it spawns is handed the SAME root
// explicitly (SLAYZONE_ROOT below) rather than inheriting an ambient one, and
// the co-located local computer is handed its own separate `computer` root — that
// explicit per-child handoff is what actually keeps the two roles' state apart.
// The main process's OWN ambient SLAYZONE_ROOT stays untouched, so the hook
// installers later in this boot keep writing to the unscoped ~/.slayzone/hooks.
// The single-instance lock comes FIRST. `initStorageDir` copies the legacy database and
// renames the live one, and both are only safe when no other instance of this app is
// writing it — v0.35.0 holds the same lock (same userData), so a launch that cannot take
// it must not migrate (it quits below). Dev and e2e never enforce the lock.
const shouldEnforceSingleInstanceLock = !isPlaywright && app.isPackaged
let lockOutcome: LockOutcome = { kind: 'acquired' }
if (shouldEnforceSingleInstanceLock) {
  lockOutcome = acquireLockWithSelfHeal()
}
const gotSingleInstanceLock = !shouldEnforceSingleInstanceLock || lockOutcomeIsAcquired(lockOutcome)

try {
  initStorageDir(legacyStateDir, app.isPackaged, gotSingleInstanceLock)
} catch (err) {
  reportStorageImportFailure(err, legacyStateDir)
}

// tRPC server data root = the resolved storage dir, so every router's ctx.dataRoot
// resolves project-icons/artifacts to the same dir the renderer reads.
/**
 * Where CLIENT state lives — `~/.slayzone/<channel>/client`.
 *
 * It used to be `getStorageDir()`, i.e. the HUB role's root. That put
 * `client.boot.json` (was `boot-config.json`) — the file that decides whether a local
 * hub runs at all — and `client.tokens.json` (was `hub-tokens.json`; safeStorage
 * bearer tokens) inside the directory owned by
 * the thing they configure. In remote mode that directory existed for no other
 * reason, and any future "reset the local hub" would take the user's remote-hub
 * registry and credentials with it.
 */
function getClientStateRoot(): string {
  return getClientRoot()
}

/** The old location, used ONLY as a read-only fallback until each file is rewritten. */
function getLegacyClientStateRoot(): string {
  return getStorageDir()
}

/**
 * The first-launch import of the user's data failed. Stop the boot and say which file:
 * going on would let the hub create an empty database next to the real one, and from
 * then on the real one is invisible. Nothing has been modified or deleted — every
 * migration is copy-only and the failed one removed its own partial output — so the
 * next launch simply retries once the cause (permissions, disk space, a file held open
 * by another program) is gone. Runs at module load, before `ready`: `showErrorBox` is
 * the one dialog that is allowed there.
 */
function reportStorageImportFailure(err: unknown, legacyStateDir: string): never {
  const detail = err instanceof Error ? err.message : String(err)
  const file = err instanceof StorageImportError ? `\nFile: ${err.path}\n` : '\n'
  console.error('[app] storage import failed; quitting', err)
  dialog.showErrorBox(
    'SlayZone could not import your data',
    `SlayZone could not move your existing data into its new location.\n\n` +
      `Nothing was changed or deleted. Your data is still where it was: ${legacyStateDir}\n` +
      `${file}\nReason: ${detail}\n\n` +
      `Fix the cause (file permissions, free disk space, or a program that has the file open) ` +
      `and start SlayZone again.`
  )
  app.exit(1)
  process.exit(1)
}

/**
 * Env for a child that runs a bundle out of `Resources/` (the hub, the local computer)
 * in a PACKAGED app. Their native modules are external to the bundle, and a bundle in
 * `Resources/<role>/` has no node_modules above it, so Node's walk-up finds nothing:
 * NODE_PATH points the resolver at the unpacked ones. Empty in dev, where the bundles
 * run from the repo and resolve through its node_modules. Checked by
 * `scripts/release/smoke-packaged-app.mjs` against the real build output.
 */
function packagedNativeModuleEnv(): { NODE_PATH?: string } {
  return app.isPackaged
    ? { NODE_PATH: join(process.resourcesPath, 'app.asar.unpacked', 'node_modules') }
    : {}
}

import packagedIcon from '../../resources/icon.png?asset'
import devIcon from '../../resources/icon-dev.png?asset'
import logoSolid from '../../resources/logo-solid.svg?asset'

/** Unpackaged runs (`pnpm dev`, e2e) get a DEV-badged icon so they're distinguishable from the installed app. */
const icon = app.isPackaged ? packagedIcon : devIcon

// The standalone mermaid browser bundle the offscreen artifact exporter injects
// (`./artifact-export`). An asset import copies just this file into out/main, so the
// packaged app need not ship the mermaid package (the renderer bundles its own mermaid).
import mermaidScriptPath from 'mermaid/dist/mermaid.min.js?asset'
import {
  initDatabases,
  closeDiagnosticsDatabase,
  getDatabasePath,
  getDiagnosticsBlobDir
} from './db'
import { migrateV127DiskDir } from './db/v127-disk-migration'
import { startProactiveGc } from './proactive-gc'
import { filesPathExists, filesSaveTempImage } from '@slayzone/task/electron'
import { exportArtifactOnDesktop, type ExportTimings } from './artifact-export'
import { SaveTargets, abortAllSaveTargetsNow, watchSaveTargetOwner } from './client-save'
import {
  configureTaskRuntimeAdapters,
  closeArtifactWatcher,
  taskOps,
  setTaskDeps
} from '@slayzone/task/server'
import {
  getEffectiveTheme as nativeGetEffectiveTheme,
  getThemeSource as nativeGetThemeSource,
  setTheme as nativeSetTheme
} from '@slayzone/settings/theme'
import { getClientRoot } from '@slayzone/platform'
import {
  readClientSettings,
  updateClientSettings,
  writeClientShortcuts
} from '@slayzone/platform/client-settings'
import { convexAddressFromUrl } from '@slayzone/platform/hub-convex'
import { migrateClientSettings } from './client-settings-migration'
import { resolveAppConvexUrl } from './convex-deployment'

// Inlined by electron.vite.config.ts (main `define`) from the SAME `VITE_CONVEX_URL` the
// renderer is built with.
declare const __SLAYZONE_CONVEX_URL__: string | undefined
declare const __SLAYZONE_GOOGLE_CLIENT_ID__: string | undefined
declare const __SLAYZONE_GOOGLE_CLIENT_SECRET__: string | undefined
/** The Google OAuth client this build carries (calendar, Slay Mode's rest); null: none. */
const BUILD_GOOGLE_CLIENT = ((): { clientId: string; clientSecret: string } | null => {
  const clientId =
    typeof __SLAYZONE_GOOGLE_CLIENT_ID__ === 'string' ? __SLAYZONE_GOOGLE_CLIENT_ID__.trim() : ''
  const clientSecret =
    typeof __SLAYZONE_GOOGLE_CLIENT_SECRET__ === 'string'
      ? __SLAYZONE_GOOGLE_CLIENT_SECRET__.trim()
      : ''
  return clientId && clientSecret ? { clientId, clientSecret } : null
})()
const BUILD_CONVEX_URL = typeof __SLAYZONE_CONVEX_URL__ === 'string' ? __SLAYZONE_CONVEX_URL__ : ''
// The one Convex deployment this app's renderer (app:get-boot-config) and its hub
// (convexAddress below) both use — the build's, or an e2e override (convex-deployment.ts).
const APP_CONVEX_URL = testRoot
  ? ''
  : resolveAppConvexUrl(BUILD_CONVEX_URL, process.env, isPlaywright)

/**
 * One-shot latch for the Linux CLI-symlink warning. Client-scoped by nature —
 * it records whether THIS machine has been warned about a stale
 * `/usr/local/bin` symlink, which is not a fact about anyone's account.
 */
/**
 * E2E-only bridge to the side-car's dev routes. The host has no database, so the
 * things e2e used to do directly against `db` are asked of the process that does.
 * Gated the same way on both ends (`PLAYWRIGHT=1`).
 */
async function devPost(path: string, body?: unknown): Promise<unknown> {
  const port = (globalThis as Record<string, unknown>).__serverPort as number | undefined
  if (!port) throw new Error('dev route: side-car port not resolved yet')
  const res = await fetch(`http://127.0.0.1:${port}${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body ?? {})
  })
  const json = (await res.json()) as { ok: boolean; result?: unknown; error?: string }
  if (!json.ok) throw new Error(json.error ?? `dev route ${path} failed`)
  return json.result
}

const devSql = (method: string, sql: string, params?: unknown[]): Promise<unknown> =>
  devPost('/api/dev/sql', { method, sql, params })
const devReset = (): Promise<unknown> => devPost('/api/dev/reset')
const devAwaitUsableComputer = (): Promise<unknown> => devPost('/api/dev/await-usable-computer')

async function markCliMigrationDialogShownLocally(): Promise<boolean> {
  const root = getClientRoot()
  if (readClientSettings(root).cli?.migrationDialogShown) return false
  await updateClientSettings({ cli: { migrationDialogShown: true } }, root)
  return true
}
import {
  killAllPtys,
  shutdownAllPtys,
  killPtysByTaskId,
  onTaskReachedTerminal,
  getPtyPids,
  onSessionChange,
  buildUsageOps,
  shutdownChatTransports,
  killAllChatTransports,
  broadcastRespawnRequest,
  setReinstallHooks,
  beginTerminalShutdown,
  ptyEvents
} from '@slayzone/terminal/electron'
import { setTaskAgentsStopper, setAgentLifecycleEvents } from '@slayzone/terminal/server'
import {
  attachFloatingGlobalAgentPanel,
  isFloatingGlobalAgentPanelWebContents,
  setupFloatingGlobalAgentPanel,
  floatingGlobalAgentPanelOps,
  floatingGlobalAgentPanelEvents
} from './floating-global-agent-panel'
import {
  attachTaskWindows,
  setupTaskWindows,
  taskWindowsOps,
  taskWindowsEvents
} from './task-windows'
import {
  closeGitWatcher,
  defaultWorktreeExecAdapters,
  defaultWorktreePolicyAdapters
} from '@slayzone/worktrees/server'
import { DEFAULT_LOCAL_COMPUTER_NAME } from '@slayzone/computers/shared'
import {
  registerDiagnosticsHandlers,
  registerProcessDiagnostics,
  stopDiagnostics,
  setIpcSuccessHook
} from '@slayzone/diagnostics/electron'
import {
  createBootStepRecorder,
  recordDiagnosticEvent,
  saveDiagnosticsConfig
} from '@slayzone/diagnostics/server'
import {
  detectPreviousCrash,
  writeBootStub,
  writeCleanShutdownSentinel,
  scanCrashDumps
} from './lifecycle/sentinel'
import { drainDiagnosticsForQuit } from './lifecycle/quit-diagnostics'
import { QUIT_CHILD_REAP_MS, reapChildForQuit } from './lifecycle/quit-reap-child'
import { overrideUnloadVetoes } from './lifecycle/unload-veto'
import { createQuitDrainGate, createQuitTrace } from './lifecycle/quit-sequence'
import {
  acquireLockWithSelfHeal,
  lockOutcomeIsAcquired,
  type LockOutcome
} from './lifecycle/single-instance'
import { IPC_TELEMETRY_MAP } from '@slayzone/telemetry/shared'
import { setTelemetryEvents } from '@slayzone/telemetry/server'
import { getSafeStorageCipher } from '@slayzone/integrations/electron'
import { createHubCredentialsKeySource, loadHubCredentialsKeys } from './hub-credentials-key'
import { sidecarFailureMessage } from './sidecar-failure-message'
import { decryptLegacyForBridge, resetSyncFlags } from '@slayzone/integrations/server'
import { closeAllWatchers } from '@slayzone/file-editor/electron'
import { captureBrowserViewScreenshot } from './screenshot'
import {
  browserAccessibleContentsFromId,
  createHumanSignInContext,
  humanSignInUnavailableReason,
  humanSignInStorageRoots,
  isBrowserAccessibleContents,
  isHumanSignInPartition,
  onePasswordStartupPolicy,
  privateBrowserExtensionsPath,
  resolveBrowserExtensionPartition
} from './human-sign-in-context'
import { writeFilePaths, readFilePaths, hasFilePaths } from './clipboard-handlers'
import { createLastDirStore, createRememberingDialog } from './dialog-last-dir'
import { discoverBrowserExtensions } from './browser-extension-discovery'
import { extensionIdFromManifestKey } from './extension-id'
import {
  attachDocumentLinkBridges,
  attachDocumentPreviewShortcuts,
  documentPreviewShortcutKeys,
  setDocumentShortcutKeysResolver
} from './document-link-bridge'
import { setBrowserViewScreenshotKeysResolver } from './browser-view-keys'
import { attachAppWindowNavigationGuard } from './app-window-navigation-guard'
import {
  setProcessManagerWindow,
  createProcess,
  spawnProcess,
  updateProcess,
  stopProcess,
  removeProcess,
  restartProcess,
  listForTask,
  listAllProcesses,
  removeTaskProcesses,
  killAllProcesses,
  shutdownAllProcesses,
  processEvents,
  setProcessesDeps
} from '@slayzone/processes/server'
import { createStatsPoller } from '@slayzone/processes/pid-stats'
import { notifyEvents } from './notify-renderer'
import { presentWindow } from './present-window'
import { clientEvents } from './client-events'
import { automationsEvents } from './automations-events'
import { telemetryEvents } from './telemetry-events'
import { agentLifecycleEvents } from './agent-lifecycle-events'
import { startDesktopBridgeServer } from './desktop-bridge-server'
import { shellOpenExternal, shellOpenPath } from './shell-open'
import { initAutoUpdater, checkForUpdates, restartForUpdate, onQuitCommitted } from './auto-updater'
import { WEBVIEW_DESKTOP_HANDOFF_SCRIPT } from '../shared/webview-desktop-handoff-script'

setDocumentShortcutKeysResolver(() => documentPreviewShortcutKeys(currentOverrides))
setBrowserViewScreenshotKeysResolver(() =>
  resolveShortcutKeys(currentOverrides, 'terminal-screenshot')
)

/** Renderer direct links: CSP sources + main-side probe (docs/direct-link.md). */
const directLinkGate = createDirectLinkGate({
  // The renderer's hub, resolved here from main's own registry (never a URL the
  // renderer names), says which addresses it issued; anything else is refused.
  issuedByHub: async (hubId) => {
    const config = readBootConfig(getClientStateRoot(), getLegacyClientStateRoot())
    const registry = resolveHubRegistry(config)
    const id = hubId === DIRECT_LINK_DEFAULT_HUB_ID ? resolveDefaultHubId(config, registry) : hubId
    const hub = registry.find((h) => h.id === id)
    if (!hub) return []
    let origin: string | null = null
    if (hub.kind === 'local') {
      const port = await sidecarHandlePromise.then(
        (h) => h.getPort(),
        () => null
      )
      origin = port ? `http://127.0.0.1:${port}` : null
    } else if (typeof hub.url === 'string') {
      const normalized = normalizeRemoteUrl(hub.url)
      origin = normalized ? toHubOrigin(normalized) : null
    }
    if (!origin) return []
    const bearer = await createHubTokenStore(getClientStateRoot(), getLegacyClientStateRoot())
      .get(hub.id)
      .catch(() => null)
    return fetchIssuedDirectAddresses(origin, bearer)
  }
})

const DEFAULT_WINDOW_WIDTH = 1760
const DEFAULT_WINDOW_HEIGHT = 1280

// Splash screen: self-contained HTML with inline logo SVG and typewriter animation
const splashLogoSvg = readFileSync(logoSolid, 'utf-8')
const splashHTML = (version: string) => `
<!DOCTYPE html>
<html>
<head>
  <meta charset="UTF-8">
  <style>
    * { margin: 0; padding: 0; box-sizing: border-box; }
    html, body {
      height: 100%;
      overflow: hidden;
      background: transparent;
      font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
    }
    .container {
      height: 100%;
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      background: #0a0a0a;
      border-radius: 16px;
      position: relative;
    }
    .logo-wrapper {
      animation: fadeInScale 0.4s ease-out forwards;
    }
    .logo {
      width: 192px;
      height: 192px;
      border-radius: 2rem;
      box-shadow: 0 0 80px rgba(59,130,246,0.5), 0 0 160px rgba(59,130,246,0.25);
    }
    .title {
      margin-top: 24px;
      font-size: 28px;
      font-weight: 600;
      color: #fafafa;
      height: 1.5em;
      display: inline-flex;
      align-items: center;
    }
    .typed-text { white-space: pre; }
    .caret {
      display: inline-block;
      width: 2px;
      height: 1.1em;
      margin-left: 4px;
      background: #fafafa;
      animation: blink 0.9s step-end infinite;
    }
    .version {
      position: absolute;
      bottom: 24px;
      font-size: 12px;
      color: #525252;
      opacity: 0;
      animation: fadeIn 0.15s ease-out 0.3s forwards;
    }
    @keyframes fadeInScale {
      from { opacity: 0; transform: scale(0.8); }
      to { opacity: 1; transform: scale(1); }
    }
    @keyframes fadeIn { from { opacity: 0; } to { opacity: 1; } }
    @keyframes fadeOut { from { opacity: 1; } to { opacity: 0; } }
    @keyframes blink { 0%, 49% { opacity: 1; } 50%, 100% { opacity: 0; } }
    .fade-out { animation: fadeOut 0.3s ease-out forwards; }
  </style>
</head>
<body>
  <div class="container">
    <div class="logo-wrapper">
      <img class="logo" src="data:image/svg+xml;base64,${Buffer.from(splashLogoSvg).toString('base64')}" />
    </div>
    <div class="title">
      <span class="typed-text" aria-hidden="true"></span>
      <span class="caret" aria-hidden="true"></span>
    </div>
    <div class="version">v${version}</div>
  </div>
  <script>
    const typedText = document.querySelector('.typed-text')
    const first = 'Breath...'
    const second = 'then slay'
    const TYPE_MS = 60
    const ERASE_MS = 40
    const PAUSE_BEFORE_START = 300
    const PAUSE_AFTER_FIRST = 400
    const PAUSE_AFTER_ERASE = 200

    const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

    const typeText = async (text) => {
      for (let i = 0; i < text.length; i += 1) {
        typedText.textContent += text[i]
        await sleep(TYPE_MS)
      }
    }

    const eraseText = async () => {
      while (typedText.textContent.length > 0) {
        typedText.textContent = typedText.textContent.slice(0, -1)
        await sleep(ERASE_MS)
      }
    }

    const runSequence = async () => {
      await sleep(PAUSE_BEFORE_START)
      await typeText(first)
      await sleep(PAUSE_AFTER_FIRST)
      await eraseText()
      await sleep(PAUSE_AFTER_ERASE)
      await typeText(second)
    }

    window.addEventListener('DOMContentLoaded', () => { runSequence() })
  </script>
</body>
</html>
`

let splashWindow: BrowserWindow | null = null
let mainWindow: BrowserWindow | null = null
const browserViewManager = new BrowserViewManager()
/** Set once the panel sessions are configured (whenReady); validates + sets up a partition. */
let artifactDevicePreviews: ReturnType<typeof createArtifactDevicePreviews> | null = null
let ensurePanelPartition: ((partition: string) => Electron.Session) | null = null
/** User acts (input events main received) per web contents: the panel page's link
 *  bridge acts only on one (panel-link-bridge.ts). */
const panelGestures = new UserGestureTracker()
/** Local addresses the user opened in their own remote-hub tabs (browser-panel-policy.ts). */
const userLocalAccess = new UserLocalAccess()
/** Whether a session is an untrusted panel session (set at boot). */
let isUntrustedPanelSession: (s: Electron.Session) => boolean = () => false
/** Hostnames of every registered remote hub (for the panel marker), re-read at most every 10 s. */
let hubHostsCache: { at: number; hosts: Set<string> } | null = null
function registeredHubHosts(): Set<string> {
  const now = Date.now()
  if (hubHostsCache && now - hubHostsCache.at < 10_000) return hubHostsCache.hosts
  const hosts = new Set<string>()
  try {
    const cfg = readBootConfig(getClientStateRoot(), getLegacyClientStateRoot())
    for (const h of resolveHubRegistry(cfg)) {
      if (!h.url) continue
      try {
        hosts.add(new URL(h.url).hostname.toLowerCase().replace(/^\[|\]$/g, ''))
      } catch {
        /* an unparseable entry names no host */
      }
    }
  } catch {
    /* no registry yet: only this machine's addresses get the marker */
  }
  hubHostsCache = { at: now, hosts }
  return hosts
}
// Inline DevTools BrowserView system removed — using native docked DevTools via WebContentsView
let linearSyncPoller: NodeJS.Timeout | null = null
let discoveryPoller: NodeJS.Timeout | null = null
let bridgeCleanup: (() => void) | null = null
// Side-car (local hub) supervisor. Null in remote mode or before the async spawn
// runs. Reaped by the quit (see reapSupervisedChildrenForQuit).
let sidecarServerHandle: import('./sidecar-server-supervisor').SidecarServerHandle | null = null
// Local-computer supervisor — spawns the co-located computer in local mode. Null
// in remote mode (no local hub to dial) or before the async spawn runs. Cycled by
// `app:restart-local-computer`; reaped by the quit (see reapSupervisedChildrenForQuit).
let localComputerHandle: import('./local-computer-supervisor').LocalComputerHandle | null = null
/** The local computer on every remote hub the client lists (`local-computer-hubs.ts`);
 *  null until the local computer is started. */
let localComputerHubs: import('./local-computer-hubs').LocalComputerHubs | null = null
/** Re-check which remote hubs the local computer serves (hub list or a sign-in changed). */
function syncLocalComputerHubs(): void {
  void localComputerHubs?.sync()
}
// Why the local computer was never spawned (join-token mint failed). Shown in
// Settings → Computers next to "Not running"; cleared once a supervisor exists.
let localComputerUnspawnedReason: string | null = null
/**
 * How long a started computer must stay up before Settings reports the (re)start a
 * success. A computer that cannot start (native module fails to load, #165) dies
 * ~100ms after its spawn; a healthy one is still booting its dialer at this point.
 */
const LOCAL_COMPUTER_STARTUP_WINDOW_MS = 2_000
/**
 * Longest the boot splash waits for the local computer to connect to the hub,
 * counted from when its start is dispatched. Past it the app opens anyway — a
 * computer that cannot connect must not hold the whole app hostage; Settings →
 * Computers shows why it is down.
 */
const LOCAL_COMPUTER_SPLASH_WAIT_MS = 10_000
// Local cutover (slice 9): the side-car must be spawned with the desktop bridge
// address in env, but that server starts on its own async path. This promise
// lets the sidecar-spawn block await the bound port. One listener now carries
// both the capability bridge (WS `/cap`) and the reverse-proxied Electron-only
// REST (`/api/*`), advertised as `SLAYZONE_DESKTOP_BRIDGE_ADDRESS`. `token` is
// the per-boot bearer `/cap` requires (see desktop-bridge-server.ts) — handed
// to the side-car as `SLAYZONE_DESKTOP_BRIDGE_TOKEN`, never inherited further.
let resolveDesktopBridgeAddress!: (info: { address: string; token: string }) => void
const desktopBridgeAddressPromise = new Promise<{ address: string; token: string }>((r) => {
  resolveDesktopBridgeAddress = r
})
// Resolves once the side-car supervisor handle exists, so `app:get-server-url`
// (called early on renderer boot) can await it before reading the port.
let resolveSidecarHandle!: (h: import('./sidecar-server-supervisor').SidecarServerHandle) => void
const sidecarHandlePromise = new Promise<import('./sidecar-server-supervisor').SidecarServerHandle>(
  (r) => {
    resolveSidecarHandle = r
  }
)

// Shared by the `app:get-sidecar-status` / `app:reveal-sidecar-log` IPC
// handlers and the tRPC `app.meta.*` procs (one impl, both transports).
function getSidecarStatusSnapshot(): import('./sidecar-server-supervisor').SidecarStatus {
  return (
    sidecarServerHandle?.getStatus() ?? {
      health: 'starting' as const,
      port: null,
      pid: null,
      restarts: 0,
      totalRespawns: 0,
      dbPath: null,
      uptimeMs: null,
      runningBuildId: null,
      diskBuildId: null,
      stale: false
    }
  )
}

function revealSidecarLogInFinder(): void {
  // The sidecar writes logs under the storage dir it was handed (getStorageDir()).
  shell.showItemInFolder(join(getStorageDir(), 'logs', 'sidecar.log'))
}

/**
 * Mint a computer join token over LOOPBACK REST against the sidecar (hub/computer
 * split, Wave3.5-D3). Retries while the computer listener is still binding — the
 * sidecar reports "ready" (health) as soon as its shared http server listens,
 * but the SEPARATE /computers wss listener binds a beat later + only THEN feeds its
 * url to the computers registry (server.ts), so `/api/computers/join-token`
 * 503s until then. Returns the token + wss url, or null once the budget is spent.
 */
async function mintLocalComputerJoinToken(
  sidecarPort: number
): Promise<{ token: string; hubUrl: string } | null> {
  const url = `http://127.0.0.1:${sidecarPort}/api/computers/join-token`
  const MAX_ATTEMPTS = 40
  const RETRY_DELAY_MS = 1000
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          label: DEFAULT_LOCAL_COMPUTER_NAME
        })
      })
      if (res.ok) {
        const body = (await res.json()) as { token?: unknown; hubUrl?: unknown }
        if (typeof body.token === 'string' && typeof body.hubUrl === 'string') {
          return { token: body.token, hubUrl: body.hubUrl }
        }
        logBoot('[local-computer] mint response malformed — giving up')
        return null
      }
      // 503 = computer listener not bound yet → keep retrying. Any other status is a
      // hard error (misconfig / computer off despite the gate) → stop.
      if (res.status !== 503) {
        logBoot(`[local-computer] mint failed status=${res.status} — not retrying`)
        return null
      }
    } catch {
      // Connection refused / sidecar mid-restart → retry.
    }
    if (attempt < MAX_ATTEMPTS) await new Promise((r) => setTimeout(r, RETRY_DELAY_MS))
  }
  logBoot(`[local-computer] mint timed out after ${MAX_ATTEMPTS} attempts`)
  return null
}

/**
 * Boot-time local-computer auto-enroll (Wave3.5-D3). Waits for the sidecar to be
 * ready, mints a join token over loopback REST, then spawns the co-located
 * computer with the token + wss hub url injected → it dials + enrolls with ZERO
 * manual config. Called in local mode (see the boot block); a mint failure
 * leaves the computer unspawned (log-only, never crashes boot).
 */
async function startLocalComputerWithAutoEnroll(): Promise<void> {
  logBoot('local-computer auto-enroll: awaiting sidecar ready')
  const handle = await sidecarHandlePromise
  await handle.waitForReady()
  const sidecarPort = handle.getPort()
  if (!sidecarPort) {
    logBoot('[local-computer] sidecar has no port after ready — skipping auto-enroll')
    return
  }

  const minted = await mintLocalComputerJoinToken(sidecarPort)
  if (!minted) {
    // Do NOT spawn a token-less computer (it would only backoff-loop). The user can
    // still enroll a remote computer via the UI.
    //
    // This used to be log-only, which was survivable while the hub could spawn
    // agents in-process. It no longer can — computers run the agents — so an
    // unspawned local computer means NO agents can start at all. Record it as a
    // diagnostic error so it shows up in the Diagnostics tab instead of only in a
    // boot log nobody reads.
    logBoot('[local-computer] no join token minted — leaving computer unspawned')
    localComputerUnspawnedReason = 'Could not enroll — the local hub refused to mint a join token.'
    try {
      recordDiagnosticEvent({
        level: 'error',
        source: 'main',
        event: 'local_computer.unspawned',
        message:
          'Local computer could not be enrolled (join-token mint failed). Agents, terminals and ' +
          'git work all run on computers — enroll one in Settings → Computers, or restart the app.'
      })
    } catch {
      /* diagnostics unavailable this early — the boot log above still records it */
    }
    return
  }

  const { startLocalComputer } = await import('./local-computer-supervisor')
  // The mint window (waitForReady + retries) can straddle an app quit: before-quit
  // already suspended restarts on a handle that did not exist yet, and will-quit
  // may have reaped while it was still null — spawning now would orphan a child no
  // quit hook governs. Skip once quit has been requested. Checked AFTER the import
  // above, so no await separates the check from the spawn below.
  if (quitRequested) {
    logBoot('[local-computer] app quitting — skipping computer spawn')
    return
  }

  const computerScriptPath = !app.isPackaged
    ? join(app.getAppPath(), '../computer/dist/bin.cjs')
    : join(process.resourcesPath, 'computer', 'bin.cjs')
  // The local computer gets its OWN channel-scoped root, handed over explicitly
  // below — it no longer shares one ambient root with the hub (which is how a
  // computer-owned credential store ended up loose inside the hub's state). Its FS
  // path-jail still self-derives: under SLAYZONE_SUPERVISED=1 loadComputerConfig
  // defaults allowedRoots to `[homedir()]` (local computer operates on the user's
  // own projects), so there is no env handoff for that.
  const handleComputer = startLocalComputer({
    execPath: process.execPath,
    scriptPath: computerScriptPath,
    env: {
      ...process.env,
      // This computer's own channel-scoped COMPUTER root — separate from the hub's,
      // so its credential store (computer.state.json) and logs never mix with the
      // hub's DB/artifacts. Explicit because the computer cannot derive it:
      // getSupervisedRoot is desktop-app-only, and an inherited-unset value would
      // land it back on the flat, channel-shared ~/.slayzone. OVERRIDES anything
      // inherited (in dev the repo may set it) so the local computer always uses
      // this boot's channel root.
      SLAYZONE_ROOT: getSupervisedRoot('computer'),
      // This local computer is HOST-SUPERVISED: the Electron app spawns + manages it
      // and supplies its env in full below. Flag it so the computer does NOT cwd-seed
      // SLAYZONE_ROOT (bin.ts) — without this it treated the app's CWD (the repo in
      // dev) as its root. Belt-and-braces now that SLAYZONE_ROOT is set explicitly
      // above (the seed only fires when unset), but the flag still drives the
      // supervised defaults for enroll name + path-jail.
      SLAYZONE_SUPERVISED: '1',
      // Auto-enroll: the freshly minted token carries the hub's dial url and NO
      // certificate pin (the hub presents no certificate of its own). The env channel
      // carries the hub AUTHORITY only (host[:port]) — the computer re-derives ws(s)://
      // from the host (this hub is loopback, so `ws://`) and appends /computers (see
      // computer config.ts). Extract the authority from the mint's full
      // ws(s)://host[:port]/computers url. OVERRIDES any inherited value so the local
      // computer always dials THIS boot's hub.
      SLAYZONE_HUB_ADDRESS: new URL(minted.hubUrl).host,
      // No SLAYZONE_COMPUTER_NAME / SLAYZONE_COMPUTER_ALLOWED_ROOTS handoff: under
      // SLAYZONE_SUPERVISED=1 (above) the computer defaults its enroll name to
      // DEFAULT_LOCAL_COMPUTER_NAME (matching the hub's localComputerName so the dedup
      // collapses to one row) and its path-jail to `[homedir()]`.
      SLAYZONE_HUB_JOIN_TOKEN: minted.token,
      // Same reason as the hub's spawn: Resources/computer/bin.cjs keeps node-pty
      // external, and nothing above it on disk is a node_modules.
      ...packagedNativeModuleEnv()
    },
    logger: (line) => logBoot(line),
    // Every agent pty is a direct child of the computer, so a computer exit kills
    // every agent on the machine at once and the hub renders it as "Process
    // exited with code 1" on every open task (exec-proxies disposes each session
    // on computer-disconnected). That was previously untraceable: `logger` above
    // feeds logBoot, a no-op unless SLAYZONE_DEBUG_BOOT=1, so neither the exit
    // code nor the computer's dying output reached anywhere durable. Record it.
    onExit: (info) => {
      try {
        recordDiagnosticEvent({
          // A restart-pending exit is recoverable; a terminal one is not.
          level: info.restartAttempt === null ? 'error' : 'warn',
          source: 'main',
          event: 'local_computer.exit',
          message:
            `Local computer exited (${info.reason}) after ` +
            `${Math.round(info.uptimeMs / 1000)}s — every agent terminal on this machine died with it. ` +
            (info.restartAttempt === null
              ? 'No restart left in the backoff budget.'
              : `Restarting in ${String(info.restartDelayMs)}ms (attempt ${info.restartAttempt}).`),
          payload: {
            code: info.code,
            signal: info.signal,
            uptimeMs: info.uptimeMs,
            restartAttempt: info.restartAttempt,
            restartDelayMs: info.restartDelayMs,
            reason: info.reason,
            // The dying computer's own output — the only place an uncaught
            // exception stack or a fatal dialer error is visible.
            tail: info.tail
          }
        })
      } catch {
        /* diagnostics unavailable — never let reporting break supervision */
      }
    },
    // Re-mint before each restart. The token above is SINGLE-USE, so a computer that
    // exits fatally on "join token rejected: unknown" (its stored api key failed
    // verification, and its re-enroll fallback then reused a spent token) would
    // otherwise fail identically on every retry and stay dead until the app
    // restarts. Now every retry gets a usable token.
    mintJoinToken: async () => {
      const port = sidecarServerHandle?.getPort()
      if (!port) return null
      const fresh = await mintLocalComputerJoinToken(port)
      return fresh?.token ?? null
    },
    // Its OTHER hubs — every remote hub the client lists (`local-computer-hubs.ts`).
    // Late-bound: the manager is created right after this handle, which it drives.
    onSecondaryHubEvent: (event) => localComputerHubs?.onEvent(event),
    mintSecondaryJoinToken: async (hubUrl) => (await localComputerHubs?.mintFor(hubUrl)) ?? null,
    onNeedsReEnrollment: () => {
      // The hub no longer recognizes this computer, so restarting cannot help. Say so
      // where the user will see it: nothing can execute until it is enrolled again.
      console.error(
        '[local-computer] needs re-enrollment — the hub does not recognize this computer'
      )
      try {
        recordDiagnosticEvent({
          level: 'error',
          source: 'main',
          event: 'local_computer.needs_re_enrollment',
          message:
            'The local computer must be enrolled again — the hub no longer recognizes it ' +
            '(its stored credentials were refused). Agents, terminals and git work all run ' +
            'on computers, so nothing can execute until it is re-enrolled from Settings → Computers.'
        })
      } catch {
        /* diagnostics unavailable — the console error above still records it */
      }
    },
    onPermanentFailure: (info) => {
      console.error('[local-computer] permanent failure (local computer, non-fatal):', info)
      // After this point NOTHING can execute — computers run the agents. Surface it
      // where the user can see it rather than only in a console nobody reads.
      try {
        recordDiagnosticEvent({
          level: 'error',
          source: 'main',
          event: 'local_computer.permanent_failure',
          message:
            `Local computer failed to stay running after ${info.attempts} attempts` +
            (info.reason ? ` — last exit: ${info.reason}. ` : '. ') +
            'Agents, terminals and git work all run on computers — restart the app or enroll a computer manually.',
          payload: { attempts: info.attempts, reason: info.reason }
        })
      } catch {
        /* diagnostics unavailable — the console error above still records it */
      }
    }
  })
  localComputerHandle = handleComputer
  localComputerUnspawnedReason = null
  logBoot('local-computer supervisor started (auto-enrolled)')

  // The same computer on every REMOTE hub the client lists: joined at runtime, with
  // a join token minted there under the user's session, never by restarting it.
  const { createLocalComputerHubs } = await import('./local-computer-hubs')
  const { mintRemoteJoinToken } = await import('./remote-join-token')
  localComputerHubs = createLocalComputerHubs({
    stateFile: join(getSupervisedRoot('computer'), 'hub-memberships.json'),
    listRemoteHubs: () =>
      resolveHubRegistry(readBootConfig(getClientStateRoot(), getLegacyClientStateRoot()))
        .filter((h) => h.kind === 'remote' && typeof h.url === 'string')
        .map((h) => ({ id: h.id, label: h.label, url: h.url as string })),
    mint: async (hub, label) =>
      mintRemoteJoinToken(
        hub.url,
        (await createHubTokenStore(getClientStateRoot(), getLegacyClientStateRoot()).get(hub.id)) ??
          null,
        label
      ),
    // Named after the machine: on a shared hub "local-computer" says nothing, and
    // the hub would take that name for its OWN co-spawned computer.
    computerName: () => hostname().replace(/\.local$/i, '') || 'computer',
    primaryHubUrl: () => minted.hubUrl,
    apply: (hubs) => handleComputer.setSecondaryHubs(hubs),
    log: (line) => logBoot(line)
  })
  syncLocalComputerHubs()
}

/**
 * Single-flight wrapper around {@link startLocalComputerWithAutoEnroll}.
 *
 * Load-bearing for the Settings → Computers "Start" action: the boot attempt polls
 * for a mintable join token for up to ~40s (`mintLocalComputerJoinToken`), so a
 * user who clicks Start while that is still running would otherwise spawn a
 * SECOND supervisor — two computers enrolling under the same name, only one of
 * which any cleanup hook tracks.
 */
let localComputerStartInFlight: Promise<void> | null = null
/**
 * Hold the boot splash until the local computer is connected to the hub: agents,
 * terminals and git all run on computers, so an app that opens before it is in
 * can do nothing yet. A connected computer also means the hub is up. Bounded by
 * {@link LOCAL_COMPUTER_SPLASH_WAIT_MS}; any outcome — connected, timed out,
 * unspawned, failed — releases the gate.
 */
async function gateSplashOnLocalComputer(start: Promise<void>): Promise<void> {
  const deadline = Date.now() + LOCAL_COMPUTER_SPLASH_WAIT_MS
  let timer: NodeJS.Timeout | undefined
  const timedOut = new Promise<'timeout'>((resolve) => {
    timer = setTimeout(() => resolve('timeout'), LOCAL_COMPUTER_SPLASH_WAIT_MS)
  })
  const started = await Promise.race([
    start.then(
      () => 'started' as const,
      () => 'failed' as const
    ),
    timedOut
  ])
  clearTimeout(timer)
  let outcome: string = started
  if (started === 'started') {
    outcome = !localComputerHandle
      ? 'unspawned'
      : (await localComputerHandle.awaitHubConnected(Math.max(0, deadline - Date.now())))
        ? 'connected'
        : 'not connected in time'
  }
  logBoot(`local computer splash gate released: ${outcome}`)
  localComputerReady = true
  tryShowMainWindow()
}

function ensureLocalComputerStarted(): Promise<void> {
  if (localComputerStartInFlight) return localComputerStartInFlight
  localComputerStartInFlight = startLocalComputerWithAutoEnroll().finally(() => {
    localComputerStartInFlight = null
  })
  return localComputerStartInFlight
}
let quitSubprocessCleanupPromise: Promise<void> | null = null
const QUIT_SUBPROCESS_TERM_GRACE_MS = 1500
const QUIT_SUBPROCESS_HARD_TIMEOUT_MS = 5000
/**
 * How long a started quit may take to reach `will-quit` before the process is
 * force-exited. Covers the subprocess drain (≤ QUIT_SUBPROCESS_HARD_TIMEOUT_MS)
 * plus window teardown, with headroom.
 *
 * A quit that never reaches `will-quit` used to leave the app alive forever:
 * `before-quit` short-circuits once the drain is done, so every later SIGTERM
 * was swallowed too. That orphan kept its hub and computer running, and its
 * computer fought the next app's computer for the same id — killing every agent
 * on each takeover ("Process exited with code 1" across all tasks).
 */
const QUIT_WATCHDOG_MS = 15_000
let quitWatchdog: NodeJS.Timeout | null = null
/** Deadline for flushing + closing diagnostics on quit (see drainDiagnosticsForQuit). */
const QUIT_DIAGNOSTICS_DRAIN_MS = 2_000
/** Set once `will-quit` has started its async diagnostics tail; the re-quit after it passes straight through. */
let willQuitTailStarted = false
/** Set on the first `before-quit`; never cleared (a started quit always ends the process). */
let quitRequested = false
/** The quit's steps; the watchdog's event carries them, naming where a stalled quit stopped. */
const quitTrace = createQuitTrace(() => Math.round(performance.now()))
/**
 * Holds the first before-quit while subprocesses drain, then quits again from a
 * later macrotask (see lifecycle/quit-sequence.ts: a re-quit nested in AppKit's
 * before-quit emit was overwritten, and every Cmd+Q hit the watchdog).
 */
const quitDrainGate = createQuitDrainGate({
  drain: () => shutdownSubprocessesForQuit(),
  requit: () => app.quit(),
  trace: quitTrace
})
/** Every window, for the watchdog's event: what a stalled quit was still waiting on. */
function describeOpenWindowsForQuit(): Array<Record<string, unknown>> {
  return BrowserWindow.getAllWindows().map((win) => ({
    id: win.id,
    kind:
      win === mainWindow
        ? 'main'
        : win === splashWindow
          ? 'splash'
          : isFloatingGlobalAgentPanelWebContents(win.webContents)
            ? 'floating-agent-panel'
            : 'other',
    visible: win.isVisible(),
    closable: win.isClosable()
  }))
}
/** Trace one window's close during the quit (called once per window). */
function traceWindowForQuit(win: BrowserWindow): void {
  win.once('close', () => quitTrace.step('window.close', { windowId: win.id }))
  win.once('closed', () => quitTrace.step('window.closed', { windowId: win.id }))
}
/*
 * Quit worst cases. Every term is a bound, derived where it is defined:
 *  - will-quit tail: reap the hub and the computer in parallel, ≤ QUIT_CHILD_REAP_MS
 *    (7s: each child's own 5s stop deadline, its supervisor's SIGKILL at 6s, the
 *    kill landing by 7s), THEN drain diagnostics, ≤ QUIT_DIAGNOSTICS_DRAIN_MS (2s)
 *    — 9s in all. A child that stops cleanly ends its reap as soon as it exits.
 *  - quit that never reaches will-quit: QUIT_WATCHDOG_MS (15s), then the same reap
 *    and drain — 24s in all.
 */

/**
 * Reap one supervised child and WAIT for it, bounded. A deadline miss is recorded:
 * it is the one quit that can still leave the child behind (until its own parent
 * watch notices the app is gone).
 */
async function reapSupervisedChildForQuit(child: {
  /** Lower-case, for the console line and the event message: 'local hub'. */
  label: string
  /** The diagnostics event a missed reap records. */
  event: string
  handle: { stop: () => Promise<void> } | null
  /** Read before the stop, which detaches the child. */
  pid: number | null
}): Promise<void> {
  const { handle } = child
  const result = await reapChildForQuit({
    stop: handle ? () => handle.stop() : null,
    timeoutMs: QUIT_CHILD_REAP_MS
  })
  if (result !== 'timed-out' && result !== 'failed') return
  console.error(`[main] ${child.label} not reaped on quit: ${result}`)
  try {
    recordDiagnosticEvent({
      level: 'warn',
      source: 'main',
      event: child.event,
      message:
        result === 'timed-out'
          ? `${child.label[0].toUpperCase()}${child.label.slice(1)} still running ${QUIT_CHILD_REAP_MS}ms into the quit; the app exited without it.`
          : `Stopping the ${child.label} failed during quit; the app exited without it.`,
      payload: { result, pid: child.pid }
    })
  } catch {
    /* diagnostics unavailable — the console error above still records it */
  }
}

/**
 * Stop the app's supervised children — the local hub and the local computer — and
 * WAIT for both, bounded, before main exits.
 *
 * Fired and forgotten, a stop lost the race with the process exit: Electron main
 * was gone before the supervisor's SIGTERM→SIGKILL escalation could land, and a
 * child that did not exit on SIGTERM was orphaned. A computer that outlives the app
 * keeps every agent pty (each is its child) running and holds the computer id the
 * next app's computer needs (each takeover kills every agent); a hub holds the
 * fixed port and the database the next app's hub needs.
 *
 * In parallel, so the quit waits for the slower of the two, not their sum. The
 * hub is signalled first, as it was when its stop was fired and forgotten: its
 * stop starts with `beginTerminalShutdown`, which keeps the session exits the
 * computer's stop causes from being recorded as agents the user stopped.
 */
async function reapSupervisedChildrenForQuit(): Promise<void> {
  const hub = sidecarServerHandle
  const computer = localComputerHandle
  await Promise.all([
    reapSupervisedChildForQuit({
      label: 'local hub',
      event: 'sidecar.quit_reap_failed',
      handle: hub,
      pid: hub?.getStatus().pid ?? null
    }),
    reapSupervisedChildForQuit({
      label: 'local computer',
      event: 'local_computer.quit_reap_failed',
      handle: computer,
      pid: computer?.getPid() ?? null
    })
  ])
}

type OAuthCallbackPayload = { code?: string; error?: string }
const oauthCallbackQueue: OAuthCallbackPayload[] = []
const oauthCallbackWaiters = new Set<(payload: OAuthCallbackPayload) => void>()
let mainWindowReady = false
let rendererDataReady = false
/**
 * Boot-level, unlike the two flags above: set once the local computer has
 * connected to the hub, or there is none to wait for, or the wait gave up (see
 * {@link gateSplashOnLocalComputer}). Never reset — a window re-created later
 * (macOS activate) does not wait for it again.
 */
let localComputerReady = false
let rendererReloading = false
const APP_PROTOCOL_SCHEME = 'slayzone'
// Avoid stealing the global slayzone:// handler from packaged builds during local dev.
const SHOULD_REGISTER_PROTOCOL_CLIENT =
  !testRoot && (app.isPackaged || process.env.SLAYZONE_REGISTER_DEV_PROTOCOL === '1')
type ProtocolClientStatusReason = 'registered' | 'dev-skipped' | 'registration-failed'
type ProtocolClientStatus = {
  scheme: string
  attempted: boolean
  registered: boolean
  reason: ProtocolClientStatusReason
}

function shutdownSubprocessesForQuit(): Promise<void> {
  if (quitSubprocessCleanupPromise) return quitSubprocessCleanupPromise
  const opts = {
    termGraceMs: QUIT_SUBPROCESS_TERM_GRACE_MS,
    hardTimeoutMs: QUIT_SUBPROCESS_HARD_TIMEOUT_MS
  }
  quitSubprocessCleanupPromise = (async () => {
    try {
      beginTerminalShutdown()
    } catch (err) {
      console.error('[main] quit subprocess cleanup failed in beginTerminalShutdown:', err)
    }
    const steps: Array<[string, () => Promise<unknown>]> = [
      ['shutdownAllPtys', () => shutdownAllPtys(opts)],
      ['shutdownChatTransports', () => shutdownChatTransports(opts)],
      ['shutdownAllProcesses', () => shutdownAllProcesses(opts)]
    ]
    const results = await Promise.all(
      steps.map(async ([name, fn]) => {
        try {
          return [name, await fn()] as const
        } catch (err) {
          console.error(`[main] quit subprocess cleanup failed in ${name}:`, err)
          return [name, null] as const
        }
      })
    )
    recordDiagnosticEvent({
      level: 'info',
      source: 'main',
      event: 'app.quit_subprocess_shutdown',
      payload: Object.fromEntries(results)
    })
  })()
  return quitSubprocessCleanupPromise
}
let protocolClientStatus: ProtocolClientStatus = {
  scheme: APP_PROTOCOL_SCHEME,
  attempted: false,
  registered: false,
  reason: SHOULD_REGISTER_PROTOCOL_CLIENT ? 'registration-failed' : 'dev-skipped'
}
type AppZoomCommand = 'in' | 'out' | 'reset'
const APP_ZOOM_LEVEL_STEP = 0.5
const APP_ZOOM_LEVEL_MIN = -8
const APP_ZOOM_LEVEL_MAX = 9
const SUPPORTED_PROTOCOL_SCHEMES = new Set([APP_PROTOCOL_SCHEME])
const OAUTH_DEEP_LINK_REDIRECT_URI = `${APP_PROTOCOL_SCHEME}://auth/callback`
const OAUTH_CALLBACK_TIMEOUT_MS = 120_000

const BOOT_START_MS = performance.now()
// Always recorded (an array push per step); printed only with SLAYZONE_DEBUG_BOOT=1,
// summarized into one `main.boot.timings` diagnostics event per boot.
const bootSteps = createBootStepRecorder(() => performance.now(), BOOT_START_MS)
let bootTimingsRecorded = false
const isBootDebug = (): boolean => !app.isPackaged && process.env.SLAYZONE_DEBUG_BOOT === '1'

// Optional sync file sink. stdout capture in Playwright drops data emitted
// before its 'data' listener attaches, so writing direct to a known file
// guarantees we keep the early-boot lines (db init, migrations, etc.).
function bootLogFilePath(): string | null {
  return process.env.SLAYZONE_BOOT_LOG_PATH ?? null
}

function logBoot(step: string): void {
  const { t, delta } = bootSteps.step(step)
  if (!isBootDebug()) return
  const line = `[boot] t=${String(t).padStart(5)}ms Δ=${String(delta).padStart(5)}ms ${step}`
  console.log(line)
  const file = bootLogFilePath()
  if (file) {
    try {
      appendFileSync(file, line + '\n')
    } catch {
      /* best effort */
    }
  }
}

function dumpBootSummary(label: string): void {
  if (!bootTimingsRecorded && bootSteps.all().length > 0) {
    bootTimingsRecorded = true
    const summary = bootSteps.summary()
    recordDiagnosticEvent({
      level: 'info',
      source: 'main',
      event: 'main.boot.timings',
      message: `main boot ${summary.totalMs}ms to ${label}`,
      payload: { at: label, packaged: app.isPackaged, ...summary }
    })
  }
  const all = bootSteps.all()
  if (!isBootDebug() || all.length === 0) return
  const sorted = [...all].sort((a, b) => b.delta - a.delta).slice(0, 12)
  const last = all[all.length - 1]
  const lines: string[] = []
  lines.push(`[boot] ── summary @ ${label} ── total=${last.t}ms steps=${all.length}`)
  lines.push(`[boot] top gaps:`)
  for (const s of sorted) {
    lines.push(
      `[boot]   Δ=${String(s.delta).padStart(5)}ms  t=${String(s.t).padStart(5)}ms  ${s.step}`
    )
  }
  for (const l of lines) console.log(l)
  const file = bootLogFilePath()
  if (file) {
    try {
      appendFileSync(file, lines.join('\n') + '\n')
    } catch {
      /* best effort */
    }
  }
}

function applyAppZoom(command: AppZoomCommand): number {
  if (!mainWindow || mainWindow.isDestroyed()) return 1

  const wc = mainWindow.webContents
  const nextLevel =
    command === 'reset'
      ? 0
      : Math.max(
          APP_ZOOM_LEVEL_MIN,
          Math.min(
            APP_ZOOM_LEVEL_MAX,
            wc.zoomLevel + (command === 'in' ? APP_ZOOM_LEVEL_STEP : -APP_ZOOM_LEVEL_STEP)
          )
        )

  wc.zoomLevel = nextLevel
  void artifactDevicePreviews?.hostZoomChanged()
  const zoomFactor = wc.zoomFactor
  clientEvents.emit('zoom-factor-changed', zoomFactor)
  return zoomFactor
}

function tryShowMainWindow(): void {
  if (!mainWindowReady || !rendererDataReady || !localComputerReady) return
  if (splashWindow && !splashWindow.isDestroyed()) {
    const bounds = splashWindow.getBounds()
    mainWindow?.setBounds(bounds)
    mainWindow?.show()
    closeSplash()
  } else {
    if (!isPlaywright) mainWindow?.show()
  }
  logBoot('main window shown')
  dumpBootSummary('main window shown')
}

// InlineDevToolsBounds, normalizeInlineDevToolsBounds, ensureInlineDevToolsView, removeInlineDevToolsView removed
// DevTools now docked natively inside WebContentsView via browser-view-manager

// tuneInlineDevToolsFrontend and scheduleDisableDevToolsDeviceToolbar removed

function emitOAuthCallback(payload: { code?: string; error?: string }): void {
  presentWindow(mainWindow)

  const waiter = oauthCallbackWaiters.values().next().value as
    | ((p: OAuthCallbackPayload) => void)
    | undefined
  if (waiter) {
    oauthCallbackWaiters.delete(waiter)
    waiter(payload)
    return
  }

  oauthCallbackQueue.push(payload)
}

function waitForOAuthCallback(timeoutMs: number): Promise<OAuthCallbackPayload> {
  const queued = oauthCallbackQueue.shift()
  if (queued) return Promise.resolve(queued)

  return new Promise<OAuthCallbackPayload>((resolve, reject) => {
    const resolveOnce = (payload: OAuthCallbackPayload) => {
      clearTimeout(timeout)
      oauthCallbackWaiters.delete(resolveOnce)
      resolve(payload)
    }
    const timeout = setTimeout(() => {
      oauthCallbackWaiters.delete(resolveOnce)
      reject(new Error('Timed out waiting for OAuth callback'))
    }, timeoutMs)
    oauthCallbackWaiters.add(resolveOnce)
  })
}

// System GitHub OAuth sign-in flow. Shared by the `auth:github-system-sign-in`
// IPC handler and the tRPC `app.auth.githubSystemSignIn` mutation (coexistence
// until slice 5) — single implementation, both transports delegate here.
async function githubSystemSignIn(input: {
  convexUrl: string
  redirectTo: string
}): Promise<
  { ok: false; error: string; state?: string } | { ok: true; state: string; code: string }
> {
  try {
    if (!input?.convexUrl) {
      return { ok: false, error: 'Convex URL is required' }
    }
    if (input.redirectTo !== OAUTH_DEEP_LINK_REDIRECT_URI) {
      return { ok: false, error: `Unsupported redirect URI: ${input.redirectTo}` }
    }
    if (oauthCallbackWaiters.size > 0) {
      return { ok: false, error: 'An OAuth sign-in flow is already in progress' }
    }

    // Ignore stale callbacks from prior sign-in attempts.
    oauthCallbackQueue.length = 0

    // Shared with the chromium-fork sidecar — single sign-in-start impl. The
    // @slayzone/api barrel is already loaded by boot, so this resolves the
    // cached module instantly.
    const { requestGithubSignInStart } = await import('@slayzone/api')
    const start = await requestGithubSignInStart(input.convexUrl, input.redirectTo)
    await shell.openExternal(start.redirect)

    const callback = await waitForOAuthCallback(OAUTH_CALLBACK_TIMEOUT_MS)
    if (callback.error) {
      return { ok: false, state: start.state, error: callback.error }
    }
    if (!callback.code) {
      return {
        ok: false,
        state: start.state,
        error:
          'GitHub sign-in failed — no authorization code returned. Try again or use a different browser.'
      }
    }
    return { ok: true, state: start.state, code: callback.code }
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error ? error.message : 'GitHub sign-in failed'
    }
  }
}

function handleOAuthDeepLink(url: string): void {
  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    return
  }

  const incomingProtocol = parsed.protocol.replace(/:$/, '')
  if (!SUPPORTED_PROTOCOL_SCHEMES.has(incomingProtocol)) return
  const normalizedPath = parsed.pathname.replace(/\/+$/, '')

  // slayzone://task/<id> — open task in app
  if (parsed.hostname === 'task' && normalizedPath.length > 1) {
    const taskId = normalizedPath.slice(1)
    clientEvents.emit('open-task', { taskId })
    presentWindow(mainWindow)
    return
  }

  const isAuthCallback =
    (parsed.hostname === 'auth' && normalizedPath === '/callback') ||
    // Some platforms can normalize custom URLs as slayzone:///auth/callback
    (parsed.hostname === '' && normalizedPath === '/auth/callback')
  if (!isAuthCallback) return

  const hashParams = new URLSearchParams(
    parsed.hash.startsWith('#') ? parsed.hash.slice(1) : parsed.hash
  )
  const code = parsed.searchParams.get('code') ?? hashParams.get('code') ?? undefined
  const error =
    parsed.searchParams.get('error_description') ??
    parsed.searchParams.get('error') ??
    hashParams.get('error_description') ??
    hashParams.get('error') ??
    undefined
  emitOAuthCallback({ code, error })
}

function handleOAuthDeepLinkFromArgv(argv: string[]): void {
  const url = argv.find(
    (arg) => typeof arg === 'string' && arg.startsWith(`${APP_PROTOCOL_SCHEME}://`)
  )
  if (url) handleOAuthDeepLink(url)
}

if (!gotSingleInstanceLock) {
  console.error(
    '[app] Failed to acquire single-instance lock; quitting duplicate instance',
    lockOutcome
  )
  app.quit()
} else if (shouldEnforceSingleInstanceLock) {
  app.on('second-instance', (_event, argv) => {
    if (!testRoot) handleOAuthDeepLinkFromArgv(argv)
    presentWindow(mainWindow)
  })
}

// On macOS, protocol launches are delivered via open-url.
// Register before app ready so early callback events are not missed.
app.on('open-url', (event, url) => {
  event.preventDefault()
  if (!testRoot) handleOAuthDeepLink(url)
})

function emitOpenSettings(): void {
  clientEvents.emit('open-settings')
}

function emitOpenProjectSettings(): void {
  clientEvents.emit('open-project-settings')
}

function emitNewTemporaryTask(): void {
  clientEvents.emit('new-temporary-task')
}

function getCliSrc(): string {
  return !app.isPackaged
    ? join(app.getAppPath(), '../cli/bin/slay')
    : join(process.resourcesPath, 'bin', 'slay')
}

async function installSlayCli(): Promise<void> {
  const result = await installAppCli()
  if (result.ok) {
    let msg = `'slay' installed to ${result.path}`
    if (result.pathNotInPATH)
      msg += `\n\nNote: ${getCliBinTarget()} dir is not in your PATH. Add it to use 'slay' from any terminal.`
    dialog.showMessageBox({ message: msg })
  } else if (result.elevationCancelled) {
    // User dismissed OS password dialog — no additional dialog needed
  } else if (result.permissionDenied) {
    dialog.showMessageBox({
      type: 'warning',
      message: 'Permission denied',
      detail: `Run this in Terminal to install manually:\n\n${getManualInstallHint(getCliSrc())}`
    })
  } else {
    dialog.showErrorBox('Install failed', result.error ?? 'Unknown error')
  }
}

async function installAppCli(): ReturnType<typeof installCli> {
  if (testRoot) return { ok: false, error: 'CLI installation is unavailable in this test build.' }
  return installCli(getCliSrc())
}

function closeSplash(): void {
  if (!splashWindow || splashWindow.isDestroyed()) return
  splashWindow.webContents
    .executeJavaScript(`document.querySelector('.container').classList.add('fade-out')`)
    .then(() => {
      setTimeout(() => {
        if (splashWindow && !splashWindow.isDestroyed()) splashWindow.close()
      }, 300)
    })
    .catch(() => {
      splashWindow?.close()
    })
}

function createSplashWindow(): void {
  splashWindow = new BrowserWindow({
    width: DEFAULT_WINDOW_WIDTH,
    height: DEFAULT_WINDOW_HEIGHT,
    titleBarStyle: 'hiddenInset',
    trafficLightPosition: { x: 10, y: 12 },
    resizable: false,
    center: true,
    skipTaskbar: true,
    show: false,
    backgroundColor: '#0a0a0a',
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true
    }
  })

  splashWindow.loadURL(
    `data:text/html;charset=utf-8,${encodeURIComponent(splashHTML(app.getVersion()))}`
  )

  splashWindow.once('ready-to-show', () => {
    splashWindow?.show()
    logBoot('splash window shown')
  })

  // Escape to dismiss splash early
  splashWindow.webContents.on('before-input-event', (_event, input) => {
    if (input.type === 'keyDown' && input.key === 'Escape') {
      closeSplash()
    }
  })

  splashWindow.on('closed', () => {
    splashWindow = null
  })
}

function createMainWindow(): void {
  mainWindowReady = false
  rendererDataReady = false
  setTimeout(() => {
    if (rendererDataReady) return
    logBoot('renderer data-ready FALLBACK (5s timeout fired)')
    rendererDataReady = true
    tryShowMainWindow()
  }, 5000)
  mainWindow = new BrowserWindow({
    width: DEFAULT_WINDOW_WIDTH,
    height: DEFAULT_WINDOW_HEIGHT,
    show: false,
    center: true,
    title: 'SlayZone',
    titleBarStyle: 'hiddenInset',
    trafficLightPosition: { x: 10, y: 12 },
    backgroundColor: '#0a0a0a',
    ...(process.platform === 'linux' ? { icon } : {}),
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      webviewTag: true // Required for <webview> in Work Mode browser tabs
    }
  })

  browserViewManager.setMainWindow(mainWindow)
  // .once: Chromium re-emits 'ready-to-show' a second time ~400ms after first
  // paint (compositor surface re-allocates after React mount). The second fire
  // is benign — handler is idempotent — but using .once keeps the boot
  // timeline clean. (The idle sweep is the hub's — apps/hub/src/idle-close.ts.)
  mainWindow.once('ready-to-show', () => {
    mainWindowReady = true
    logBoot('main window ready-to-show')
    tryShowMainWindow()
  })

  mainWindow.webContents.setWindowOpenHandler((details) => {
    // Only open http/https/mailto externally — never shell.openExternal a figma:// or other app protocol
    if (/^https?:\/\//i.test(details.url) || details.url.startsWith('mailto:')) {
      shell.openExternal(details.url)
    }
    return { action: 'deny' }
  })

  // Floating global agent panel: register main window with state machine adapter
  attachFloatingGlobalAgentPanel(mainWindow)
  attachTaskWindows(mainWindow)
  attachDocumentLinkBridges(mainWindow.webContents)
  attachAppWindowNavigationGuard(mainWindow.webContents, (url) => void shell.openExternal(url))

  mainWindow.on('closed', () => {
    mainWindow = null
  })

  // Recover from renderer crashes (black screen) by forcing a fresh navigation.
  // webContents.reload() fails silently after render-process-gone (stale frame handle),
  // so we use loadURL/loadFile which creates a new frame.
  mainWindow.webContents.on('render-process-gone', (_event, details) => {
    console.error('[renderer] process gone:', details.reason, details.exitCode)
    rendererReloading = true
    browserViewManager.reset()
    if (!mainWindow || mainWindow.isDestroyed()) return
    setTimeout(() => {
      if (!mainWindow || mainWindow.isDestroyed()) return
      console.log('[renderer] reloading after crash...')
      if (!app.isPackaged && process.env['ELECTRON_RENDERER_URL']) {
        mainWindow.loadURL(process.env['ELECTRON_RENDERER_URL'])
      } else {
        mainWindow.loadFile(join(__dirname, '../renderer/index.html'))
      }
    }, 500)
  })

  mainWindow.webContents.on('did-finish-load', () => {
    // Clean up orphaned WebContentsViews from previous renderer session
    browserViewManager.reset()
    if (rendererReloading) {
      console.log('[renderer] reload complete')
      rendererReloading = false
    }
  })

  mainWindow.webContents.on('unresponsive', () => {
    console.warn('[renderer] unresponsive')
  })

  mainWindow.webContents.on('responsive', () => {
    console.log('[renderer] responsive again')
  })

  // A trackpad swipe between pages (macOS: three fingers, or two-or-three, in Trackpad
  // settings) steps the window's back/forward history. 'left' is back, like VS Code.
  mainWindow.on('swipe', (_event, direction) => {
    if (direction === 'left') clientEvents.emit('navigate-back')
    else if (direction === 'right') clientEvents.emit('navigate-forward')
  })

  // Keep MAIN_PROCESS_SHORTCUT_IDS (document-link-bridge.ts) in step with the ids here.
  mainWindow.webContents.on('before-input-event', (event, input) => {
    const ei = input as unknown as ElectronInput

    if (matchesElectronInput(ei, resolveShortcutKeys(currentOverrides, 'go-home'))) {
      event.preventDefault()
      clientEvents.emit('go-home')
      return
    }

    // Check project-settings before global-settings (shift variant first)
    if (matchesElectronInput(ei, resolveShortcutKeys(currentOverrides, 'project-settings'))) {
      event.preventDefault()
      emitOpenProjectSettings()
      return
    }

    if (matchesElectronInput(ei, resolveShortcutKeys(currentOverrides, 'global-settings'))) {
      event.preventDefault()
      emitOpenSettings()
      return
    }

    if (matchesElectronInput(ei, resolveShortcutKeys(currentOverrides, 'terminal-screenshot'))) {
      event.preventDefault()
      clientEvents.emit('screenshot-trigger')
    }

    if (matchesElectronInput(ei, resolveShortcutKeys(currentOverrides, 'reload-browser'))) {
      event.preventDefault()
      userLocalAccess.reloadShortcutPressed()
      clientEvents.emit('reload-browser')
    }

    if (matchesElectronInput(ei, resolveShortcutKeys(currentOverrides, 'reload-app'))) {
      event.preventDefault()
      clientEvents.emit('reload-app')
    }

    if (matchesElectronInput(ei, resolveShortcutKeys(currentOverrides, 'global-agent-panel'))) {
      event.preventDefault()
      clientEvents.emit('toggle-global-agent-panel')
    }

    if (matchesElectronInput(ei, resolveShortcutKeys(currentOverrides, 'agent-status-panel'))) {
      event.preventDefault()
      clientEvents.emit('toggle-agent-status-panel')
    }
  })

  // HMR for renderer base on electron-vite cli.
  // Load the remote URL for development or the local html file for production.
  if (!app.isPackaged && process.env['ELECTRON_RENDERER_URL']) {
    mainWindow.loadURL(process.env['ELECTRON_RENDERER_URL'])
  } else {
    mainWindow.loadFile(join(__dirname, '../renderer/index.html'))
  }
}

function createWindow(): void {
  if (!isPlaywright) {
    createSplashWindow()
  }
  createMainWindow()
}

// This method will be called when Electron has finished
// initialization and is ready to create browser windows.
// Some APIs can only be used after this event occurs.
// Guard every webContents.send() against disposed render frames.
// `webContents.send()` internally calls `mainFrame.send()` which throws when the
// render frame is disposed (during reload, navigation, or close). The webContents
// itself may still be alive (`isDestroyed()` = false) so a try-catch is the only
// reliable guard. Patching at creation time means no call site needs to remember.
// Only the specific "frame disposed" error is swallowed — other errors (e.g.
// non-serializable args) are re-thrown so real bugs aren't hidden.
app.on('browser-window-created', (_event, win) => {
  const originalSend = win.webContents.send.bind(win.webContents)
  win.webContents.send = (channel: string, ...args: unknown[]) => {
    if (rendererReloading) return
    // Check frame is alive before calling — avoids Electron's internal console warning
    // that fires even when the thrown error is caught in JS.
    try {
      if (win.isDestroyed() || !win.webContents.mainFrame) return
    } catch {
      return
    }
    try {
      originalSend(channel, ...args)
    } catch (err) {
      if (!(err instanceof Error && err.message.includes('frame was disposed'))) throw err
    }
  }
})

app
  .whenReady()
  .then(async () => {
    logBoot('whenReady begin')

    // Pre-boot server-mode config (slice 7). A tiny JSON file — NOT a settings
    // row, since in remote mode the settings DB lives on the remote server.
    // Local (default): everything below runs as always. Remote: the local
    // backend machinery (in-process tRPC, MCP/REST for the CLI, the sidecar,
    // integration pollers + push handlers) is skipped — the renderer connects
    // to the user-configured remote @slayzone/hub, which owns all of that.
    const bootConfig = readBootConfig(getClientStateRoot(), getLegacyClientStateRoot())
    // `server_mode` is authoritative for whether the embedded local hub runs:
    // `local` = spawn the sidecar, `remote` = don't (this machine is a pure
    // client). This holds under multi_hub too — the "Run a local hub" toggle in
    // the Hubs UI writes server_mode. Remote hubs are dialed from the renderer's
    // FederationProvider regardless. Guard mirrors resolveHubRegistry: with
    // multi_hub on + local off + NO remotes, we still spawn local (the registry
    // keeps local so the app has a hub) — but that degenerate config can't be
    // produced by the UI (it forbids removing the last hub).
    const isRemoteMode = bootConfig.server_mode === 'remote'
    logBoot(
      `server mode: ${bootConfig.server_mode}${bootConfig.multi_hub ? ' (multi_hub)' : ''}${isRemoteMode ? ` (${bootConfig.remote_server_url ?? 'remotes from registry'})` : ''}`
    )
    if (SHOULD_REGISTER_PROTOCOL_CLIENT) {
      let registered = false
      if (process.defaultApp) {
        const entry = process.argv[1] ? [resolve(process.argv[1])] : []
        registered = app.setAsDefaultProtocolClient(APP_PROTOCOL_SCHEME, process.execPath, entry)
      } else {
        registered = app.setAsDefaultProtocolClient(APP_PROTOCOL_SCHEME)
      }
      protocolClientStatus = {
        scheme: APP_PROTOCOL_SCHEME,
        attempted: true,
        registered,
        reason: registered ? 'registered' : 'registration-failed'
      }
      if (!registered) {
        console.warn(
          `[auth][protocol] Failed to register ${APP_PROTOCOL_SCHEME}:// as default protocol handler. OAuth deep-link callbacks may not open this app.`
        )
      }
      logBoot('protocol client configured')
    } else {
      console.warn(
        `[auth][protocol] Dev protocol registration skipped for ${APP_PROTOCOL_SCHEME}://. Set SLAYZONE_REGISTER_DEV_PROTOCOL=1 to test OAuth deep-link callbacks in dev.`
      )
      logBoot('protocol client registration skipped in dev')
    }
    if (!testRoot) handleOAuthDeepLinkFromArgv(process.argv)
    logBoot('oauth deep-link handlers initialized')

    // Initialize databases. The worker thread owns the only better-sqlite3
    // connection and runs the entire bring-up sequence — legacy file migration,
    // pragmas, pre-migration backup, schema migrations, status normalization and
    // agent sync — before initDatabases() resolves. No query can race
    // ahead of migrations, so nothing here needs to re-run those steps.
    logBoot('database init start')
    const { diagDb } = await initDatabases()
    // Move the client-scoped keys out of the shared DB, once per channel, then
    // read them from the client store for the rest of boot. Everything below that
    // used to hit `settings` for these is now reading a local file — which is what
    // lets it happen before any hub exists, and fixes remote mode, where main was
    // reading a local database while the renderer wrote to the remote one.
    const clientRoot = getClientRoot()
    try {
      const migrated = await migrateClientSettings({ clientRoot, dbPath: getDatabasePath() })
      if (migrated.status === 'migrated' && migrated.keys.length > 0) {
        logBoot(`client settings migrated: ${migrated.keys.join(', ')}`)
      }
    } catch (err) {
      // No sentinel was written, so the next boot retries. Surfacing beats
      // silently continuing with defaults for theme/shortcuts.
      console.error('[client-settings] migration failed, will retry next boot:', err)
    }
    let clientSettings = readClientSettings(clientRoot)
    logBoot('db opened')
    // Pre-warm keys used by synchronous IPC handlers (event.returnValue).
    // Migrations (run in the worker) have already seeded defaults by now.
    // The four `terminal_*` idle/prewarm keys used to be warmed here too. Their
    // only host readers were the duplicate idle-close + warm-pool wiring below,
    // which swept an empty session registry — the side-car owns both. They govern
    // agents running on a computer, so they stay hub-side and the host stops
    // reading them at all. The two `labs_*` flags now come from the client store.
    logBoot('migrations applied')

    // v127 disk-dir migration: assets/ → artifacts/. Idempotent.
    // Earlier v127 builds shipped a no-op rename (both vars = 'artifacts') that
    // left user content orphaned in assets/. This block recovers from that and
    // also handles fresh upgrades. See db/v127-disk-migration.ts.
    {
      const dataDir = getStorageDir()
      try {
        const report = migrateV127DiskDir(join(dataDir, 'assets'), join(dataDir, 'artifacts'))
        if (report.mode !== 'noop') {
          console.log(
            `[migration v127] disk: mode=${report.mode} taskDirsMoved=${report.taskDirsMoved} filesMoved=${report.filesMoved} conflicts=${report.conflicts} oldDirRemoved=${report.oldDirRemoved}`
          )
        }
      } catch (e) {
        console.error('[migration v127] disk dir migration failed', e)
      }
    }
    logBoot('v127 disk migration done')

    // Artifact v1 seeding moved to the SIDE-CAR's boot (composition.ts
    // `artifact-version-seed`). It is a domain txn, so the hub dispatches it
    // unchanged — and running it there also means a STANDALONE hub finally seeds,
    // which it never did while this lived on the Electron host.
    logBoot('artifact versions seeded')
    logBoot('diagnostics db opened')
    // Unset: on in dev and e2e, off in a packaged app.
    const isLabEnabled = (flag: LabFlag): boolean =>
      clientSettings.labs?.[flag] ?? (!app.isPackaged || isPlaywright)
    logBoot('database init complete')

    // Lifecycle: detect prior crash via boot sentinel + arm sentinel for this run.
    // Pure fs (no DB needed). recordDiagnosticEvent buffers until handlers register.
    const { crashed: previousCrashed, prevBoot } = detectPreviousCrash()
    writeBootStub()
    recordDiagnosticEvent({
      level: 'info',
      source: 'main',
      event: 'app.boot.start',
      payload: { version: app.getVersion(), pid: process.pid, platform: process.platform }
    })
    if (previousCrashed && prevBoot) {
      const minidumps = scanCrashDumps(prevBoot.ts)
      recordDiagnosticEvent({
        level: 'error',
        source: 'main',
        event: 'app.crash.detected_on_next_boot',
        payload: {
          prevBootTs: prevBoot.ts,
          prevPid: prevBoot.pid,
          prevVersion: prevBoot.version,
          currentVersion: app.getVersion(),
          minidumps
        }
      })
    }
    if (lockOutcome.kind !== 'acquired') {
      recordDiagnosticEvent({
        level: lockOutcome.kind === 'recovered' ? 'warn' : 'info',
        source: 'main',
        event: `app.singleinstance.${lockOutcome.kind}`,
        payload: lockOutcome
      })
    }

    // Onboarding baseline for e2e is seeded by the SIDE-CAR at its own boot
    // (composition.ts `e2e-onboarding-seed`) — deterministic, and the host has no
    // DB handle to do it with.

    registerProcessDiagnostics(app)
    logBoot('process diagnostics registered')

    // Windows copies slay.js (macOS/Linux symlink into the bundle), so an upgrade left the
    // v0.35.0 copy in place — and that one writes straight into the abandoned database.
    // Refresh an existing install to the bundled CLI; never installs, never edits PATH.
    if (!testRoot) {
      const cliRefresh = refreshInstalledCliSync(getCliSrc())
      if (cliRefresh.status === 'refreshed') logBoot('slay CLI refreshed to the bundled version')
      else if (cliRefresh.status === 'failed')
        console.error(`[slay-cli] refresh failed, will retry next launch: ${cliRefresh.error}`)
    }

    // Migrate CLI symlink from /usr/local/bin to ~/.local/bin on Linux
    if (process.platform === 'linux') {
      const cliMigration = migrateCliBinIfNeeded(getCliSrc())
      if (
        cliMigration.status === 'migrated-old-kept' &&
        (await markCliMigrationDialogShownLocally())
      ) {
        dialog.showMessageBox({
          type: 'info',
          title: 'CLI symlink migrated',
          message: `The slay CLI was installed at ${cliMigration.newPath}, but the old symlink at ${cliMigration.oldPath} couldn't be removed.`,
          detail: `Run: sudo rm ${cliMigration.oldPath}`
        })
      }
    }

    // Load and apply persisted theme BEFORE creating window to prevent flash
    nativeTheme.themeSource = clientSettings.theme ?? 'dark'
    logBoot('theme loaded')

    function getMenuAccelerator(
      id: string,
      overrides: Record<string, string | null>
    ): string | undefined {
      const keys = id in overrides ? overrides[id] : (MENU_SHORTCUT_DEFAULTS[id] ?? null)
      return toElectronAccelerator(keys) ?? undefined
    }

    // The opt-in pilot bootstrap installs this only after its private context is ready.
    // The command lives in the native menu, outside the renderer and hub command buses.
    let openHumanSignInWindow: (() => Promise<void>) | undefined
    function buildAppMenu(overrides: Record<string, string | null>): void {
      if (process.platform !== 'darwin') return

      // Set custom application menu to show correct app name in menu items
      const appName = 'SlayZone'
      const template: Electron.MenuItemConstructorOptions[] = [
        {
          label: appName,
          submenu: [
            { role: 'about', label: `About ${appName}` },
            {
              label: 'Check for Updates...',
              click: () => checkForUpdates()
            },
            {
              label: 'Settings...',
              accelerator: getMenuAccelerator('global-settings', overrides),
              click: () => emitOpenSettings()
            },
            {
              label: 'Project Settings...',
              accelerator: getMenuAccelerator('project-settings', overrides),
              click: () => emitOpenProjectSettings()
            },
            { type: 'separator' },
            {
              label: "Install 'slay' CLI...",
              click: () => installSlayCli()
            },
            { type: 'separator' },
            { role: 'services' },
            { type: 'separator' },
            { role: 'hide', label: `Hide ${appName}` },
            { role: 'hideOthers' },
            { role: 'unhide' },
            { type: 'separator' },
            { role: 'quit', label: `Quit ${appName}` }
          ]
        },
        {
          label: 'File',
          submenu: [
            {
              label: 'New Temporary Task',
              accelerator: getMenuAccelerator('new-temp-task', overrides),
              click: () => emitNewTemporaryTask()
            },
            {
              label: 'Sync Detected Session ID',
              accelerator: getMenuAccelerator('sync-session-id', overrides),
              click: () => {
                clientEvents.emit('sync-session-id')
              }
            },
            ...(openHumanSignInWindow
              ? [
                  {
                    label: 'Open Private Sign-In',
                    click: () =>
                      void openHumanSignInWindow?.().catch(() => {
                        dialog.showErrorBox('Private Sign-In', 'Could not open private sign-in.')
                      })
                  }
                ]
              : [])
          ]
        },
        {
          label: 'Edit',
          submenu: [
            { role: 'undo' },
            { role: 'redo' },
            { type: 'separator' },
            { role: 'cut' },
            { role: 'copy' },
            { role: 'paste' },
            { role: 'pasteAndMatchStyle' },
            { role: 'delete' },
            { role: 'selectAll' }
          ]
        },
        {
          label: 'View',
          submenu: [
            {
              label: 'Reload Browser',
              accelerator: 'CmdOrCtrl+R',
              registerAccelerator: false,
              click: () => {
                userLocalAccess.reloadShortcutPressed()
                clientEvents.emit('reload-browser')
              }
            },
            {
              label: 'Reload App',
              accelerator: 'CmdOrCtrl+Shift+R',
              registerAccelerator: false,
              click: () => {
                clientEvents.emit('reload-app')
              }
            },
            { role: 'toggleDevTools' },
            { type: 'separator' },
            {
              label: 'Actual Size',
              accelerator: 'CmdOrCtrl+0',
              registerAccelerator: false,
              click: () => applyAppZoom('reset')
            },
            {
              label: 'Zoom In',
              accelerator: 'CmdOrCtrl+Plus',
              registerAccelerator: false,
              click: () => applyAppZoom('in')
            },
            {
              label: 'Zoom Out',
              accelerator: 'CmdOrCtrl+-',
              registerAccelerator: false,
              click: () => applyAppZoom('out')
            },
            { type: 'separator' },
            { role: 'togglefullscreen' }
          ]
        },
        {
          label: 'Window',
          submenu: [
            { role: 'minimize' },
            { role: 'zoom' },
            {
              label: 'Close Tab',
              accelerator: getMenuAccelerator('close-tab', overrides),
              click: () => {
                const focused = BrowserWindow.getFocusedWindow()
                // Secondary task windows + floating agent etc: just close the window itself
                if (focused && focused !== mainWindow) {
                  focused.close()
                  return
                }
                clientEvents.emit('close-current-focus')
              }
            },
            {
              label: 'Close Task',
              accelerator: getMenuAccelerator('close-task', overrides),
              click: () => {
                clientEvents.emit('close-active-task')
              }
            },
            { type: 'separator' },
            { role: 'front' },
            { type: 'separator' },
            { role: 'window' }
          ]
        }
      ]
      Menu.setApplicationMenu(Menu.buildFromTemplate(template))
    }

    // Set dock icon on macOS (unpackaged runs otherwise show Electron's icon)
    if (process.platform === 'darwin') {
      app.dock?.setIcon(icon)
    }

    // The overrides the menu accelerators AND the before-input-event matcher use come
    // from THIS file, normalized like the renderer store does (renames, retired
    // defaults). The client host's `shortcuts.set` writes it and refreshes both.
    const readShortcutOverrides = (): Record<string, string | null> =>
      normalizeShortcutOverrides(clientSettings.customShortcuts).overrides
    currentOverrides = readShortcutOverrides()
    buildAppMenu(currentOverrides)
    logBoot('app menu built')

    // The client host: this device's renderers (app windows + the floating panel)
    // reach main directly for theme, labs, shortcuts, zoom and updates, and hear the
    // client events above — no hub in between (client-host-ipc.ts). Registered before
    // any window exists so a renderer's first subscribe is never lost.
    const clientSettingsSnapshot = (): ClientSettingsSnapshot => ({
      theme: nativeGetThemeSource(),
      effectiveTheme: nativeGetEffectiveTheme(),
      labs: Object.fromEntries(LAB_FLAGS.map((f) => [f, isLabEnabled(f)])) as Record<
        LabFlag,
        boolean
      >,
      shortcuts: currentOverrides,
      shortcutsOwnedByDevice: clientSettings.shortcutsOwnedByDevice === true,
      systemLocale: readSystemLocale()
    })
    const clientSettingsChanged = (): void => {
      clientEvents.emit('settings-changed', clientSettingsSnapshot())
    }
    // OS dark/light toggle while the mode is 'system' (and any explicit change).
    nativeTheme.on('updated', clientSettingsChanged)
    const clientHost = registerClientHostIpc({
      ipc: ipcMain as never,
      events: clientEvents,
      isAllowedSender: (wc) =>
        isAppRenderer(wc as unknown as Electron.WebContents) ||
        isFloatingGlobalAgentPanelWebContents(wc),
      isPlaywright,
      impl: {
        'settings.snapshot': () => clientSettingsSnapshot(),
        'theme.set': async (pref) => {
          const effective = await nativeSetTheme(pref)
          clientSettings = readClientSettings(clientRoot)
          clientSettingsChanged()
          return effective
        },
        'labs.set': async (flag, on) => {
          // The other flags keep their stored values — unset stays unset (its default).
          await updateClientSettings({ labs: { ...clientSettings.labs, [flag]: on } }, clientRoot)
          clientSettings = readClientSettings(clientRoot)
          clientSettingsChanged()
        },
        'shortcuts.set': async (overrides, opts) => {
          // One serialized write: the map and (on adoption or a local edit) the marker
          // together. Adoption is compare-and-set — a no-op once the device owns the
          // map, so another window's late adoption never overwrites a local edit.
          const written = await writeClientShortcuts(
            normalizeShortcutOverrides(overrides).overrides,
            opts ?? {},
            clientRoot
          )
          clientSettings = written.settings
          if (!written.applied) return
          currentOverrides = readShortcutOverrides()
          buildAppMenu(currentOverrides)
          clientSettingsChanged()
        },
        'zoom.get': () => mainWindow?.webContents.zoomFactor ?? 1,
        'zoom.adjust': (command) => applyAppZoom(command),
        'update.restart': () => restartForUpdate(),
        'update.check': () => checkForUpdates(),
        'idle.seconds': () => powerMonitor.getSystemIdleTime(),
        'oauth.loopback': (authorizeUrl) =>
          oauthLoopback(authorizeUrl, { openExternal: (u) => shell.openExternal(u) })
      }
    })
    // A window dragged (its title bar, a drag region: presses the page never sees) tells
    // its own renderers, e.g. Slay Mode leaves the task. macOS / Windows: once as the drag
    // starts; Linux has no will-move, its `move` comes as it moves.
    const watchWindowDrag = (win: BrowserWindow): void => {
      const dragged = (): void => {
        if (!win.isDestroyed()) clientHost.emitToWindow(win.webContents.id, 'window-will-move')
      }
      if (process.platform === 'linux') win.on('move', dragged)
      else win.on('will-move', dragged)
    }
    for (const win of BrowserWindow.getAllWindows()) watchWindowDrag(win)
    app.on('browser-window-created', (_e, win) => watchWindowDrag(win))
    logBoot('client host registered')

    // Bind diagnostics first so tRPC diagnostics works and IPC below is instrumented.
    // Flushes any events buffered before this point (boot.start, crash detect, lock outcome).
    registerDiagnosticsHandlers(ipcMain, diagDb, {
      blobDir: getDiagnosticsBlobDir(),
      enableIpcHandlers: isPlaywright
    })
    setIpcSuccessHook((channel, args, result) => {
      const entry = IPC_TELEMETRY_MAP[channel]
      if (!entry) return
      const props = entry.props(args, result)
      if (props === undefined) return
      telemetryEvents.emit('ipc-event', entry.event, props) // tRPC telemetry.onIpcEvent source
    })
    logBoot('diagnostics IPC registered')

    configureTaskRuntimeAdapters({
      killPtysByTaskId,
      removeTaskProcesses,
      recordDiagnosticEvent,
      requestPtyRespawn: broadcastRespawnRequest,
      onReachedTerminal: onTaskReachedTerminal,
      // The same teardown the agents stopper below runs (PTYs + chats of this host).
      stopTaskAgents: async (taskId: string) => onTaskReachedTerminal(taskId),
      // Data-root seam so task ops/ stays server-pure. MUST be the resolved
      // storage dir (this app's channel-scoped hub root), NOT
      // app.getPath('userData') — post-migration artifacts live under
      // <hub-root>/artifacts, so a userData-based root would strand deleted-task
      // artifact cleanup at the empty legacy dir.
      getDataRoot: () => getStorageDir(),
      // In-process worktree impls (task owns the seams; worktrees builds on task).
      worktrees: defaultWorktreeExecAdapters,
      worktreePolicy: defaultWorktreePolicyAdapters
    })
    // Wire the cross-domain terminal seam so server-pure callers (integrations
    // sync) reach the real pty-killing impl.
    setTaskAgentsStopper(onTaskReachedTerminal)
    logBoot('task runtime adapters configured')

    // Register domain handlers (inject ipcMain and db)
    const notifyTasksChanged = (): void => {
      notifyEvents.emit('tasks-changed') // tRPC notify.onTasksChanged source
    }

    // Conversation healer + resolver are registered by the SIDE-CAR
    // (composition.ts:361-362) — it owns the pty runtime, so it is the process
    // where a resume actually builds `--resume`. The host copies registered
    // against the same shared DB and were never consulted.
    logBoot('core domain ops built')

    const usageOps = buildUsageOps()
    logBoot('terminal runtime wired')

    setupFloatingGlobalAgentPanel(() => currentOverrides, { enableIpcHandlers: isPlaywright })
    setupTaskWindows({ enableIpcHandlers: isPlaywright })
    logBoot('floating global agent panel + task windows set up')

    // Terminal-state automation (auto-move on state change + the attention flag)
    // is registered in the SIDE-CAR (composition.ts:377). `onGlobalStateChange`
    // fires on whichever process owns the pty sessions; the host owns none, so its
    // listener was registered against its own bundled pty-manager copy and never
    // fired. Same orphaning as idle-close, the warm pool and the tab agent-state recorder.

    // Expose test helpers for e2e
    if (isPlaywright) {
      // `__db` keeps its old shape so the four specs that use it inside
      // `electronApp.evaluate(...)` are unchanged — but it is a FORWARDER now, not
      // a handle. Each call POSTs to the side-car's E2E-gated `/api/dev/sql`, so
      // the host answers e2e's database questions without opening a database.
      ;(globalThis as Record<string, unknown>).__db = {
        get: (sql: string, params?: unknown[]) => devSql('get', sql, params),
        all: (sql: string, params?: unknown[]) => devSql('all', sql, params),
        run: (sql: string, params?: unknown[]) => devSql('run', sql, params),
        exec: (sql: string) => devSql('exec', sql)
      }
      // Forwarders, like `__db` above. The pty state listeners AND the user-input
      // mark they gate on both live in the side-car; firing these in the host
      // reached its own empty registry and silently did nothing.
      ;(globalThis as Record<string, unknown>).__notifyPtyState = (
        sid: string,
        next: string,
        prev: string
      ) => devPost('/api/dev/pty-state', { sid, next, prev })
      ;(globalThis as Record<string, unknown>).__markSessionUserInput = (sid: string) =>
        devPost('/api/dev/user-input-mark', { sid, mark: true })
      ;(globalThis as Record<string, unknown>).__clearSessionUserInputMark = (sid: string) =>
        devPost('/api/dev/user-input-mark', { sid, mark: false })
      // One check of the side-car's PR watcher now (status moves, merge → done).
      ;(globalThis as Record<string, unknown>).__checkPrs = () => devPost('/api/dev/pr-check')
    }

    // The per-tab `agent_state` recorder is installed by the
    // SIDE-CAR (`wireTabFlagRecorders`, composition.ts:487) — the process that
    // actually spawns sessions. The host's copies fired against its own empty
    // registry, which is exactly the bug `tab-flag-recorders.test.ts` was written
    // to pin: no agent was ever recorded running and a restart restored nothing.
    //
    // The pty enricher is wired in the SIDE-CAR too now (composition.ts), where
    // the sessions it decorates actually live. `createPtyEnricher` moved to
    // `task-terminals/server` — it imports only `SlayzoneDb`, so being filed under
    // /electron was the whole reason the side-car could not wire it.
    // Spawn-time hook self-heal: re-run the version-gated notify.sh installer
    // just before a hook-driven agent spawns, so a stale cross-release-channel copy left
    // on the SHARED ~/.slayzone/hooks/notify.sh between boots is repaired UPWARD
    // just-in-time (the gate guarantees no downgrade; a byte-match is a no-op).
    // Dynamic import mirrors the boot-time installer and keeps the agent-hooks
    // graph off the hot import path. `installNotifyScript` writes under
    // getSlayzoneHomeDir() (honors SLAYZONE_ROOT) so E2E stays sandboxed.
    setReinstallHooks(async () => {
      if (testRoot) return
      const [{ installNotifyScript }, { NOTIFY_SCRIPT_SOURCE }] = await Promise.all([
        import('@slayzone/platform/agent-hooks'),
        import('./agent-hooks/sources')
      ])
      await installNotifyScript({ source: NOTIFY_SCRIPT_SOURCE })
    })
    // Idle-close (config + sweep + browser engagement touch) and the warm-process
    // pool are wired in the HUB (idle-close.ts, composition.ts), which owns the pty
    // runtime and the routing PtyBackend. The host's copies were registered on its
    // OWN module singletons — its `checkInactiveSessions` swept a session registry
    // that holds nothing, and the pool was constructed with `resolveComputerId: async () => null`,
    // i.e. explicitly unable to warm anything. Two registrations of the same
    // module-global also meant whichever process wrote last silently won.
    //
    // These were the only readers of `terminal_auto_close_idle`,
    // `terminal_idle_close_value`, `terminal_idle_close_unit` and
    // `terminal_prewarm_enabled` in the host, which is why those four keys are
    // gone from `warmCache` above: they govern agents running on a computer and
    // belong to the hub.
    logBoot('terminal tab runtime wired')
    // Chat ops and the chat/pty turn subscribers run
    // in the SIDE-CAR, which owns the pty + chat runtime. The host's copies were
    // constructed against the shared DB and read by nothing.
    logBoot('ai-config tRPC-only')
    // The Electron safeStorage cipher backs the per-hub bearer-token store (multi-hub
    // auth). Integration credentials are not stored here: the hub encrypts them with
    // its own key (hub-credentials-key.ts hands it that key).
    setHubTokenCipher(getSafeStorageCipher())
    // Integration schema + ops live in the side-car (composition.ts), which is
    // where the sync pollers and push handlers now run too.
    logBoot('integration ops owned by the hub')
    logBoot('misc tRPC ops built')
    // Never started here. The side-car owns the single AutomationEngine — it is
    // the process that sees every task mutation (renderer tRPC and CLI/MCP REST
    // both run there, and taskEvents is process-local). The remote-mode branch
    // that used to start one here ran against the LOCAL database, which in remote
    // mode has no tasks and therefore no triggers to fire; the remote hub runs its
    // own, and notices its own wake from sleep (hub wake-watchdog.ts).
    // Reclaim Blink/Oilpan garbage on busy renderers that never go idle (see
    // proactive-gc.ts). No-op under Playwright.
    startProactiveGc()
    logBoot('domain tRPC ops registered')

    // Slice 9 local cutover: the renderer connects to the SIDE-CAR for data; the
    // host serves a bridge the side-car forwards Electron-only calls
    // to. The data-dep registry sets below are now harmless no-ops on the host
    // (no in-process appRouter server reads them) — left in place to minimise
    // churn; only setAppDeps backs the bridge.
    // Remote mode: skipped (renderer connects to the remote server).
    if (!isRemoteMode)
      setImmediate(() => {
        logBoot('host capability server import dispatched')
        import('@slayzone/api')
          .then(async (mod) => {
            // The chat / pty / integration data-dep registries are NOT set here.
            // Nothing in this process reads them — the renderer talks to the side-car,
            // which populates its own from its own db. Setting them only required the
            // host to construct db-backed ops it never used, which is precisely the
            // dependency this change removes.
            //
            // Task CRUD/deps/board ops for the task router (electron-coupled → injected;
            // artifacts/template stores are electron-free + imported directly). Same ops
            // the IPC handlers call — one implementation, both transports.
            setTaskDeps({ ops: taskOps, onMutation: notifyTasksChanged })
            // Cross-domain notify bus — same instance `notifyRenderer()` + the
            // legacy IPC broadcast emit on, so `notify.*` subs and IPC coexist
            // (renderer cutover is slice 5).
            mod.setNotifyEvents(notifyEvents)
            // Automations-changed + telemetry IPC-event buses — same host-owned
            // emitters the legacy `automations:changed` / `telemetry:ipc-event`
            // sends dual-emit on, so the `automations.onChanged` /
            // `telemetry.onIpcEvent` subs and IPC coexist (bridge drops later).
            mod.setAutomationsEvents(automationsEvents)
            setTelemetryEvents(telemetryEvents)
            // Native menu / accelerator / updater events no longer cross the bridge:
            // the client host hands them to this device's renderers directly
            // (client-host-ipc.ts). Wake from sleep: the side-car detects its own.
            setAgentLifecycleEvents(agentLifecycleEvents)
            // App-level ops — the SAME single instances the IPC handlers built and
            // returned above (backupOps/exportImportOps/usageOps/feedbackOps). One
            // implementation, both transports coexist (renderer cutover is slice 5).
            mod.setAppDeps({
              clipboardWriteFilePaths: writeFilePaths,
              clipboardReadFilePaths: readFilePaths,
              clipboardHasFiles: hasFilePaths,
              usageFetch: usageOps.fetch,
              usageTest: usageOps.test,
              filesPathExists,
              filesSaveTempImage,
              shellOpenExternal: (url, options) =>
                shellOpenExternal(
                  url,
                  options as
                    | { blockDesktopHandoff?: boolean; desktopHandoff?: DesktopHandoffPolicy }
                    | undefined
                ),
              shellOpenPath,
              shellShowItemInFolder: (absPath: string) => shell.showItemInFolder(absPath),
              // Backup restore overwrites the DB file in the side-car, then needs
              // everything pointing at it restarted. Relaunch is the desktop's job.
              appRelaunch: () => relaunchApp(),
              // The side-car saved a diagnostics config; adopt it here so THIS
              // process stops (or starts) recording into the machine-local
              // diagnostics DB to match. Goes through saveDiagnosticsConfig rather
              // than writing the client store directly so the in-process config
              // cache — the synchronous hot path every recordDiagnosticEvent
              // consults — is updated in the same step.
              diagnosticsConfigChanged: async (next) => {
                await saveDiagnosticsConfig(next)
              },
              appGetVersion: () => app.getVersion(),
              appGetDownloadsDir: async () => app.getPath('downloads'),
              federationHubs: () =>
                listFederationHubs(getClientStateRoot(), getLegacyClientStateRoot()),
              appGetTrpcPort: () => awaitTrpcPort(),
              appGetProtocolClientStatus: () => protocolClientStatus,
              appGetRendererZoomFactor: () => mainWindow?.webContents.zoomFactor ?? null,
              appCheckCliInstalled: () => checkCliInstalled({ expectedVersion: app.getVersion() }),
              appInstallCli: installAppCli,
              appGetSidecarStatus: getSidecarStatusSnapshot,
              appRevealSidecarLog: revealSidecarLogInFinder,
              appWindowGetContentBounds: () => mainWindow?.getContentBounds() ?? null,
              appWindowGetDisplayScaleFactor: () => {
                if (!mainWindow || mainWindow.isDestroyed()) return null
                return screen.getDisplayMatching(mainWindow.getBounds()).scaleFactor
              },
              authGithubSystemSignIn: (input) => githubSystemSignIn(input),
              dialogShowOpenDialog: (options) =>
                fileDialog().showOpenDialog(null, options as Electron.OpenDialogOptions),
              // Parent the save sheet to the focused window when there is one —
              // the side-car has no window handle to pass, so the choice is made
              // here rather than threaded across the bridge.
              dialogShowSaveDialog: (options) => {
                const opts = options as Electron.SaveDialogOptions
                return fileDialog().showSaveDialog(BrowserWindow.getFocusedWindow(), opts)
              },
              windowClose: (windowId) => {
                const wc = browserAccessibleContentsFromId(windowId)
                const win = wc ? BrowserWindow.fromWebContents(wc) : null
                if (win) win.close()
              },
              appWindowSetTrafficLightPosition: (windowId, pos) => {
                if (process.platform !== 'darwin' || windowId == null) return
                const wc = browserAccessibleContentsFromId(windowId)
                const win = wc ? BrowserWindow.fromWebContents(wc) : null
                if (win) win.setWindowButtonPosition(pos ?? { x: 10, y: 12 })
              },
              appWindowSetWindowButtonVisibility: (windowId, visible) => {
                if (process.platform !== 'darwin' || windowId == null) return
                const wc = browserAccessibleContentsFromId(windowId)
                const win = wc ? BrowserWindow.fromWebContents(wc) : null
                if (win) win.setWindowButtonVisibility(visible)
              },
              appFocusRenderer: (windowId) => {
                if (windowId == null) return
                const wc = browserAccessibleContentsFromId(windowId)
                const win = wc ? BrowserWindow.fromWebContents(wc) : null
                if (!wc || !win || win.isDestroyed() || !win.isFocused()) return
                wc.focus()
              },
              // Raise/show+focus the main window — the CLI/agent `tasks/open`
              // foreground path, forwarded from the side-car REST over the bridge.
              appRaiseMainWindow: () => {
                presentWindow(
                  mainWindow ??
                    BrowserWindow.getAllWindows().find((win) =>
                      isBrowserAccessibleContents(win.webContents)
                    )
                )
              },
              // Credential cipher — Electron safeStorage. The hub encrypts integration
              // credentials with its own key now; it uses ONLY `decryptStringFromB64`,
              // to read rows an older desktop hub wrote with safeStorage (kept
              // permanently: old backups live for years). `isEncryptionAvailable` and
              // `encryptStringToB64` have no hub caller left. Base64 on the wire.
              credentialCipher: {
                isEncryptionAvailable: async () =>
                  (await getSafeStorageCipher()?.isEncryptionAvailable()) ?? false,
                encryptStringToB64: async (secret) => {
                  const c = getSafeStorageCipher()
                  if (!c)
                    throw new Error('OS secure credential storage is unavailable on this machine')
                  return (await c.encryptString(secret)).toString('base64')
                },
                decryptStringFromB64: (b64) => {
                  const c = getSafeStorageCipher()
                  if (!c)
                    throw new Error('OS secure credential storage is unavailable on this machine')
                  // safeStorage's own refusal is tagged: the hub then asks to reconnect
                  // instead of retrying forever (review-2 L5).
                  return decryptLegacyForBridge((buf) => c.decryptString(buf), b64)
                }
              },
              floatingAgent: {
                ...floatingGlobalAgentPanelOps,
                events: floatingGlobalAgentPanelEvents
              },
              taskWindows: {
                ...taskWindowsOps,
                events: taskWindowsEvents
              }
            })
            // Process-manager lifecycle ops + the dual-emit event stream for the
            // processes router. Same module-singleton ops/emitter the IPC handlers
            // delegate to → one implementation, both transports (slice 5 cutover).
            setProcessesDeps({
              create: createProcess,
              spawn: spawnProcess,
              update: updateProcess,
              stop: stopProcess,
              remove: removeProcess,
              restart: restartProcess,
              listForTask,
              listAll: listAllProcesses,
              removeForTask: removeTaskProcesses,
              events: processEvents
            })
            // Cutover: no in-process appRouter server. The desktop app serves ONE
            // bridge listener (setAppDeps backs it):
            //  • WS `/cap` — the side-car forwards its Electron-only AppDeps calls
            //    here and streams task-window / panel events back (startTrpcServer retired).
            // That is now the ONLY thing it serves. The `/api/*` reverse-proxy is
            // gone: those routes run in the side-car against its own db and reach
            // back through `/cap` for the Electron step alone — so this listener no
            // longer needs a database handle at all. No discovery port is written
            // either; the side-car owns `server_port` (CLI/agents/MCP).
            const bridgeServer = await startDesktopBridgeServer({})
            bridgeCleanup = () => void bridgeServer.stop()
            resolveDesktopBridgeAddress({
              address: `127.0.0.1:${bridgeServer.port}`,
              token: bridgeServer.token
            })
            logBoot(
              `desktop bridge server started (port ${bridgeServer.port}, cap WS only, token-gated)`
            )
          })
          .catch((err) => {
            console.error('[desktop-bridge] Failed to start bridge server:', err)
          })
      })

    // Slice 9 LIVE side-car: the renderer now connects here for all data. The
    // side-car is spawned with the desktop bridge address so it can forward
    // Electron-only work back to the desktop app (capability calls over WS `/cap`
    // + browser/export REST over HTTP `/api/*`, one listener). We await the bridge
    // port before spawning.
    // A permanent failure surfaces via notify.onEmbeddedServerFailed (persistent toast).
    // Remote mode: skipped — the backend runs elsewhere.
    if (!isRemoteMode)
      setImmediate(() => {
        logBoot('sidecar server supervisor import dispatched')
        // The hub's integration-credentials keys (hub-credentials-key.ts): per install,
        // safeStorage-wrapped on disk, handed over on a pipe at each spawn. A keychain
        // prompt never holds the hub's start (L6): after 10s it starts without a key,
        // and a key unlocked later reaches the next start.
        const hubCredentialsKeys = createHubCredentialsKeySource(() =>
          loadHubCredentialsKeys(getSupervisedRoot('hub'), getSafeStorageCipher())
        )
        Promise.all([
          import('./sidecar-server-supervisor'),
          desktopBridgeAddressPromise,
          hubCredentialsKeys.ready()
        ])
          .then(([{ startSidecarServer }, desktopBridge]) => {
            const scriptPath = !app.isPackaged
              ? join(app.getAppPath(), '../hub/dist/bin.cjs')
              : join(process.resourcesPath, 'hub', 'bin.cjs')
            const supervisor = startSidecarServer({
              execPath: process.execPath,
              scriptPath,
              host: '127.0.0.1',
              // The supervised sidecar binds a FIXED port per channel, inside the
              // reserved head of HUB_PORT_BLOCK (51100-51109). That is what makes it
              // findable without a database: `slay` and `slay hub ls` reach it by
              // probing a known constant (or by the ordinary block sweep) instead of
              // reading `settings.server_port` out of the SQLite file — the only
              // reason the CLI still opened a DB at all. A bound port cannot go
              // stale, and only one process can hold it, so a stray second sidecar
              // now fails loud with EADDRINUSE instead of silently coexisting
              // against the same DB.
              //
              // Per OS USER, not per machine: another macOS user's app (fast user
              // switching) shares this loopback and may already hold the port. The
              // supervisor then binds a fallback in HUB_DYNAMIC_PORT_RANGE and never
              // adopts the other user's hub (readiness requires its own child's pid);
              // `slay` finds the fallback by this user's hub root (cli local-hub.ts).
              //
              // NOT under Playwright: `e2e-parallel.sh` runs the full suite as one
              // process PER e2e/ SUBDIRECTORY — six concurrent Electron apps — so a
              // single fixed test port would EADDRINUSE five of them. (SIDECAR_FIXED_PORT
              // .test exists for a single-app run; paths.ts's "e2e is one worker" note
              // predates the group computer and is true only within one group.) E2E
              // keeps the OS-assigned port and the `settings.server_port` channel.
              // A spec that restarts the app pins it (SLAYZONE_E2E_HUB_PORT), so both
              // launches are the same hub to the computer.
              fixedPort: testRoot
                ? undefined
                : isPlaywright
                  ? e2eHubPort()
                  : SIDECAR_FIXED_PORT[app.isPackaged ? 'prod' : 'dev'],
              // Diagnostics only — the SAME derivation the sidecar performs from the
              // SLAYZONE_ROOT handed over below + the SLAYZONE_DEV bit, computed here
              // so the Diagnostics "Database" row can name the file.
              dbPath: getDatabasePath(),
              // T-99: the Convex deployment THIS app's renderer signs in against. The
              // hub starts GitHub sign-in only against it, never a URL a client names.
              convexAddress: convexAddressFromUrl(APP_CONVEX_URL),
              ...(BUILD_GOOGLE_CLIENT ? { googleClient: BUILD_GOOGLE_CLIENT } : {}),
              // Never in env (review M1): written on an inherited pipe at each spawn.
              secretPayload: hubCredentialsKeys.payload,
              // A key the keychain releases after the hub started reaches it at once.
              secretUpdates: hubCredentialsKeys.onLate,
              env: {
                ...process.env,
                // The sidecar IS this app's hub, so hand it this app's own
                // channel-scoped HUB root explicitly instead of letting it re-derive
                // an ambient one. It can't derive this itself: getSupervisedRoot is
                // desktop-app-only (a standalone hub anchors to its own --root), and
                // an inherited-unset SLAYZONE_ROOT would land it back on the flat,
                // channel-shared ~/.slayzone the migration just moved state out of.
                // Everything else it needs (DB path, logs, artifacts) derives from
                // this one var, so no path-pointing var is threaded, by design.
                SLAYZONE_ROOT: getSupervisedRoot('hub'),
                // Pass the dev-vs-packaged bit it can't infer (it has no Electron
                // `app.isPackaged`), so it derives the right DB filename.
                SLAYZONE_DEV: app.isPackaged ? undefined : '1',
                // Desktop bridge: one listener carrying the capability bridge (renderer
                // Electron-only calls + desktop events, WS `/cap`) AND the REST
                // reverse-proxy target (browser-automation + export, HTTP `/api/*`).
                // Authority only — always loopback, so the side-car derives ws/http.
                SLAYZONE_DESKTOP_BRIDGE_ADDRESS: desktopBridge.address,
                // Per-boot bearer `/cap` requires on connect (see
                // desktop-bridge-server.ts's `verifyClient` gate) — secret-scoped
                // in ENV_MANIFEST so it never reaches a spawned user terminal.
                SLAYZONE_DESKTOP_BRIDGE_TOKEN: desktopBridge.token,
                // Packaged resolution: only bin.js is copied to Resources/hub,
                // so createRequire's walk-up never finds node_modules. Point the
                // resolver at the unpacked natives (better-sqlite3 and its
                // dependencies, node-pty) the app ships anyway — same ABI,
                // ELECTRON_RUN_AS_NODE shares it.
                ...packagedNativeModuleEnv()
                // The sidecar always builds the computer gateway/auth (a hub always
                // accepts computers) — no env flag needed. `/computers` rides the ONE hub
                // listener (same port as /trpc), demuxed by path; supervised binds
                // loopback (127.0.0.1), so the co-located computer reaches it locally.
              },
              logger: (line) => logBoot(line),
              onReady: (info) => {
                // Post-cutover the SIDE-CAR is the canonical MCP/REST backend. Point
                // the host's `__serverPort` at it so anything resolving the discoverable
                // port in the host process (e2e helpers, diagnostics) targets the
                // side-car — NOT the host's writePort:false reverse-proxy REST.
                ;(globalThis as Record<string, unknown>).__serverPort = info.port
                // Windows waiting out a reconnect backoff connect now (transport localHubUp.ts).
                for (const win of BrowserWindow.getAllWindows()) {
                  if (!win.isDestroyed()) {
                    win.webContents.send('app:local-hub-up', { port: info.port })
                  }
                }
              },
              onPermanentFailure: (info) => {
                console.error(
                  '[supervisor] sidecar permanent failure (dark-launch, non-fatal):',
                  info
                )
                const message = String(
                  info.lastError instanceof Error ? info.lastError.message : info.lastError
                )
                // NATIVE dialog, deliberately not a renderer toast. The toast below
                // has never been reachable: this emits on the HOST's notifyEvents,
                // while the renderer subscribes to `notify.onEmbeddedServerFailed`
                // served by the SIDE-CAR — and if the side-car failed permanently
                // there is no bus to carry it. `dialog` needs no renderer, no window
                // and no hub, so it is the only surface that survives this failure.
                //
                // Load-bearing now that the hub owns schema migration: a migration
                // failure exits the side-car non-zero, and without this it would be
                // completely silent — a blank window that reads as data loss.
                // The text (sidecar-failure-message.ts) says "not modified" only when
                // no backup restore is involved, and names the previous data otherwise.
                dialog.showErrorBox(
                  'SlayZone could not start its local server',
                  sidecarFailureMessage({
                    message,
                    storageDir: getStorageDir(),
                    dbPath: getDatabasePath(),
                    attempts: info.attempts,
                    exists: existsSync
                  })
                )
                recordDiagnosticEvent({
                  level: 'error',
                  source: 'main',
                  event: 'sidecar.permanent_failure',
                  message,
                  payload: { attempts: info.attempts }
                })
                // Kept: costs nothing and becomes correct if the two buses are ever
                // unified. Not the surface being relied on.
                notifyEvents.emit('embedded-server-failed', {
                  attempts: info.attempts,
                  message
                })
              },
              // Dev-only, opt-in: relaunch the side-car when its on-disk build
              // changes (server-src watcher rebuilds bin.cjs). Off by default so a
              // rebuild never surprises a live debug session; staleness still shows
              // in the Diagnostics tab regardless. Never enabled in a packaged app.
              hotRestartOnBuildChange:
                !app.isPackaged && process.env.SLAYZONE_SIDECAR_HOT_RESTART === '1'
            })
            sidecarServerHandle = supervisor
            resolveSidecarHandle(supervisor)
            logBoot('sidecar server supervisor started')
          })
          .catch((err) => {
            console.error('[sidecar] Failed to start supervisor:', err)
          })
      })

    // Local-computer supervisor. Spawns a co-located @slayzone/computer subprocess so
    // THIS machine can host computer work, pointed at the local hub's computer URL —
    // and AUTO-ENROLLS it with zero manual token. Always runs in local mode (a
    // hub always accepts computers; there is no mode to enable). Gated only on
    // local mode (remote mode has no local hub to dial).
    //
    // Runs under Playwright TOO. e2e is computer-ON by default because computers are
    // what run the agents — an e2e suite that boots computer-less exercises a
    // configuration the product does not have. A spec that genuinely needs a
    // computer-less hub (remote-mode, sidecar-crash, the "hub accepts computers with
    // no computer spawned" contract) opts OUT via `SLAYZONE_E2E_NO_COMPUTER=1`.
    // The former opt-in `SLAYZONE_E2E_ALLOW_COMPUTER` is no longer read here.
    // Off the boot critical path (setImmediate); failure is log-only.
    //
    // The auto-enroll resolves the ordering the wave-2 skeleton deferred: main has
    // NO tRPC client to the sidecar (the capability bridge only flows sidecar→main),
    // and the computer /computers wss URL is on an OS-assigned port main never learns.
    // So main waits for the sidecar to report ready, then mints a join token over
    // LOOPBACK REST (`POST /api/computers/join-token`, which wraps the same store
    // logic as the computers tRPC proc + returns the computer URL). It injects that
    // token + url into the computer env; the computer decodes the token → dials the
    // hub's loopback ws:// URL → enrolls. If minting fails after
    // retries the computer is left UNSPAWNED — boot never crashes; the user can
    // still enroll remote computers via the UI.
    if (!isRemoteMode && process.env.SLAYZONE_E2E_NO_COMPUTER !== '1') {
      setImmediate(() => {
        const start = ensureLocalComputerStarted()
        start.catch((err) => {
          console.error('[local-computer] auto-enroll failed (local computer, non-fatal):', err)
        })
        void gateSplashOnLocalComputer(start)
      })
    } else {
      // No local computer to wait for (remote mode, or a computer-less e2e worker).
      localComputerReady = true
    }

    // Install agent lifecycle hook script + Claude settings.json entries.
    // Off boot critical path; failures must NOT block app startup (logged only).
    // Skipped under Playwright unless the spec explicitly opts in — most E2E
    // tests share one Electron window and would otherwise mutate the dev user's
    // real ~/.claude/settings.json.
    if (!testRoot && (!process.env.PLAYWRIGHT || process.env.SLAYZONE_E2E_INSTALL_HOOKS === '1')) {
      setImmediate(async () => {
        try {
          // Defense-in-depth: under Playwright every hook installer must write
          // to a sandboxed path supplied by the e2e fixture. If a sandbox env
          // var is missing, the installer's `get*Path()` falls back to the dev
          // user's REAL home (~/.claude, ~/.antigravity, …) and silently
          // pollutes it. Fail loud + skip ALL installs rather than do that.
          // (Regression guard — a missing `SLAYZONE_ANTIGRAVITY_HOOKS_PATH`
          // once leaked SlayZone hooks into the real ~/.antigravity/hooks.json.)
          if (process.env.PLAYWRIGHT) {
            const sandboxVars = [
              'SLAYZONE_ROOT',
              'SLAYZONE_CLAUDE_SETTINGS_PATH',
              'SLAYZONE_CODEX_HOOKS_PATH',
              'SLAYZONE_GEMINI_SETTINGS_PATH',
              'SLAYZONE_ANTIGRAVITY_HOOKS_PATH',
              'SLAYZONE_OPENCODE_PLUGIN_PATH'
            ]
            const missing = sandboxVars.filter((v) => !process.env[v])
            if (missing.length > 0) {
              console.error(
                `[agent-hooks] refusing to install under PLAYWRIGHT — unsandboxed paths (missing: ${missing.join(', ')})`
              )
              return
            }
          }
          // One import now: the six installers were six sibling modules under
          // this app and are one shared entrypoint since the computer started
          // needing them too.
          const {
            installNotifyScript,
            installClaudeHooks,
            installCodexHooks,
            uninstallCodexWrapper,
            installGeminiHooks,
            installAntigravityHooks,
            installOpencodePlugin
          } = await import('@slayzone/platform/agent-hooks')
          // File bodies come from the app's own `?raw` seam — the shared
          // installers take them as input so they carry no bundler syntax.
          const { NOTIFY_SCRIPT_SOURCE, OPENCODE_PLUGIN_SOURCE } = await import(
            './agent-hooks/sources'
          )
          const { path: scriptPath } = await installNotifyScript({
            source: NOTIFY_SCRIPT_SOURCE
          })
          await installClaudeHooks({ scriptPath })
          await installCodexHooks({ scriptPath })
          // Remove the legacy ~/.slayzone/bin/codex bash wrapper from prior installs.
          await uninstallCodexWrapper()
          await installGeminiHooks({ scriptPath })
          await installAntigravityHooks({ scriptPath })
          await installOpencodePlugin({
            notifyPath: scriptPath,
            source: OPENCODE_PLUGIN_SOURCE
          })
          logBoot('agent hooks installed')
        } catch (err) {
          console.error('[agent-hooks] install failed:', err)
        }
      })
    }

    // Integration pollers + push-on-edit both live in the SIDE-CAR now
    // (composition.ts). The push listeners in particular were BROKEN here: the
    // task ops emit `db:tasks:*:done` on an INJECTED bus, and since slice 9 that
    // bus is the side-car's plain EventEmitter — never this process's `ipcMain`.
    // The pollers ran but their `notifyTasksChanged` went to the host's
    // notifyEvents, which the renderer (connected to the side-car) never hears.
    // Remote mode is unchanged in effect: the remote hub runs both against its
    // own DB, and running them here would sync into a local DB nobody reads.

    initAutoUpdater()
    logBoot('auto-updater initialized')

    const browserSession = session.fromPartition(LOCAL_BROWSER_PARTITION)

    // Passkeys in the browser panel (browser-webauthn.ts): Electron serves no WebAuthn
    // platform request until configureWebAuthn, and cancels every passkey sign-in no
    // session answers the account choice for. Touch ID only when this build is signed
    // with its keychain group; the read is off the boot path.
    void enableTouchIdPasskeys({
      platform: process.platform,
      execPath: process.execPath,
      readEntitlements: readSignedEntitlements,
      configureWebAuthn: (options) => app.configureWebAuthn(options),
      log: (message) => console.log(message)
    })
    const askWebAuthnAccount = async (relyingPartyId: string, labels: string[]) => {
      const parent = BrowserWindow.getFocusedWindow() ?? mainWindow
      const options: Electron.MessageBoxOptions = {
        type: 'question',
        message: `Sign in to ${relyingPartyId}`,
        detail: 'Choose a passkey.',
        buttons: [...labels, 'Cancel'],
        cancelId: labels.length,
        defaultId: 0,
        noLink: true
      }
      const { response } =
        parent && !parent.isDestroyed()
          ? await dialog.showMessageBox(parent, options)
          : await dialog.showMessageBox(options)
      return response < labels.length ? response : null
    }
    installWebAuthnAccountPicker(browserSession, askWebAuthnAccount)

    // Strip Electron/app name from user-agent so sites (Figma, etc.) don't detect
    // Electron and redirect to their desktop app instead of serving the web version.
    const rawUa = browserSession.getUserAgent()
    _chromeUa = rawUa.replace(/\s*Electron\/\S+/i, '').replace(/\s*slayzone\/\S+/i, '')
    _chromiumVersion = rawUa.match(/Chrome\/(\d+)/)?.[1] || '142'
    browserSession.setUserAgent(_chromeUa)

    // Serve files via slz-file:// (Chromium blocks file:// in webviews and
    // cross-origin renderers). Local paths come off this disk; source URLs (a file
    // on a hub or one of its computers) are fetched from that hub — see
    // slz-file-handler.ts.
    const slzFileHandler = createSlzFileHandler({
      homeDir: homedir(),
      protectedLocalRoots: humanSignInStorageRoots,
      resolveHub: async (hubId) => {
        const cfg = readBootConfig(getClientStateRoot(), getLegacyClientStateRoot())
        const hub = resolveHubRegistry(cfg).find((h) => h.id === hubId)
        if (!hub) return null
        const token = await createHubTokenStore(
          getClientStateRoot(),
          getLegacyClientStateRoot()
        ).get(hubId)
        if (hub.id === LOCAL_HUB_ID && !isRemoteMode) {
          const handle = await sidecarHandlePromise
          await handle.waitForReady()
          const port = handle.getPort()
          return port ? { origin: `http://127.0.0.1:${port}`, token } : null
        }
        const normalized = hub.url ? normalizeRemoteUrl(hub.url) : null
        return normalized ? { origin: toHubOrigin(normalized), token } : null
      }
    })
    const webPanelSession = session.fromPartition('persist:web-panels')
    webPanelSession.setUserAgent(_chromeUa)
    installWebAuthnAccountPicker(webPanelSession, askWebAuthnAccount)

    // Block external protocol navigation from inside webview pages (e.g. window.location = 'figma://...')
    // session.protocol.handle only intercepts loadURL from the main process — page-initiated
    // navigation bypasses it. A session preload patches window.open/location before page JS runs.
    // Register preload only for web-panels session (old webview-based panels).
    // Browser-tabs session (WebContentsView) uses applySpoofing() per-view instead,
    // which skips Google domains. The preload injects navigator patches that BotGuard detects.
    const webviewPreload = join(__dirname, '../preload/webview-preload.js')
    webPanelSession.registerPreloadScript({
      type: 'frame',
      filePath: webviewPreload,
      id: 'webview-preload-wp'
    })

    // Strawberry-style: strip Electron from UA header on every request (belt-and-suspenders
    // alongside session.setUserAgent). No Sec-CH-UA override — let Chromium send native brands.
    // And mark a panel page's requests to where a hub may listen (this machine, its
    // private network, a registered hub): a hub refuses its API to them (hub
    // browser-request-guard.ts) — no page in the panel may drive a hub, which is the
    // loopback pivot. Set here, after page script, so a page cannot remove it; other
    // sites never see it.
    const panelRequestHeaders = (
      details: Electron.OnBeforeSendHeadersListenerDetails,
      cb: (resp: Electron.BeforeSendResponse) => void
    ) => {
      const uaKey = Object.keys(details.requestHeaders).find(
        (k) => k.toLowerCase() === 'user-agent'
      )
      if (uaKey) {
        const ua = details.requestHeaders[uaKey]
        const cleaned = ua.replace(/\s*Electron\/\S+/i, '').replace(/\s*slayzone\/\S+/i, '')
        if (ua !== cleaned) details.requestHeaders[uaKey] = cleaned
      }
      if (panelMarkerNeeded(details.url, registeredHubHosts())) {
        details.requestHeaders[BROWSER_PANEL_REQUEST_HEADER] = '1'
      }
      cb({ requestHeaders: details.requestHeaders })
    }
    browserSession.webRequest.onBeforeSendHeaders(panelRequestHeaders)
    webPanelSession.webRequest.onBeforeSendHeaders(panelRequestHeaders)

    // The session-level request policy of every panel session (browser-panel-policy.ts).
    // Hostnames resolve through the tab session's own Chromium resolver: the host cache
    // the connection then uses.
    const browserNetworkPolicy = new PanelNetworkPolicy(async (host, wcId, resolveIn) => {
      const wc = wcId != null ? webContents.fromId(wcId) : undefined
      // A worker's request has no web contents: resolve in the session it came from.
      const sess =
        wc && !wc.isDestroyed()
          ? wc.session
          : ((resolveIn as Electron.Session | undefined) ?? browserSession)
      return (await sess.resolveHost(host)).endpoints.map((e) => e.address)
    })
    /** Sessions under the untrusted policy: each remote hub's partition and every
     *  isolated partition. */
    const untrustedPanelSessions = new WeakSet<Electron.Session>()
    /** The isolated partitions' sessions: the only ones an untrusted caller drives. */
    const isolatedPanelSessions = new WeakSet<Electron.Session>()
    setBrowserNetworkPolicy(browserNetworkPolicy, (wc) => isolatedPanelSessions.has(wc.session))
    isUntrustedPanelSession = (s) => untrustedPanelSessions.has(s)

    const shouldCancelLoopbackHandoffRequest = (
      details: Electron.OnBeforeRequestListenerDetails
    ): boolean => {
      const webviewId = details.webContentsId
      if (typeof webviewId !== 'number') return false

      const desktopHandoffPolicy = webviewDesktopHandoffPolicy.get(webviewId)
      if (!desktopHandoffPolicy) return false
      if (!isLoopbackUrl(details.url)) return false

      const hostScope = normalizeDesktopHostScope(desktopHandoffPolicy.hostScope)
      if (isLoopbackHost(hostScope)) return false

      if (hostScope) {
        const sourceUrl =
          (details.frame && details.frame.url) ||
          (details.referrer && details.referrer !== 'about:blank' ? details.referrer : '') ||
          details.webContents?.getURL() ||
          ''
        if (sourceUrl && !isUrlWithinHostScope(sourceUrl, hostScope)) return false
      }

      return true
    }

    let prepareMailNavigation: ((url: string) => Promise<boolean> | undefined) | undefined
    // EVERY request of a panel session goes through the session-level policy first; only
    // what it allows reaches the trusted handling below.
    const panelBeforeRequest =
      (
        untrustedSession: boolean,
        sess: Electron.Session,
        userAccess?: (req: PanelRequest, nonPublic: boolean) => boolean
      ) =>
      (
        details: Electron.OnBeforeRequestListenerDetails,
        callback: (response: Electron.CallbackResponse) => void
      ) => {
        const wcId = typeof details.webContentsId === 'number' ? details.webContentsId : null
        const wc = wcId !== null ? webContents.fromId(wcId) : undefined
        browserNetworkPolicy
          .decide(
            {
              url: details.url,
              resourceType: details.resourceType,
              webContentsId: wcId,
              topUrl: wc && !wc.isDestroyed() ? wc.getURL() : '',
              method: details.method,
              requestId: details.id
            },
            { untrustedSession, resolveIn: sess, userAccess }
          )
          .then(
            (decision) => {
              if (decision === 'block') return callback({ cancel: true })
              // Redirect file:// → slz-file:// so local files load via our secure handler
              if (details.url.startsWith('file://')) {
                return callback({ redirectURL: fileUrlToSlzFileUrl(details.url) })
              }
              if (shouldCancelLoopbackHandoffRequest(details)) return callback({ cancel: true })
              // Also cover a restored tab, a direct URL and a manual reload. Keep
              // extension startup out of other sessions and subresource requests.
              if (sess === browserSession && details.resourceType === 'mainFrame') {
                const ready = prepareMailNavigation?.(details.url)
                if (ready) {
                  void ready.then(
                    () => callback({ cancel: false }),
                    (error) => {
                      console.warn('[browser extensions] Unable to start Mail', error)
                      callback({ cancel: false })
                    }
                  )
                  return
                }
              }
              callback({ cancel: false })
            },
            () => callback({ cancel: true })
          )
      }
    browserSession.webRequest.onBeforeRequest(panelBeforeRequest(false, browserSession))
    webPanelSession.webRequest.onBeforeRequest(panelBeforeRequest(false, webPanelSession))

    browserSession.protocol.handle('slz-file', slzFileHandler)
    webPanelSession.protocol.handle('slz-file', slzFileHandler)
    session.defaultSession.protocol.handle('slz-file', slzFileHandler)
    session.defaultSession.protocol.handle(SLZ_ARTIFACT_SCHEME, slzFileHandler)
    artifactDevicePreviews = createArtifactDevicePreviews(
      slzFileHandler,
      join(__dirname, '../preload/artifact-device-preview.js')
    )

    // Emit the renderer Content-Security-Policy as a response header so it can
    // name the dynamic in-process tRPC WS port exactly (a static meta tag
    // can't). Registered before any window loads — createWindow() runs at the
    // end of whenReady — so every app document is covered.
    // connect-src names every hub the renderer dials (#161): the local sidecar
    // (loopback port-wildcard — its port can change across respawns) when this
    // process runs one, plus the exact origin of every registered remote hub.
    // The registry is re-read from disk per document load (same source as
    // `app:get-hub-registry`), so a hub saved since boot is allowed on the next
    // load. Never the scheme-wide floor.
    attachRendererCsp(
      session.defaultSession,
      async (webContentsId) => {
        const cfg = readBootConfig(getClientStateRoot(), getLegacyClientStateRoot())
        const remoteHubUrls = resolveHubRegistry(cfg).flatMap((h) =>
          h.kind === 'remote' && h.url ? [h.url] : []
        )
        // Legacy remote mode dials the boot-time url even if the file changed since.
        if (isRemoteMode && bootConfig.remote_server_url) {
          remoteHubUrls.push(bootConfig.remote_server_url)
        }
        // Direct links (docs/direct-link.md): exact wss origins of computer addresses a
        // hub issued; recorded per document so `prepare` knows what this one allows.
        const sources = [
          hubConnectSources({ localHub: !isRemoteMode, remoteHubUrls }),
          ...directLinkGate.connectSources()
        ]
          .filter(Boolean)
          .join(' ')
        if (webContentsId !== undefined) directLinkGate.recordApplied(webContentsId, sources)
        return sources
      },
      !app.isPackaged
    )

    // The app document's hub sockets reach the hub with no `Origin`, as a native
    // client: a hub other machines can reach refuses the renderer's own `file://` /
    // dev-server origin (see hub-socket-origin.ts). Same document URL the windows load.
    attachHubSocketOriginStrip(
      session.defaultSession,
      !app.isPackaged && process.env['ELECTRON_RENDERER_URL']
        ? process.env['ELECTRON_RENDERER_URL']
        : pathToFileURL(join(__dirname, '../renderer/index.html')).href
    )

    // No certificate verify proc: a remote hub's wss:// front end is verified by
    // Chromium's own CA + hostname checks, like any other site. Nothing is pinned.

    // Block external app protocol launches from webviews by registering no-op handlers.
    // External protocol URLs (figma://, slack://, etc.) bypass will-navigate entirely —
    // Chromium passes them straight to the OS. Registering the scheme in the session
    // routes them through our handler instead, returning 204 so the webview stays put.
    const blockProtocol = () =>
      new Response('<html></html>', { status: 200, headers: { 'content-type': 'text/html' } })
    for (const scheme of BLOCKED_EXTERNAL_PROTOCOLS) {
      browserSession.protocol.handle(scheme, blockProtocol)
      webPanelSession.protocol.handle(scheme, blockProtocol)
      // Default session covers popup windows created by allowpopups webviews
      session.defaultSession.protocol.handle(scheme, blockProtocol)
    }

    const panelPermissionRequest = (
      _webContents: Electron.WebContents,
      permission: string,
      callback: (granted: boolean) => void
    ) => {
      const deniedPermissions = ['geolocation', 'notifications']
      callback(!deniedPermissions.includes(permission))
    }
    const panelDevicePermission = (details: { deviceType: string }) =>
      details.deviceType === 'hid' || details.deviceType === 'usb'
    browserSession.setPermissionRequestHandler(panelPermissionRequest)

    // Allow all permission checks (Strawberry-style). Without this, Chromium's default
    // behavior may deny checks that BotGuard relies on to validate the environment.
    browserSession.setPermissionCheckHandler(() => true)

    browserSession.setDevicePermissionHandler(panelDevicePermission)

    // A remote hub's tasks browse in that hub's OWN partition, and the local hub's
    // isolated tabs (opened for an agent on another computer) in the in-memory isolated
    // partition (task-browser browser-partition.ts), set up the first time a view or
    // webview asks. EVERY tab there is untrusted (the remote hub, or the agent
    // elsewhere, drives it): the session-level policy
    // allows public http(s) only, and the session gets NO app protocol at all — no
    // slz-file:, no file:, no extension or blocking handlers (external app launches are
    // refused by permission instead). Extensions stay on the local partition.
    const configuredPanelPartitions = new Set<string>([
      LOCAL_BROWSER_PARTITION,
      WEB_PANEL_PARTITION
    ])
    ensurePanelPartition = (partition: string): Electron.Session => {
      if (!isBrowserPanelPartition(partition)) {
        throw new Error(`Not a browser-panel partition: ${partition}`)
      }
      const sess = session.fromPartition(partition)
      if (configuredPanelPartitions.has(partition)) return sess
      configuredPanelPartitions.add(partition)
      untrustedPanelSessions.add(sess)
      if (isIsolatedPartition(partition)) isolatedPanelSessions.add(sess)
      // No download from an untrusted page: it would put a Save dialog in front of the
      // user with no gesture, again and again.
      sess.on('will-download', (event) => event.preventDefault())
      sess.setUserAgent(_chromeUa)
      sess.webRequest.onBeforeSendHeaders(panelRequestHeaders)
      // The user's own tabs on a remote hub reach local addresses on the user's own act
      // (typed, back/forward, the user's reload, a click on that link) and the user-opened
      // local page's own navigations; never an isolated (agent) partition or a remote
      // hub's web panels, whose pages the hub picks.
      // The user's own tabs on a remote hub sign in with passkeys like local ones; an
      // isolated (agent) partition's page gets no account choice, so its passkey
      // sign-ins are cancelled.
      if (isRemoteUserBrowserPartition(partition)) {
        installWebAuthnAccountPicker(sess, askWebAuthnAccount)
      }
      const userAccess = isRemoteUserBrowserPartition(partition)
        ? (req: PanelRequest, nonPublic: boolean) => userLocalAccess.allows(req, { nonPublic })
        : undefined
      sess.webRequest.onBeforeRequest(panelBeforeRequest(true, sess, userAccess))
      // Deny by default: nothing sensitive (camera/mic, clipboard, MIDI, devices, …)
      // for a page a remote hub or an agent elsewhere loads (browser-panel-policy.ts).
      sess.setPermissionRequestHandler((_wc, permission, callback) =>
        callback(untrustedPermissionAllowed(permission))
      )
      sess.setPermissionCheckHandler((_wc, permission) => untrustedPermissionAllowed(permission))
      sess.setDevicePermissionHandler(() => false)
      return sess
    }
    browserViewManager.setSessionResolver((partition) => ensurePanelPartition!(partition))
    browserViewManager.setUserActedCheck((id) => panelGestures.consume(id))
    // The reload shortcut pressed inside a tab: main saw the key itself.
    browserViewManager.setUserReloadHook((id) => userLocalAccess.userNavigates(id, null))

    const extensionsPath = join(app.getPath('userData'), 'Extensions')
    setSessionPartitionResolver(resolveBrowserExtensionPartition)

    // Register the shim preloads and extension-loaded listeners before restoring
    // Web Store extensions, whose manifest handlers depend on that initial event.
    const chromeExtensions: ElectronChromeExtensions | null = pilotRoot
      ? null
      : new ElectronChromeExtensions({
          session: browserSession,
          // How extensions open, focus and close tabs (chrome.tabs.*): browser-panel tabs.
          // Without these, 1Password could not open its own sign-in page at all.
          createTab: (details) =>
            browserViewManager.createTabForExtension(details, async () => {
              // Settings can install 1Password before the first task tab exists.
              const url = details.url
              if (!url?.startsWith(`chrome-extension://${ONE_PASSWORD_ID}/`)) {
                throw new Error('Open a browser tab first.')
              }
              const win = new BrowserWindow({
                width: 900,
                height: 660,
                autoHideMenuBar: true,
                webPreferences: { session: browserSession, sandbox: true, contextIsolation: true }
              })
              chromeExtensions?.addTab(win.webContents, win)
              try {
                await win.loadURL(url)
                return [win.webContents, win]
              } catch (error) {
                if (!win.isDestroyed()) win.destroy()
                throw error
              }
            }),
          selectTab: (tab) => browserViewManager.selectTabForExtension(tab),
          removeTab: (tab) => browserViewManager.removeTabForExtension(tab),
          // chrome.windows.create (unlock / sign-in popups): a real window on the
          // browser-panel session, registered as a tab so the extension can drive it.
          createWindow: async (details) => {
            const url = Array.isArray(details.url) ? details.url[0] : details.url
            const win = new BrowserWindow({
              width: details.width ?? 420,
              height: details.height ?? 640,
              ...(details.left !== undefined && details.top !== undefined
                ? { x: details.left, y: details.top }
                : {}),
              parent: details.type === 'popup' && mainWindow ? mainWindow : undefined,
              autoHideMenuBar: true,
              webPreferences: { session: browserSession, sandbox: true, contextIsolation: true }
            })
            chromeExtensions?.addTab(win.webContents, win)
            if (url) await win.loadURL(url)
            return win
          },
          removeWindow: (win) => {
            if (!win.isDestroyed()) win.close()
          },
          // chrome.permissions.request: ask, as Chrome does.
          requestPermissions: async (extension, permissions) => {
            const asked = [...(permissions.permissions ?? []), ...(permissions.origins ?? [])]
            const options: Electron.MessageBoxOptions = {
              type: 'question',
              buttons: ['Allow', 'Deny'],
              defaultId: 0,
              cancelId: 1,
              message: `"${extension.name}" wants additional permissions`,
              detail: asked.join('\n') || 'No details given.'
            }
            const { response } = mainWindow
              ? await dialog.showMessageBox(mainWindow, options)
              : await dialog.showMessageBox(options)
            return response === 0
          }
        })
    if (chromeExtensions) {
      ElectronChromeExtensions.handleCRXProtocol(browserSession)
      browserViewManager.setChromeExtensions(chromeExtensions)
      // The shim already parents each action popup to its own tab's window.
      logBoot('chrome-web-store install start')
      await installChromeWebStore({
        session: browserSession,
        extensionsPath,
        loadExtensions: true,
        allowUnpackedExtensions: true
      })
      logBoot('chrome-web-store install done')
    }

    if (pilotRoot) {
      const context = createHumanSignInContext({ enabled: true })
      if (!context) throw new Error('The 1Password pilot requires the private sign-in context.')
      context.session.setUserAgent(_chromeUa)
      context.session.webRequest.onBeforeSendHeaders(panelRequestHeaders)
      openHumanSignInWindow = await initializeOnePasswordPilot(
        context,
        join(pilotRoot, 'Extensions')
      )
      buildAppMenu(currentOverrides)
    }
    // Reuse the previously verified package. Browser data belongs to the regular
    // local session and is never copied out of a legacy sign-in profile.
    const verifiedPath = testRoot ? join(testRoot, 'Extensions') : privateBrowserExtensionsPath()
    const catalog = new Map<
      BrowserExtensionKey,
      Awaited<ReturnType<typeof initializeBrowserExtension>>
    >()
    const extensionsChanged = () => browserViewEvents.emit('extensions-changed', null)
    if (chromeExtensions) {
      for (const definition of EXTENSION_CATALOG) {
        if (
          definition.key === '1password' &&
          (!onePasswordStartup.enableOnePassword || humanSignInUnavailableReason())
        )
          continue
        const extension = await initializeBrowserExtension(
          definition,
          browserSession,
          chromeExtensions,
          verifiedPath,
          async () => {
            await uninstallExtension(definition.id, { session: browserSession, extensionsPath })
            saveExtensionPaths()
          },
          browserViewManager
        )
        catalog.set(definition.key, extension)
        if (definition.key === 'superhuman') prepareMailNavigation = extension.prepareNavigation
      }
      // Includes installs and removals from the Chrome Web Store itself.
      browserSession.extensions.on('extension-loaded', extensionsChanged)
      browserSession.extensions.on('extension-unloaded', extensionsChanged)
    }

    // Extension persistence — save/restore imported extension paths
    // (installChromeWebStore handles its own extensions, but we also support
    // importing from other browsers via loadExtension)
    const extensionsJsonPath = join(app.getPath('userData'), 'browser-extensions.json')
    // Web Store installs live under `extensionsPath` and are reloaded (and updated)
    // by installChromeWebStore; this file only lists extensions imported from other
    // browsers or loaded unpacked. One copy per extension ID, Web Store wins: a
    // second copy loaded later replaces the first, so an older import of the same
    // extension would sit on data a newer Web Store build already migrated
    // (1Password: "Failed to initialize database").
    const isWebStoreInstall = (extPath: string) =>
      extPath.startsWith(extensionsPath + sep) || extPath === extensionsPath
    const isManagedInstall = (extPath: string) =>
      isWebStoreInstall(extPath) || extPath.startsWith(verifiedPath + sep)
    const saveExtensionPaths = () => {
      try {
        const exts = browserSession
          .getAllExtensions()
          .map((e) => e.path)
          .filter((extPath) => !isManagedInstall(extPath))
        fsp.writeFile(extensionsJsonPath, JSON.stringify(exts))
      } catch {
        /* best effort */
      }
    }
    const manifestExtensionId = async (extPath: string): Promise<string | null> => {
      try {
        const manifest = JSON.parse(await fsp.readFile(join(extPath, 'manifest.json'), 'utf-8'))
        return typeof manifest.key === 'string' ? extensionIdFromManifestKey(manifest.key) : null
      } catch {
        return null
      }
    }
    const loadSavedExtensions = async () => {
      try {
        const data = await fsp.readFile(extensionsJsonPath, 'utf-8')
        const paths: string[] = JSON.parse(data)
        const managedIds = new Set(
          browserSession
            .getAllExtensions()
            .filter((e) => isManagedInstall(e.path))
            .map((e) => e.id)
        )
        for (const extPath of paths) {
          if (isManagedInstall(extPath)) continue
          const id = await manifestExtensionId(extPath)
          if (id && managedIds.has(id)) {
            console.log(
              '[extensions] skipping import already installed from the Web Store:',
              extPath
            )
            continue
          }
          try {
            await browserSession.loadExtension(extPath)
          } catch (err) {
            console.warn('[extensions] Failed to reload extension:', extPath, err)
          }
        }
        saveExtensionPaths()
      } catch {
        /* no saved extensions or file doesn't exist */
      }
    }
    if (chromeExtensions) await loadSavedExtensions()

    // Shared Chrome-extension ops — single impl behind the client-local browser host
    // (`extensions.*`) and the Playwright-only `browser:*` IPC test channels.
    const browserExtensionOps = {
      getExtensions: () =>
        (chromeExtensions ? browserSession.getAllExtensions() : []).map((ext) => ({
          id: ext.id,
          name: ext.name,
          version: ext.manifest.version,
          manifestVersion:
            typeof ext.manifest.manifest_version === 'number'
              ? ext.manifest.manifest_version
              : undefined,
          icon: ext.manifest.icons
            ? `crx://extension-icon/${ext.id}/${Object.values(ext.manifest.icons).pop()}`
            : undefined
        })),
      loadExtension: async () => {
        if (!chromeExtensions || !mainWindow) return null
        const result = await fileDialog().showOpenDialog(mainWindow, {
          properties: ['openDirectory'],
          title: 'Select Chrome Extension Directory'
        })
        if (result.canceled || !result.filePaths[0]) return null
        try {
          const path = result.filePaths[0]
          const id = await manifestExtensionId(path)
          if (id && browserSession.getExtension(id))
            return { error: 'This extension is already installed.' }
          const ext = await browserSession.loadExtension(path)
          saveExtensionPaths()
          return { id: ext.id, name: ext.name }
        } catch (err) {
          return { error: String(err) }
        }
      },
      removeExtension: async (extensionId: string): Promise<void> => {
        if (!chromeExtensions) return
        const definition = EXTENSION_CATALOG.find((item) => item.id === extensionId)
        const extension = definition && catalog.get(definition.key)
        if (extension) return extension.remove()
        browserSession.removeExtension(extensionId)
        saveExtensionPaths()
      },
      discoverBrowserExtensions: () =>
        chromeExtensions
          ? discoverBrowserExtensions({
              appSupportDir: join(homedir(), 'Library', 'Application Support'),
              loadedIds: new Set(browserSession.getAllExtensions().map((e) => e.id))
            })
          : Promise.resolve([]),
      importExtension: async (extPath: string) => {
        if (!chromeExtensions)
          return { error: 'Use Private Sign-In to manage the pilot extension.' }
        const id = await manifestExtensionId(extPath)
        const installed = id ? browserSession.getExtension(id) : null
        if (installed && isManagedInstall(installed.path)) {
          return { error: `${installed.name} is already installed from the Chrome Web Store` }
        }
        try {
          const ext = await browserSession.loadExtension(extPath)
          saveExtensionPaths()
          return { id: ext.id, name: ext.name }
        } catch (err) {
          return { error: String(err) }
        }
      },
      activateExtension: (extensionId: string) => {
        if (!chromeExtensions) return false
        try {
          const tab = browserViewManager.getActiveWebContents()
          const window = tab && BrowserWindow.fromWebContents(tab)
          if (!tab || !window) return false
          activateExtensionAction(extensionId, browserSession, chromeExtensions, window, tab)
          return true
        } catch (err) {
          console.warn('[browser:activate-extension] Failed:', err)
          return false
        }
      }
    }
    logBoot('extension+session config done')

    // The browser panel's client-local host: this app's renderers drive the web views
    // here directly (never through the hub), in local AND remote-hub mode. Registered
    // before any window loads so a renderer's subscribe is never dropped.
    const userNavigated = (viewId: string, url: string | null): void => {
      const wcId = browserViewManager.getWebContentsId(viewId)
      if (wcId != null) userLocalAccess.userNavigates(wcId, url)
    }
    const browserHostImpl: BrowserHostImpl = {
      ...createBrowserExtensionHost({
        views: browserViewManager,
        extensions: catalog,
        changed: extensionsChanged
      }),
      'view.create': (sender, opts) =>
        browserViewManager.createView(opts, BrowserWindow.fromWebContents(sender)),
      'view.destroy': (_s, viewId) => browserViewManager.destroyView(viewId),
      'view.destroyAllForTask': (_s, taskId) => browserViewManager.destroyAllForTask(taskId),
      'view.reparentToCurrentWindow': (sender, viewId) => {
        const win = BrowserWindow.fromWebContents(sender)
        if (!win || win.isDestroyed()) return { ok: false }
        return { ok: browserViewManager.reparentView(viewId, win) }
      },
      'view.setBounds': (_s, viewId, bounds) => browserViewManager.setBounds(viewId, bounds),
      'view.setVisible': (_s, viewId, visible) => browserViewManager.setVisible(viewId, visible),
      'view.park': (_s, viewId) => browserViewManager.park(viewId),
      'view.setLocked': (_s, viewId, locked) => browserViewManager.setLocked(viewId, locked),
      'view.hideAll': () => browserViewManager.hideAll(),
      'view.showAll': () => browserViewManager.showAll(),
      'view.setHandoffPolicy': (_s, viewId, policy) =>
        browserViewManager.setHandoffPolicy(viewId, policy),
      // The panel's own chrome: the user navigating (UserLocalAccess).
      'view.navigate': (_s, viewId, url) => {
        userNavigated(viewId, url)
        return browserViewManager.navigate(viewId, url)
      },
      'view.goBack': (_s, viewId) => {
        userNavigated(viewId, null)
        return browserViewManager.goBack(viewId)
      },
      'view.goForward': (_s, viewId) => {
        userNavigated(viewId, null)
        return browserViewManager.goForward(viewId)
      },
      // A reload is the user's only from the panel's button, or for the app's reload
      // shortcut main itself saw — never a hub's `reload-browser` event alone.
      'view.reload': (_s, viewId, ignoreCache, trigger) => {
        const wcId = browserViewManager.getWebContentsId(viewId)
        if (wcId != null) userLocalAccess.userReloads(wcId, trigger)
        return browserViewManager.reload(viewId, ignoreCache)
      },
      'view.stop': (_s, viewId) => browserViewManager.stop(viewId),
      'view.executeJs': (_s, viewId, code) => browserViewManager.executeJs(viewId, code),
      'view.insertCss': (_s, viewId, css) => browserViewManager.insertCss(viewId, css),
      'view.removeCss': (_s, viewId, key) => browserViewManager.removeCss(viewId, key),
      'view.setForcedTheme': (_s, viewId, theme) =>
        browserViewManager.setForcedTheme(viewId, theme),
      'view.setZoom': (_s, viewId, factor) => browserViewManager.setZoom(viewId, factor),
      'view.focus': (_s, viewId) => browserViewManager.focus(viewId),
      'view.findInPage': (_s, viewId, text, options) =>
        browserViewManager.findInPage(viewId, text, options),
      'view.stopFindInPage': (_s, viewId, action) =>
        browserViewManager.stopFindInPage(viewId, action),
      'view.setKeyboardPassthrough': (_s, viewId, enabled) =>
        browserViewManager.setKeyboardPassthrough(viewId, enabled),
      'view.sendInputEvent': (_s, viewId, input) =>
        browserViewManager.sendInputEvent(viewId, input as Electron.KeyboardInputEvent),
      'view.openDevTools': (_s, viewId, mode) => browserViewManager.openDevTools(viewId, mode),
      'view.closeDevTools': (_s, viewId) => browserViewManager.closeDevTools(viewId),
      'view.isDevToolsOpen': (_s, viewId) => browserViewManager.isDevToolsOpen(viewId),
      'view.getWebContentsId': (_s, viewId) => browserViewManager.getWebContentsId(viewId),
      'view.list': () => browserViewManager.listViews(),
      'view.captureToTempFile': (_s, viewId) =>
        captureBrowserViewScreenshot(browserViewManager, viewId),
      'view.stateSnapshots': () => browserViewManager.getAllStateSnapshots() as BrowserViewEvent[],
      'extensions.list': () => browserExtensionOps.getExtensions(),
      'extensions.load': () => browserExtensionOps.loadExtension(),
      'extensions.remove': (_s, extensionId) => browserExtensionOps.removeExtension(extensionId),
      'extensions.discover': () => browserExtensionOps.discoverBrowserExtensions(),
      'extensions.import': (_s, extPath) => browserExtensionOps.importExtension(extPath),
      'extensions.activate': (_s, extensionId) =>
        browserExtensionOps.activateExtension(extensionId),
      'webview.registerShortcuts': (_s, id) => webviewOps.registerShortcuts(id),
      'webview.setKeyboardPassthrough': (_s, id, enabled) =>
        webviewOps.setKeyboardPassthrough(id, enabled),
      'webview.setDesktopHandoffPolicy': (_s, id, policy) =>
        webviewOps.setDesktopHandoffPolicy(id, policy),
      'webview.openDevToolsBottom': (_s, id, options) => webviewOps.openDevToolsBottom(id, options),
      'webview.openDevToolsDetached': (_s, id) => webviewOps.openDevToolsDetached(id),
      'webview.closeDevTools': (_s, id) => webviewOps.closeDevTools(id),
      'webview.isDevToolsOpened': (_s, id) => webviewOps.isDevToolsOpened(id),
      'webview.enableDeviceEmulation': (_s, id, params) =>
        webviewOps.enableDeviceEmulation(id, params),
      'webview.disableDeviceEmulation': (_s, id) => webviewOps.disableDeviceEmulation(id),
      'tabs.register': (_s, taskId, tabId, webContentsId) =>
        registerBrowserTab(taskId, tabId, webContentsId),
      'tabs.unregister': (_s, taskId, tabId) => unregisterBrowserTab(taskId, tabId),
      'tabs.setActive': (_s, taskId, tabId) => setActiveBrowserTab(taskId, tabId),
      'tabs.execJs': (_s, taskId, tabId, code, opts) => browserExecJs(taskId, tabId, code, opts),
      'tabs.loadUrl': (_s, taskId, tabId, url, opts) => browserLoadUrl(taskId, tabId, url, opts),
      'tabs.getUrl': (_s, taskId, tabId, opts) => browserGetUrl(taskId, tabId, opts),
      'tabs.capturePng': (_s, taskId, tabId, opts) => browserCapturePng(taskId, tabId, opts)
    }
    registerBrowserHostIpc({
      viewEvents: browserViewEvents,
      webviewEvents,
      impl: browserHostImpl
    })
    registerVoiceHostIpc(getSafeStorageCipher())
    app.on('will-quit', stopVoiceEngine)
    if (isPlaywright) {
      // Swap one browser-host method for a fixed result (renderer → main, no hub).
      ipcMain.handle('e2e:stub-browser-host', (_e, method: string, fakeResult: unknown) => {
        ;(browserHostImpl as unknown as Record<string, () => unknown>)[method] = () => fakeResult
        return { ok: true }
      })
    }

    // Set app user model id for windows (dev: the electron binary, so
    // notifications/taskbar group under it rather than a not-installed app id)
    if (process.platform === 'win32') {
      app.setAppUserModelId(app.isPackaged ? 'com.slayzone.app' : process.execPath)
    }

    // Open DevTools by F12 in development
    if (!app.isPackaged) {
      app.on('browser-window-created', (_, window) => {
        if (!isBrowserAccessibleContents(window.webContents)) return
        window.webContents.on('before-input-event', (event, input) => {
          if (input.type === 'keyDown' && input.code === 'F12') {
            const wc = window.webContents
            if (wc.isDevToolsOpened()) wc.closeDevTools()
            else wc.openDevTools({ mode: 'undocked' })
            event.preventDefault()
          }
        })
      })
    }

    // IPC test
    ipcMain.on('ping', () => console.log('pong'))

    // Legacy renderer IPC handles are kept only for Playwright's __testInvoke
    // bridge while tests finish moving to tRPC. Production renderer transport is
    // bootstrap IPC + tRPC over WebSocket.
    if (isPlaywright) {
      ipcMain.handle(
        'shell:open-external',
        (
          _event,
          url: string,
          options?: {
            blockDesktopHandoff?: boolean
            desktopHandoff?: DesktopHandoffPolicy
          }
        ) => shellOpenExternal(url, options)
      )

      ipcMain.handle('shell:open-path', (_event, absPath: string) => shellOpenPath(absPath))

      ipcMain.handle(
        'auth:github-system-sign-in',
        (_event, input: { convexUrl: string; redirectTo: string }) => githubSystemSignIn(input)
      )
    }

    ipcMain.on('app:data-ready', () => {
      if (rendererDataReady) return
      logBoot('renderer data-ready (IPC from useTasksData)')
      rendererDataReady = true
      tryShowMainWindow()
    })

    // Renderer-emitted boot marks routed into main timeline. Renderer measures
    // are page-relative; we record them with main's clock so the waterfall is
    // unified. Gated behind SLAYZONE_DEBUG_BOOT.
    ipcMain.on('boot:mark', (_event, label: string) => {
      if (typeof label === 'string') logBoot(`renderer: ${label}`)
    })

    if (isPlaywright) {
      ipcMain.handle('app:getVersion', () => app.getVersion())
      // Post-cutover the renderer's tRPC backend is the side-car (the in-process
      // server is retired). Report the side-car port; remote mode has no local port.
      ipcMain.handle('app:get-trpc-port', async () => {
        if (isRemoteMode) return 0
        try {
          const handle = await sidecarHandlePromise
          await handle.waitForReady()
          return handle.getPort() ?? 0
        } catch {
          return 0
        }
      })
    }
    ipcMain.handle('app:get-window-id', (event) => taskWindowsOps.getWindowId(event.sender.id))
    // Work a quit would interrupt (a task moving to another hub): the main window's
    // renderer names it; quitting then asks first (before-quit below).
    ipcMain.handle('app:set-quit-guard', (event, raw: unknown) => {
      if (!mainWindow || mainWindow.isDestroyed() || event.sender !== mainWindow.webContents) return
      const message =
        raw && typeof raw === 'object' && typeof (raw as { message?: unknown }).message === 'string'
          ? (raw as { message: string }).message
          : null
      quitGuardMessage = message
    })
    // App icon badge. Only the main window's renderer drives it (it holds the
    // full task list); secondary task windows never send, but guard anyway.
    ipcMain.handle('app:set-badge', (event, raw: unknown) => {
      if (!mainWindow || mainWindow.isDestroyed() || event.sender !== mainWindow.webContents) return
      const badge = parseAppBadgePayload(raw)
      if (!badge) return
      applyAppBadge(
        {
          platform: process.platform,
          setDockBadge: (text) => app.dock?.setBadge(text),
          setBadgeCount: (count) => {
            app.setBadgeCount(count)
          },
          setOverlayIcon: (png, description) => {
            if (!mainWindow || mainWindow.isDestroyed()) return
            mainWindow.setOverlayIcon(png ? nativeImage.createFromDataURL(png) : null, description)
          }
        },
        badge
      )
    })
    // Bootstrap IPCs for the server-mode toggle (slice 7) — the last new IPC
    // before slice 8 drops the legacy bridge. These three CANNOT be tRPC: they
    // decide which server the tRPC client connects to in the first place.
    //
    // Returns the WS URL the renderer should connect to + the active mode.
    // Local: waits for the embedded server's port (up to 5s). Remote: the
    // pre-boot configured URL (may be '' — renderer shows RemoteConfigScreen).
    ipcMain.handle('app:get-server-url', async () => {
      if (isRemoteMode) {
        return { mode: 'remote' as const, url: bootConfig.remote_server_url ?? '' }
      }
      // Local cutover (slice 9): the renderer connects to the SIDE-CAR. Await the
      // supervisor handle (the spawn setImmediate may not have run yet), then its
      // first ready (rejects on permanent failure → empty url → renderer surfaces
      // the embedded-server-failed toast).
      try {
        const handle = await sidecarHandlePromise
        await handle.waitForReady()
        const port = handle.getPort()
        return { mode: 'local' as const, url: port ? `ws://127.0.0.1:${port}/trpc` : '' }
      } catch {
        return { mode: 'local' as const, url: '' }
      }
    })
    // Full process restart — the embedded-server start/skip decision happens at
    // boot, so a Local↔Remote switch needs a relaunch. No-op under Playwright:
    // the harness owns the process; a detached relaunch would orphan the run
    // (specs assert the boot-config file + cover remote boot via a fresh launch).
    ipcMain.handle('app:relaunch', () => {
      if (isPlaywright) {
        logBoot('app:relaunch skipped (PLAYWRIGHT)')
        return
      }
      relaunchApp(0)
    })
    // Cycle the embedded side-car in place (same sticky port — the renderer's
    // WS reconnects). Local mode only: in remote mode the backend runs
    // elsewhere and the supervisor was never started (its handle promise never
    // resolves, so awaiting it would hang forever).
    ipcMain.handle('app:restart-sidecar', async () => {
      if (isRemoteMode) {
        return { ok: false as const, error: 'Remote mode — no embedded server to restart' }
      }
      try {
        const handle = await sidecarHandlePromise
        await handle.restart()
        await handle.waitForReady()
        return { ok: true as const }
      } catch (err) {
        return { ok: false as const, error: err instanceof Error ? err.message : String(err) }
      }
    })
    // Cycle the co-located computer. Every agent pty on this machine is a direct
    // child of it, so this is a heavier hammer than the side-car restart — but it
    // is the ONLY recovery from the supervisor's dead ends (needs-re-enrollment,
    // exhausted backoff, and the boot-time "join-token mint failed → never
    // spawned" case). All three previously required relaunching the app, while
    // nothing on the machine could execute.
    ipcMain.handle('app:restart-local-computer', async () => {
      if (isRemoteMode) {
        return { ok: false as const, error: 'Remote mode — no local computer on this machine' }
      }
      try {
        if (localComputerHandle) {
          await localComputerHandle.restart()
        } else {
          // Never spawned (or its auto-enroll is still retrying) — the recovery
          // is the full mint-then-spawn path, not a cycle. Single-flight, so a
          // click during boot's attempt joins it rather than racing it.
          await ensureLocalComputerStarted()
          if (!localComputerHandle) {
            return {
              ok: false as const,
              error:
                'Could not enroll a local computer — the hub refused to mint a join token. See Settings → Diagnostics.'
            }
          }
        }
        // The spawn returning is not the computer starting: one that cannot load
        // its natives dies ~100ms later (#165), and used to be toasted "restarted".
        const early = await localComputerHandle.awaitStartup(LOCAL_COMPUTER_STARTUP_WINDOW_MS)
        if (early) {
          return { ok: false as const, error: `Local computer exited at startup: ${early.reason}` }
        }
        recordDiagnosticEvent({
          level: 'info',
          source: 'main',
          event: 'local_computer.manual_restart',
          message:
            'Local computer restarted from Settings → Computers. Every agent terminal on this ' +
            'machine was stopped with it.',
          payload: { pid: localComputerHandle.getPid() }
        })
        return { ok: true as const }
      } catch (err) {
        return { ok: false as const, error: err instanceof Error ? err.message : String(err) }
      }
    })
    // Why the local computer is not connected, for Settings → Computers' "Not
    // running" row — the hub only knows it never enrolled, not why.
    ipcMain.handle('app:get-local-computer-status', (): LocalComputerStatus | null => {
      if (isRemoteMode) return null
      if (localComputerHandle) return { ...localComputerHandle.getStatus(), unspawnedReason: null }
      return {
        running: false,
        stalled: null,
        lastExit: null,
        unspawnedReason: localComputerUnspawnedReason
      }
    })
    // Reads the pre-boot config the renderer needs for settings toggles that
    // aren't backed by the settings DB (multi-hub — see HubsSettingsTab). The
    // in-memory `bootConfig` was read once at boot; re-read from disk so a save
    // made since boot is reflected. `server_mode`/url are already exposed via
    // `app:get-server-url`; this surfaces `multi_hub` as a plain boolean, plus the
    // Convex deployment main decided at boot (the same one its hub was handed).
    ipcMain.handle('app:get-boot-config', () => {
      const cfg = readBootConfig(getClientStateRoot(), getLegacyClientStateRoot())
      return { multiHub: cfg.multi_hub === true, convexUrl: APP_CONVEX_URL }
    })
    // Resolved multi-hub registry the renderer's FederationProvider connects to.
    // Single source of truth for "which hubs exist": synthesized purely from the
    // pre-boot config (resolveHubRegistry), then the LOCAL hub's runtime ws url
    // is injected here from the live sidecar handle (the config can't know the
    // sticky port). With multi_hub off this returns exactly today's single
    // effective hub, so the renderer's HubScope('local') stays byte-identical.
    // Where the local computer stands on each remote hub (joined, failed and why, its
    // computer id there) — Settings marks that row as this machine's own.
    ipcMain.handle('app:get-local-computer-hubs', () => localComputerHubs?.status() ?? {})
    ipcMain.handle('app:get-hub-registry', async () => {
      const cfg = readBootConfig(getClientStateRoot(), getLegacyClientStateRoot())
      const hubs = resolveHubRegistry(cfg)
      const defaultHubId = resolveDefaultHubId(cfg, hubs)
      // Inject the local hub's live ws url (only when a local hub is listed —
      // legacy remote mode has none and never spawned the sidecar).
      const local = hubs.find((h) => h.id === LOCAL_HUB_ID)
      if (local && !isRemoteMode) {
        try {
          const handle = await sidecarHandlePromise
          await handle.waitForReady()
          const port = handle.getPort()
          if (port) local.url = `ws://127.0.0.1:${port}/trpc`
        } catch {
          /* sidecar failed — leave url absent; renderer surfaces the toast */
        }
      }
      return { hubs, defaultHubId }
    })
    // Per-hub bearer tokens (safeStorage-encrypted, main-only). The renderer
    // fetches them to open authed connections; writes come from the enroll/login
    // flow. Empty when no authed hubs are configured.
    const hubTokens = () => createHubTokenStore(getClientStateRoot(), getLegacyClientStateRoot())
    ipcMain.handle('app:get-hub-tokens', () =>
      getAllHubTokens(getClientStateRoot(), getLegacyClientStateRoot())
    )
    // Every window follows the token store (`seedHubRegistry`): a sign-in here, in
    // another window or by any flow in main moves each window's sockets to that hub
    // onto the new token, without a reload. The hub id only: windows re-read tokens.
    onHubTokenChanged((hubId) => {
      for (const win of BrowserWindow.getAllWindows()) {
        if (!win.isDestroyed()) win.webContents.send('app:hub-tokens-changed', { hubId })
      }
    })
    // The host woke: every window checks its hub sockets now (transport hostResume.ts).
    // The OS says so here; a renderer's own timer cannot tell a sleep from a hidden
    // window's throttled timers.
    const tellWindowsHostWoke = (): void => {
      for (const win of BrowserWindow.getAllWindows()) {
        if (!win.isDestroyed()) win.webContents.send('app:host-wake')
      }
    }
    powerMonitor.on('resume', tellWindowsHostWoke)
    powerMonitor.on('unlock-screen', tellWindowsHostWoke)
    // Whether a stored bearer still signs in (Settings' "Signed in" vs "Session
    // expired"). A stored token alone said "Signed in" for a session the hub had long
    // dropped, while every call to that hub failed.
    ipcMain.handle(
      'app:check-hub-session',
      async (_event, payload: { hubId: string; url: string }) => {
        const token = await hubTokens().get(payload.hubId)
        if (!token) return { state: 'none' as const }
        const normalized = normalizeRemoteUrl(payload.url)
        if (!normalized) return { state: 'unreachable' as const }
        return checkHubSession(nodeHubTransport, toHubOrigin(normalized), token)
      }
    )
    ipcMain.handle(
      'app:set-hub-token',
      async (_event, payload: { hubId: string; token: string }) => {
        // An empty token clears the hub's entry (`createHubTokenStore`).
        await hubTokens().set(payload.hubId, payload.token)
        // A new sign-in may be what lets the local computer join that hub.
        syncLocalComputerHubs()
        return { ok: true as const }
      }
    )
    // Sign in to a remote hub (email+password → bearer). Runs main-side (CSP +
    // cert-pin), then persists the token for that hub. Returns ok/error to the UI.
    ipcMain.handle(
      'app:hub-login',
      async (_event, payload: { hubId: string; url: string; email: string; password: string }) => {
        const result = await hubLogin(payload.url, payload.email, payload.password)
        if (result.ok) {
          try {
            await hubTokens().set(payload.hubId, result.token)
          } catch (err) {
            return { ok: false as const, error: err instanceof Error ? err.message : String(err) }
          }
          syncLocalComputerHubs()
          return { ok: true as const }
        }
        return { ok: false as const, error: result.error }
      }
    )
    // Sign in to a remote hub with Entra (T-14, device sign-in): no password in the app.
    // `start` asks the hub for a code and opens its approval page in the SYSTEM browser
    // (only when the page is on the hub's own host); the dialog shows the code; `wait`
    // polls until the person approved there and stores the bearer like `app:hub-login`.
    // One flow per dialog, keyed by an id the renderer holds; `cancel` stops polling.
    const deviceFlows = new Map<
      string,
      {
        hubId: string
        url: string
        code: { deviceCode: string; expiresInSec: number; intervalSec: number }
        abort: AbortController
      }
    >()
    ipcMain.handle(
      'app:hub-device-login-start',
      async (_event, payload: { hubId: string; url: string }) => {
        const code = await hubDeviceCode(payload.url)
        if (!code.ok) return code
        const flowId = randomUUID()
        deviceFlows.set(flowId, {
          hubId: payload.hubId,
          url: payload.url,
          code,
          abort: new AbortController()
        })
        const opened = isHubOwnPage(payload.url, code.verificationUri)
        if (opened) void shell.openExternal(code.verificationUri)
        return {
          ok: true as const,
          flowId,
          userCode: code.userCode,
          verificationUri: code.verificationUri,
          opened
        }
      }
    )
    ipcMain.handle('app:hub-device-login-wait', async (_event, payload: { flowId: string }) => {
      const flow = deviceFlows.get(payload.flowId)
      if (!flow) return { ok: false as const, error: 'No sign-in in progress' }
      try {
        const result = await waitForHubDeviceToken(flow.url, flow.code, {
          signal: flow.abort.signal
        })
        if (!result.ok) return result
        await hubTokens().set(flow.hubId, result.token)
        syncLocalComputerHubs()
        return { ok: true as const }
      } catch (err) {
        return { ok: false as const, error: err instanceof Error ? err.message : String(err) }
      } finally {
        deviceFlows.delete(payload.flowId)
      }
    })
    ipcMain.handle('app:hub-device-login-cancel', (_event, payload: { flowId: string }) => {
      deviceFlows.get(payload.flowId)?.abort.abort()
      return { ok: true as const }
    })
    // Writes the pre-boot config file. Throws on an unnormalizable URL.
    ipcMain.handle(
      'app:set-boot-settings',
      (
        _event,
        payload: {
          server_mode?: 'local' | 'remote'
          remote_server_url?: string
          multi_hub?: boolean
          hubs?: HubEntry[]
          default_hub_id?: string
        }
      ) => {
        // legacy dir passed so the FIRST write after the relocation merges over
        // the old file rather than resetting unset fields to their defaults.
        writeBootSettings(
          getClientStateRoot(),
          {
            server_mode: payload?.server_mode,
            remote_server_url: payload?.remote_server_url,
            multi_hub: payload?.multi_hub,
            hubs: payload?.hubs,
            default_hub_id: payload?.default_hub_id
          },
          getLegacyClientStateRoot()
        )
        // A hub added or removed: the local computer joins or leaves it.
        syncLocalComputerHubs()
        return { ok: true as const }
      }
    )
    // Main-side GET /health probe — the renderer can't fetch it itself (CSP
    // floor only allows ws(s) connects; /health sets no CORS headers), and the
    // RemoteConfigScreen needs it before any tRPC client exists.
    ipcMain.handle('app:probe-server-health', (_event, rawUrl: string) =>
      probeRemoteHealth(typeof rawUrl === 'string' ? rawUrl : '')
    )
    // Main-side GET /api/trpc-sockets/status: did the hub get a socket's frames? The
    // renderer's slow-call and wake checks ask (transport socketLiveness.ts). Main holds
    // the bearer; it goes only to the hub it belongs to (hub-socket-status.ts).
    ipcMain.handle('app:probe-socket-status', (_event, raw: unknown) => {
      const request = (raw ?? {}) as { hubId?: unknown; wsUrl?: unknown; sid?: unknown }
      return probeHubSocketStatus(
        {
          hubId: typeof request.hubId === 'string' ? request.hubId : null,
          wsUrl: typeof request.wsUrl === 'string' ? request.wsUrl : '',
          sid: typeof request.sid === 'string' ? request.sid : ''
        },
        {
          transport: nodeHubTransport,
          tokenOf: (hubId) => hubTokens().get(hubId),
          registeredUrl: (hubId) =>
            resolveHubRegistry(
              readBootConfig(getClientStateRoot(), getLegacyClientStateRoot())
            ).find((hub) => hub.id === hubId)?.url ?? null
        }
      )
    })
    // May this document open a direct-link socket to a computer now (CSP + main's probe)?
    ipcMain.handle('app:direct-link-prepare', (event, address: unknown, hubId: unknown) =>
      directLinkGate.prepare(
        event.sender.id,
        typeof hubId === 'string' ? hubId : '',
        typeof address === 'string' ? address : ''
      )
    )
    // Artifact export renders HERE, on the device the person is using — never on the
    // hub, so it works the same against a local or a remote hub.
    ipcMain.handle('app:export-artifact', (event, request: unknown) =>
      exportArtifactOnDesktop(BrowserWindow.fromWebContents(event.sender), request, {
        mermaidScriptPath,
        // e2e shortens the export window's waits (a hung document fails in seconds).
        timings: isPlaywright
          ? (globalThis as { __e2eExportTimings?: ExportTimings }).__e2eExportTimings
          : undefined
      })
    )
    ipcMain.handle(
      'app:configure-artifact-device-preview',
      (event, id: number, url: unknown, viewport: unknown, zoom: unknown) =>
        artifactDevicePreviews?.configure(event.sender, id, url, viewport, zoom) ?? false
    )
    // Downloads land on THIS machine too: the renderer streams the pieces it reads
    // from the hub, main writes them (client-save.ts). A target belongs to the window
    // that opened it and is aborted if that window goes away mid-download.
    const saveTargets = new SaveTargets()
    // Quitting mid-download leaves no hidden partial in the person's folder.
    app.on('will-quit', () => saveTargets.abortAllNow())
    ipcMain.handle('app:save-target-open', (event, request: unknown) => {
      watchSaveTargetOwner(event.sender, saveTargets)
      return saveTargets.open(event.sender.id, BrowserWindow.fromWebContents(event.sender), request)
    })
    ipcMain.handle(
      'app:save-target-write',
      (event, id: unknown, path: unknown, data: unknown, size: unknown) =>
        saveTargets.write(event.sender.id, id, path, data, size)
    )
    ipcMain.handle('app:save-target-mkdir', (event, id: unknown, path: unknown) =>
      saveTargets.mkdir(event.sender.id, id, path)
    )
    ipcMain.handle('app:save-target-close', (event, id: unknown) =>
      saveTargets.close(event.sender.id, id)
    )
    ipcMain.handle('app:save-target-abort', (event, id: unknown) =>
      saveTargets.abort(event.sender.id, id)
    )
    if (isPlaywright) {
      ipcMain.handle('app:get-sidecar-status', () => getSidecarStatusSnapshot())
      ipcMain.handle('app:reveal-sidecar-log', () => revealSidecarLogInFinder())
      ipcMain.handle('app:is-tests-panel-enabled', () => isLabEnabled('testsPanel'))
      ipcMain.on('app:is-tests-panel-enabled-sync', (event) => {
        event.returnValue = isLabEnabled('testsPanel')
      })
      ipcMain.handle('app:is-loop-mode-enabled', () => isLabEnabled('loopMode'))
      ipcMain.on('app:is-loop-mode-enabled-sync', (event) => {
        event.returnValue = isLabEnabled('loopMode')
      })
      ipcMain.handle('app:get-protocol-client-status', () => protocolClientStatus)
      ipcMain.handle('app:get-zoom-factor', () => mainWindow?.webContents.zoomFactor ?? 1)
      ipcMain.handle('app:adjust-zoom', (_event, command: AppZoomCommand) => applyAppZoom(command))
      ipcMain.handle('app:focus-renderer', (event) => {
        const win = BrowserWindow.fromWebContents(event.sender)
        if (!win || win.isDestroyed() || !win.isFocused()) return
        event.sender.focus()
      })
      ipcMain.handle('app:restart-for-update', () => restartForUpdate())
      ipcMain.handle('app:check-for-updates', () => checkForUpdates())
      ipcMain.handle('app:cli-status', () =>
        checkCliInstalled({ expectedVersion: app.getVersion() })
      )
      ipcMain.handle('app:install-cli', installAppCli)

      ipcMain.handle('window:close', (event) => {
        const win = BrowserWindow.fromWebContents(event.sender)
        if (win) win.close()
      })

      ipcMain.handle(
        'window:set-traffic-light-position',
        (event, pos: { x: number; y: number } | null) => {
          if (process.platform !== 'darwin') return
          const win = BrowserWindow.fromWebContents(event.sender)
          if (!win) return
          win.setWindowButtonPosition(pos ?? { x: 10, y: 12 })
        }
      )

      ipcMain.handle('window:set-window-button-visibility', (event, visible: boolean) => {
        if (process.platform !== 'darwin') return
        const win = BrowserWindow.fromWebContents(event.sender)
        if (!win) return
        win.setWindowButtonVisibility(visible)
      })

      ipcMain.handle(
        'dialog:showOpenDialog',
        async (
          _,
          options: {
            title?: string
            defaultPath?: string
            properties?: Array<
              | 'openFile'
              | 'openDirectory'
              | 'multiSelections'
              | 'showHiddenFiles'
              | 'createDirectory'
              | 'promptToCreate'
              | 'noResolveAliases'
              | 'treatPackageAsDirectory'
              | 'dontAddToRecent'
            >
            filters?: Array<{ name: string; extensions: string[] }>
          }
        ) => fileDialog().showOpenDialog(null, options)
      )

      ipcMain.handle(
        'webview:register-browser-tab',
        (_, taskId: string, tabId: string, webContentsId: number) => {
          registerBrowserTab(taskId, tabId, webContentsId)
        }
      )
      ipcMain.handle('webview:unregister-browser-tab', (_, taskId: string, tabId: string) => {
        unregisterBrowserTab(taskId, tabId)
      })
      ipcMain.handle(
        'webview:set-active-browser-tab',
        (_, taskId: string, tabId: string | null) => {
          setActiveBrowserTab(taskId, tabId)
        }
      )
      ipcMain.handle('webview:register-shortcuts', (_event, webviewId: number) =>
        webviewOps.registerShortcuts(webviewId)
      )
      ipcMain.handle(
        'webview:set-keyboard-passthrough',
        (_event, webviewId: number, enabled: boolean) =>
          webviewOps.setKeyboardPassthrough(webviewId, enabled)
      )
      ipcMain.handle(
        'webview:set-desktop-handoff-policy',
        (_, webviewId: number, policy: DesktopHandoffPolicy | null) =>
          webviewOps.setDesktopHandoffPolicy(webviewId, policy)
      )
      ipcMain.handle(
        'webview:open-devtools-bottom',
        (_, webviewId: number, options?: { probe?: boolean }) =>
          webviewOps.openDevToolsBottom(webviewId, options)
      )
      ipcMain.handle('webview:close-devtools', (_, webviewId: number) =>
        webviewOps.closeDevTools(webviewId)
      )
      ipcMain.handle('webview:open-devtools-detached', (_, webviewId: number) =>
        webviewOps.openDevToolsDetached(webviewId)
      )
      ipcMain.handle('webview:is-devtools-opened', (_, webviewId: number) =>
        webviewOps.isDevToolsOpened(webviewId)
      )
      ipcMain.handle(
        'webview:enable-device-emulation',
        (
          _,
          webviewId: number,
          params: {
            screenSize: { width: number; height: number }
            viewSize: { width: number; height: number }
            deviceScaleFactor: number
            screenPosition: 'mobile' | 'desktop'
            userAgent?: string
          }
        ) => webviewOps.enableDeviceEmulation(webviewId, params)
      )
      ipcMain.handle('webview:disable-device-emulation', (_, webviewId: number) =>
        webviewOps.disableDeviceEmulation(webviewId)
      )
    }

    // --- Browser View Manager (WebContentsView) ---
    // Wire handoff policy mirror so main-process hardening listeners see WCV policies
    browserViewManager.setHandoffPolicyChangeCallback((wcId, policy) => {
      if (policy) {
        webviewDesktopHandoffPolicy.set(wcId, policy)
      } else {
        webviewDesktopHandoffPolicy.delete(wcId)
      }
    })

    if (isPlaywright) {
      ipcMain.handle('browser:create-view', (_, opts: CreateViewOpts) =>
        browserViewManager.createView(opts)
      )
      ipcMain.handle('browser:reparent-to-current-window', (event, viewId: string) => {
        const win = BrowserWindow.fromWebContents(event.sender)
        if (!win || win.isDestroyed()) return { ok: false }
        const ok = browserViewManager.reparentView(viewId, win)
        return { ok }
      })
      ipcMain.handle('browser:destroy-view', (_, viewId: string) =>
        browserViewManager.destroyView(viewId)
      )
      ipcMain.handle('browser:destroy-all-for-task', (_, taskId: string) =>
        browserViewManager.destroyAllForTask(taskId)
      )
      ipcMain.handle('browser:set-bounds', (_, viewId: string, bounds: ViewBounds) =>
        browserViewManager.setBounds(viewId, bounds)
      )
      ipcMain.handle('browser:set-visible', (_, viewId: string, visible: boolean) =>
        browserViewManager.setVisible(viewId, visible)
      )
      ipcMain.handle('browser:set-locked', (_, viewId: string, locked: boolean) =>
        browserViewManager.setLocked(viewId, locked)
      )
      ipcMain.handle('browser:hide-all', () => browserViewManager.hideAll())
      ipcMain.handle('browser:show-all', () => browserViewManager.showAll())
      ipcMain.handle(
        'browser:set-handoff-policy',
        (_, viewId: string, policy: DesktopHandoffPolicy | null) =>
          browserViewManager.setHandoffPolicy(viewId, policy)
      )
      ipcMain.handle('browser:__test-emit-shortcut', (_, payload: unknown) =>
        browserViewEvents.emit('shortcut', payload)
      )
      ipcMain.handle('browser:navigate', (_, viewId: string, url: string) =>
        browserViewManager.navigate(viewId, url)
      )
      ipcMain.handle('browser:go-back', (_, viewId: string) => browserViewManager.goBack(viewId))
      ipcMain.handle('browser:go-forward', (_, viewId: string) =>
        browserViewManager.goForward(viewId)
      )
      ipcMain.handle('browser:reload', (_, viewId: string, ignoreCache?: boolean) =>
        browserViewManager.reload(viewId, ignoreCache)
      )
      ipcMain.handle('browser:stop', (_, viewId: string) => browserViewManager.stop(viewId))
      ipcMain.handle('browser:execute-js', (_, viewId: string, code: string) =>
        browserViewManager.executeJs(viewId, code)
      )
      ipcMain.handle('browser:insert-css', (_, viewId: string, css: string) =>
        browserViewManager.insertCss(viewId, css)
      )
      ipcMain.handle('browser:remove-css', (_, viewId: string, key: string) =>
        browserViewManager.removeCss(viewId, key)
      )
      ipcMain.handle(
        'browser:set-forced-theme',
        (_, viewId: string, theme: 'light' | 'dark' | null) =>
          browserViewManager.setForcedTheme(viewId, theme)
      )
      ipcMain.handle('browser:get-forced-theme', (_, viewId: string) =>
        browserViewManager.getForcedTheme(viewId)
      )
      ipcMain.handle('browser:set-zoom', (_, viewId: string, factor: number) =>
        browserViewManager.setZoom(viewId, factor)
      )
      ipcMain.handle('browser:focus', (_, viewId: string) => browserViewManager.focus(viewId))
      ipcMain.handle(
        'browser:find-in-page',
        (
          _,
          viewId: string,
          text: string,
          options?: { forward?: boolean; findNext?: boolean; matchCase?: boolean }
        ) => browserViewManager.findInPage(viewId, text, options)
      )
      ipcMain.handle(
        'browser:stop-find-in-page',
        (_, viewId: string, action: 'clearSelection' | 'keepSelection' | 'activateSelection') =>
          browserViewManager.stopFindInPage(viewId, action)
      )
      ipcMain.handle('browser:set-keyboard-passthrough', (_, viewId: string, enabled: boolean) =>
        browserViewManager.setKeyboardPassthrough(viewId, enabled)
      )
      ipcMain.handle(
        'browser:send-input-event',
        (_, viewId: string, input: Electron.KeyboardInputEvent) =>
          browserViewManager.sendInputEvent(viewId, input)
      )
    }
    // The page's modified-link bridge: only on the user's own act in that tab, and the
    // system browser only from a tab that is the user's own (panel-link-bridge.ts).
    const linkBridgeCall = (kind: LinkBridgeKind, sender: Electron.WebContents): boolean =>
      linkBridgeAllowed(kind, sender.id, {
        gestures: panelGestures,
        untrusted: untrustedPanelSessions.has(sender.session)
      })
    // A plain link click in a panel page (its preload, sync, before the navigation):
    // believed only right after real input main received in that tab — one per act.
    ipcMain.on(USER_LINK_ACTIVATION_CHANNEL, (event, url: unknown) => {
      event.returnValue = null
      if (typeof url !== 'string' || event.senderFrame !== event.sender.mainFrame) return
      if (!panelGestures.consume(event.sender.id)) return
      userLocalAccess.userActivatesLink(event.sender.id, url)
    })
    ipcMain.on(
      'browser:request-create-task-from-link',
      (event, payload: { url?: unknown; linkText?: unknown }) => {
        const url = typeof payload?.url === 'string' ? payload.url : ''
        if (!/^https?:\/\//i.test(url)) return
        if (!linkBridgeCall('create-task', event.sender)) return
        const linkText = typeof payload?.linkText === 'string' ? payload.linkText : undefined
        browserViewManager.emitCreateTaskFromLinkForWebContents(event.sender.id, {
          url,
          linkText,
          source: 'modified-link-click'
        })
      }
    )
    ipcMain.on('browser:request-open-link-externally', (event, payload: { url?: unknown }) => {
      const url = typeof payload?.url === 'string' ? payload.url : ''
      if (!/^https?:\/\//i.test(url)) return
      if (!linkBridgeCall('open-external', event.sender)) return
      void shell.openExternal(url)
    })

    if (isPlaywright) {
      ipcMain.handle(
        'browser:open-devtools',
        (_, viewId: string, mode: 'bottom' | 'right' | 'undocked' | 'detach') =>
          browserViewManager.openDevTools(viewId, mode)
      )
      ipcMain.handle('browser:close-devtools', (_, viewId: string) =>
        browserViewManager.closeDevTools(viewId)
      )
      ipcMain.handle('browser:is-devtools-open', (_, viewId: string) =>
        browserViewManager.isDevToolsOpen(viewId)
      )
      ipcMain.handle('browser:get-extensions', () => browserExtensionOps.getExtensions())
      ipcMain.handle('browser:load-extension', () => browserExtensionOps.loadExtension())
      ipcMain.handle('browser:remove-extension', (_, extensionId: string) =>
        browserExtensionOps.removeExtension(extensionId)
      )
      ipcMain.handle('browser:discover-browser-extensions', () =>
        browserExtensionOps.discoverBrowserExtensions()
      )
      ipcMain.handle('browser:import-extension', (_, extPath: string) =>
        browserExtensionOps.importExtension(extPath)
      )
      ipcMain.handle('browser:activate-extension', (_, extensionId: string) =>
        browserExtensionOps.activateExtension(extensionId)
      )
      ipcMain.handle('browser:get-web-contents-id', (_, viewId: string) =>
        browserViewManager.getWebContentsId(viewId)
      )
      ipcMain.handle(
        'app:get-renderer-zoom-factor',
        () => mainWindow?.webContents.zoomFactor ?? null
      )
      ipcMain.handle('window:get-content-bounds', () => mainWindow?.getContentBounds() ?? null)
      ipcMain.handle('window:get-display-scale-factor', () => {
        if (!mainWindow || mainWindow.isDestroyed()) return null
        return screen.getDisplayMatching(mainWindow.getBounds()).scaleFactor
      })
      ipcMain.handle('browser:get-url', (_, viewId: string) => browserViewManager.getUrl(viewId))
      // Full view state — `isLoading`, `domReady`, `hasLoadedRealPage`. The URL
      // alone is not a load-completion signal: it updates at navigation COMMIT,
      // strictly before the document parses, so a test that polls the URL and
      // then reads page state is racing the parser. This exposes the same
      // snapshot the renderer subscribes to, so specs can wait on the real one.
      ipcMain.handle('browser:get-state', (_, viewId: string) =>
        browserViewManager.getStateSnapshot(viewId)
      )
      ipcMain.handle('browser:get-bounds', (_, viewId: string) =>
        browserViewManager.getBounds(viewId)
      )
      ipcMain.handle('browser:get-zoom-factor', (_, viewId: string) =>
        browserViewManager.getZoomFactor(viewId)
      )
      ipcMain.handle(
        'browser:test-dispatch-mouse-click',
        (_event, viewId: string, point: { x?: unknown; y?: unknown }, modifiers?: unknown) => {
          const x = typeof point?.x === 'number' ? point.x : NaN
          const y = typeof point?.y === 'number' ? point.y : NaN
          if (!Number.isFinite(x) || !Number.isFinite(y)) return false

          const normalizedModifiers = Array.isArray(modifiers)
            ? modifiers.filter(
                (modifier): modifier is 'shift' | 'control' | 'alt' | 'meta' =>
                  modifier === 'shift' ||
                  modifier === 'control' ||
                  modifier === 'alt' ||
                  modifier === 'meta'
              )
            : []

          return browserViewManager.dispatchMouseClick(viewId, { x, y }, normalizedModifiers)
        }
      )
      ipcMain.handle(
        'browser:test-dispatch-create-task-from-link',
        (_event, viewId: string, payload: { url?: unknown; linkText?: unknown }) => {
          const url = typeof payload?.url === 'string' ? payload.url : ''
          if (!/^https?:\/\//i.test(url)) return false
          const linkText = typeof payload?.linkText === 'string' ? payload.linkText : undefined
          return browserViewManager.emitCreateTaskFromLinkForView(viewId, {
            url,
            linkText,
            source: 'modified-link-click'
          })
        }
      )
      ipcMain.handle(
        'browser:test-run-link-context-menu-action',
        (
          _event,
          viewId: string,
          payload: { linkURL?: unknown; linkText?: unknown },
          action: unknown
        ) => {
          const linkURL = typeof payload?.linkURL === 'string' ? payload.linkURL : ''
          const linkText = typeof payload?.linkText === 'string' ? payload.linkText : ''
          if (
            action !== 'create-task-from-link' &&
            action !== 'open-link-in-new-tab' &&
            action !== 'copy-link' &&
            action !== 'open-link-externally'
          ) {
            return false
          }
          return browserViewManager.runLinkContextMenuAction(viewId, { linkURL, linkText }, action)
        }
      )
      ipcMain.handle('browser:get-all-view-ids', () => browserViewManager.getAllViewIds())
      ipcMain.handle('browser:get-views-for-task', (_, taskId: string) =>
        browserViewManager.getViewsForTask(taskId)
      )
      ipcMain.handle('browser:list-views', () => browserViewManager.listViews())
      ipcMain.handle('browser:is-focused', (_, viewId: string) =>
        browserViewManager.isFocused(viewId)
      )
      ipcMain.handle('browser:get-actual-native-bounds', (_, viewId: string) =>
        browserViewManager.getActualNativeBounds(viewId)
      )
      ipcMain.handle('browser:is-all-hidden', () => browserViewManager.isAllHidden())
      ipcMain.handle('browser:get-view-visible', (_, viewId: string) =>
        browserViewManager.getViewVisible(viewId)
      )
      ipcMain.handle('browser:is-view-natively-visible', (_, viewId: string) =>
        browserViewManager.isViewNativelyVisible(viewId)
      )
      ipcMain.handle('browser:get-partition', (_, viewId: string) =>
        browserViewManager.getPartition(viewId)
      )
      ipcMain.handle('browser:get-native-child-view-count', () =>
        browserViewManager.getNativeChildViewCount()
      )
      ipcMain.handle('browser:is-locked', (_, viewId: string) =>
        browserViewManager.isLocked(viewId)
      )
    }

    // The process-manager runtime lives in the SIDE-CAR (composition.ts). The
    // remote-mode branch that used to init it here ran against the LOCAL database,
    // which in remote mode holds nothing — no processes to restart, so it could
    // only ever be a no-op with a connection attached. The remote hub runs its own.
    logBoot('process manager owned by the hub')

    // Reset all main-process state + DB for test isolation (Playwright only)
    if (isPlaywright) {
      ipcMain.handle('app:reset-for-test', async () => {
        // 1. Kill running processes
        killAllPtys()
        killAllChatTransports()
        killAllProcesses()

        // 2. Stop timers
        if (linearSyncPoller) {
          clearInterval(linearSyncPoller)
          linearSyncPoller = null
        }
        if (discoveryPoller) {
          clearInterval(discoveryPoller)
          discoveryPoller = null
        }

        // 3. Local cutover (slice 9): KEEP the host capability + REST servers up
        // on their stable ports — the respawned side-car (step 8) reconnects to
        // them via its fixed env URLs. Stopping them here would strand the
        // restarted side-car. Remote mode: nothing was started, nothing to stop.

        // 4. Close file watchers
        closeAllWatchers()
        closeArtifactWatcher()
        closeGitWatcher()

        // 5. Clear registries + flags + browser view manager
        clearBrowserRegistry()
        resetSyncFlags()
        browserViewManager.reset()
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.zoomLevel = 0
          void artifactDevicePreviews?.hostZoomChanged()
          clientEvents.emit('zoom-factor-changed', mainWindow.webContents.zoomFactor)
        }

        // 6. Clear oauth state
        oauthCallbackQueue.length = 0
        oauthCallbackWaiters.clear()

        // 7. Full reset IN the side-car: stop every agent/process (awaiting exits),
        // drop + re-migrate, seed the e2e baseline (onboarding done, `manual` agent
        // startup), and re-read every runtime cache — `resetForTest` in the hub's
        // composition. It used to restart the whole side-car here instead: ~550ms
        // per spec plus a computer re-dial, and agents running on the computer
        // survived the restart and leaked into later specs.
        //
        // Fallback: a side-car that cannot answer (a spec SIGKILLed it, or it is
        // wedged) gets the old restart, then the in-process reset. Remote mode has
        // no local side-car and never reaches the restart.
        try {
          await devReset()
        } catch (err) {
          if (isRemoteMode || !sidecarServerHandle) throw err
          console.warn('[reset-for-test] in-process reset failed, restarting side-car:', err)
          await sidecarServerHandle.restart()
          await sidecarServerHandle.waitForReady()
          await devReset()
        }
        // Client store is unaffected by the schema rebuild, but re-read anyway so
        // any test that rewrote it takes effect. Shortcut overrides live here now, not
        // in the hub DB the reset wipes: clear them too, so one spec's rebinds never
        // leak into the next (the adoption marker stays — no re-copy from the hub).
        clientSettings = await updateClientSettings({ customShortcuts: {} }, clientRoot)
        currentOverrides = readShortcutOverrides()
        buildAppMenu(currentOverrides)
        clientSettingsChanged()

        // 8. The computer connection normally survives (the reset keeps the gateway
        // and the `computers` rows), so this resolves at once. It still guards the
        // fallback restart and any spec that bounced the computer: return only once
        // a computer is usable — anything spawned before that resolves none.
        // Event-driven hub side. A computer-less worker (`SLAYZONE_E2E_NO_COMPUTER`)
        // has no handle and skips it. Not fatal on timeout.
        if (!isRemoteMode && localComputerHandle) {
          const r = (await devAwaitUsableComputer()) as { usable?: boolean } | null
          if (!r?.usable) console.warn('[reset-for-test] no usable computer after reset')
        }

        return { ok: true }
      })

      // E2E test bridges. Cheap, read-only. Gated to Playwright so they cannot
      // be invoked from a production renderer.
      ipcMain.handle('e2e:get-env', (_e, keys: string[]) => {
        if (!Array.isArray(keys)) return {}
        const out: Record<string, string | undefined> = {}
        for (const k of keys) out[k] = process.env[k]
        return out
      })
      ipcMain.handle('e2e:get-mcp-port', async () => {
        // Post-cutover the discoverable backend (CLI + agent-hooks + external
        // MCP) is the SIDE-CAR — production agents spawned by the side-car PTY
        // get its port. The host's __serverPort is only the reverse-proxy target.
        if (isRemoteMode) return (globalThis as Record<string, unknown>).__serverPort ?? null
        try {
          const handle = await sidecarHandlePromise
          await handle.waitForReady()
          return handle.getPort() ?? null
        } catch {
          return (globalThis as Record<string, unknown>).__serverPort ?? null
        }
      })
      // Spy/stub a HOST AppDeps method through the capability bridge. Post-cutover
      // the renderer's `app.*` capability calls route renderer→sidecar→bridge→host
      // getAppDeps()[method] (resolved fresh per invoke), so wrapping the host's
      // entry here records every bridged call. Replaces the old IPC-handler mocks
      // that the renderer abandoned for tRPC in slice 8. Reads at
      // `globalThis.__appDepSpies[method] = { calls, lastArgs }`. Optional
      // `fakeResult` short-circuits the real impl (deterministic/offline).
      ipcMain.handle('e2e:spy-app-dep', async (_e, method: string, fakeResult?: unknown) => {
        const mod = await import('@slayzone/api')
        const deps = mod.getAppDeps() as unknown as Record<string, (...a: unknown[]) => unknown>
        const g = globalThis as Record<string, unknown>
        const spies = (g.__appDepSpies ??= {}) as Record<
          string,
          { calls: number; lastArgs: unknown[] | null }
        >
        spies[method] = { calls: 0, lastArgs: null }
        const original = deps[method]
        deps[method] = (...args: unknown[]) => {
          spies[method].calls += 1
          spies[method].lastArgs = args
          return fakeResult !== undefined ? fakeResult : original?.(...args)
        }
        return { ok: true }
      })
    }

    createWindow()
    logBoot('windows created')
    if (mainWindow) setProcessManagerWindow(mainWindow)

    recordDiagnosticEvent({
      level: 'info',
      source: 'main',
      event: 'app.boot.ready',
      payload: { version: app.getVersion() }
    })

    // PTY stats poller — lazy start/stop via session lifecycle
    const ptyStatsPoller = createStatsPoller(
      () => getPtyPids(),
      (stats) => {
        ptyEvents.emit('stats', stats) // tRPC pty.onStats source
      }
    )
    onSessionChange(() => ptyStatsPoller.ensureStarted())

    if (isPlaywright) {
      ipcMain.handle(
        'processes:create',
        (
          _event,
          projectId: string | null,
          taskId: string | null,
          label: string,
          command: string,
          cwd: string,
          autoRestart: boolean
        ) => createProcess(projectId, taskId, label, command, cwd, autoRestart)
      )
      ipcMain.handle(
        'processes:spawn',
        (
          _event,
          projectId: string | null,
          taskId: string | null,
          label: string,
          command: string,
          cwd: string,
          autoRestart: boolean
        ) => spawnProcess(projectId, taskId, label, command, cwd, autoRestart)
      )
      ipcMain.handle(
        'processes:update',
        (_event, processId: string, updates: Parameters<typeof updateProcess>[1]) =>
          updateProcess(processId, updates)
      )
      ipcMain.handle('processes:stop', (_event, processId: string) => stopProcess(processId))
      ipcMain.handle('processes:remove', (_event, processId: string) => removeProcess(processId))
      ipcMain.handle('processes:restart', (_event, processId: string) => restartProcess(processId))
      ipcMain.handle(
        'processes:listForTask',
        (_event, taskId: string | null, projectId: string | null) => listForTask(taskId, projectId)
      )
      ipcMain.handle('processes:listAll', () => listAllProcesses())
      ipcMain.handle('processes:removeForTask', (_event, taskId: string) => {
        removeTaskProcesses(taskId)
      })
    }

    app.on('activate', function () {
      // On macOS it's common to re-create a window in the app when the
      // dock icon is clicked and there are no other windows open.
      if (quitRequested) {
        quitTrace.step('activate', { windowCount: BrowserWindow.getAllWindows().length })
      }
      if (BrowserWindow.getAllWindows().length === 0) createWindow()
      else presentWindow(mainWindow)
    })
  })
  .catch((error) => {
    console.error('[boot] whenReady failed:', error)
  })

// Quit when all windows are closed, except on macOS. There, it's common
// for applications and their menu bar to stay active until the user quits
// explicitly with Cmd + Q.
// Block external app protocol launches from any WebContents.
// 'webview' type: the webview guest pages.
// 'window' type: popup windows created by webviews with allowpopups="true".
// Both need guards because allowpopups popups are type 'window', not 'webview'.
let _chromeUa = ''
let _chromiumVersion = ''
const _uaPlatform =
  process.platform === 'darwin' ? 'macOS' : process.platform === 'win32' ? 'Windows' : 'Linux'
const _uaPlatformVersion =
  process.platform === 'darwin' ? '14.0.0' : process.platform === 'win32' ? '10.0.0' : '6.0.0'
const isBlockedScheme = (url: string) => isBlockedExternalProtocolUrl(url)
const webviewDesktopHandoffPolicy = new Map<number, DesktopHandoffPolicy>()
const webviewDesktopHandoffPolicyCleanupRegistered = new Set<number>()

// Webview shortcut state lifted to module scope so webviewOps owns it.
const registeredWebviews = new Set<number>()
const keyboardPassthroughWebviews = new Set<number>()
// Shortcut stream for DOM `<webview>` keyboard handling (→ the browser host's
// `webview-shortcut` event).
const webviewEvents = new EventEmitter() as EventEmitter & {
  on(
    event: 'shortcut',
    listener: (payload: { webviewId: number; key: string; shift: boolean }) => void
  ): EventEmitter
  off(event: string, listener: (...args: unknown[]) => void): EventEmitter
}

// Shared webview ops — single impl behind the client-local browser host
// (`webview.*`) and the `webview:*` IPC handlers.
const webviewOps = {
  closeDevTools: (webviewId: number) => {
    const wc = browserAccessibleContentsFromId(webviewId)
    if (!wc) return false
    if (wc.isDevToolsOpened()) wc.closeDevTools()
    return true
  },
  isDevToolsOpened: (webviewId: number) => {
    const wc = browserAccessibleContentsFromId(webviewId)
    if (!wc) return false
    return wc.isDevToolsOpened()
  },
  disableDeviceEmulation: (webviewId: number) => {
    const wc = browserAccessibleContentsFromId(webviewId)
    if (!wc) return false
    wc.disableDeviceEmulation()
    wc.setUserAgent(_chromeUa)
    return true
  },
  // Browser-host subscribers receive browser-tab shortcuts via webviewEvents.
  registerShortcuts: (webviewId: number) => {
    if (registeredWebviews.has(webviewId)) return
    const wc = browserAccessibleContentsFromId(webviewId)
    if (!wc) return
    registeredWebviews.add(webviewId)
    wc.on('before-input-event', (e, input) => {
      if (keyboardPassthroughWebviews.has(webviewId)) return
      if (input.type !== 'keyDown') return
      if (!(input.control || input.meta)) return
      // Cmd/Ctrl+1-9 for tab switching, T/A/D/L reserved for panel actions
      if (/^[1-9tadl]$/i.test(input.key)) {
        e.preventDefault()
        const key = input.key.toLowerCase()
        const shift = Boolean(input.shift)
        webviewEvents.emit('shortcut', { webviewId, key, shift })
      }
    })
    wc.on('destroyed', () => {
      registeredWebviews.delete(webviewId)
      keyboardPassthroughWebviews.delete(webviewId)
    })
  },
  setKeyboardPassthrough: (webviewId: number, enabled: boolean) => {
    if (!enabled) keyboardPassthroughWebviews.delete(webviewId)
    else if (browserAccessibleContentsFromId(webviewId)) keyboardPassthroughWebviews.add(webviewId)
  },
  setDesktopHandoffPolicy: (webviewId: number, policy: DesktopHandoffPolicy | null) => {
    const wc = browserAccessibleContentsFromId(webviewId)
    if (!wc || wc.getType() !== 'webview') return false
    if (policy === null) {
      webviewDesktopHandoffPolicy.delete(webviewId)
      return true
    }
    const protocol = normalizeDesktopProtocol(policy.protocol)
    if (!protocol) {
      webviewDesktopHandoffPolicy.delete(webviewId)
      return false
    }
    const hostScope = normalizeDesktopHostScope(policy.hostScope) ?? undefined
    webviewDesktopHandoffPolicy.set(webviewId, hostScope ? { protocol, hostScope } : { protocol })
    if (!webviewDesktopHandoffPolicyCleanupRegistered.has(webviewId)) {
      webviewDesktopHandoffPolicyCleanupRegistered.add(webviewId)
      wc.once('destroyed', () => {
        webviewDesktopHandoffPolicy.delete(webviewId)
        webviewDesktopHandoffPolicyCleanupRegistered.delete(webviewId)
      })
    }
    return true
  },
  openDevToolsBottom: async (webviewId: number, options?: { probe?: boolean }) => {
    const wc = browserAccessibleContentsFromId(webviewId)
    if (!wc) {
      console.warn('[webview:open-devtools-bottom] missing/destroyed webContents', { webviewId })
      return false
    }
    const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))
    const waitForEvent = (event: 'devtools-opened' | 'devtools-closed', timeoutMs = 500) =>
      new Promise<boolean>((resolve) => {
        const emitter = wc as unknown as NodeJS.EventEmitter
        let settled = false
        const handler = () => {
          if (settled) return
          settled = true
          clearTimeout(timer)
          resolve(true)
        }
        const timer = setTimeout(() => {
          if (settled) return
          settled = true
          emitter.removeListener(event, handler)
          resolve(false)
        }, timeoutMs)
        emitter.once(event, handler)
      })
    const attempts: Array<{
      mode: 'bottom' | 'right' | 'undocked' | 'detach'
      activate: boolean
      before: boolean
      after: boolean
      openedEvent: boolean
      elapsedMs: number
      error?: string
    }> = []
    const variants: Array<{ mode: 'bottom' | 'right' | 'undocked' | 'detach'; activate: boolean }> =
      [
        { mode: 'bottom', activate: false },
        { mode: 'bottom', activate: true },
        { mode: 'right', activate: false },
        { mode: 'right', activate: true },
        { mode: 'undocked', activate: false },
        { mode: 'undocked', activate: true },
        { mode: 'detach', activate: false },
        { mode: 'detach', activate: true }
      ]
    for (const variant of variants) {
      if (!isBrowserAccessibleContents(wc)) return false
      try {
        if (wc.isDevToolsOpened()) {
          wc.closeDevTools()
          await waitForEvent('devtools-closed', 300)
        }
      } catch {
        // continue probing
      }
      await wait(50)
      if (!isBrowserAccessibleContents(wc)) return false
      const before = wc.isDevToolsOpened()
      let error: string | undefined
      const startedAt = Date.now()
      let openedEvent = false
      try {
        const openedPromise = waitForEvent('devtools-opened', 700)
        wc.openDevTools({ mode: variant.mode, activate: variant.activate })
        openedEvent = await openedPromise
      } catch (err) {
        error = err instanceof Error ? err.message : String(err)
      }
      await wait(80)
      if (!isBrowserAccessibleContents(wc)) return false
      const after = wc.isDevToolsOpened()
      const elapsedMs = Date.now() - startedAt
      attempts.push({
        mode: variant.mode,
        activate: variant.activate,
        before,
        after,
        openedEvent,
        elapsedMs,
        ...(error ? { error } : {})
      })
      if (!options?.probe && after) {
        console.log('[webview:open-devtools-bottom] selected variant', {
          webviewId,
          mode: variant.mode,
          activate: variant.activate,
          openedEvent,
          elapsedMs
        })
        return true
      }
    }
    if (options?.probe) {
      return { ok: true, webviewId, type: wc.getType(), attempts }
    }
    console.warn('[webview:open-devtools-bottom] failed to open', { webviewId, attempts })
    return wc.isDevToolsOpened()
  },
  openDevToolsDetached: async (webviewId: number) => {
    const wc = browserAccessibleContentsFromId(webviewId)
    if (!wc) {
      console.warn('[webview:open-devtools-detached] missing/destroyed webContents', { webviewId })
      return false
    }
    const emitter = wc as unknown as NodeJS.EventEmitter
    const waitForOpened = (timeoutMs = 1000) =>
      new Promise<boolean>((resolve) => {
        let settled = false
        const handler = () => {
          if (settled) return
          settled = true
          clearTimeout(timer)
          resolve(true)
        }
        const timer = setTimeout(() => {
          if (settled) return
          settled = true
          emitter.removeListener('devtools-opened', handler)
          resolve(false)
        }, timeoutMs)
        emitter.once('devtools-opened', handler)
      })
    try {
      if (wc.isDevToolsOpened()) wc.closeDevTools()
      const openedPromise = waitForOpened()
      wc.openDevTools({ mode: 'detach', activate: true })
      const opened = await openedPromise
      if (!isBrowserAccessibleContents(wc)) return false
      if (opened) return true
      return wc.isDevToolsOpened()
    } catch (err) {
      console.warn('[webview:open-devtools-detached] failed', {
        webviewId,
        err: err instanceof Error ? err.message : String(err)
      })
      return false
    }
  },
  enableDeviceEmulation: (
    webviewId: number,
    params: {
      screenSize: { width: number; height: number }
      viewSize: { width: number; height: number }
      deviceScaleFactor: number
      screenPosition: 'mobile' | 'desktop'
      userAgent?: string
    }
  ) => {
    const wc = browserAccessibleContentsFromId(webviewId)
    if (!wc) return false
    wc.enableDeviceEmulation({
      screenPosition: params.screenPosition,
      screenSize: params.screenSize,
      viewSize: params.viewSize,
      deviceScaleFactor: params.deviceScaleFactor,
      viewPosition: { x: 0, y: 0 },
      scale: 1
    })
    if (params.userAgent) wc.setUserAgent(params.userAgent)
    return true
  }
}

// Protocol-blocking script injected into the webview main world.
// NOTE: session.registerPreloadScript runs in an isolated world and can't override page globals,
// so we also execute this same script in the page main world via webContents.executeJavaScript.
const WEBVIEW_INIT_SCRIPT = WEBVIEW_DESKTOP_HANDOFF_SCRIPT

app.on('web-contents-created', (_, wc) => {
  // Input main itself receives — no page can forge it (panel-link-bridge.ts).
  wc.on('input-event', (_event, input) => panelGestures.noteInput(wc.id, input.type))
  wc.once('destroyed', () => {
    panelGestures.forget(wc.id)
    userLocalAccess.forget(wc.id)
  })
  // Artifact device previews have a dedicated partition. Browser-panel guests
  // keep the panel's marker header and network policy.
  wc.on('will-attach-webview', (event, preferences, params) => {
    const partition = params.partition
    if (!isBrowserAccessibleContents(wc) || (partition && isHumanSignInPartition(partition))) {
      event.preventDefault()
      return
    }
    if (!partition) return
    if (partition === ARTIFACT_DEVICE_PARTITION) {
      if (!artifactDevicePreviews?.prepare(preferences, params.src)) event.preventDefault()
      return
    }
    try {
      ensurePanelPartition?.(partition)
    } catch {
      event.preventDefault()
    }
  })
  wc.on('did-attach-webview', (_event, guest) => {
    if (artifactDevicePreviews?.attach(wc, guest)) attachDocumentPreviewShortcuts(guest, wc)
  })
  // No page can veto its unload: Electron has no dialog for it, so a veto silently
  // cancels the close — and an app quit with it (see lifecycle/unload-veto.ts).
  overrideUnloadVetoes(wc, {
    isQuitting: () => quitRequested,
    record: ({ contentsType, duringQuit }) =>
      recordDiagnosticEvent({
        level: duringQuit ? 'warn' : 'info',
        source: 'main',
        event: 'app.unload_veto_overridden',
        payload: { contentsType, duringQuit }
      })
  })

  // Handoff blocking helpers — check policy map at invocation time (lazy guard).
  // Works for both legacy <webview> and WCV-managed views because both populate
  // webviewDesktopHandoffPolicy via their respective paths.
  const isLoopbackHandoffUrl = (url: string): boolean => {
    const desktopHandoffPolicy = webviewDesktopHandoffPolicy.get(wc.id)
    if (!desktopHandoffPolicy) return false
    if (!isLoopbackUrl(url)) return false
    const hostScope = normalizeDesktopHostScope(desktopHandoffPolicy.hostScope)
    if (isLoopbackHost(hostScope)) return false
    return true
  }

  const shouldBlockDesktopHandoffUrl = (url: string): boolean => {
    if (isLoopbackHandoffUrl(url)) return true
    const desktopHandoffPolicy = webviewDesktopHandoffPolicy.get(wc.id)
    if (!desktopHandoffPolicy) return false
    return isEncodedDesktopHandoffUrl(url, desktopHandoffPolicy)
  }

  const isWebviewOrHasPolicy = () =>
    wc.getType() === 'webview' || webviewDesktopHandoffPolicy.has(wc.id)

  // Handoff hardening: legacy webviews + WCV views with policies.
  // setWindowOpenHandler for legacy webviews only — WCV views get their handler from the manager.
  if (wc.getType() === 'webview') {
    wc.setWindowOpenHandler((details) => {
      if (webviewDesktopHandoffPolicy.has(wc.id)) return { action: 'deny' }
      // An untrusted session's page never gets a top-level window of its own.
      if (isUntrustedPanelSession(wc.session)) return { action: 'deny' }
      if (details.disposition === 'new-window' && /^https?:\/\//i.test(details.url)) {
        return {
          action: 'allow',
          overrideBrowserWindowOptions: {
            autoHideMenuBar: true
          }
        }
      }
      return { action: 'deny' }
    })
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
  }

  // Frame navigation guard + handoff hardening — applies to both webview and WCV with policy.
  // Listeners check policy lazily at invocation time, so policy can be set after creation.
  wc.on('will-frame-navigate', (event) => {
    if (!isWebviewOrHasPolicy()) return
    if (isBlockedScheme(event.url) || shouldBlockDesktopHandoffUrl(event.url)) {
      event.preventDefault()
    }
  })

  let spoofingReady = false
  let spoofingPending = false
  const ensureDesktopHandoffSpoofing = async () => {
    if (spoofingReady || spoofingPending) return
    spoofingPending = true
    try {
      if (!wc.debugger.isAttached()) wc.debugger.attach('1.3')
      await wc.debugger.sendCommand('Emulation.setUserAgentOverride', {
        userAgent: _chromeUa,
        userAgentMetadata: {
          brands: [
            { brand: 'Google Chrome', version: _chromiumVersion },
            { brand: 'Chromium', version: _chromiumVersion },
            { brand: 'Not_A Brand', version: '8' }
          ],
          fullVersionList: [
            { brand: 'Google Chrome', version: `${_chromiumVersion}.0.0.0` },
            { brand: 'Chromium', version: `${_chromiumVersion}.0.0.0` },
            { brand: 'Not_A Brand', version: '8.0.0.0' }
          ],
          mobile: false,
          platform: _uaPlatform,
          platformVersion: _uaPlatformVersion,
          architecture: process.arch === 'arm64' ? 'arm' : 'x86',
          model: '',
          bitness: '64'
        }
      })
      spoofingReady = true
    } catch {
      spoofingReady = false
    } finally {
      spoofingPending = false
    }
  }

  const maybeApplyDesktopHandoffHardening = () => {
    const desktopHandoffPolicy = webviewDesktopHandoffPolicy.get(wc.id)
    if (!desktopHandoffPolicy) return
    void ensureDesktopHandoffSpoofing()
    wc.mainFrame?.executeJavaScript(WEBVIEW_INIT_SCRIPT).catch(() => {
      // The frame can navigate away or be torn down between the check above and
      // the inject; the next did-start-navigation/did-navigate re-applies it, so
      // a failed inject is not worth surfacing.
    })
  }

  wc.on('did-start-navigation', (_event, _navigationUrl, _isInPlace, isMainFrame) => {
    if (!isMainFrame) return
    if (!isWebviewOrHasPolicy()) return
    maybeApplyDesktopHandoffHardening()
  })
  wc.on('did-navigate', () => {
    if (!isWebviewOrHasPolicy()) return
    maybeApplyDesktopHandoffHardening()
  })
  wc.once('destroyed', () => {
    webviewDesktopHandoffPolicy.delete(wc.id)
    webviewDesktopHandoffPolicyCleanupRegistered.delete(wc.id)
    try {
      if (wc.debugger.isAttached()) wc.debugger.detach()
    } catch {
      // ignore
    }
  })

  // will-navigate: same-frame main navigation (link clicks, window.location, etc.)
  // Covers both webview type AND 'window' type (popup windows spawned by allowpopups webviews).
  wc.on('will-navigate', (event, url) => {
    if (isBlockedScheme(url) || shouldBlockDesktopHandoffUrl(url)) {
      event.preventDefault()
    }
  })
  // will-redirect: server-side HTTP redirects to external app protocols
  wc.on('will-redirect', (event, url) => {
    if (isBlockedScheme(url) || shouldBlockDesktopHandoffUrl(url)) {
      event.preventDefault()
    }
  })
})

app.on('window-all-closed', () => {
  // Electron emits this only while no quit is in progress: during a quit the last
  // window's close leads to will-quit instead. So once the quit drain is done (the
  // re-quit has been issued) and before will-quit, it means Electron dropped the quit
  // underneath us, and on macOS nothing would quit again until the watchdog. Record
  // it and quit again; with no window left, nothing can cancel it. (While the drain
  // still runs, the drain gate's own re-quit is still to come.)
  if (quitRequested && quitDrainGate.isDrainComplete() && !willQuitTailStarted) {
    quitTrace.step('window-all-closed.quit-lost')
    try {
      recordDiagnosticEvent({
        level: 'warn',
        source: 'main',
        event: 'app.quit_lost',
        message: 'All windows closed but the quit was no longer in progress; quitting again.',
        payload: quitTrace.snapshot()
      })
    } catch {
      /* diagnostics unavailable — the re-quit below still runs */
    }
    app.quit()
    return
  }
  if (process.platform !== 'darwin' || isViteDev) {
    app.quit()
  }
})

/** Set by the renderer while a quit would interrupt work (`app:set-quit-guard`). */
let quitGuardMessage: string | null = null

app.on('before-quit', (event) => {
  // Work a quit would interrupt: ask first. Quit anyway → the guard is lifted and the
  // quit goes on (the work resumes at the next start); Cancel → nothing happens.
  if (quitGuardMessage && !quitRequested) {
    event.preventDefault()
    const message = quitGuardMessage
    const parent = mainWindow && !mainWindow.isDestroyed() ? mainWindow : null
    const ask = parent
      ? dialog.showMessageBox(parent, {
          type: 'warning',
          buttons: ['Cancel', 'Quit anyway'],
          defaultId: 0,
          cancelId: 0,
          message: 'Quit SlayZone?',
          detail: message
        })
      : dialog.showMessageBox({
          type: 'warning',
          buttons: ['Cancel', 'Quit anyway'],
          defaultId: 0,
          cancelId: 0,
          message: 'Quit SlayZone?',
          detail: message
        })
    void ask.then(({ response }) => {
      if (response !== 1) return
      quitGuardMessage = null
      app.quit()
    })
    return
  }
  // From the first quit request on, a hub/computer that exits stays down: the
  // drain below can take seconds, and a respawn in that window outlives a quit
  // that stalls (see QUIT_WATCHDOG_MS).
  if (!quitRequested) {
    for (const win of BrowserWindow.getAllWindows()) traceWindowForQuit(win)
    app.on('browser-window-created', (_event, win) => {
      quitTrace.step('window.created', { windowId: win.id })
      traceWindowForQuit(win)
    })
  }
  quitRequested = true
  // A staged bundle-id move starts now: the watchdog's app.exit below skips will-quit.
  onQuitCommitted()
  sidecarServerHandle?.suspendRestarts()
  localComputerHandle?.suspendRestarts()
  if (!quitWatchdog) {
    quitWatchdog = setTimeout(() => {
      console.error(
        `[main] quit did not reach will-quit within ${QUIT_WATCHDOG_MS}ms — forcing exit`
      )
      try {
        recordDiagnosticEvent({
          level: 'error',
          source: 'main',
          event: 'app.quit_watchdog_fired',
          message: `Quit did not complete within ${QUIT_WATCHDOG_MS}ms; forced exit.`,
          payload: {
            drainComplete: quitDrainGate.isDrainComplete(),
            ...quitTrace.snapshot(),
            openWindows: describeOpenWindowsForQuit()
          }
        })
      } catch {
        /* diagnostics unavailable — the console error above still records it */
      }
      // app.exit skips will-quit, so remove open downloads' partials, and reap the
      // children here.
      abortAllSaveTargetsNow()
      // Reap the hub and the
      // computer (bounded), THEN flush (bounded) — as will-quit does — so a missed
      // reap's *.quit_reap_failed event is still in the queue the flush writes,
      // along with the watchdog event above.
      void reapSupervisedChildrenForQuit()
        .then(() =>
          drainDiagnosticsForQuit({
            stop: stopDiagnostics,
            closeDb: closeDiagnosticsDatabase,
            timeoutMs: QUIT_DIAGNOSTICS_DRAIN_MS
          })
        )
        .finally(() => app.exit(1))
    }, QUIT_WATCHDOG_MS)
  }
  if (quitDrainGate.onBeforeQuit() === 'hold') event.preventDefault()
})

// Clean up database connection and active processes before quitting
app.on('will-quit', (event) => {
  // Cleared on both passes: the re-quit below runs before-quit again, which re-arms it.
  if (quitWatchdog) clearTimeout(quitWatchdog)
  quitWatchdog = null
  if (willQuitTailStarted) return
  willQuitTailStarted = true
  quitTrace.step('will-quit')
  // Hold the quit for the async diagnostics tail, then quit again (not app.exit,
  // which would skip the `quit` event other listeners rely on).
  event.preventDefault()
  oauthCallbackQueue.length = 0
  oauthCallbackWaiters.clear()
  if (linearSyncPoller) {
    clearInterval(linearSyncPoller)
    linearSyncPoller = null
  }
  if (discoveryPoller) {
    clearInterval(discoveryPoller)
    discoveryPoller = null
  }
  bridgeCleanup?.()
  // Signal the hub and the computer now; the tail below waits for both (bounded).
  const childrenReaped = reapSupervisedChildrenForQuit()
  // Record completion BEFORE closing diagnostics DB; a row written here is the last
  // event of the session and proves the chain ran.
  recordDiagnosticEvent({
    level: 'info',
    source: 'main',
    event: 'app.will-quit.complete',
    payload: { version: app.getVersion(), ...quitTrace.snapshot() }
  })
  closeArtifactWatcher()
  closeGitWatcher()
  // Reap the hub and the computer, THEN flush, THEN close: the process must not
  // exit under a live child, and a reap that misses its deadline records an event
  // the flush has to carry. Unawaited, the close overtook the flush and lost the
  // queue's tail, the canary above included.
  void childrenReaped
    .then(() =>
      drainDiagnosticsForQuit({
        stop: stopDiagnostics,
        closeDb: closeDiagnosticsDatabase,
        timeoutMs: QUIT_DIAGNOSTICS_DRAIN_MS
      })
    )
    .finally(() => {
      // Sentinel last: presence on next boot ⇒ clean shutdown reached this line.
      // Pure fs (no DB needed), so survives any prior close failure.
      writeCleanShutdownSentinel()
      app.quit()
    })
})

// In this file you can include the rest of your app's specific main process
// code. You can also put them in separate files and require them here.

/** `SLAYZONE_E2E_HUB_PORT` (Playwright only): a valid port, else none (OS-assigned). */
function e2eHubPort(): number | undefined {
  const port = Number(process.env.SLAYZONE_E2E_HUB_PORT)
  return Number.isInteger(port) && port >= 1024 && port <= 65535 ? port : undefined
}
