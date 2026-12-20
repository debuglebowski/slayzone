import { useId, useState } from 'react'
import { ChevronRight, Clock } from 'lucide-react'
import { formatRelative, formatShortDateTime, formatTime } from '@slayzone/date-format'
import { type AgentSchedule, isScheduleLive, nextScheduleRun } from '@slayzone/terminal/client'
import { useNow } from '@slayzone/ui'

/** "09:13" today, "21 Dec, 09:13" another day. */
function when(at: number, now: number): string {
  const a = new Date(at)
  const n = new Date(now)
  const sameDay =
    a.getFullYear() === n.getFullYear() &&
    a.getMonth() === n.getMonth() &&
    a.getDate() === n.getDate()
  return sameDay ? formatTime(at) : formatShortDateTime(at, now)
}

/** What the row says about its next run, and its last. */
function runLine(s: AgentSchedule, now: number): string {
  const next = nextScheduleRun(s, now)
  const parts = [s.recurring ? s.schedule : 'Once']
  if (next !== null) {
    // A one-shot past its time runs once the agent is free (the CLI waits for it).
    parts.push(
      next <= now ? `due ${when(next, now)}, waits for the agent` : `next ${when(next, now)}`
    )
  }
  if (s.lastRunAt !== null) parts.push(`ran ${formatRelative(s.lastRunAt, now)}`)
  return parts.join(' · ')
}

/**
 * Schedules the agent set (Claude Code `CronCreate`): a prompt it runs later, by
 * itself, while this agent's process lives. A compact composer disclosure beside
 * the background jobs: how many, then each one's prompt, when it runs next and
 * when it last ran. Nothing here cancels one — the CLI has no control for it;
 * the agent does (`CronDelete`), when asked.
 */
export function ComposerSchedules({ schedules }: { schedules: readonly AgentSchedule[] }) {
  const [open, setOpen] = useState(false)
  const id = useId()
  // Minutes are enough: next runs are minute-precise; it also drops expired ones.
  const now = useNow(30_000, { enabled: schedules.length > 0 })
  const live = schedules.filter((s) => isScheduleLive(s, now))
  if (live.length === 0) return null
  return (
    <div
      data-testid="composer-schedules"
      className={`mb-2 ${open ? 'w-full' : 'w-fit max-w-full'} min-w-0 overflow-hidden rounded-md border border-border/50 bg-muted/10 text-xs`}
    >
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        aria-controls={id}
        className="flex w-full items-center gap-1.5 px-2 py-[5px] text-2xs leading-4 text-muted-foreground hover:bg-muted/50 hover:text-foreground"
      >
        <Clock className="size-3 shrink-0 text-info" aria-hidden="true" />
        <span className="min-w-0 truncate">{live.length} scheduled</span>
        <ChevronRight
          className={`ml-auto size-3 shrink-0 transition-transform ${open ? 'rotate-90' : ''}`}
          aria-hidden="true"
        />
      </button>
      {open && (
        <div id={id} className="max-h-56 overflow-y-auto border-t border-border/40 bg-muted/20">
          <ul className="divide-y divide-border/40">
            {live.map((s) => (
              <li key={s.id} className="min-w-0 px-3 py-2" data-testid="composer-schedule">
                <div className="truncate text-foreground" title={s.prompt}>
                  {s.prompt || 'Scheduled prompt'}
                </div>
                <div className="mt-0.5 truncate text-muted-foreground">{runLine(s, now)}</div>
                <details className="mt-1 text-muted-foreground">
                  <summary className="w-fit cursor-pointer text-2xs hover:text-foreground">
                    Details
                  </summary>
                  <div className="mt-1 font-mono">
                    {s.id} · {s.cron}
                  </div>
                  <div className="mt-1 whitespace-pre-wrap [overflow-wrap:anywhere]">
                    {s.prompt}
                  </div>
                </details>
              </li>
            ))}
          </ul>
          <div className="border-t border-border/40 px-3 py-1.5 text-2xs text-muted-foreground">
            They run while this agent is running. To cancel one, ask the agent.
          </div>
        </div>
      )}
    </div>
  )
}
