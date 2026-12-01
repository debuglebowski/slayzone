import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { format, isToday, isYesterday, parseISO } from 'date-fns'
import { CircleCheck, CircleDashed, CircleDot, Send } from 'lucide-react'
import type { DerivedAsk, DerivedTodo, ReportAuthor, TaskReport } from '@slayzone/task-contracts'
import { Button, cn, Input } from '@slayzone/ui'
import { useTRPC } from '../../trpc'
import { HubTooOld } from '../../HubTooOld'
import { useHubHasFeature } from '../../useHubHasFeature'
import { invalidateAcrossHubs } from '../../views/acrossHubs'
import { PanelFrame } from '../PanelFrame'
import { useTaskPageContext } from '../TaskPageContext'
import type { PanelKindProps } from './types'

/**
 * The task's Activity (`activity`): what its agents reported with `slay report`
 * (docs/plans/spaces-and-views.md, phase 1). Open questions first — answer them here,
 * the answer goes into the agent's session — then the todo list, then every report,
 * newest first.
 */

const GLYPH: Record<string, string> = { note: '•', ask: '?', answer: '↩', forward: '↗', todo: '☐' }

function authorLabel(a: ReportAuthor): string {
  if (a.type === 'user') return 'You'
  if (a.type === 'hook') return 'Auto'
  return a.id ?? 'Agent'
}

function dayLabel(iso: string): string {
  const d = parseISO(iso)
  return isToday(d) ? 'Today' : isYesterday(d) ? 'Yesterday' : format(d, 'EEE d MMM')
}

function OpenAsk({
  ask,
  onAnswer,
  busy
}: {
  ask: DerivedAsk
  onAnswer: (text: string) => void
  busy: boolean
}): React.JSX.Element {
  const [own, setOwn] = useState('')
  return (
    <div
      data-testid="activity-open-ask"
      className="rounded-md border border-border bg-muted/30 p-3 flex flex-col gap-2"
    >
      <div className="text-sm font-medium text-foreground">{ask.question}</div>
      {ask.context && <div className="text-xs text-muted-foreground">{ask.context}</div>}
      {ask.artifacts.length > 0 && (
        <div className="flex flex-wrap gap-1">
          {ask.artifacts.map((a) => (
            <span
              key={a}
              className="rounded border border-border px-1.5 py-0.5 text-[11px] text-muted-foreground"
            >
              {a}
            </span>
          ))}
        </div>
      )}
      {ask.source === 'hook' && (
        <div className="text-[11px] text-muted-foreground">
          Asked in the agent's own session: answer it there.
        </div>
      )}
      {ask.options.length > 0 && ask.source !== 'hook' && (
        <div className="flex flex-col gap-1">
          {ask.options.map((o, i) => (
            <button
              key={o.title}
              type="button"
              disabled={busy}
              onClick={() => onAnswer(o.title)}
              className="flex items-start gap-2 rounded-md border border-border bg-background px-2.5 py-1.5 text-left hover:border-ring disabled:opacity-50"
            >
              <span className="mt-0.5 shrink-0 rounded border border-border px-1 text-[10px] text-muted-foreground">
                {i + 1}
              </span>
              <span className="flex flex-col">
                <span className="text-xs font-medium text-foreground">{o.title}</span>
                {o.description && (
                  <span className="text-[11px] text-muted-foreground">{o.description}</span>
                )}
              </span>
            </button>
          ))}
        </div>
      )}
      <form
        hidden={ask.source === 'hook'}
        className="flex items-center gap-1.5"
        onSubmit={(e) => {
          e.preventDefault()
          if (own.trim()) onAnswer(own.trim())
        }}
      >
        <Input
          value={own}
          onChange={(e) => setOwn(e.target.value)}
          placeholder={ask.options.length ? 'Or write your own answer…' : 'Your answer…'}
          className="h-7 text-xs"
          disabled={busy}
        />
        <Button
          type="submit"
          size="icon"
          variant="ghost"
          aria-label="Answer"
          disabled={busy || !own.trim()}
        >
          <Send className="size-3.5" />
        </Button>
      </form>
    </div>
  )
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
        : report.type === 'todo'
          ? `${report.text ?? report.item ?? ''}${state ? ` · ${state}` : ''}`
          : (report.text ?? JSON.stringify(report.payload))
  return (
    <div
      className="flex items-start gap-2 py-1.5"
      data-testid="activity-row"
      data-type={report.type}
    >
      <span className="w-10 shrink-0 pt-px font-mono text-[10px] text-muted-foreground">
        {format(parseISO(report.createdAt), 'HH:mm')}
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

export function ActivityKind({ panelId }: PanelKindProps): React.JSX.Element {
  const { task } = useTaskPageContext()
  const trpc = useTRPC()
  const queryClient = useQueryClient()
  const hasReports = useHubHasFeature('task-reports')
  const query = useQuery(
    trpc.reports.listForTask.queryOptions({ taskId: task.id }, { enabled: hasReports === true })
  )
  const add = useMutation(
    trpc.reports.add.mutationOptions({
      onSettled: () => {
        void queryClient.invalidateQueries(
          trpc.reports.listForTask.queryFilter({ taskId: task.id })
        )
        // Views showing this task's questions (Inbox, board, Timeline).
        void invalidateAcrossHubs()
      }
    })
  )
  const data = query.data
  const open = data?.asks.filter((a) => !a.answer) ?? []
  const asksById = new Map((data?.asks ?? []).map((a) => [a.id, a.question]))
  const newestFirst = [...(data?.reports ?? [])].reverse()
  // A day label before the first report of each day.
  const days = newestFirst.map((r) => dayLabel(r.createdAt))
  return (
    <PanelFrame
      kind="activity"
      panelId={panelId}
      testId="task-activity-panel"
      className="overflow-hidden flex flex-col"
    >
      {hasReports === false && <HubTooOld what="Agents' reports" />}
      <div className="flex-1 min-h-0 overflow-y-auto p-3 flex flex-col gap-3">
        {data && data.reports.length === 0 && (
          <div className="m-auto max-w-64 text-center text-xs text-muted-foreground">
            Nothing reported yet. Agents report with{' '}
            <span className="font-mono">slay report note|ask|todo</span>.
          </div>
        )}
        {open.map((ask) => (
          <OpenAsk
            key={ask.id}
            ask={ask}
            busy={add.isPending}
            onAnswer={(text) =>
              add.mutate({ taskId: task.id, report: { type: 'answer', ref: ask.id, text } })
            }
          />
        ))}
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
    </PanelFrame>
  )
}
