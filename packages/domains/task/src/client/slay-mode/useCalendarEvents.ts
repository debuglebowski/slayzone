import { useQuery } from '@slayzone/transport/client/pane-queries'
import { classifyEvents, type ClassifiedEvent, type RestSettings } from '@slayzone/rest'
import { useHubHasFeature } from '@slayzone/transport/client'
import { useTRPC } from '../trpc'

/** How often the events are read again (the hub fetches Google every few minutes). */
const REFRESH_MS = 60_000

/**
 * The user's calendar events overlapping [from, to), classified by `rest`'s rules (so
 * an edit to them shows at once). Empty: no calendar connected, or a hub without one.
 * Round `from`/`to` (a minute, an hour): each new window is a new read.
 */
export function useCalendarEvents(
  from: number,
  to: number,
  rest: Pick<RestSettings, 'calendarRules' | 'breaks'>
): ClassifiedEvent[] {
  const trpc = useTRPC()
  const hasCalendar = useHubHasFeature('rest-calendar') === true
  const events = useQuery({
    ...trpc.rest.calendar.events.queryOptions({ from, to }),
    enabled: hasCalendar,
    // Read again on every mount (the hub may have fetched Google since), then each minute.
    staleTime: 0,
    refetchInterval: REFRESH_MS,
    placeholderData: (previous) => previous
  })
  return classifyEvents(events.data ?? [], rest.calendarRules, rest.breaks).filter(
    (e) => e.kind !== 'ignore'
  )
}
