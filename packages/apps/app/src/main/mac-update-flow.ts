/**
 * What the Mac updater does with a downloaded update: hand it to Squirrel (same bundle
 * id, as always) or move to the new bundle id (mac-bundle-move.ts). Electron-free so
 * the decisions are unit-tested (mac-update-flow.test.ts); auto-updater.ts wires it.
 *
 * electron-updater runs with autoInstallOnAppQuit = false on the Mac, so it no longer
 * hands every download to Squirrel itself: this flow does, after looking at the zip.
 * Squirrel still installs a staged update on quit, as before.
 */
import type { KeychainHandover, MacUpdateDecision } from './mac-bundle-move'

type Move = Extract<MacUpdateDecision, { kind: 'move' }>

export type { KeychainHandover }

export interface MacUpdateFlowDeps {
  decide(zip: string): Promise<MacUpdateDecision>
  /** Let Squirrel fetch the download from electron-updater's local proxy and stage it. */
  stageWithSquirrel(): void
  /** Resolves once Squirrel has staged the update, rejects on its error. */
  squirrelStaged(): Promise<void>
  quitAndInstall(): void
  canReplaceApp(): boolean
  /** Runs synchronously: the quit path can't wait. A failure must not stop the move. */
  handOverKeychain(move: Move): KeychainHandover
  startSwap(move: Move, relaunch: boolean): void
  quit(): void
  /** The app can't replace itself where it is: point the user at a manual download. */
  askManualReinstall(): void
  discard(move: Move): void
  error(message: string): void
  record(event: string, payload: Record<string, unknown>): void
}

export class MacUpdateFlow {
  private decision: Promise<MacUpdateDecision> | null = null
  private settled: MacUpdateDecision | null = null
  private zip: string | null = null
  private swapStarted = false

  constructor(private readonly deps: MacUpdateFlowDeps) {}

  /** electron-updater's update-downloaded (fires again when a later check re-finds it). */
  onDownloaded(zip: string): void {
    if (this.swapStarted) return
    if (zip === this.zip && this.settled?.kind === 'move') return
    const previous = this.settled
    if (previous?.kind === 'move') this.deps.discard(previous)
    this.zip = zip
    this.settled = null
    const decision = this.deps
      .decide(zip)
      .catch((err: unknown): MacUpdateDecision => {
        this.deps.record('app.update.bundle-move', { result: 'decide-failed', error: String(err) })
        return { kind: 'same-id' }
      })
      .then((d) => {
        if (this.decision !== decision) return d
        this.settled = d
        if (d.kind === 'same-id') this.deps.stageWithSquirrel()
        else if (d.kind === 'move')
          this.deps.record('app.update.bundle-move', { result: 'staged', to: d.bundleId })
        else {
          this.deps.record('app.update.bundle-move', { result: 'refused', reason: d.reason })
          this.deps.error(d.reason)
        }
        return d
      })
    this.decision = decision
  }

  /** The user's Restart. */
  async restart(): Promise<void> {
    const d = this.decision ? await this.decision : null
    if (d?.kind === 'move') {
      if (!this.deps.canReplaceApp()) {
        this.deps.record('app.update.bundle-move', { result: 'not-writable' })
        this.deps.askManualReinstall()
        return
      }
      this.swapStarted = true
      const keychain = this.deps.handOverKeychain(d)
      this.deps.record('app.update.bundle-move', { result: 'swap-on-restart', keychain })
      this.deps.startSwap(d, true)
      this.deps.quit()
      return
    }
    if (d?.kind === 'refuse') {
      this.deps.error(d.reason)
      return
    }
    if (d) await this.deps.squirrelStaged()
    this.deps.quitAndInstall()
  }

  /**
   * App quitting without Restart: install the move like Squirrel installs on quit.
   * Called once the quit is decided (before-quit past the quit guard), not from
   * will-quit: the quit watchdog's app.exit skips will-quit. The swap script waits
   * for this process to exit, however it exits.
   */
  onQuitCommitted(): void {
    const d = this.settled
    if (this.swapStarted || d?.kind !== 'move' || !this.deps.canReplaceApp()) return
    this.swapStarted = true
    const keychain = this.deps.handOverKeychain(d)
    this.deps.record('app.update.bundle-move', { result: 'swap-on-quit', keychain })
    this.deps.startSwap(d, false)
  }
}
