import { execFileSync } from 'node:child_process'
import { normalizeSystemLocale, pickSystemLocale } from '@slayzone/date-format'

/** macOS's region ("en_SE", "en_US@rg=sezzzz"), or null off macOS / when unreadable. */
function readAppleLocale(): string | null {
  try {
    return execFileSync('defaults', ['read', '-g', 'AppleLocale'], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
      timeout: 2000
    }).trim()
  } catch {
    return null
  }
}

/**
 * The region the CLI formats and reads dates in ("en-SE"), as the app's "System" choice
 * would: `LC_ALL`, `LC_TIME` (set on purpose), then macOS's region (Terminal sets `LANG`
 * to en_US for any English region), then `LANG`. undefined → the runtime default.
 */
export function systemDateLocale(
  env: NodeJS.ProcessEnv = process.env,
  platform: NodeJS.Platform = process.platform,
  appleLocale: () => string | null = readAppleLocale
): string | undefined {
  const explicit = pickSystemLocale([env.LC_ALL, env.LC_TIME])
  if (explicit) return explicit
  const region = platform === 'darwin' ? normalizeSystemLocale(appleLocale()) : null
  return region ?? normalizeSystemLocale(env.LANG) ?? undefined
}
