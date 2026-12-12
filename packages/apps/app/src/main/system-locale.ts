import { app, systemPreferences } from 'electron'
import { pickSystemLocale } from '@slayzone/date-format'

/**
 * This device's region for date and time formats (`ClientSettingsSnapshot.systemLocale`).
 * The renderer's `navigator.language` is Electron's UI language (en-US), not the region:
 * a Mac set to English (Sweden) has AppleLocale `en_SE` and a 24-hour clock. Most precise
 * first: macOS `AppleLocale` (keeps a region picked apart from the language,
 * `en_US@rg=sezzzz`), then Chromium's system locale, then the preferred languages.
 */
export function readSystemLocale(): string | null {
  const ask = (fn: () => string | readonly string[] | null | undefined) => {
    try {
      return fn() ?? null
    } catch {
      return null
    }
  }
  const appleLocale =
    process.platform === 'darwin'
      ? ask(() => systemPreferences.getUserDefault('AppleLocale', 'string'))
      : null
  const preferred = ask(() => app.getPreferredSystemLanguages())
  return pickSystemLocale([
    typeof appleLocale === 'string' ? appleLocale : null,
    ask(() => app.getSystemLocale()) as string | null,
    ...(Array.isArray(preferred) ? preferred : [])
  ])
}
