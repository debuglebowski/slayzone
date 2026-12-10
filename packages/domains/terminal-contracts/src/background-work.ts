import type { BackgroundServer } from './types'

/**
 * What an agent session runs beside its main loop, as the hub publishes it
 * (`pty.onBackgroundJobs` events and `pty.sessionList` entries): background jobs
 * (Bash `run_in_background` / auto-backgrounded, `Monitor`), which of them listen on
 * TCP (dev servers), which are Monitors, and the background subagents still working.
 * Every count but `jobs` is optional: absent = 0 (also what a peer too old to send it
 * means).
 *
 * The row's background marker counts subagents + monitors + the other jobs; dev
 * servers get no marker ({@link backgroundMarkerOf}). None of it is the main agent's
 * state (the dot) or decides the agent group.
 */
export interface BackgroundWork {
  /** Background jobs still running (dev servers and Monitors among them). */
  jobs: number
  /** Of `jobs`, the ones listening on TCP ports (dev servers). */
  servers?: number
  /** Of `jobs`, the Monitors (not listening on a port). */
  monitors?: number
  /** Background subagents still working. */
  subagents?: number
}

/** The wire shape the hub publishes (`pty.onBackgroundJobs`); every field but `count`
 *  optional, so an older hub's event reads as jobs only. */
export interface BackgroundWorkPush {
  count: number
  servers?: readonly BackgroundServer[]
  monitors?: number
  subagents?: number
}

/** The breakdown a `background-jobs` event carries beside its count and servers. */
export type BackgroundWorkDetail = Pick<BackgroundWorkPush, 'monitors' | 'subagents'>

const n = (v: number | undefined): number => (v && v > 0 ? v : 0)

/** {@link BackgroundWork} of a push / session-list entry; zero counts left out. */
export function backgroundWorkOf(p: BackgroundWorkPush): BackgroundWork {
  const servers = p.servers?.length ?? 0
  return {
    jobs: n(p.count),
    ...(servers > 0 ? { servers } : {}),
    ...(n(p.monitors) > 0 ? { monitors: n(p.monitors) } : {}),
    ...(n(p.subagents) > 0 ? { subagents: n(p.subagents) } : {})
  }
}

/** Nothing runs in the background (no entry is kept for it). */
export function isBackgroundWorkEmpty(w: BackgroundWork | undefined): boolean {
  return !w || (n(w.jobs) === 0 && n(w.subagents) === 0)
}

/** Equal counts (absent = 0). */
export function sameBackgroundWork(
  a: BackgroundWork | undefined,
  b: BackgroundWork | undefined
): boolean {
  return (
    n(a?.jobs) === n(b?.jobs) &&
    n(a?.servers) === n(b?.servers) &&
    n(a?.monitors) === n(b?.monitors) &&
    n(a?.subagents) === n(b?.subagents)
  )
}

/** What the row's background marker shows: the total and its parts. */
export interface BackgroundMarker {
  /** subagents + monitors + jobs. */
  count: number
  subagents: number
  monitors: number
  /** Background jobs that are neither a Monitor nor a dev server. */
  jobs: number
}

/** The background marker of a session's work; null when there is nothing to count
 *  (dev servers are not counted: a server left running is not work in flight). */
export function backgroundMarkerOf(w: BackgroundWork | undefined): BackgroundMarker | null {
  if (!w) return null
  const subagents = n(w.subagents)
  // Monitors are jobs that listen on no port: never more than the jobs left once the
  // servers are out.
  const notServers = Math.max(0, n(w.jobs) - n(w.servers))
  const monitors = Math.min(n(w.monitors), notServers)
  const jobs = notServers - monitors
  const count = subagents + monitors + jobs
  return count > 0 ? { count, subagents, monitors, jobs } : null
}

const plural = (count: number, one: string, many: string): string =>
  `${count} ${count === 1 ? one : many}`

/** The marker's tooltip: "2 subagents working · 1 monitor · 1 background job". */
export function backgroundMarkerLabel(m: BackgroundMarker): string {
  return [
    m.subagents > 0 ? `${plural(m.subagents, 'subagent', 'subagents')} working` : null,
    m.monitors > 0 ? plural(m.monitors, 'monitor', 'monitors') : null,
    m.jobs > 0 ? plural(m.jobs, 'background job', 'background jobs') : null
  ]
    .filter(Boolean)
    .join(' · ')
}
