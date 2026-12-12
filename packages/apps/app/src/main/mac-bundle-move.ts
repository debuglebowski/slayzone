/**
 * One-time move of the Mac app to a new bundle id (com.slayzone.app → zone.slay.app).
 *
 * Squirrel.Mac refuses an update whose bundle id differs from the running app's
 * ("Could not locate update bundle for com.slayzone.app"; measured 2026-12-11), so the
 * release that changes the id can't arrive by a normal update. This release carries the
 * mover instead: when a downloaded update has the new id, it unpacks it, checks it is
 * signed by our team for exactly that id, and after the app quits a small detached
 * script puts it where the old app was (and reopens it on Restart). Same path, same
 * userData and keychain items (same team: macOS re-grants without a prompt; measured).
 *
 * Every other update (same id) still goes to Squirrel, exactly as before.
 * `mac-bundle-move.json` is the one source for the ids, shared with the release script
 * (scripts/release/mac-update-feeds.mjs).
 */
import { execFile, spawn, spawnSync } from 'node:child_process'
import {
  accessSync,
  constants,
  existsSync,
  mkdtempSync,
  readdirSync,
  rmSync,
  writeFileSync
} from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { promisify } from 'node:util'
import moveConfig from './mac-bundle-move.json'

export interface MacBundleMoveConfig {
  /** The bundle id this move starts from. */
  from: string
  /** The only bundle id a downloaded update may move to. */
  to: string
  /** Apple team id the new app must be signed by. */
  team: string
  /** Release tag that later releases bridge old clients to (release script only). */
  bridgeTag: string | null
}

export const MAC_BUNDLE_MOVE: MacBundleMoveConfig = moveConfig

export const STAGE_PREFIX = 'slz-bundle-move-'

export type MacUpdateDecision =
  | { kind: 'same-id' }
  | { kind: 'move'; stageDir: string; stagedApp: string; bundleId: string }
  | { kind: 'refuse'; reason: string }

export interface MoveHost {
  /** The running .app. */
  appPath: string
  currentBundleId(): Promise<string>
  /** The .app folder name and bundle id inside a downloaded update zip. */
  readZip(zip: string): Promise<{ appName: string; bundleId: string }>
  makeStageDir(): string
  extract(zip: string, dir: string): Promise<void>
  /** Rejects unless `app` is intact and satisfies the code requirement. */
  verify(app: string, requirement: string): Promise<void>
  removeDir(dir: string): void
}

export function requirementFor(cfg: MacBundleMoveConfig): string {
  return `anchor apple generic and certificate leaf[subject.OU] = "${cfg.team}" and identifier "${cfg.to}"`
}

/**
 * What to do with a downloaded update zip. Anything unreadable goes to Squirrel as
 * before (it validates on its own); only a zip that is readable AND carries another
 * bundle id is decided here.
 */
export async function decideMacUpdate(
  zip: string,
  cfg: MacBundleMoveConfig,
  host: MoveHost
): Promise<MacUpdateDecision> {
  let inZip: { appName: string; bundleId: string }
  let current: string
  try {
    inZip = await host.readZip(zip)
    current = await host.currentBundleId()
  } catch {
    return { kind: 'same-id' }
  }
  if (inZip.bundleId === current) return { kind: 'same-id' }
  if (current !== cfg.from || inZip.bundleId !== cfg.to) {
    return {
      kind: 'refuse',
      reason: `update has bundle id ${inZip.bundleId}; only ${cfg.from} → ${cfg.to} can move`
    }
  }
  const stageDir = host.makeStageDir()
  const stagedApp = path.join(stageDir, inZip.appName)
  try {
    await host.extract(zip, stageDir)
    await host.verify(stagedApp, requirementFor(cfg))
  } catch (err) {
    host.removeDir(stageDir)
    return {
      kind: 'refuse',
      reason: `update failed verification: ${err instanceof Error ? err.message.split('\n')[0] : String(err)}`
    }
  }
  return { kind: 'move', stageDir, stagedApp, bundleId: inZip.bundleId }
}

const q = (s: string): string => `'${s.replace(/'/g, `'\\''`)}'`

export interface SwapPlan {
  /** Process to wait for (the quitting app). */
  pid: number
  appPath: string
  stageDir: string
  stagedApp: string
  logPath: string
  /** Reopen the app afterwards (Restart) or not (plain quit). */
  relaunch: boolean
}

/**
 * The detached script: wait for the app to exit, put the new app in place (old one
 * restored if that fails), clean up, reopen on Restart. Paths are literals.
 */
export function swapScript(plan: SwapPlan): string {
  if (!path.basename(plan.stageDir).startsWith(STAGE_PREFIX)) {
    throw new Error(`refusing a stage dir outside ${STAGE_PREFIX}*: ${plan.stageDir}`)
  }
  const previous = path.join(plan.stageDir, 'previous.app')
  return `#!/bin/sh
log() { echo "$(date -u +%Y-%m-%dT%H:%M:%SZ) $*" >> ${q(plan.logPath)}; }
i=0
while kill -0 ${plan.pid} 2>/dev/null; do
  i=$((i + 1))
  if [ "$i" -gt 600 ]; then log "app still running after 120s, move abandoned"; exit 1; fi
  sleep 0.2
done
status=0
if mv ${q(plan.appPath)} ${q(previous)}; then
  if mv ${q(plan.stagedApp)} ${q(plan.appPath)}; then
    log "moved to the new bundle id"
    rm -rf ${q(plan.stageDir)}
  else
    status=1
    if mv ${q(previous)} ${q(plan.appPath)}; then log "move failed, old app restored"; else log "move failed, old app left at ${previous}"; fi
  fi
else
  status=1
  log "could not move the old app aside"
fi
${plan.relaunch ? `/usr/bin/open ${q(plan.appPath)}\n` : ''}exit $status
`
}

/** Can the app replace itself where it is? (Translocated or root-owned installs can't.) */
export function canReplaceApp(appPath: string): boolean {
  try {
    accessSync(path.dirname(appPath), constants.W_OK)
    accessSync(appPath, constants.W_OK)
    return true
  } catch {
    return false
  }
}

export function startSwap(plan: SwapPlan): void {
  const script = path.join(plan.stageDir, 'swap.sh')
  writeFileSync(script, swapScript(plan), { mode: 0o700 })
  spawn('/bin/sh', [script], { detached: true, stdio: 'ignore' }).unref()
}

/**
 * Stage dirs left by a move that never ran (app crashed, update replaced). One that
 * still holds previous.app is kept: there the swap failed half way and it is the only
 * copy of the old app.
 */
export function removeStaleStages(dir = tmpdir()): void {
  let entries: string[] = []
  try {
    entries = readdirSync(dir)
  } catch {
    return
  }
  for (const name of entries) {
    if (!name.startsWith(STAGE_PREFIX)) continue
    const stage = path.join(dir, name)
    if (existsSync(path.join(stage, 'previous.app'))) continue
    rmSync(stage, { recursive: true, force: true })
  }
}

const execFileP = promisify(execFile)

const run = async (cmd: string, args: string[]): Promise<string> =>
  (await execFileP(cmd, args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })).stdout

/** CFBundleIdentifier of an Info.plist given as bytes (XML or binary). */
function plistBundleId(plist: Buffer): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = execFile(
      '/usr/bin/plutil',
      ['-extract', 'CFBundleIdentifier', 'raw', '-o', '-', '-'],
      { encoding: 'utf8' },
      (err, stdout) => (err ? reject(err) : resolve(stdout.trim()))
    )
    child.stdin?.end(plist)
  })
}

/** The running app's host, from its executable path. */
/**
 * The keychain item Electron safeStorage keeps its key in trusts only the app that made
 * it, by bundle id: the moved app would get a macOS password prompt, and Deny loses
 * every saved login. Handed over = re-made to trust the old AND the new app.
 */
export type KeychainHandover = 'done' | 'absent' | 'failed'

/**
 * Re-make Electron safeStorage's keychain item so the moved app reads it without a
 * macOS password prompt (build/keychain-handover/handover.swift has the why). Item
 * names are Chromium's: `<app name> Safe Storage` / `<app name> Key`. Synchronous: the
 * quit path runs it in before-quit. Never throws; a helper that hangs (a prompt it was
 * not expected to get) is killed after `timeoutMs`.
 */
export function handOverKeychain(
  helper: string,
  appName: string,
  apps: string[],
  log: (line: string) => void,
  timeoutMs = 10_000
): KeychainHandover {
  const res = spawnSync(helper, [`${appName} Safe Storage`, `${appName} Key`, ...apps], {
    encoding: 'utf8',
    timeout: timeoutMs
  })
  if (res.stderr?.trim()) log(res.stderr.trim())
  if (res.error) {
    log(`[keychain-handover] ${res.error.message}`)
    return 'failed'
  }
  if (res.status === 0) return 'done'
  if (res.status === 3) return 'absent'
  return 'failed'
}

export function realMoveHost(execPath: string): MoveHost {
  const appPath = path.resolve(execPath, '../../..')
  return {
    appPath,
    currentBundleId: async () =>
      (
        await run('/usr/bin/plutil', [
          '-extract',
          'CFBundleIdentifier',
          'raw',
          path.join(appPath, 'Contents/Info.plist')
        ])
      ).trim(),
    readZip: async (zip) => {
      const entry = (await run('/usr/bin/unzip', ['-Z1', zip]))
        .split('\n')
        .find((line) => /^[^/]+\.app\/Contents\/Info\.plist$/.test(line))
      if (!entry) throw new Error('no app in the update zip')
      const plist = (
        await execFileP('/usr/bin/unzip', ['-p', zip, entry], {
          encoding: 'buffer',
          maxBuffer: 16 * 1024 * 1024
        })
      ).stdout
      return { appName: entry.split('/')[0], bundleId: await plistBundleId(plist) }
    },
    makeStageDir: () => mkdtempSync(path.join(tmpdir(), STAGE_PREFIX)),
    extract: async (zip, dir) => {
      await run('/usr/bin/ditto', ['-x', '-k', zip, dir])
    },
    verify: async (app, requirement) => {
      await run('/usr/bin/codesign', ['--verify', '--deep', '--strict', app])
      await run('/usr/bin/codesign', ['--verify', `-R=${requirement}`, app])
    },
    removeDir: (dir) => rmSync(dir, { recursive: true, force: true })
  }
}
