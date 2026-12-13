# Rest Domain

SuperSlay's breaks: when one is due, which one, and what the calendar does to it.
Design: task f377c72c, artifacts `superslay-rest.html` (design) and `superslay-rest-plan.html` (phases).

## Contracts (shared/) — pure, no I/O

- Rhythms: `off` · `pomodoro` (work / short / long / long every N) · `smart` (the rest meter)
- `meterLevel`, `meterSeries`, `meterFullAt`: the meter over the user's log (slaying, break, away) and calendar. Fills only while SuperSlay is open, slower in meetings; breaks, being away and rest events empty it `RECOVERY_RATIO` times as fast
- `pomodoroState`: slaying since the last break, until the next one, short or long
- `pickBreak`: the user's break that fits a length budget (moves you after `MOVE_AFTER_MINUTES` still, not the last one, closest to the target); `rankBreaks`: all that fit, best first (a due break's `options`, what ⟳ swap goes through)
- `classifyEvent(s)`: calendar event → `meeting | focus | rest | off | ignore` by the user's rules (first match); a break's calendar name → that break, planned
- `restState`: everything above for now: the level or clock, the break due (planned, full, clock, before a meeting; held in meetings and focus), the calendar now/next and the warning
- Defaults: `DEFAULT_REST_SETTINGS`, `DEFAULT_BREAKS`, `BREAK_SUGGESTIONS`, `DEFAULT_CALENDAR_RULES`
- `parseRestSettings`, `parseBreak`: saved settings, every value checked (`REST_LIMITS` clamps the levers); `restFromLegacySession`: the old session length as a rhythm (No limit → Off, a length → Pomodoro work)
- `simulateRest`: a stretch of time as the rhythm runs it (slaying all along, each break taken when shown): Settings › Rest's preview
- The log: `RestLogEntry` (slaying, break, away, skipped; `seenAt` = last heard from), `intervalsOf` (an open entry not heard from in `REST_STALE_MS` ends where it was last heard), `restStats`, `computeRestState` (the log + settings + calendar → `restState` in the user's time zone)
- `restFromSettingValue`: the `rest` of the saved `superslay` setting (`REST_SETTING_KEY`)

## Server (server/) — on the hub, per user

- `rest_log` table (migration 253), erased with the user's content: `openRestEntry`, `closeRestEntry`, `touchRestEntries` (heartbeat), `listRestLog`. A late heartbeat or close never counts the silence before it
- `restRouter` (`rest`): `log.open/close/touch/list`, `state`, `onState` (pushed on the user's log or calendar changes, `superslay` setting changes, and every `REST_STATE_TICK_MS`); `calendar.config/app/setApp/clearApp/status/connect/disconnect/calendars/select/sync/events` (`events`: the cached events in a window, unclassified: clients classify by the rules they show)
- Google Calendar, read only (`google-calendar.ts`, `calendar-store.ts`, `calendar-sync.ts`): one account per user (`calendar_accounts`, migration 255) and its events (`calendar_events`), erased with the user. The hub's Google app (`google-app.ts`): `SLAYZONE_HUB_GOOGLE_CLIENT_ID/_SECRET` win (`hubGoogleClient`; the desktop app hands its hub the client its build carries, root `.env` `SLAYZONE_GOOGLE_CLIENT_ID/_SECRET`; public releases carry none); else the one an admin saved in Settings (`calendar.setApp`: a company's own registration, Internal to its Google Workspace, so no Google review; one per hub, the encrypted credential `google-calendar-app`); none: no calendar offered. Another client ID, or removing it, sets every connected account to `reconnect` (their refresh tokens belong to the old app). Connect: the client signs in through the browser to a loopback (PKCE), the hub exchanges the code; the refresh token is an integration credential `google-calendar:<user>` (injected by the hub's composition: `setCalendarCredentials`). Each fetch replaces the window `CALENDAR_PAST_MS` (7 days: the Timeline's longest range) before now … `CALENDAR_AHEAD_MS` after (no sync tokens: a window is self-healing); fetched while `onState` is watched (on subscribe if older than `CALENDAR_STALE_MS`, then every `CALENDAR_SYNC_MS`), one fetch per user at a time. A refused grant → status `reconnect` (no more fetching until connected again); other failures → `error`

## Where it is used

- Stored in the per-user `superslay` setting as `rest` (`@slayzone/tabs-state` `SuperSlaySettings`); a Pomodoro's work is the session clock's length (`superSlaySessionMinutes`)
- Settings › Rest (`@slayzone/task` `RestSettingsPage`): rhythm and levers, how a due break shows, Calendar (`RestCalendarSection`: the Google app field (`RestGoogleApp`, admins, gated on `rest-calendar-app`), connect through client host `oauth.loopback`, desktop only; which calendars; disconnect), Calendar rules (`RestCalendarRules`: first match wins, anything else a meeting; edit, move, new, back to defaults), the user's breaks, the preview (today's afternoon with its events when the calendar has any, else a sample)
- The log is written by each device (`@slayzone/task` `RestLogger` via `useRest`, mounted with SuperSlay's host): slaying while SuperSlay is open, breaks taken (no slaying meanwhile), Later (a skip for `REST_LATER_MS`), away while the computer is idle (client host `idle.seconds`, desktop only); nothing with the rhythm Off. `useRest` reads `rest.onState` while SuperSlay is open; a break shows again only from a state computed after the device's last write (`log.open/close` return `at`)
- The calendar in the app (`useCalendarEvents`: `rest.calendar.events`, classified by the user's rules): SuperSlay's header names the meeting, focus or rest going on, else the next one within 8 h (`NextEvent`, `headerEvent`); within the warning minutes it is lit and said once in a toast. The Timeline's Calendar lane (views and SuperSlay). `useRest` reads `rest.onState` with the rhythm Off too, for the calendar part
- SuperSlay (`SuperSlayRest.tsx`): the meter top left (Smart's level, Pomodoro's time to the break; its popover: the last hours' meter), the corner's Ring, the break pill (Start · Later · ⟳), the break screen (timer, steps, chime; ⏎/Esc back). Show as: nudge = the pill; after this task = the pill, then the screen once you move on; right away = the screen

## Dependencies

- server: `@slayzone/notify` (settings changes), `@slayzone/platform`, `@slayzone/settings-core`, `@slayzone/trpc-server`
