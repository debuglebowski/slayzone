/**
 * The renderer's date & time locale (`@slayzone/date-format`): this computer's region
 * from its client host (`ClientSettingsSnapshot.systemLocale`), unless Settings › Date &
 * time format (`date_time_format`, a device setting) picks one.
 *
 * Set app-wide BEFORE anything renders a date: `primeDateLocale()` at boot (the stored
 * choice is read from this device's storage, no hub needed), then `useAppDateLocale`
 * in `AppearanceProvider` keeps it current as the setting or the region changes.
 */
import { DATE_FORMAT_SETTING_KEY, resolveDateLocale, setDateLocale } from '@slayzone/date-format'
import {
  loadClientSettings,
  readDeviceSetting,
  useClientSettings
} from '@slayzone/transport/client'

let systemLocale: string | null = null

/** This device's region as its client host last reported it (null until known). */
export function getSystemDateLocale(): string | null {
  return systemLocale
}

function rememberSystemLocale(locale: string | null): void {
  systemLocale = locale
}

/** The choice kept on this device (`deviceSettingsLink`'s storage), if any. */
function storedChoice(): string | null {
  if (typeof localStorage === 'undefined') return null
  return readDeviceSetting(localStorage, DATE_FORMAT_SETTING_KEY)
}

/** Boot, before React mounts: the region (one client-host read) + the stored choice. */
export async function primeDateLocale(): Promise<void> {
  const client = await loadClientSettings().catch(() => null)
  rememberSystemLocale(client?.systemLocale ?? null)
  setDateLocale(resolveDateLocale(storedChoice(), systemLocale))
}

/**
 * The effective locale for the hub `settings` snapshot (`undefined` = not loaded:
 * the stored choice stands in), applied app-wide during this render — so every child
 * rendered with it formats in it. Idempotent: an unchanged locale is a no-op.
 */
export function useAppDateLocale(settings: Record<string, string> | undefined): string | undefined {
  const client = useClientSettings()
  if (client) rememberSystemLocale(client.systemLocale)
  const choice = settings ? settings[DATE_FORMAT_SETTING_KEY] : storedChoice()
  const locale = resolveDateLocale(choice, client ? client.systemLocale : systemLocale)
  setDateLocale(locale)
  return locale
}
