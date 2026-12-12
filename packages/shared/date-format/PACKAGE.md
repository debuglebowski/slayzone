# @slayzone/date-format

Every user-facing date and time, formatted with `Intl` in the user's region: its date order, separators and 12/24-hour clock (macOS region en_SE reads `14:00` and `2026-12-10`, not Electron's en-US `2:00 PM`). No DOM, no React, no Node, so desktop, the web shell, the mobile app and the CLI share it. `pnpm lint:date-format` (`scripts/check-date-format.mjs`) fails new code that formats a date any other way.

## Exports

**Locale** (`src/locale.ts`) — which locale formats:
- `getDateLocale()` / `setDateLocale(locale)` / `subscribeDateLocale(fn)` — the app-wide locale; `undefined` = the runtime default (right on a phone; wrong in Electron, whose renderer says en-US).
- `normalizeSystemLocale(raw)` — an OS value (`en_SE`, `sv_SE.UTF-8`, macOS `en_US@rg=sezzzz` → `en-SE`) as BCP 47; `C`/`POSIX`/garbage → null. `pickSystemLocale(candidates)` — the first usable one.
- `DATE_FORMAT_SETTING_KEY` (`date_time_format`, a device setting), `DATE_FORMAT_SYSTEM`, `DATE_FORMAT_CHOICES` — the "Date & time format" setting: System (default) or an explicit locale.
- `resolveDateLocale(setting, systemLocale)` — the setting's explicit choice, else the system region.

**Formatters** (`src/format.ts`; each takes `Date | number | string`, returns `''` for an unreadable date, and an optional `{ locale }`):
- `formatTime` (`seconds`, `period: false` drops AM/PM), `formatDate` (`numeric` / `medium` / `long`), `formatMonth`, `formatMonthDay`, `formatWeekday`, `formatWeekdayDate`, `formatDateTime` (what `toLocaleString()` showed), `formatShortDateTime(d, now)` (year only when not `now`'s), `uses12HourClock`.
- `formatRelative(d, now)` — "3 minutes ago", "in 2 hours" (date-fns `formatDistanceToNowStrict` + suffix). English: UI wording stays English whatever the region; month and weekday names follow the locale's language.
- `toLocalIsoDate(d)` — `yyyy-MM-dd` in local time (a stored value, not a display).

## Consumers

- Desktop (`@slayzone/settings`): the main process reads the system region (`packages/apps/app/src/main/system-locale.ts`) into the client-settings snapshot; `date-locale.ts` resolves it with the device setting, primes it before React mounts and applies it in `AppearanceProvider` (`useAppearance().dateLocale`). The setting is in Settings → Appearance.
- Mobile: never sets a locale; the phone's own region formats.
- CLI (`slay`): `--until` reads and reports times in the system region (`packages/apps/cli/src/system-locale.ts`).
- `@slayzone/task-contracts` snooze labels and `parseSnoozeText` (whose "3/1" day order follows the locale).
