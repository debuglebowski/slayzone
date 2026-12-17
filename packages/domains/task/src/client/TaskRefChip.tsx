import type { CSSProperties } from 'react'
import { useQuery } from '@slayzone/transport/client/pane-queries'
import { isCompletedStatus, type Project } from '@slayzone/projects-contracts'
import { RefChip, RefDot, resolveIdRef, type RefDotTone } from '@slayzone/refs/client'
import {
  mainAgentSessionId,
  isStatusReportType,
  statusLine,
  taskAgentGroup,
  taskStage,
  type Task
} from '@slayzone/task-contracts'
import type { TerminalState } from '@slayzone/terminal-contracts'
import { useBlockedTaskIds, useSessionStateRaw } from '@slayzone/terminal/client'
import { HubScope } from '@slayzone/transport/client'
import { getColumnById } from '@slayzone/workflow'
import { useTRPC } from './trpc'

/**
 * A task reference as a chip (`@slayzone/refs`): the task's state as a dot and its title,
 * tinted with its project's colour; on hover its project, status, newest report and
 * subtasks. A click opens the task.
 */

export type TaskChipState = 'waiting' | 'running' | 'done' | 'idle'

const STATE_LABEL: Record<TaskChipState, string> = {
  waiting: 'Waiting on you',
  running: 'Running',
  done: 'Done',
  idle: 'Idle'
}

const STATE_TONE: Record<TaskChipState, RefDotTone> = {
  waiting: 'warning',
  running: 'info',
  done: 'success',
  idle: 'muted'
}

/** Where a task stands, at a glance: Needs you first, then its agent, then its status. */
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

/** The task a reference names: its exact id, else the one id the prefix picks out. */
export function resolveTaskRef(ref: string, tasks: readonly Task[]): Task | null {
  const id = resolveIdRef(
    ref.toLowerCase(),
    tasks.map((t) => t.id)
  )
  return id ? (tasks.find((t) => t.id === id) ?? null) : null
}

function useTaskChipState(task: Task, projects: readonly Project[]): TaskChipState {
  const agent = useSessionStateRaw(mainAgentSessionId(task))
  const blocked = useBlockedTaskIds().has(task.id)
  const columns = projects.find((p) => p.id === task.project_id)?.columns_config
  const done = isCompletedStatus(task.status, columns)
  return taskChipState({
    // Needs you: the agent group (agent state only).
    waiting:
      taskAgentGroup(task, agent, blocked, taskStage(task.status, columns, done)) === 'needs-you',
    agent,
    done
  })
}

export interface TaskRefChipProps {
  task: Task
  /** Every hub's projects (a task's project says what its statuses mean). */
  projects: readonly Project[]
  /** Every hub's tasks (the hover card lists subtasks). */
  tasks: readonly Task[]
  /** The hub the task is on (the hover card reads its reports there). */
  hubId: string | null
  /** An explicit link's own label; null: the task's title. */
  label: React.ReactNode | null
}

export function TaskRefChip({
  task,
  projects,
  tasks,
  hubId,
  label
}: TaskRefChipProps): React.JSX.Element {
  const state = useTaskChipState(task, projects)
  const tint = projects.find((p) => p.id === task.project_id)?.color || undefined
  return (
    <RefChip
      target={{ kind: 'task', ref: task.id }}
      icon={<RefDot tone={STATE_TONE[state]} />}
      label={label ?? task.title}
      title={`${task.title} · ${STATE_LABEL[state]}`}
      data={{ 'data-task-chip': task.id, 'data-state': state }}
      tint={tint}
      hover={
        <TaskRefPreview task={task} projects={projects} tasks={tasks} hubId={hubId} state={state} />
      }
    />
  )
}

const SUBTASKS_SHOWN = 6

/**
 * The hover card: what a task is about without opening it. Its head is a link preview: the
 * state dot on a tile in the project's colour, the title, then state · project · column.
 */
function TaskRefPreview({
  task,
  projects,
  tasks,
  hubId,
  state
}: Omit<TaskRefChipProps, 'label'> & { state: TaskChipState }): React.JSX.Element {
  const project = projects.find((p) => p.id === task.project_id)
  const column = getColumnById(task.status, project?.columns_config)
  const subtasks = tasks.filter((t) => t.parent_id === task.id && !t.archived_at)
  const parent = task.parent_id ? tasks.find((t) => t.id === task.parent_id) : undefined
  const k = { '--k': project?.color || 'var(--muted-foreground)' } as CSSProperties
  return (
    <div data-testid="task-ref-preview" className="flex flex-col gap-2" style={k}>
      <div className="flex items-start gap-2.5">
        <span className="grid size-9 shrink-0 place-items-center rounded-[9px] border border-[color-mix(in_oklch,var(--k)_35%,transparent)] bg-[color-mix(in_oklch,var(--k)_18%,var(--color-surface-2))] [&>span]:size-2.5">
          <RefDot tone={STATE_TONE[state]} />
        </span>
        <div className="flex min-w-0 flex-col gap-0.5">
          <span className="font-medium leading-snug text-foreground">{task.title}</span>
          <span className="text-xs text-muted-foreground">
            <span className="font-medium text-[color-mix(in_oklch,var(--k)_70%,var(--foreground))]">
              {STATE_LABEL[state]}
            </span>
            {[project?.name, column?.label ?? task.status]
              .filter(Boolean)
              .map((part) => ` · ${part}`)
              .join('')}
          </span>
        </div>
      </div>
      {parent && (
        <div className="truncate text-xs text-muted-foreground">Subtask of {parent.title}</div>
      )}
      {hubId ? (
        <HubScope hubId={hubId}>
          <LatestReport taskId={task.id} />
        </HubScope>
      ) : (
        <LatestReport taskId={task.id} />
      )}
      {subtasks.length > 0 && (
        <div className="flex flex-col gap-1 border-t border-border pt-2">
          <div className="text-2xs uppercase tracking-wide text-muted-foreground">
            Subtasks ({subtasks.length})
          </div>
          {subtasks.slice(0, SUBTASKS_SHOWN).map((s) => (
            <SubtaskLine key={s.id} task={s} projects={projects} />
          ))}
          {subtasks.length > SUBTASKS_SHOWN && (
            <div className="text-xs text-muted-foreground">
              +{subtasks.length - SUBTASKS_SHOWN} more
            </div>
          )}
        </div>
      )}
    </div>
  )
}

function SubtaskLine({
  task,
  projects
}: {
  task: Task
  projects: readonly Project[]
}): React.JSX.Element {
  const state = useTaskChipState(task, projects)
  return (
    <div className="flex items-center gap-1.5 text-xs">
      <RefDot tone={STATE_TONE[state]} />
      <span className="truncate">{task.title}</span>
    </div>
  )
}

/** The task's newest status report (note, done, blocked): what its agent last said. */
function LatestReport({ taskId }: { taskId: string }): React.JSX.Element | null {
  const trpc = useTRPC()
  const { data } = useQuery(trpc.reports.listForTask.queryOptions({ taskId }))
  const latest = data?.headline
  if (!latest?.text || !isStatusReportType(latest.type)) return null
  return (
    <div className="line-clamp-3 rounded-md bg-muted/50 px-2 py-1.5 text-xs text-foreground">
      {statusLine(latest.type, latest.text)}
    </div>
  )
}
