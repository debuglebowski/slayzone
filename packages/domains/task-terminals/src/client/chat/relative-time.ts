const MINUTE = 60_000
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR
const WEEK = 7 * DAY

// English like the rest of the UI; the clock and date formats follow the system.
const words = new Intl.RelativeTimeFormat('en', { numeric: 'always' })

/**
 * A chat message's time as Claude shows it: "just now", "13 hours ago",
 * "6 days ago"; from a week on, the date and time (the year only when not this
 * year). `now` is passed in so a caller's clock (`useNow`) drives re-renders.
 */
export function formatTimeAgo(timestamp: number, now: number): string {
  const elapsed = now - timestamp
  if (elapsed < MINUTE) return 'just now'
  if (elapsed < HOUR) return words.format(-Math.floor(elapsed / MINUTE), 'minute')
  if (elapsed < DAY) return words.format(-Math.floor(elapsed / HOUR), 'hour')
  if (elapsed < WEEK) return words.format(-Math.floor(elapsed / DAY), 'day')
  const date = new Date(timestamp)
  const sameYear = date.getFullYear() === new Date(now).getFullYear()
  return date.toLocaleString([], {
    ...(sameYear ? {} : { year: 'numeric' }),
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit'
  })
}
