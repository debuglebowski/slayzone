# Rest Domain

SuperSlay's breaks: when one is due, which one, and what the calendar does to it.
Design: task f377c72c, artifacts `superslay-rest.html` (design) and `superslay-rest-plan.html` (phases).

## Contracts (shared/) — pure, no I/O

- Rhythms: `off` · `pomodoro` (work / short / long / long every N) · `smart` (the rest meter)
- `meterLevel`, `meterSeries`, `meterFullAt`: the meter over the user's log (slaying, break, away) and calendar. Fills only while SuperSlay is open, slower in meetings; breaks, being away and rest events empty it `RECOVERY_RATIO` times as fast
- `pomodoroState`: slaying since the last break, until the next one, short or long
- `pickBreak`: the user's break that fits a length budget (moves you after `MOVE_AFTER_MINUTES` still, not the last one, closest to the target)
- `classifyEvent(s)`: calendar event → `meeting | focus | rest | off | ignore` by the user's rules (first match); a break's calendar name → that break, planned
- `restState`: everything above for now: the level or clock, the break due (planned, full, clock, before a meeting; held in meetings and focus), the calendar now/next and the warning
- Defaults: `DEFAULT_REST_SETTINGS`, `DEFAULT_BREAKS`, `BREAK_SUGGESTIONS`, `DEFAULT_CALENDAR_RULES`

## Dependencies

None.
