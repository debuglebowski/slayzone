/**
 * Over-the-air updates (EAS Update, `pnpm --filter @slayzone/mobile run update`): new JS
 * and assets for a binary with the same native code (`runtimeVersion` policy
 * `fingerprint`, so an update never reaches a binary it does not fit). Native changes
 * still need a new TestFlight build.
 *
 * At launch expo-updates checks by itself (`checkAutomatically: ON_LOAD`, no wait) and
 * the next cold start runs what it downloaded. iOS rarely cold-starts an app, so the
 * app also checks when it comes back to the foreground (at most every 30 minutes);
 * Settings → About then offers "Restart to update".
 */
import * as Updates from 'expo-updates'

/** The parts of expo-updates the checker uses; tests pass their own. */
export interface UpdatesNative {
  /** False in a development build (Metro serves the code). */
  isEnabled: boolean
  /** True when the server has an update for this binary. */
  check(): Promise<boolean>
  /** Downloads it; it runs at the next restart. */
  fetch(): Promise<void>
}

export const expoUpdates: UpdatesNative = {
  isEnabled: Updates.isEnabled,
  check: async () => (await Updates.checkForUpdateAsync()).isAvailable,
  fetch: async () => {
    await Updates.fetchUpdateAsync()
  }
}

export interface UpdateChecker {
  /** The app came to the foreground. Never throws. */
  onActive(): Promise<void>
}

const DEFAULT_INTERVAL_MS = 30 * 60_000

export function createUpdateChecker(
  native: UpdatesNative,
  opts: { now?: () => number; intervalMs?: number } = {}
): UpdateChecker {
  const now = opts.now ?? Date.now
  const intervalMs = opts.intervalMs ?? DEFAULT_INTERVAL_MS
  let last: number | null = null
  let running: Promise<void> | null = null
  return {
    onActive() {
      if (!native.isEnabled || running) return running ?? Promise.resolve()
      const t = now()
      if (last !== null && t - last < intervalMs) return Promise.resolve()
      last = t
      running = native
        .check()
        .then((available) => (available ? native.fetch() : undefined))
        // Offline, or the server is unreachable: try again at a later foreground.
        .catch(() => undefined)
        .finally(() => {
          running = null
        })
      return running
    }
  }
}

/** One line for Settings → About: which code this app is running. */
export function describeRunning(info: {
  isEnabled: boolean
  isEmbeddedLaunch?: boolean
  updateId?: string | null
  createdAt?: Date | null
}): string {
  if (!info.isEnabled) return 'Development build'
  if (info.isEmbeddedLaunch !== false || !info.updateId) return 'Built-in code'
  const date = info.createdAt ? ` · ${info.createdAt.toISOString().slice(0, 10)}` : ''
  return `Update ${info.updateId.slice(0, 8)}${date}`
}
