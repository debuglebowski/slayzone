import { createContext, use } from 'react'
import { Compass, CornerDownRight } from 'lucide-react'
import { statusLine, type Task, type TaskReportDigest } from '@slayzone/task-contracts'
import { cn } from '@slayzone/ui'
import type { ExtraCardProperties } from './boardState'

/**
 * The card properties a view's Tasks panel adds to the Home board's cards and rows
 * (docs/plans/spaces-and-views.md): Project, Latest note (the newest note or reply),
 * Progress (todos done of total) and Orchestrator (🧭 N for a task that controls N, ↳
 * for who controls it). A board without the context — the Home tab's — shows none of
 * them.
 */
export interface CardExtras {
  show: ExtraCardProperties
  digest: ReadonlyMap<string, TaskReportDigest>
  projectOf: (projectId: string) => { name: string; color: string } | undefined
  controllerOf: ReadonlyMap<string, string>
  controlledCount: ReadonlyMap<string, number>
  titleOf: (taskId: string) => string | undefined
}

export const CardExtrasContext = createContext<CardExtras | null>(null)

/** The extras of a board that has them, or null (the Home board). */
export function useCardExtras(): CardExtras | null {
  return use(CardExtrasContext)
}

/** What a card shows of the extras: null when nothing. */
export function cardExtrasOf(x: CardExtras | null, task: Task) {
  if (!x) return null
  const d = x.digest.get(task.id)
  const project = x.show.project ? x.projectOf(task.project_id) : undefined
  const controls = x.show.orchestrator ? (x.controlledCount.get(task.id) ?? 0) : 0
  const controller = x.show.orchestrator ? x.controllerOf.get(task.id) : undefined
  const extras = {
    note: x.show.note && d?.note ? statusLine(d.noteType ?? 'note', d.note) : null,
    progress: x.show.progress && d && d.todosTotal > 0 ? d : null,
    project,
    controls,
    controllerTitle: controller ? (x.titleOf(controller) ?? null) : null
  }
  const any =
    extras.note !== null ||
    extras.progress !== null ||
    !!extras.project ||
    extras.controls > 0 ||
    extras.controllerTitle !== null
  return any ? extras : null
}

export type CardExtrasData = NonNullable<ReturnType<typeof cardExtrasOf>>

/** The newest note under a card's or row's title. */
export function CardNote({
  note,
  className
}: {
  note: string
  className?: string
}): React.JSX.Element {
  return (
    <span
      data-testid="card-note"
      className={cn('block text-[11px] leading-snug text-muted-foreground', className)}
    >
      {note}
    </span>
  )
}

/** Progress · Orchestrator · Project, as small chips. */
export function CardExtrasChips({
  extras,
  className
}: {
  extras: CardExtrasData
  className?: string
}): React.JSX.Element | null {
  const { progress, controls, controllerTitle, project } = extras
  if (!progress && !controls && !controllerTitle && !project) return null
  return (
    <span className={cn('flex min-w-0 flex-wrap items-center gap-2', className)}>
      {controls > 0 && (
        <span
          data-testid="card-orchestrates"
          className="flex shrink-0 items-center gap-0.5 text-[10px] text-agent-foreground"
          title={`Controls ${controls} task${controls === 1 ? '' : 's'}`}
        >
          <Compass className="size-3" />
          {controls}
        </span>
      )}
      {controllerTitle && (
        <span
          data-testid="card-controlled-by"
          className="flex min-w-0 max-w-40 shrink items-center gap-0.5 text-[10px] text-agent-foreground"
          title={`Controlled by ${controllerTitle}`}
        >
          <CornerDownRight className="size-3 shrink-0" />
          <span className="truncate">{controllerTitle}</span>
        </span>
      )}
      {progress && (
        <span
          data-testid="card-progress"
          className="flex shrink-0 items-center gap-1 text-[10px] text-muted-foreground"
          title={`${progress.todosDone} of ${progress.todosTotal} todos done`}
        >
          <span className="h-1 w-10 overflow-hidden rounded-full bg-muted">
            <span
              className="block h-full rounded-full bg-success"
              style={{ width: `${(progress.todosDone / progress.todosTotal) * 100}%` }}
            />
          </span>
          {progress.todosDone}/{progress.todosTotal}
        </span>
      )}
      {project && (
        <span
          data-testid="card-project"
          className="ml-auto flex min-w-0 shrink items-center gap-1 text-[10px] text-muted-foreground"
        >
          <span
            className="size-1.5 shrink-0 rounded-full"
            style={{ backgroundColor: project.color }}
          />
          <span className="truncate">{project.name}</span>
        </span>
      )}
    </span>
  )
}
