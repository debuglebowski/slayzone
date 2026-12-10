/** A SQLite `datetime('now')` (UTC, no zone) or an ISO string, as epoch ms. */
export function timeOf(value: string): number {
  const iso = /[zZ]|[+-]\d\d:?\d\d$/.test(value) ? value : `${value.replace(' ', 'T')}Z`
  const ms = Date.parse(iso)
  return Number.isNaN(ms) ? 0 : ms
}
