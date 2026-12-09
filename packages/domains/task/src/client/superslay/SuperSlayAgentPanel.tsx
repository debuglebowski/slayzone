import { useState } from 'react'
import { Bot, ChevronDown, ExternalLink } from 'lucide-react'
import { Button, Popover, PopoverContent, PopoverTrigger } from '@slayzone/ui'
import { useAcrossHubs } from '../views/acrossHubs'
import { OrchestratorTaskList, orchestratorCandidates } from '../views/OrchestratorPanel'
import { ViewTaskAgent } from '../views/viewInjected'
import type { SuperSlayBoard } from './useSuperSlayData'

/** Where the Agent panel's agent shows in this window (agentPlace.ts). */
const PLACE = { id: 'superslay:agent', label: 'SuperSlay’s Agent panel' }

/**
 * SuperSlay's Agent panel: the agent of a task you pick — an orchestrator, or any task —
 * its real agent panel, so what you type goes to that agent while you slay. The pick is
 * kept in SuperSlay's settings.
 */
export function SuperSlayAgentPanel({
  board,
  taskId,
  isActive,
  isResizing,
  onPick,
  onOpen
}: {
  board: SuperSlayBoard
  taskId: string | null
  isActive: boolean
  isResizing: boolean
  onPick: (taskId: string) => void
  onOpen: (taskId: string) => void
}): React.JSX.Element {
  const [picking, setPicking] = useState(false)
  // Every hub's links (the board shows every hub's tasks); an older hub has none.
  const controls = useAcrossHubs({
    name: 'controls.list',
    feature: 'task-reports',
    read: (client) => client.controls.list.query()
  })
  const task = taskId ? (board.tasks.find((t) => t.id === taskId) ?? null) : null
  const candidates = orchestratorCandidates(board.tasks, board.projects, controls.data ?? [])
  const pick = (id: string): void => {
    setPicking(false)
    onPick(id)
  }
  return (
    <section
      data-testid="superslay-agent"
      className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden rounded-lg border border-border bg-surface-1"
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
              data-testid="superslay-agent-picker"
              className="flex min-w-0 items-center gap-1 rounded-md px-1.5 py-1 text-xs font-medium text-foreground hover:bg-accent"
            >
              <span className="truncate">{task?.title ?? 'Pick a task'}</span>
              <ChevronDown className="size-3 shrink-0 text-muted-foreground" />
            </button>
          </PopoverTrigger>
          <PopoverContent align="start" className="w-72 p-0">
            <OrchestratorTaskList candidates={candidates} current={taskId} onPick={pick} />
          </PopoverContent>
        </Popover>
        <span className="flex-1" />
        {task && (
          <Button
            size="icon"
            variant="ghost"
            className="size-7"
            aria-label="Open task"
            title="Open task"
            data-testid="superslay-agent-open"
            onClick={() => onOpen(task.id)}
          >
            <ExternalLink className="size-3.5" />
          </Button>
        )}
      </div>
      <div className="relative flex min-h-0 flex-1 flex-col">
        {task ? (
          <ViewTaskAgent
            key={task.id}
            taskId={task.id}
            place={PLACE}
            isActive={isActive}
            isResizing={isResizing}
          />
        ) : (
          <div className="flex h-full flex-col items-center justify-center gap-3 p-6">
            <div className="max-w-xs text-center text-xs text-muted-foreground">
              {taskId
                ? 'This task is gone. Pick another one.'
                : 'Pick a task to talk to its agent here — an orchestrator, or any task.'}
            </div>
            <div className="w-72 overflow-hidden rounded-md border border-border bg-popover">
              <OrchestratorTaskList candidates={candidates} current={taskId} onPick={pick} />
            </div>
          </div>
        )}
      </div>
    </section>
  )
}
