/**
 * Which locale dates and times format in: the user's region, not the runtime's
 * language default (Electron reports en-US whatever the macOS region says).
 *
 * One app-wide value per JS realm, set by whoever knows the region — the desktop
 * renderer from its client host (system region) plus the `date_time_format` setting,
 * the CLI from the OS — and read by every formatter in `./format`. Unset = the
 * runtime's own default (right on a phone: Hermes follows the device).
 */

/** The setting key (a `device` setting: each computer has its own region). */
export const DATE_FORMAT_SETTING_KEY = 'date_time_format'

/** The setting's value that follows the system region (also what unset means). */
export const DATE_FORMAT_SYSTEM = 'system'

export interface DateFormatChoice {
  /** `system` or a BCP 47 locale. */
  value: string
  /** What Settings lists; the example is rendered next to it. */
  label: string
}

/** Settings › Date & time format: System, then a few regions people pick. */
export const DATE_FORMAT_CHOICES: readonly DateFormatChoice[] = [
  { value: DATE_FORMAT_SYSTEM, label: 'System' },
  { value: 'en-US', label: 'United States' },
  { value: 'en-GB', label: 'United Kingdom' },
  { value: 'en-SE', label: 'Sweden (English)' },
  { value: 'sv-SE', label: 'Sweden (Swedish)' },
  { value: 'de-DE', label: 'Germany' },
  { value: 'fr-FR', label: 'France' },
  { value: 'en-CA', label: 'Canada (ISO dates)' }
]

/** `locale` canonicalized, or null when it is not one. */
function canonical(locale: string): string | null {
  try {
    const [first] = Intl.getCanonicalLocales(locale)
    return first ?? null
  } catch {
    return null
  }
}

/**
 * An OS locale id as a BCP 47 tag: `en_SE` (macOS AppleLocale, Electron) → `en-SE`,
 * `sv_SE.UTF-8` (POSIX LANG) → `sv-SE`. A macOS region set apart from the language
 * (`en_US@rg=sezzzz`) takes that region: it is the one that decides formats, and V8
 * ignores the `-u-rg-` extension. `C` / `POSIX` / garbage → null.
 */
export function normalizeSystemLocale(raw: string | null | undefined): string | null {
  if (!raw) return null
  let id = raw.trim()
  const at = id.indexOf('@')
  let keywords = ''
  if (at >= 0) {
    keywords = id.slice(at + 1)
    id = id.slice(0, at)
  }
  id = id.replace(/\..*$/, '').replaceAll('_', '-')
  if (!id || id === 'C' || id === 'POSIX') return null
  const rg = /(?:^|;)rg=([a-z]{2})/i.exec(keywords)?.[1]
  if (rg) {
    const lang = id.split('-')[0]
    return canonical(`${lang}-${rg.toUpperCase()}`) ?? canonical(id)
  }
  return canonical(id)
}

/**
 * The system region from what a host can ask, most precise first (Electron main on
 * macOS: `AppleLocale`, then `app.getSystemLocale()`, then
 * `app.getPreferredSystemLanguages()`): the first that normalizes, or null.
 */
export function pickSystemLocale(
  candidates: readonly (string | null | undefined)[]
): string | null {
  for (const c of candidates) {
    const locale = normalizeSystemLocale(c)
    if (locale) return locale
  }
  return null
}

/**
 * The formatting locale from the stored setting and the system region: an explicit
 * choice wins; unset / `system` / unreadable → the system region; neither →
 * undefined (the runtime default).
 */
export function resolveDateLocale(
  setting: string | null | undefined,
  systemLocale: string | null | undefined
): string | undefined {
  if (setting && setting !== DATE_FORMAT_SYSTEM) {
    const chosen = canonical(setting)
    if (chosen) return chosen
  }
  return (systemLocale && canonical(systemLocale)) || undefined
}

let current: string | undefined
const listeners = new Set<() => void>()

/** The locale formatters use; undefined = the runtime default. */
export function getDateLocale(): string | undefined {
  return current
}

/** Set the app-wide formatting locale (an invalid tag = the runtime default). */
export function setDateLocale(locale: string | null | undefined): void {
  const next = (locale && canonical(locale)) || undefined
  if (next === current) return
  current = next
  for (const l of [...listeners]) l()
}

/** Hear changes of the app-wide locale (`useSyncExternalStore`-shaped). */
export function subscribeDateLocale(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}
