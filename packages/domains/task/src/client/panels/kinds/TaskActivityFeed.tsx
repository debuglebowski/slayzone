import { formatTime, formatWeekdayDate } from '@slayzone/date-format'
import { useQuery } from '@slayzone/transport/client/pane-queries'
import { isToday, isYesterday, parseISO } from 'date-fns'
import { CircleCheck, CircleDashed, CircleDot } from 'lucide-react'
import {
  isStatusReportType,
  statusLine,
  type DerivedTodo,
  type ReportAuthor,
  type TaskReport
} from '@slayzone/task-contracts'
import { cn } from '@slayzone/ui'
import { useTRPC } from '../../trpc'

/**
 * A task's activity (docs/plans/spaces-and-views.md, phase 1), read only: its todo list,
 * then every report, newest first — notes an agent posted, the reply each turn ended
 * with, todos; and, stored before they were removed, done / blocked reports and asks
 * with their answers, forwards and hand-offs (history: nothing here acts on them). The
 * task's Activity panel (`ActivityKind`) shows it.
 */

const GLYPH: Record<string, string> = {
  note: '•',
  reply: '⏎',
  todo: '☐',
  done: '✓',
  blocked: '⊘',
  ask: '?',
  answer: '↩',
  forward: '↗',
  handoff: '⇄'
}

function authorLabel(a: ReportAuthor): string {
  if (a.type === 'user') return 'You'
  if (a.type === 'hook') return 'Auto'
  return a.id ?? 'Agent'
}

function dayLabel(iso: string): string {
  const d = parseISO(iso)
  return isToday(d) ? 'Today' : isYesterday(d) ? 'Yesterday' : formatWeekdayDate(d)
}

function Todos({ todos }: { todos: DerivedTodo[] }): React.JSX.Element {
  return (
    <div className="flex flex-col gap-0.5" data-testid="activity-todos">
      {todos.map((t) => {
        const Icon =
          t.state === 'done' ? CircleCheck : t.state === 'doing' ? CircleDot : CircleDashed
        return (
          <div key={t.item} className="flex items-center gap-2 text-xs">
            <Icon
              className={cn(
                'size-3.5 shrink-0',
                t.state === 'done'
                  ? 'text-muted-foreground'
                  : t.state === 'doing'
                    ? 'text-primary'
                    : 'text-muted-foreground/60'
              )}
            />
            <span
              className={cn(
                'truncate',
                t.state === 'done' ? 'text-muted-foreground line-through' : 'text-foreground'
              )}
            >
              {t.text}
            </span>
          </div>
        )
      })}
    </div>
  )
}

function ReportRow({
  report,
  askText
}: {
  report: TaskReport
  askText: string | null
}): React.JSX.Element {
  const state = typeof report.payload?.state === 'string' ? report.payload.state : null
  const text =
    report.type === 'answer'
      ? `${askText ? `${askText} → ` : ''}“${report.text ?? ''}”`
      : report.type === 'forward'
        ? `Passed on to you${askText ? `: ${askText}` : ''}`
        : report.type === 'handoff'
          ? `Handed on${askText ? `: ${askText}` : ''}`
          : report.type === 'todo'
            ? `${report.text ?? report.item ?? ''}${state ? ` · ${state}` : ''}`
            : isStatusReportType(report.type) && report.text
              ? statusLine(report.type, report.text)
              : (report.text ?? JSON.stringify(report.payload))
  return (
    <div
      className="flex items-start gap-2 py-1.5"
      data-testid="activity-row"
      data-type={report.type}
    >
      <span className="w-10 shrink-0 pt-px font-mono text-[10px] text-muted-foreground">
        {formatTime(parseISO(report.createdAt))}
      </span>
      <span className="w-4 shrink-0 text-center text-xs text-muted-foreground">
        {GLYPH[report.type] ?? '·'}
      </span>
      <div className="min-w-0 flex-1">
        <div className="text-xs text-foreground break-words">{text}</div>
        <div className="mt-0.5 text-[10px] text-muted-foreground">
          {report.type in GLYPH ? '' : `${report.type} · `}
          {authorLabel(report.author)}
        </div>
      </div>
    </div>
  )
}

export function TaskActivityFeed({
  taskId,
  enabled = true,
  className
}: {
  taskId: string
  /** False while the hub cannot answer (older than reports). */
  enabled?: boolean
  className?: string
}): React.JSX.Element {
  const trpc = useTRPC()
  const query = useQuery(trpc.reports.listForTask.queryOptions({ taskId }, { enabled }))
  const data = query.data
  // A stored ask's question, for the answer / forward / hand-off rows naming it.
  const asksById = new Map(
    (data?.reports ?? []).filter((r) => r.type === 'ask').map((r) => [r.id, r.text ?? ''])
  )
  const newestFirst = [...(data?.reports ?? [])].reverse()
  // A day label before the first report of each day.
  const days = newestFirst.map((r) => dayLabel(r.createdAt))
  return (
    <div
      data-testid="task-activity-feed"
      className={cn('flex-1 min-h-0 overflow-y-auto p-3 flex flex-col gap-3', className)}
    >
      {data && data.reports.length === 0 && (
        <div className="m-auto max-w-64 text-center text-xs text-muted-foreground">
          Nothing reported yet. Each agent turn ends with its reply here; an agent may post progress
          with <span className="font-mono">slay report note</span>.
        </div>
      )}
      {data && data.todos.length > 0 && <Todos todos={data.todos} />}
      {newestFirst.length > 0 && (
        <div className="flex flex-col">
          {newestFirst.map((r, i) => {
            const d = days[i]
            const divider = i === 0 || d !== days[i - 1]
            return (
              <div key={r.id}>
                {divider && (
                  <div className="pt-2 pb-1 text-[10px] font-medium uppercase tracking-wide text-muted-foreground">
                    {d}
                  </div>
                )}
                <ReportRow report={r} askText={r.ref ? (asksById.get(r.ref) ?? null) : null} />
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}
