import { readFileSync } from 'node:fs'
import path from 'node:path'
import {
  app,
  BrowserWindow,
  dialog,
  powerMonitor,
  shell,
  autoUpdater as nativeAutoUpdater
} from 'electron'
// electron-updater is CJS. electron-vite v5 outputs ESM for main, and Node's
// CJS→ESM interop doesn't detect Object.defineProperty getters as named exports.
// A default import gives us the raw CJS exports object where the getter works.
import electronUpdater from 'electron-updater'
import { recordDiagnosticEvent } from '@slayzone/diagnostics/server'
import { clientEvents } from './client-events'
import {
  canReplaceApp,
  decideMacUpdate,
  handOverKeychain,
  MAC_BUNDLE_MOVE,
  realMoveHost,
  removeStaleStages,
  startSwap
} from './mac-bundle-move'
import { MacUpdateFlow } from './mac-update-flow'
import { parseAppUpdateYml, ZoneGitHubProvider } from './zone-github-provider'
import { onePasswordTestRoot } from './one-password-pilot-profile'

let isRestarting = false

let autoUpdater: typeof electronUpdater.autoUpdater | null = null
let downloadedVersion: string | null = null
// On macOS, MacUpdater proxies the download to native Squirrel for staging.
// This tracks when Squirrel has finished staging (separate from electron-updater's download).
// quitAndInstall() works immediately when true; if false, MacUpdater waits for Squirrel.
let nativeSquirrelReady = false
let squirrelWaiters: Array<{ resolve: () => void; reject: (err: Error) => void }> = []
// macOS only: decides per download between Squirrel and the bundle-id move.
let macFlow: MacUpdateFlow | null = null

function releasesPage(feed: Record<string, string>): string {
  return `https://github.com/${feed.owner}/${feed.repo}/releases/latest`
}

/**
 * macOS: read the zone-*-mac.yml feed (zone-github-provider.ts) and route each download
 * through MacUpdateFlow (Squirrel, or the one-time move to the new bundle id).
 */
function setUpMac(updater: typeof electronUpdater.autoUpdater): void {
  let feed: Record<string, string> = {}
  try {
    feed = parseAppUpdateYml(
      readFileSync(path.join(process.resourcesPath, 'app-update.yml'), 'utf8')
    )
    if (feed.provider === 'github') {
      updater.setFeedURL({ ...feed, provider: 'custom', updateProvider: ZoneGitHubProvider })
    }
  } catch (err) {
    console.error('[updater] app-update.yml unreadable:', err instanceof Error ? err.message : err)
  }
  updater.autoInstallOnAppQuit = false
  removeStaleStages()
  const host = realMoveHost(process.execPath)
  const logPath = path.join(app.getPath('logs'), 'bundle-move.log')
  macFlow = new MacUpdateFlow({
    decide: (zip) => decideMacUpdate(zip, MAC_BUNDLE_MOVE, host),
    stageWithSquirrel: () => nativeAutoUpdater.checkForUpdates(),
    squirrelStaged: () =>
      nativeSquirrelReady
        ? Promise.resolve()
        : new Promise((resolve, reject) => squirrelWaiters.push({ resolve, reject })),
    quitAndInstall: () => updater.quitAndInstall(false, true),
    canReplaceApp: () => canReplaceApp(host.appPath),
    // Old app first: if the swap fails and the old app stays, it still reads its key.
    handOverKeychain: (move) =>
      handOverKeychain(
        path.join(process.resourcesPath, 'bin', 'keychain-handover'),
        app.getName(),
        [host.appPath, move.stagedApp],
        (line) => console.log(line)
      ),
    startSwap: (move, relaunch) =>
      startSwap({
        pid: process.pid,
        appPath: host.appPath,
        stageDir: move.stageDir,
        stagedApp: move.stagedApp,
        logPath,
        relaunch
      }),
    quit: () => app.quit(),
    askManualReinstall: () => {
      void dialog
        .showMessageBox({
          type: 'info',
          message: 'This update needs a one-time reinstall',
          detail: `SlayZone can't replace itself in ${path.dirname(host.appPath)}. Download the new version and drag it into Applications. Your data stays.`,
          buttons: ['Download', 'Later'],
          defaultId: 0,
          cancelId: 1
        })
        .then(({ response }) => {
          if (response === 0) void shell.openExternal(releasesPage(feed))
        })
    },
    discard: (move) => host.removeDir(move.stageDir),
    error: (message) => sendUpdateStatus({ type: 'error', message }),
    record: (event, payload) => {
      console.log(`[updater] ${event}`, JSON.stringify(payload))
      recordDiagnosticEvent({ level: 'info', source: 'main', event, payload })
    }
  })
}

function getAutoUpdater() {
  if (!autoUpdater) {
    autoUpdater = electronUpdater.autoUpdater
    autoUpdater.autoInstallOnAppQuit = true
    // Propagate errors to renderer so the user sees them, not just the console
    autoUpdater.on('error', (err) => {
      console.error('[updater] error:', err.message)
      sendUpdateStatus({ type: 'error', message: err.message })
    })
    autoUpdater.on('update-available', (info) =>
      console.log('[updater] update available:', info.version)
    )
    autoUpdater.on('download-progress', (p) => {
      BrowserWindow.getAllWindows()[0]?.setProgressBar(p.percent / 100)
      sendUpdateStatus({ type: 'downloading', percent: Math.round(p.percent) })
    })
    autoUpdater.on('update-downloaded', (info) => {
      console.log('[updater] downloaded:', info.version)
      macFlow?.onDownloaded(info.downloadedFile)
      downloadedVersion = info.version
      const win = BrowserWindow.getAllWindows()[0]
      win?.setProgressBar(-1)
      clientEvents.emit('update-status', { type: 'downloaded', version: info.version })
    })

    // On macOS, MacUpdater uses native Squirrel to stage the update after electron-updater
    // finishes downloading. Track native Squirrel readiness independently — MacUpdater.quitAndInstall()
    // only calls app.quit() immediately if squirrelDownloadedUpdate is true, otherwise it registers
    // a listener and waits. Errors from Squirrel propagate via MacUpdater.emit('error') above.
    if (process.platform === 'darwin') {
      nativeAutoUpdater.on('update-downloaded', () => {
        nativeSquirrelReady = true
        console.log('[updater] squirrel: staged and ready to install')
        for (const w of squirrelWaiters) w.resolve()
        squirrelWaiters = []
      })
      nativeAutoUpdater.on('error', (err) => {
        for (const w of squirrelWaiters) w.reject(err)
        squirrelWaiters = []
      })
      setUpMac(autoUpdater)
    }
  }
  return autoUpdater
}

const CHECK_INTERVAL_MS = 60 * 60 * 1000 // 1 hour

/**
 * One background update check. Never throws and never leaves a rejection unhandled:
 * a failed check (offline, DNS, server error, a build without app-update.yml) is
 * already surfaced once by the updater's own 'error' event, so here it is only logged.
 *
 * The boot check used to be `try { checkForUpdatesAndNotify() } catch {}`, whose try
 * sees only a synchronous throw — every failed boot check became an unhandled
 * rejection (`main.unhandled_rejection` on each boot of the 2026-11-03 pilot).
 */
function checkInBackground(label: 'boot' | 'periodic' | 'resume'): void {
  const failed = (err: unknown): void => {
    console.error(`[updater] ${label} check failed:`, err instanceof Error ? err.message : err)
  }
  let check: Promise<unknown>
  try {
    check = getAutoUpdater().checkForUpdatesAndNotify()
  } catch (err) {
    failed(err)
    return
  }
  check.catch(failed)
}

/**
 * The app is quitting for sure (main's before-quit, past the quit guard). Starts a
 * staged bundle-id move, which then runs once this process has exited.
 */
export function onQuitCommitted(): void {
  macFlow?.onQuitCommitted()
}

export function initAutoUpdater(): void {
  if (!app.isPackaged || onePasswordTestRoot()) return
  checkInBackground('boot')
  setInterval(() => {
    console.log('[updater] periodic check')
    checkInBackground('periodic')
  }, CHECK_INTERVAL_MS)

  powerMonitor.on('resume', () => {
    console.log('[updater] resume check')
    checkInBackground('resume')
  })
}

export async function restartForUpdate(): Promise<void> {
  if (isRestarting) return
  isRestarting = true
  try {
    if (!autoUpdater) {
      console.error('[updater] restartForUpdate: autoUpdater not initialized')
      sendUpdateStatus({ type: 'error', message: 'Updater not initialized' })
      return
    }

    recordDiagnosticEvent({
      level: 'info',
      source: 'main',
      event: 'app.update.installing',
      payload: {
        from: app.getVersion(),
        to: downloadedVersion,
        squirrelReady: nativeSquirrelReady,
        platform: process.platform
      }
    })

    if (process.platform === 'darwin') {
      console.log(`[updater] restartForUpdate: squirrelReady=${nativeSquirrelReady}`)
      // If Squirrel hasn't staged yet, MacUpdater.quitAndInstall() will register a listener
      // and quit once staging completes. This is expected — no action needed here.
    }

    recordDiagnosticEvent({
      level: 'info',
      source: 'main',
      event: 'app.update.drain',
      payload: { result: 'skipped-preload-removed' }
    })

    if (macFlow) await macFlow.restart()
    else autoUpdater.quitAndInstall(false, true)
  } catch (err) {
    console.error('[updater] quitAndInstall failed:', err)
    sendUpdateStatus({ type: 'error', message: err instanceof Error ? err.message : String(err) })
  } finally {
    // If quitAndInstall succeeded, process exits and this never matters.
    // If it threw, allow user to retry.
    isRestarting = false
  }
}

function sendUpdateStatus(status: import('@slayzone/types').UpdateStatus): void {
  clientEvents.emit('update-status', status)
}

export async function checkForUpdates(): Promise<void> {
  sendUpdateStatus({ type: 'checking' })

  if (!app.isPackaged || onePasswordTestRoot()) {
    sendUpdateStatus({ type: 'not-available' })
    return
  }

  try {
    const updater = getAutoUpdater()

    // Re-notify renderer of any already-downloaded ver, then continue — newer may exist
    if (downloadedVersion) {
      sendUpdateStatus({ type: 'downloaded', version: downloadedVersion })
    }

    const result = await updater.checkForUpdates()
    if (!result || !result.updateInfo || result.updateInfo.version === app.getVersion()) {
      // Suppress not-available toast if we still have a pending downloaded ver
      if (!downloadedVersion) sendUpdateStatus({ type: 'not-available' })
      return
    }

    // Newer ver — lib downloads, 'update-downloaded' handler notifies renderer
  } catch (err) {
    sendUpdateStatus({ type: 'error', message: err instanceof Error ? err.message : String(err) })
  }
}
