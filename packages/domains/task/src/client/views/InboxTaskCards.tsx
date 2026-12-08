import { RefText } from '@slayzone/refs/client'
import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { format, isToday, parseISO } from 'date-fns'
import { CircleCheck, CircleDashed, CircleDot } from 'lucide-react'
import type { DerivedReports, TaskReport } from '@slayzone/task-contracts'
import { cn } from '@slayzone/ui'
import { useTRPC } from '../trpc'

/**
 * Beside an Inbox question, the asking task as two cards: its todos (done of total) and
 * its story — what its agents reported, oldest first, ending in the question itself.
 */

/** The asking task's reports (on the hub the caller is scoped to). */
export function useTaskReports(taskId: string): DerivedReports & { reports: TaskReport[] } {
  const trpc = useTRPC()
  const { data } = useQuery(trpc.reports.listForTask.queryOptions({ taskId }))
  return data ?? { reports: [], headline: null, asks: [], todos: [] }
}

function CardHead({ label, count }: { label: string; count: string }): React.JSX.Element {
  return (
    <div className="flex items-center justify-between text-[10px] font-medium tracking-wider text-muted-foreground uppercase">
      <span>{label}</span>
      <span className="tabular-nums">{count}</span>
    </div>
  )
}

const CARD = 'flex flex-col gap-2 rounded-xl border border-border bg-card px-3.5 py-3 shadow-sm'

function TodosCard({ todos }: { todos: DerivedReports['todos'] }): React.JSX.Element {
  const done = todos.filter((t) => t.state === 'done').length
  return (
    <div data-testid="inbox-todos" className={CARD}>
      <CardHead label="Todos" count={todos.length ? `${done}/${todos.length}` : '–'} />
      {todos.length === 0 ? (
        <div className="text-xs text-muted-foreground italic">No todos reported</div>
      ) : (
        <>
          <div className="h-1 overflow-hidden rounded-full bg-muted">
            <div
              className="h-full rounded-full bg-success"
              style={{ width: `${Math.round((done / todos.length) * 100)}%` }}
            />
          </div>
          <div className="flex flex-col gap-1">
            {todos.map((t) => {
              const Icon =
                t.state === 'done' ? CircleCheck : t.state === 'doing' ? CircleDot : CircleDashed
              return (
                <div key={t.item} className="flex items-center gap-2 text-xs" title={t.text}>
                  <Icon
                    className={cn(
                      'size-3.5 shrink-0',
                      t.state === 'done'
                        ? 'text-success'
                        : t.state === 'doing'
                          ? 'text-primary'
                          : 'text-muted-foreground/60'
                    )}
                  />
                  <span
                    className={cn(
                      'truncate',
                      t.state === 'done' ? 'text-muted-foreground' : 'text-foreground'
                    )}
                  >
                    <RefText text={t.text} />
                  </span>
                </div>
              )
            })}
          </div>
        </>
      )}
    </div>
  )
}

/** The dot of a story line: what kind of report it is. */
const DOT: Record<string, string> = {
  note: 'bg-muted-foreground/50',
  done: 'bg-success',
  blocked: 'bg-destructive',
  ask: 'bg-warning',
  answer: 'bg-info',
  forward: 'bg-muted-foreground/50',
  handoff: 'bg-muted-foreground/50'
}

/** Lines shown before "+N earlier". */
const STORY_TAIL = 8

function storyText(r: TaskReport, askText: Map<string, string>): string {
  const of = r.ref ? askText.get(r.ref) : undefined
  if (r.type === 'ask') return `Asked: ${r.text ?? ''}`
  if (r.type === 'answer') return `${of ? `${of} → ` : ''}“${r.text ?? ''}”`
  if (r.type === 'forward') return `Passed on to you${of ? `: ${of}` : ''}`
  if (r.type === 'handoff') return `Handed to an agent${of ? `: ${of}` : ''}`
  if (r.type === 'blocked') return `Blocked: ${r.text ?? ''}`
  if (r.type === 'done') return `Done: ${r.text ?? ''}`
  return r.text ?? JSON.stringify(r.payload)
}

function StoryCard({
  reports,
  asks,
  askId
}: {
  reports: TaskReport[]
  asks: DerivedReports['asks']
  /** The question the Inbox shows: its line is "Asked you", highlighted. */
  askId: string
}): React.JSX.Element {
  const [all, setAll] = useState(false)
  const askText = new Map(asks.map((a) => [a.id, a.question]))
  // Todos have their own card.
  const lines = reports.filter((r) => r.type !== 'todo')
  const hidden = all ? 0 : Math.max(lines.length - STORY_TAIL, 0)
  const shown = lines.slice(hidden)
  return (
    <div data-testid="inbox-story" className={CARD}>
      <CardHead label="Story" count={String(lines.length)} />
      {lines.length === 0 && (
        <div className="text-xs text-muted-foreground italic">Nothing reported yet</div>
      )}
      {hidden > 0 && (
        <button
          type="button"
          onClick={() => setAll(true)}
          className="self-start text-[11px] text-muted-foreground hover:text-foreground"
        >
          +{hidden} earlier
        </button>
      )}
      <div className="relative flex flex-col">
        {shown.length > 1 && (
          <span aria-hidden className="absolute top-2 bottom-2 left-[47px] w-px bg-border" />
        )}
        {shown.map((r) => {
          const at = parseISO(r.createdAt)
          const isAsk = r.id === askId
          return (
            <div
              key={r.id}
              data-testid="inbox-story-line"
              data-type={r.type}
              className="relative flex items-start gap-2 py-1"
            >
              <span className="w-9 shrink-0 pt-px text-right font-mono text-[10px] text-muted-foreground">
                {isToday(at) ? format(at, 'HH:mm') : format(at, 'd MMM')}
              </span>
              <span
                className={cn(
                  'mt-1 size-2 shrink-0 rounded-full ring-2 ring-card',
                  DOT[r.type] ?? 'bg-muted-foreground/50',
                  isAsk && 'ring-warning/30'
                )}
              />
              <span
                title={storyText(r, askText)}
                className={cn(
                  'line-clamp-2 min-w-0 flex-1 text-xs break-words',
                  isAsk ? 'font-medium text-warning' : 'text-foreground'
                )}
              >
                {isAsk ? 'Asked you' : storyText(r, askText)}
              </span>
            </div>
          )
        })}
      </div>
    </div>
  )
}

/** The asking task's todos and story, as cards. */
export function InboxTaskCards({
  taskId,
  askId
}: {
  taskId: string
  askId: string
}): React.JSX.Element {
  const { reports, asks, todos } = useTaskReports(taskId)
  return (
    <div className="flex flex-col gap-3">
      <TodosCard todos={todos} />
      <StoryCard reports={reports} asks={asks} askId={askId} />
    </div>
  )
}
