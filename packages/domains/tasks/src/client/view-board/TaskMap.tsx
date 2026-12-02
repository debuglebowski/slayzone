import type { KeyboardEvent } from 'react'
import type { Task } from '@slayzone/task-contracts'
import { useTaskTerminalState } from '@slayzone/terminal'
import { cn, useAppearance } from '@slayzone/ui'
import type { Column } from '../kanban'
import type { ControlIndex } from './groups'
import {
  layoutRadial,
  layoutZones,
  type MapBox,
  type MapNodeState,
  type MapPoint,
  mapLabel,
  mapNodeState,
  type QuestionFlow,
  questionFlows,
  YOU
} from './mapLayout'

/**
 * The Tasks panel's Map display (docs/plans/spaces-and-views.md). Grouped by
 * orchestrator: You in the middle, each task linked to whoever controls it, and every
 * open question a dot travelling toward whoever holds it — up to You when it is yours.
 * Any other grouping: one zone per group. A dot's fill is its state, its ring its
 * project's colour; an orchestrator is bigger and shows how many tasks it controls.
 * A click opens the dot's question in the Inbox, or else the task.
 */

const STATE_FILL: { readonly [S in MapNodeState]: string } = {
  waiting: 'fill-warning',
  running: 'fill-info',
  done: 'fill-success',
  idle: 'fill-muted-foreground',
  blocked: 'fill-destructive'
}

const LEGEND: { state: MapNodeState; label: string }[] = [
  { state: 'waiting', label: 'Waiting' },
  { state: 'running', label: 'Running' },
  { state: 'idle', label: 'Idle' },
  { state: 'blocked', label: 'Blocked' },
  { state: 'done', label: 'Done' }
]

const LEGEND_DOT: { readonly [S in MapNodeState]: string } = {
  waiting: 'bg-warning',
  running: 'bg-info',
  done: 'bg-success',
  idle: 'bg-muted-foreground',
  blocked: 'bg-destructive'
}

export interface TaskMapProps {
  /** The tasks shown (filters applied), in the board's order. */
  tasks: readonly Task[]
  /** Any task by id: an orchestrator outside the shown ones is still drawn. */
  taskById: ReadonlyMap<string, Task>
  /** Grouped by orchestrator: the radial tree. Else these groups' zones. */
  byOrchestrator: boolean
  groups: readonly Column[]
  showEmpty: boolean
  index: ControlIndex
  openAsksOf: (taskId: string) => number
  /** Open questions and who holds each (null: you). */
  asks: ReadonlyArray<{ taskId: string; holderId: string | null }>
  projectColor: (projectId: string) => string | undefined
  isDone: (task: Task) => boolean
  blockedTaskIds?: ReadonlySet<string>
  onOpenTask: (task: Task) => void
  onOpenAsks: (taskId: string) => void
}

export function TaskMap(props: TaskMapProps): React.JSX.Element {
  const { tasks, byOrchestrator, groups, showEmpty } = props
  if (tasks.length === 0 && (byOrchestrator || !showEmpty))
    return (
      <MapFrame>
        <div className="flex flex-1 items-center justify-center text-sm text-muted-foreground">
          Nothing matches.
        </div>
      </MapFrame>
    )
  return (
    <MapFrame>
      {byOrchestrator ? (
        <OrchestratorMap {...props} />
      ) : (
        <ZonesMap {...props} groups={groups} showEmpty={showEmpty} />
      )}
    </MapFrame>
  )
}

function MapFrame({ children }: { children: React.ReactNode }): React.JSX.Element {
  return (
    <div data-testid="task-map" className="flex h-full min-h-0 flex-col">
      {children}
      <div className="flex shrink-0 flex-wrap gap-3 px-1 pt-2 text-[11px] text-muted-foreground">
        {LEGEND.map((l) => (
          <span key={l.state} className="flex items-center gap-1.5">
            <i className={cn('size-2 rounded-full', LEGEND_DOT[l.state])} />
            {l.label}
          </span>
        ))}
        <span className="flex items-center gap-1.5">
          <i className="size-2 rounded-full border-2 border-muted-foreground" />
          Project
        </span>
      </div>
    </div>
  )
}

type NodeProps = Pick<
  TaskMapProps,
  'projectColor' | 'isDone' | 'blockedTaskIds' | 'onOpenTask' | 'onOpenAsks'
>

const viewBoxOf = (b: MapBox): string => `${b.x} ${b.y} ${b.width} ${b.height}`

/** What every dot needs from the map's props. */
const nodePropsOf = (p: TaskMapProps): NodeProps => ({
  projectColor: p.projectColor,
  isDone: p.isDone,
  blockedTaskIds: p.blockedTaskIds,
  onOpenTask: p.onOpenTask,
  onOpenAsks: p.onOpenAsks
})

function OrchestratorMap(props: TaskMapProps): React.JSX.Element {
  const { tasks, taskById, index, asks, openAsksOf } = props
  const node = nodePropsOf(props)
  const { reduceMotion } = useAppearance()
  const ids = tasks.map((t) => t.id)
  const isOrchestrator = (id: string): boolean => (index.controlled.get(id)?.length ?? 0) > 0
  const layout = layoutRadial(
    ids,
    index.controllerOf,
    (id) => isOrchestrator(id) && taskById.has(id)
  )
  const nodes = layout.nodes.filter((n) => taskById.has(n.id))
  const at = new Map<string, MapPoint>([[YOU, layout.you], ...nodes.map((n) => [n.id, n] as const)])
  const flows = questionFlows(layout, asks).filter((f) => f.path.every((p) => at.has(p)))
  const forYou = flows.filter((f) => !f.held).length
  return (
    <svg
      viewBox={viewBoxOf(layout.box)}
      preserveAspectRatio="xMidYMid meet"
      className="min-h-0 w-full flex-1"
      role="img"
      aria-label="Tasks by orchestrator"
    >
      {nodes.map((n) => {
        const from = at.get(n.parent) ?? layout.you
        return (
          <line
            key={`edge:${n.id}`}
            data-testid="map-edge"
            data-from={n.id}
            data-to={n.parent}
            x1={n.x}
            y1={n.y}
            x2={from.x}
            y2={from.y}
            strokeWidth={1.5}
            className={openAsksOf(n.id) > 0 ? 'stroke-warning/50' : 'stroke-border'}
          />
        )
      })}
      <g data-testid="map-you" transform={`translate(${layout.you.x},${layout.you.y})`}>
        <circle r={26} strokeWidth={2.5} className="fill-primary/20 stroke-primary" />
        <text y={5} textAnchor="middle" className="fill-foreground text-[13px] font-bold">
          You
        </text>
        <text y={44} textAnchor="middle" className="fill-warning-foreground text-[11px]">
          {forYou} question{forYou === 1 ? '' : 's'} for you
        </text>
      </g>
      {nodes.map((n) => {
        const task = taskById.get(n.id)!
        return (
          <MapNode
            key={n.id}
            task={task}
            x={n.x}
            y={n.y}
            controls={isOrchestrator(n.id) ? (index.controlled.get(n.id)?.length ?? 0) : 0}
            openAsks={openAsksOf(n.id)}
            maxChars={n.depth >= 2 ? 16 : 20}
            {...node}
          />
        )
      })}
      {flows.map((f, i) => (
        <QuestionDot key={`${f.taskId}:${i}`} flow={f} at={at} still={reduceMotion} />
      ))}
    </svg>
  )
}

function QuestionDot({
  flow,
  at,
  still
}: {
  flow: QuestionFlow
  at: ReadonlyMap<string, MapPoint>
  still: boolean
}): React.JSX.Element {
  const points = flow.path.map((id) => at.get(id)!)
  const d = `M${points.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' L')}`
  const className = flow.held ? 'fill-agent' : 'fill-warning'
  if (still) {
    const [a, b] = points
    return (
      <circle
        data-testid="map-question"
        data-held={flow.held ? '' : undefined}
        r={4.5}
        cx={(a.x + b.x) / 2}
        cy={(a.y + b.y) / 2}
        className={className}
      />
    )
  }
  return (
    <circle
      data-testid="map-question"
      data-held={flow.held ? '' : undefined}
      r={4.5}
      className={className}
    >
      <animateMotion
        dur={`${(1.4 * points.length - 0.4).toFixed(1)}s`}
        repeatCount="indefinite"
        path={d}
      />
    </circle>
  )
}

function ZonesMap(props: TaskMapProps): React.JSX.Element {
  const { groups, showEmpty, openAsksOf, taskById, index } = props
  const node = nodePropsOf(props)
  const { zones, box } = layoutZones(
    groups.map((g) => ({
      id: g.id,
      title: g.title,
      color: g.color,
      taskIds: g.tasks.map((t) => t.id)
    })),
    showEmpty
  )
  return (
    <svg
      viewBox={viewBoxOf(box)}
      preserveAspectRatio="xMidYMin meet"
      className="min-h-0 w-full flex-1"
      role="img"
      aria-label="Tasks by group"
    >
      {zones.map((z) => (
        <g key={z.id} data-testid="map-zone" data-zone-id={z.id}>
          <rect
            x={z.x}
            y={z.y}
            width={z.width}
            height={z.height}
            rx={14}
            strokeWidth={1.2}
            strokeDasharray="5 5"
            className="fill-foreground/[0.02] stroke-border"
            style={z.color ? { stroke: z.color } : undefined}
          />
          <text
            x={z.x + 14}
            y={z.y + 24}
            className="fill-foreground text-[13px] font-semibold"
            style={z.color ? { fill: z.color } : undefined}
          >
            {z.title} <tspan className="fill-muted-foreground font-normal">{z.count}</tspan>
          </text>
        </g>
      ))}
      {zones.flatMap((z) =>
        z.nodes.map((n) => {
          const task = taskById.get(n.id)
          if (!task) return null
          return (
            <MapNode
              key={`${z.id}:${n.id}`}
              task={task}
              x={n.x}
              y={n.y}
              controls={index.controlled.get(n.id)?.length ?? 0}
              openAsks={openAsksOf(n.id)}
              maxChars={z.labelChars}
              {...node}
            />
          )
        })
      )}
    </svg>
  )
}

function MapNode({
  task,
  x,
  y,
  controls,
  openAsks,
  maxChars,
  projectColor,
  isDone,
  blockedTaskIds,
  onOpenTask,
  onOpenAsks
}: {
  task: Task
  x: number
  y: number
  controls: number
  openAsks: number
  maxChars: number
} & NodeProps): React.JSX.Element {
  const agent = useTaskTerminalState(task.id)
  const state = mapNodeState({
    openAsks,
    running: agent === 'running' || agent === 'background',
    done: isDone(task),
    blocked: !!blockedTaskIds?.has(task.id) || !!task.is_blocked
  })
  const r = controls > 0 ? 15 : 10
  const open = (): void => (openAsks > 0 ? onOpenAsks(task.id) : onOpenTask(task))
  const color = projectColor(task.project_id)
  return (
    <g
      role="button"
      tabIndex={0}
      data-testid="map-node"
      data-task-id={task.id}
      data-state={state}
      data-asks={openAsks || undefined}
      transform={`translate(${x.toFixed(1)},${y.toFixed(1)})`}
      className="group cursor-pointer outline-none"
      onClick={open}
      onKeyDown={(e: KeyboardEvent) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault()
          open()
        }
      }}
    >
      <title>
        {task.title}
        {openAsks > 0 ? ` · ${openAsks} question${openAsks === 1 ? '' : 's'}` : ''}
        {controls > 0 ? ` · controls ${controls}` : ''}
      </title>
      {openAsks > 0 && (
        <circle
          r={r + 8}
          strokeWidth={1.5}
          className="animate-pulse fill-warning/15 stroke-warning/45"
        />
      )}
      <circle
        r={r}
        strokeWidth={2.5}
        className={cn(
          STATE_FILL[state],
          'stroke-border group-hover:brightness-125 group-focus-visible:stroke-ring'
        )}
        style={color ? { stroke: color } : undefined}
      />
      {controls > 0 && (
        <text
          y={4}
          textAnchor="middle"
          className="pointer-events-none fill-background text-[11px] font-bold"
        >
          {controls}
        </text>
      )}
      <text
        y={r + 15}
        textAnchor="middle"
        className="pointer-events-none fill-muted-foreground text-[11.5px] group-hover:fill-foreground"
      >
        {mapLabel(task.title, maxChars)}
      </text>
    </g>
  )
}
