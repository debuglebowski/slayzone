import { useState } from 'react'
import { Bot, ChevronDown, ExternalLink } from 'lucide-react'
import { isCompletedStatus, type Project } from '@slayzone/projects-contracts'
import type { Task } from '@slayzone/task-contracts'
import { useTabStore } from '@slayzone/tabs-state'
import { AgentHeaderSlotContext } from '@slayzone/task-terminals'
import {
  Button,
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  Popover,
  PopoverContent,
  PopoverTrigger
} from '@slayzone/ui'
import { useBoardTasksAndProjects } from '../useBoardTasks'
import { PanelFrame } from '../layout/PanelFrame'
import { useLayoutHost, type LayoutPanelProps } from '../layout/LayoutHostContext'
import { useViewContext } from './ViewContext'
import { useAcrossHubs } from './acrossHubs'
import { ViewTaskAgent } from './viewInjected'

/**
 * A view's Orchestrator panel (docs/plans/spaces-and-views.md, phase 4): the normal chat
 * of a task you pick — its real agent panel, chat or terminal, whatever the task runs —
 * so what you type goes to that task's agent. No special cards. The pick offers tasks
 * that control others first, then any task the view shows; it is kept in the panel's
 * settings.
 */

interface Candidates {
  orchestrators: { task: Task; controls: number }[]
  others: Task[]
}

/** The tasks a pick offers: orchestrators (with how many they control), then the rest. */
export function orchestratorCandidates(
  tasks: readonly Task[],
  projects: readonly Pick<Project, 'id' | 'columns_config'>[],
  controls: readonly { taskId: string; controllerId: string }[]
): Candidates {
  const controlled = new Map<string, number>()
  for (const c of controls)
    controlled.set(c.controllerId, (controlled.get(c.controllerId) ?? 0) + 1)
  const live = tasks.filter((t) => !t.archived_at && !t.is_temporary)
  const columnsOf = (t: Task) => projects.find((p) => p.id === t.project_id)?.columns_config
  return {
    orchestrators: live
      .filter((t) => controlled.has(t.id))
      .map((task) => ({ task, controls: controlled.get(task.id) ?? 0 })),
    others: live.filter((t) => !controlled.has(t.id) && !isCompletedStatus(t.status, columnsOf(t)))
  }
}

/** The pick: orchestrators first, then any task; a search on top. */
export function OrchestratorTaskList({
  candidates,
  current,
  onPick
}: {
  candidates: Candidates
  current: string | null
  onPick: (taskId: string) => void
}): React.JSX.Element {
  return (
    <Command label="Pick a task" className="h-auto min-h-0">
      <CommandInput placeholder="Find a task…" />
      <CommandList className="max-h-80">
        <CommandEmpty>No tasks.</CommandEmpty>
        {candidates.orchestrators.length > 0 && (
          <CommandGroup heading="Orchestrators">
            {candidates.orchestrators.map(({ task, controls }) => (
              <CommandItem
                key={task.id}
                value={`${task.title} ${task.id}`}
                data-testid={`orchestrator-pick-${task.id}`}
                onSelect={() => onPick(task.id)}
              >
                <span className="min-w-0 flex-1 truncate">{task.title}</span>
                <span className="shrink-0 text-[11px] text-muted-foreground">
                  {current === task.id ? '✓ ' : ''}controls {controls}
                </span>
              </CommandItem>
            ))}
          </CommandGroup>
        )}
        {candidates.others.length > 0 && (
          <CommandGroup heading="Any task">
            {candidates.others.map((task) => (
              <CommandItem
                key={task.id}
                value={`${task.title} ${task.id}`}
                data-testid={`orchestrator-pick-${task.id}`}
                onSelect={() => onPick(task.id)}
              >
                <span className="min-w-0 flex-1 truncate">{task.title}</span>
                {current === task.id && (
                  <span className="shrink-0 text-[11px] text-muted-foreground">✓</span>
                )}
              </CommandItem>
            ))}
          </CommandGroup>
        )}
      </CommandList>
    </Command>
  )
}

export function OrchestratorPanel({ panelId, instance }: LayoutPanelProps): React.JSX.Element {
  const host = useLayoutHost()
  const { viewId, isResizing, projectIds } = useViewContext()
  const [picking, setPicking] = useState(false)
  // The agent's pinned items and ⋯ sit here; its tab bar shows only with a second session.
  const [headerSlot, setHeaderSlot] = useState<HTMLElement | null>(null)
  const board = useBoardTasksAndProjects({ enabled: true })
  // Every hub's links (the board shows every hub's tasks); an older hub has none.
  const controls = useAcrossHubs({
    name: 'controls.list',
    feature: 'task-reports',
    read: (client) => client.controls.list.query(),
    refreshOn: ['controls']
  })
  const taskId = typeof instance.settings.taskId === 'string' ? instance.settings.taskId : null
  const task = taskId ? (board?.tasks.find((t) => t.id === taskId) ?? null) : null
  // Any task of the view's project: an orchestrator is picked whatever the view's Show.
  const inView = (board?.tasks ?? []).filter(
    (t) => projectIds.length === 0 || projectIds.includes(t.project_id)
  )
  const candidates = orchestratorCandidates(inView, board?.projects ?? [], controls.data ?? [])
  const pick = (id: string): void => {
    setPicking(false)
    host.panels.updateInstanceSettings(panelId, { taskId: id })
  }
  const canPick = host.canEdit
  return (
    <PanelFrame
      kind="orchestrator"
      panelId={panelId}
      testId="view-orchestrator-panel"
      className="flex flex-col overflow-hidden"
    >
      <div
        data-panel-header
        className="flex h-9 shrink-0 items-center gap-1 border-b border-border px-2"
      >
        <Bot className="size-3.5 shrink-0 text-agent" />
        <Popover open={picking} onOpenChange={setPicking}>
          <PopoverTrigger asChild>
            <button
              type="button"
              disabled={!canPick}
              data-testid="orchestrator-picker"
              className="flex min-w-0 items-center gap-1 rounded-md px-1.5 py-1 text-xs font-medium text-foreground hover:bg-accent disabled:hover:bg-transparent"
            >
              <span className="truncate">{task?.title ?? 'Pick a task'}</span>
              {canPick && <ChevronDown className="size-3 shrink-0 text-muted-foreground" />}
            </button>
          </PopoverTrigger>
          <PopoverContent align="start" className="w-72 p-0">
            <OrchestratorTaskList candidates={candidates} current={taskId} onPick={pick} />
          </PopoverContent>
        </Popover>
        <span className="flex-1" />
        <span ref={setHeaderSlot} className="flex items-center" />
        {task && (
          <Button
            size="icon"
            variant="ghost"
            className="size-7"
            aria-label="Open task"
            title="Open task"
            data-testid="orchestrator-open-task"
            onClick={() => useTabStore.getState().openTask(task.id)}
          >
            <ExternalLink className="size-3.5" />
          </Button>
        )}
      </div>
      <div className="relative flex min-h-0 flex-1 flex-col">
        {task ? (
          <AgentHeaderSlotContext key={task.id} value={headerSlot}>
            <ViewTaskAgent
              taskId={task.id}
              place={{ id: `view:${viewId}:${panelId}`, label: 'the Orchestrator panel' }}
              isActive={!!host.isActive}
              isResizing={isResizing}
            />
          </AgentHeaderSlotContext>
        ) : (
          <div className="flex h-full flex-col items-center justify-center gap-3 p-6">
            <div className="max-w-xs text-center text-xs text-muted-foreground">
              {taskId && board
                ? 'This task is gone. Pick another one.'
                : 'Pick a task to talk to its agent here — an orchestrator, or any task.'}
            </div>
            {canPick && board && (
              <div className="w-72 overflow-hidden rounded-md border border-border bg-popover">
                <OrchestratorTaskList candidates={candidates} current={taskId} onPick={pick} />
              </div>
            )}
          </div>
        )}
      </div>
    </PanelFrame>
  )
}
