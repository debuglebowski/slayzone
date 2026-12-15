import { app, BrowserWindow, session, webContents } from 'electron'
import { basename, join } from 'node:path'

const PERSISTENT_PREFIX = 'persist:'
const PILOT_PARTITION_NAME = 'human-sign-in'
export const PILOT_SIGN_IN_PARTITION = `${PERSISTENT_PREFIX}${PILOT_PARTITION_NAME}`
const RESERVED_STORAGE_NAMES = new Set([PILOT_PARTITION_NAME, 'launch-browser'])
const protectedSessions = new WeakSet<Electron.Session>()
const protectedStoragePaths = new Set<string>()

export interface HumanSignInContext {
  session: Electron.Session
  createWindow(options?: Electron.BrowserWindowConstructorOptions): Electron.BrowserWindow
  owns(contents: Pick<Electron.WebContents, 'session'>): boolean
}

const contexts = new WeakMap<Electron.Session, HumanSignInContext>()

function reservedStoragePath(name: string): string {
  // Electron places persistent named partitions below sessionData/Partitions.
  return join(app.getPath('sessionData'), 'Partitions', name)
}

export function onePasswordPilotDataRoot(): string | null {
  return process.platform === 'darwin'
    ? join(app.getPath('appData'), 'SlayZone 1Password Pilot')
    : null
}

export function privateBrowserExtensionsPath(): string {
  return join(app.getPath('userData'), 'Private Browser Extensions')
}

export function isHumanSignInPartition(partition: string): boolean {
  return (
    partition.startsWith(PERSISTENT_PREFIX) &&
    RESERVED_STORAGE_NAMES.has(partition.slice(PERSISTENT_PREFIX.length).toLowerCase())
  )
}

export function isHumanSignInSession(sess: Electron.Session): boolean {
  if (protectedSessions.has(sess)) return true
  // Keep the reserved partitions private even if a future main-process caller
  // creates one directly. An ordinary browser lookup never opens either partition.
  const path = sess.storagePath
  if (!path) return false
  const name = basename(path)
  return RESERVED_STORAGE_NAMES.has(name) && path === reservedStoragePath(name)
}

/** Resolve the extension shim's explicit partition references. The shim handles self separately. */
export function resolveBrowserExtensionPartition(partition: string): Electron.Session {
  const target = isHumanSignInPartition(partition) ? null : session.fromPartition(partition)
  if (!target || isHumanSignInSession(target)) {
    throw new Error('Extension toolbar calls cannot target a private browser session.')
  }
  return target
}

export function isHumanSignInContents(contents: Pick<Electron.WebContents, 'session'>): boolean {
  return isHumanSignInSession(contents.session)
}

export function isBrowserAccessibleContents(
  contents: Electron.WebContents | null | undefined
): contents is Electron.WebContents {
  return !!contents && !contents.isDestroyed() && !isHumanSignInContents(contents)
}

export function browserAccessibleContentsFromId(id: number): Electron.WebContents | null {
  const contents = webContents.fromId(id)
  return isBrowserAccessibleContents(contents) ? contents : null
}

export function humanSignInStorageRoots(): readonly string[] {
  const roots = new Set([...RESERVED_STORAGE_NAMES].map(reservedStoragePath))
  roots.add(privateBrowserExtensionsPath())
  for (const path of protectedStoragePaths) roots.add(path)
  const pilotRoot = onePasswordPilotDataRoot()
  if (pilotRoot) roots.add(pilotRoot)
  return [...roots]
}

function humanWebPreferences(sess: Electron.Session): Electron.WebPreferences {
  return {
    session: sess,
    sandbox: true,
    nodeIntegration: false,
    contextIsolation: true,
    devTools: false,
    webviewTag: false
  }
}

export function onePasswordStartupPolicy(isViteDev: boolean) {
  const macOS = process.platform === 'darwin'
  const isPlaywright = process.env.PLAYWRIGHT === '1'
  const devOnePassword = macOS && isViteDev && process.env.SLAYZONE_DEV_1PASSWORD === '1'

  return {
    addDevDebuggingPort: !app.isPackaged && !isPlaywright && !devOnePassword,
    enableOnePassword: macOS && !isPlaywright && (app.isPackaged || devOnePassword)
  }
}

export function humanSignInUnavailableReason(): string | null {
  if (process.env.PLAYWRIGHT === '1') return 'Human sign-in is unavailable under Playwright.'
  if (
    ['remote-debugging-port', 'remote-debugging-pipe'].some((flag) =>
      app.commandLine.hasSwitch(flag)
    )
  ) {
    return 'Human sign-in is unavailable with remote debugging enabled.'
  }
  return null
}

/** Mark an app-owned session before creating its first WebContents, including in dev/test. */
export function registerHumanSignInSession(sess: Electron.Session): void {
  if (protectedSessions.has(sess)) return
  protectedSessions.add(sess)
  if (sess.storagePath) protectedStoragePaths.add(sess.storagePath)
}

/** Create or reuse the sign-in context for a private persistent session. */
export function createHumanSignInContext({
  enabled,
  session: providedSession
}: {
  enabled: boolean
  session?: Electron.Session
}): HumanSignInContext | null {
  if (!enabled) return null
  const unavailable = humanSignInUnavailableReason()
  if (unavailable) throw new Error(unavailable)

  const sess = providedSession ?? session.fromPartition(PILOT_SIGN_IN_PARTITION)
  const existing = contexts.get(sess)
  if (existing) return existing
  if (!sess.storagePath) throw new Error('Human sign-in requires a private persistent session.')
  registerHumanSignInSession(sess)
  app.on('web-contents-created', (_event, contents) => {
    if (contents.session !== sess) return
    contents.on('will-attach-webview', (event) => event.preventDefault())
    contents.setWindowOpenHandler(() => ({
      action: 'allow',
      overrideBrowserWindowOptions: { webPreferences: humanWebPreferences(sess) }
    }))
  })
  const context: HumanSignInContext = {
    session: sess,
    owns: (contents) => contents.session === sess,
    createWindow: (options) =>
      new BrowserWindow({ ...options, webPreferences: humanWebPreferences(sess) })
  }
  contexts.set(sess, context)
  return context
}
