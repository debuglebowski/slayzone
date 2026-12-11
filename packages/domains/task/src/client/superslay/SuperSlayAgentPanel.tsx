import { useState } from 'react'
import { Bot, ChevronDown, ExternalLink, Zap, ZapOff } from 'lucide-react'
import {
  AgentHeaderSlotContext,
  PaneAutoFocusContext,
  ShowLatestContext
} from '@slayzone/task-terminals'
import { Button, Popover, PopoverContent, PopoverTrigger } from '@slayzone/ui'
import { useAcrossHubs } from '../views/acrossHubs'
import { OrchestratorTaskList, orchestratorCandidates } from '../views/OrchestratorPanel'
import { ViewTaskAgent } from '../views/viewInjected'
import type { SuperSlayBoard } from './useSuperSlayData'
import { SuperSlayTip } from './SuperSlayTip'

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
  showLatestKey,
  isActive,
  isResizing,
  onPick,
  onOpen,
  leftOut,
  onLeaveOut
}: {
  board: SuperSlayBoard
  taskId: string | null
  /** SuperSlay's current show: each one puts the agent at its latest (`ShowLatestContext`). */
  showLatestKey: string
  isActive: boolean
  isResizing: boolean
  onPick: (taskId: string) => void
  onOpen: (taskId: string) => void
  /** Whether the picked task is left out of SuperSlay's queue (`leftOutTaskIds`). */
  leftOut: boolean
  onLeaveOut: (taskId: string, leave: boolean) => void
}): React.JSX.Element {
  const [picking, setPicking] = useState(false)
  // The agent's pinned items and ⋯ sit here; its tab bar shows only with a second session.
  const [headerSlot, setHeaderSlot] = useState<HTMLElement | null>(null)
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
      className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden"
    >
      <div
        data-panel-header
        className="flex h-9 shrink-0 items-center gap-1 border-b border-border px-2"
      >
        <Bot className="size-3.5 shrink-0 text-agent" />
        <Popover open={picking} onOpenChange={setPicking}>
          <SuperSlayTip
            tip={
              task
                ? `Talking to ${task.title}'s agent. Pick another task`
                : 'Pick the task whose agent shows here'
            }
          >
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
          </SuperSlayTip>
          <PopoverContent align="start" className="w-72 p-0">
            <OrchestratorTaskList candidates={candidates} current={taskId} onPick={pick} />
          </PopoverContent>
        </Popover>
        <span className="flex-1" />
        <span ref={setHeaderSlot} className="flex items-center" />
        {task && (
          // An orchestrator you talk to here mostly should not wait in the queue too.
          <SuperSlayTip
            tip={
              leftOut
                ? 'Hidden from SuperSlay’s queue. Show it there again'
                : 'Hide this task from SuperSlay’s queue: you talk to it here'
            }
          >
            <Button
              size="icon"
              variant="ghost"
              className="size-7"
              aria-pressed={leftOut}
              aria-label={leftOut ? 'Show in SuperSlay' : 'Hide from SuperSlay'}
              data-testid="superslay-agent-leave-out"
              onClick={() => onLeaveOut(task.id, !leftOut)}
            >
              {leftOut ? <ZapOff className="size-3.5" /> : <Zap className="size-3.5" />}
            </Button>
          </SuperSlayTip>
        )}
        {task && (
          <SuperSlayTip tip="Open this task in its tab (leaves SuperSlay)">
            <Button
              size="icon"
              variant="ghost"
              className="size-7"
              aria-label="Open task"
              data-testid="superslay-agent-open"
              onClick={() => onOpen(task.id)}
            >
              <ExternalLink className="size-3.5" />
            </Button>
          </SuperSlayTip>
        )}
      </div>
      <div className="relative flex min-h-0 flex-1 flex-col">
        {task ? (
          // Its agent keeps off focus: the keys are SuperSlay's (M gives it the line).
          <PaneAutoFocusContext key={task.id} value={false}>
            <AgentHeaderSlotContext value={headerSlot}>
              <ShowLatestContext value={showLatestKey}>
                <ViewTaskAgent
                  taskId={task.id}
                  place={PLACE}
                  isActive={isActive}
                  isResizing={isResizing}
                />
              </ShowLatestContext>
            </AgentHeaderSlotContext>
          </PaneAutoFocusContext>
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
