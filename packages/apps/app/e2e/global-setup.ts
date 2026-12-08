import { execSync } from 'child_process'
import fs from 'fs'
import path from 'path'
import { fileURLToPath } from 'url'
import { ensureComputerBuilt } from './fixtures/computer-build'
import { assertInstallHealthy } from './fixtures/install-health'
import { parsePgrepOutput, readProcessEnviron, selectTestRunPids } from './fixtures/stale-processes'
import { HOME_TEMP_ROOT } from './fixtures/home-temp-dirs'
import { pruneStaleRuntimeDirs } from './fixtures/stale-runtime-dirs'
import { needsVirtualDisplay, startVirtualDisplay } from './fixtures/virtual-display'

/**
 * Kill processes from a previous TEST run whose command line matches `pattern`.
 *
 * The pattern alone is not a sufficient filter: a test run and the developer's
 * live `pnpm dev` app run the same bundles from the same paths. Matching on the
 * path alone SIGTERM'd the supervised dev app's local computer — which owns every
 * agent pty — so every agent on the machine died on each `pnpm test:e2e`.
 * `selectTestRunPids` requires the Playwright environment marker before killing.
 */
function killStale(pattern: string, label: string): void {
  try {
    const out = execSync(`pgrep -af ${JSON.stringify(pattern)} || true`, {
      encoding: 'utf8',
      timeout: 5_000
    }).trim()
    if (!out) return
    const candidates = parsePgrepOutput(out)
    const pids = selectTestRunPids(candidates, readProcessEnviron, [process.pid, process.ppid])
    const spared = candidates.length - pids.length
    if (spared > 0) {
      // Say so: silently sparing a match is indistinguishable from a broken
      // pattern, and a broken pattern is exactly how the sidecar reaper below
      // rotted unnoticed.
      console.log(
        `[global-setup] Left ${spared} ${label} process(es) alone (dev app, or a concurrent run's live app)`
      )
    }
    for (const pid of pids) {
      try {
        process.kill(pid, 'SIGTERM')
        console.log(`[global-setup] Killed stale ${label} process ${pid}`)
      } catch {
        // Already dead or not ours
      }
    }
  } catch {
    // pgrep not available or other error — not fatal
  }
}

/**
 * Kill stale processes from previous interrupted test runs. Without this, a
 * Ctrl+C'd run leaves orphans visible alongside the freshly launched app.
 *
 * The side-car runs as the Electron binary (via ELECTRON_RUN_AS_NODE), so it
 * is matched by its bin.js script path in argv — not a binary name.
 */
export default async function globalSetup(): Promise<(() => Promise<void>) | undefined> {
  const appDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

  // An install that skipped its scripts leaves every pty spawn failing; stop here
  // with the fix instead of ~70 terminal specs failing for one cause.
  assertInstallHealthy(path.resolve(appDir, '..', '..', '..'))

  killStale('Electron.*out/main/index\\.js', 'Electron')
  // `bin.cjs`, not `bin.js`: the sidecar bundle was renamed and these patterns
  // were not, so for every release since they matched NOTHING and orphaned
  // sidecars accumulated unreaped (26 were found alive, days old, ~1.6 GB).
  // `bin\.c?js` covers both so a future rename back is still caught.
  killStale('hub/dist/bin\\.c?js', 'side-car')
  killStale('hub/bin\\.c?js', 'side-car')
  // Computers too. An orphan from an interrupted run keeps re-dialing whatever hub
  // port it can reach, so a FRESH worker's gate sees `connected: true` within ~14ms
  // from a computer that process never spawned — and that computer then dies mid-test
  // when its credentials or port stop matching. One was found alive 25+ HOURS later.
  // Harmless while the hub could execute work in-process; with computers as the only
  // exec path it silently poisons whichever worker it attaches to.
  //
  // This pattern also matches the SUPERVISED DEV APP's live computer — identical
  // bundle, identical path. Killing it took down every agent pty on the machine
  // once per test run; `killStale` now requires the Playwright env marker, which
  // only a test-run process carries.
  killStale('computer/dist/bin\\.cjs', 'computer')
  // A private X server of a run that died before its teardown (virtual-display.ts).
  killStale('^Xvfb -displayfd', 'Xvfb')

  // Under Playwright the app loads from out/main, so the sidecar's dev
  // scriptPath (`app.getAppPath()/../hub/dist/bin.cjs`) resolves to
  // out/hub/... — the root build doesn't create that link. Idempotent.

  // Every worker/isolated launch leaves `.e2e-runtime/<prefix>-<pid>-<ms>`
  // behind; unpruned they reached 231 GB and filled the disk. Only dirs whose
  // owning process is dead go — concurrent groups' live workers keep theirs.
  const pruned = pruneStaleRuntimeDirs(path.join(appDir, '.e2e-runtime'))
  if (pruned.length > 0) {
    console.log(`[global-setup] Removed ${pruned.length} stale .e2e-runtime dir(s)`)
  }
  // Same for the $HOME project folders of a crashed run (home-temp-dirs.ts).
  const prunedHome = pruneStaleRuntimeDirs(HOME_TEMP_ROOT)
  if (prunedHome.length > 0) {
    console.log(`[global-setup] Removed ${prunedHome.length} stale ~/.slz-e2e dir(s)`)
  }
  const linkPath = path.join(appDir, 'out', 'hub')
  if (!fs.existsSync(linkPath)) {
    fs.mkdirSync(path.dirname(linkPath), { recursive: true })
    fs.symlinkSync(path.join('..', '..', 'hub'), linkPath)
    console.log('[global-setup] Created out/hub symlink for the side-car')
  }

  // Same shape for the local computer (hub/computer split): its dev scriptPath
  // (`app.getAppPath()/../computer/dist/bin.cjs`) resolves to out/computer/... under
  // Playwright, so the computer-loopback auto-enroll spec can find the bundle the
  // computer build produced at packages/apps/computer/dist. Idempotent.
  const computerLinkPath = path.join(appDir, 'out', 'computer')
  if (!fs.existsSync(computerLinkPath)) {
    fs.mkdirSync(path.dirname(computerLinkPath), { recursive: true })
    fs.symlinkSync(path.join('..', '..', 'computer'), computerLinkPath)
    console.log('[global-setup] Created out/computer symlink for the local computer')
  }

  // e2e is computer-ON by default (every worker app auto-enrolls a co-located
  // computer), so the bundle must exist before the first launch — not just for the
  // computer specs. Rebuild includes imported workspace domains.
  ensureComputerBuilt()

  // Headless Linux (the remote dev box): Electron cannot open a window without a
  // display, so give this runner its own. Workers inherit process.env.
  if (needsVirtualDisplay(process.platform, process.env)) {
    const xvfb = await startVirtualDisplay({ ownerPid: process.pid })
    process.env.DISPLAY = xvfb.display
    console.log(`[global-setup] No display: started Xvfb on ${xvfb.display}`)
    return xvfb.stop
  }
  return undefined
}
