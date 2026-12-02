import { isCompletedStatus, type Project } from '@slayzone/projects-contracts'
import type { Task } from '@slayzone/task-contracts'
import type { TerminalState } from '@slayzone/terminal-contracts'
import { useSessionStateRaw } from '@slayzone/terminal/client'
import {
  resolveIdRef,
  type TaskRefRenderer,
  type TaskRefRendererProps
} from '@slayzone/task-terminals'
import { cn } from '@slayzone/ui'
import { useBoardTasksAndProjects } from './useBoardTasks'
import { useOpenAsksAcrossHubs } from './views/hubReports'

/**
 * A task reference in a chat as a chip (docs/plans/spaces-and-views.md, phase 4): the
 * task's state as a dot and its title. It is a `slayzone://task/<id>` link, so the chat's
 * own link handling opens the task. A reference to no task on this board stays text.
 */

export type TaskChipState = 'waiting' | 'running' | 'done' | 'idle'

const STATE_LABEL: Record<TaskChipState, string> = {
  waiting: 'Waiting on you',
  running: 'Running',
  done: 'Done',
  idle: 'Idle'
}

const STATE_DOT: Record<TaskChipState, string> = {
  waiting: 'bg-warning ring-2 ring-warning/25',
  running: 'bg-info',
  done: 'bg-success',
  idle: 'bg-muted-foreground/50'
}

/** Where a task stands, at a glance: an open question first, then its agent, then its status. */
export function taskChipState(input: {
  waiting: boolean
  agent: TerminalState | undefined
  done: boolean
}): TaskChipState {
  if (input.waiting) return 'waiting'
  if (input.agent === 'running' || input.agent === 'starting' || input.agent === 'background')
    return 'running'
  return input.done ? 'done' : 'idle'
}

/** The board's task a reference names: its exact id, else the one id the prefix picks out. */
export function resolveTaskRef(ref: string, tasks: readonly Task[]): Task | null {
  const id = resolveIdRef(
    ref.toLowerCase(),
    tasks.map((t) => t.id)
  )
  return id ? (tasks.find((t) => t.id === id) ?? null) : null
}

function TaskChip({
  task,
  projects,
  label
}: {
  task: Task
  projects: readonly Project[]
  label: React.ReactNode | null
}): React.JSX.Element {
  const agent = useSessionStateRaw(`${task.id}:${task.id}`)
  // Every hub's open asks, shared with the Inbox: one poll however many chips show.
  const asks = useOpenAsksAcrossHubs()
  const columns = projects.find((p) => p.id === task.project_id)?.columns_config
  const state = taskChipState({
    waiting: (asks.data ?? []).some((a) => a.taskId === task.id),
    agent,
    done: isCompletedStatus(task.status, columns)
  })
  return (
    <a
      href={`slayzone://task/${task.id}`}
      data-task-chip={task.id}
      data-state={state}
      title={`${task.title} · ${STATE_LABEL[state]}`}
      className="not-prose mx-px inline-flex max-w-72 items-center gap-1.5 rounded-md border border-border bg-surface-2 px-2 py-px align-middle text-xs font-normal leading-[18px] text-foreground no-underline hover:border-muted-foreground hover:no-underline"
    >
      <span aria-hidden className={cn('size-[7px] shrink-0 rounded-full', STATE_DOT[state])} />
      <span className="truncate">{label ?? task.title}</span>
    </a>
  )
}

/** The chat's task-reference renderer (`TaskRefRendererContext`), on the board of this hub. */
export function TaskRefChip({ taskRef, label, fallback }: TaskRefRendererProps): React.JSX.Element {
  const board = useBoardTasksAndProjects({ enabled: true })
  const task = board ? resolveTaskRef(taskRef, board.tasks) : null
  if (!board || !task) return <>{fallback}</>
  return <TaskChip task={task} projects={board.projects} label={label} />
}

/** The chat's task-reference renderer (`TaskRefRendererContext`): a stable function. */
export const renderTaskRefChip: TaskRefRenderer = (props) => <TaskRefChip {...props} />
