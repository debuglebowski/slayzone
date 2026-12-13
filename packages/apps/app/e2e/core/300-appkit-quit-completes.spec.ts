import { execFileSync } from 'child_process'
import fs from 'fs'
import path from 'path'
// node:sqlite, not better-sqlite3: the repo's native build targets Electron's ABI, not Playwright's Node.
import { DatabaseSync } from 'node:sqlite'
import { test as base, expect } from '@playwright/test'
import { launchIsolatedElectron, supervisedHubRoot } from '../fixtures/electron'

/**
 * A quit started by AppKit (Cmd+Q, the Dock's Quit, AppleScript `quit`) completes.
 *
 * Packaged 2026-11-29..12-13: such a quit with nothing to drain never reached
 * `will-quit`; the 15 s watchdog force-exited it (exit 1, unclean shutdown on the
 * next boot). Electron's `Browser::Quit()` stores before-quit's result only after
 * the emit's microtask checkpoint, and AppKit's `terminate:` enters it with no JS on
 * the stack — so the drain resolved inside that checkpoint, the re-quit ran nested,
 * and the outer call overwrote the nested one's `is_quitting_ = true` with the held
 * first before-quit's `false`. The windows then closed into `window-all-closed`.
 *
 * `app.quit()` from JS (spec 120) never hits it: there the microtasks wait for the
 * JS stack, after Browser::Quit has returned. This spec sends the AppKit quit event
 * to the app's own pid. The main window stays hidden, as Playwright keeps it: the
 * hidden window's close completes after the outer Browser::Quit returns, which made
 * the old sequence hang every time.
 */
base.describe('AppKit quit', () => {
  base.skip(process.platform !== 'darwin', 'AppKit quit is macOS only')

  base('reaches will-quit and exits cleanly', async () => {
    base.setTimeout(120_000)
    const launched = await launchIsolatedElectron({ name: 'appkit-quit-completes' })
    let exited = false
    try {
      const userData = await launched.app.evaluate(({ app }) => app.getPath('userData'))
      const sentinel = path.join(userData, '.clean-shutdown')
      expect(fs.existsSync(sentinel)).toBe(false)

      const proc = launched.app.process()
      const exitCode = new Promise<number | null>((resolve) => proc.once('exit', resolve))
      // kAEQuitApplication to this pid only: what Cmd+Q and the Dock's Quit send.
      execFileSync('osascript', [
        '-l',
        'JavaScript',
        '-e',
        `ObjC.import('AppKit'); $.NSRunningApplication.runningApplicationWithProcessIdentifier(${proc.pid}).terminate`
      ])
      // The watchdog (quit lost) exits with code 1 and skips will-quit, which writes
      // the clean-shutdown sentinel: code 0 plus the sentinel prove will-quit ran.
      const code = await exitCode
      exited = true
      expect(code).toBe(0)
      expect(fs.existsSync(sentinel)).toBe(true)

      // The quit's step trace rides on the will-quit canary: the first before-quit
      // held for the drain, the drain's end, the re-quit in a later macrotask, and the
      // second before-quit that let the quit through to will-quit.
      const db = new DatabaseSync(
        path.join(supervisedHubRoot(launched.userDataDir), 'slayzone.dev.diagnostics.sqlite'),
        { readOnly: true }
      )
      try {
        const row = db
          .prepare(
            `SELECT payload_json FROM diagnostics_events
             WHERE event = 'app.will-quit.complete'
               AND ts_ms >= (SELECT MAX(ts_ms) FROM diagnostics_events
                             WHERE event = 'app.boot.start'
                               AND json_extract(payload_json, '$.pid') = ?)`
          )
          .get(proc.pid ?? -1) as unknown as { payload_json: string } | undefined
        const trace = JSON.parse(row?.payload_json ?? '{}') as {
          lastStep?: string
          steps?: Array<{ step: string }>
        }
        expect(trace.lastStep).toBe('will-quit')
        const quitSteps = (trace.steps ?? [])
          .map((s) => s.step)
          .filter((s) => !s.startsWith('window.'))
        expect(quitSteps).toEqual([
          'before-quit.hold',
          'drain.done',
          'requit',
          'before-quit.proceed',
          'will-quit'
        ])
      } finally {
        db.close()
      }
    } finally {
      if (!exited) await launched.close()
    }
  })
})
