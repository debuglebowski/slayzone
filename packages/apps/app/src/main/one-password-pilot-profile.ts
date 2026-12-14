import { app } from 'electron'
import { existsSync, lstatSync, mkdirSync, realpathSync } from 'node:fs'
import { join } from 'node:path'
import { onePasswordPilotDataRoot } from './human-sign-in-context'

export const ONE_PASSWORD_PILOT_MARKER = 'slayzone-1password-pilot'
export const ONE_PASSWORD_PREVIEW_MARKER = 'slayzone-1password-preview'

function hasBuildMarker(marker: string): boolean {
  return (
    app.isPackaged &&
    typeof process.resourcesPath === 'string' &&
    existsSync(join(process.resourcesPath, marker))
  )
}

export function isOnePasswordPreview(): boolean {
  return hasBuildMarker(ONE_PASSWORD_PREVIEW_MARKER)
}

export function onePasswordTestRoot(): string | null {
  if (!isOnePasswordPreview() && !hasBuildMarker(ONE_PASSWORD_PILOT_MARKER)) return null
  const root = onePasswordPilotDataRoot()
  if (!root) throw new Error('The 1Password test build requires macOS.')
  return root
}

function makePrivateDirectory(path: string): string {
  mkdirSync(path, { mode: 0o700, recursive: true })
  const stat = lstatSync(path)
  if (!stat.isDirectory() || stat.uid !== process.getuid?.() || (stat.mode & 0o077) !== 0) {
    throw new Error(`The 1Password test build requires a user-owned private directory at ${path}`)
  }
  return path
}

/** Run from bootstrap before importing the main process. */
export function configureOnePasswordTestProfile(): void {
  const root = onePasswordTestRoot()
  if (!root) return
  if (
    process.env.PLAYWRIGHT === '1' ||
    app.commandLine.hasSwitch('remote-debugging-port') ||
    app.commandLine.hasSwitch('remote-debugging-pipe')
  ) {
    throw new Error('The 1Password test build refuses Playwright and remote debugging.')
  }
  makePrivateDirectory(root)
  if (realpathSync(root) !== root) throw new Error(`Use a canonical 1Password pilot path: ${root}`)
  app.setPath('userData', makePrivateDirectory(join(root, 'Electron')))
  app.setPath('sessionData', makePrivateDirectory(join(root, 'Sessions')))
  app.setAppLogsPath(makePrivateDirectory(join(root, 'Logs')))
  app.setPath('crashDumps', makePrivateDirectory(join(root, 'CrashDumps')))
  process.env.SLAYZONE_ROOT = makePrivateDirectory(join(root, 'SlayZone'))
  process.env.SLAYZONE_MACHINE_DIR = makePrivateDirectory(join(root, 'Machine'))
}
