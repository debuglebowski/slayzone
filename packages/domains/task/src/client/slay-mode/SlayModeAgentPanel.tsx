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
import type { SlayModeBoard } from './useSlayModeData'
import { SlayModeTip } from './SlayModeTip'

/** Where the Agent panel's agent shows in this window (agentPlace.ts). */
const PLACE = { id: 'slay-mode:agent', label: 'Slay Mode’s Agent panel' }

/**
 * Slay Mode's Agent panel: the agent of a task you pick — an orchestrator, or any task —
 * its real agent panel, so what you type goes to that agent while you slay. The pick is
 * kept in Slay Mode's settings.
 */
export function SlayModeAgentPanel({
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
  board: SlayModeBoard
  taskId: string | null
  /** Slay Mode's current show: each one puts the agent at its latest (`ShowLatestContext`). */
  showLatestKey: string
  isActive: boolean
  isResizing: boolean
  onPick: (taskId: string) => void
  onOpen: (taskId: string) => void
  /** Whether the picked task is left out of Slay Mode's queue (`leftOutTaskIds`). */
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
    read: (client) => client.controls.list.query(),
    refreshOn: ['controls']
  })
  const task = taskId ? (board.tasks.find((t) => t.id === taskId) ?? null) : null
  const candidates = orchestratorCandidates(board.tasks, board.projects, controls.data ?? [])
  const pick = (id: string): void => {
    setPicking(false)
    onPick(id)
  }
  return (
    <section
      data-testid="slay-mode-agent"
      className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden"
    >
      <div
        data-panel-header
        className="flex h-9 shrink-0 items-center gap-1 border-b border-border px-2"
      >
        <Bot className="size-3.5 shrink-0 text-agent" />
        <Popover open={picking} onOpenChange={setPicking}>
          <SlayModeTip
            tip={
              task
                ? `Talking to ${task.title}'s agent. Pick another task`
                : 'Pick the task whose agent shows here'
            }
          >
            <PopoverTrigger asChild>
              <button
                type="button"
                data-testid="slay-mode-agent-picker"
                className="flex min-w-0 items-center gap-1 rounded-md px-1.5 py-1 text-xs font-medium text-foreground hover:bg-accent"
              >
                <span className="truncate">{task?.title ?? 'Pick a task'}</span>
                <ChevronDown className="size-3 shrink-0 text-muted-foreground" />
              </button>
            </PopoverTrigger>
          </SlayModeTip>
          <PopoverContent align="start" className="w-72 p-0">
            <OrchestratorTaskList candidates={candidates} current={taskId} onPick={pick} />
          </PopoverContent>
        </Popover>
        <span className="flex-1" />
        <span ref={setHeaderSlot} className="flex items-center" />
        {task && (
          // An orchestrator you talk to here mostly should not wait in the queue too.
          <SlayModeTip
            tip={
              leftOut
                ? 'Hidden from Slay Mode’s queue. Show it there again'
                : 'Hide this task from Slay Mode’s queue: you talk to it here'
            }
          >
            <Button
              size="icon"
              variant="ghost"
              className="size-7"
              aria-pressed={leftOut}
              aria-label={leftOut ? 'Show in Slay Mode' : 'Hide from Slay Mode'}
              data-testid="slay-mode-agent-leave-out"
              onClick={() => onLeaveOut(task.id, !leftOut)}
            >
              {leftOut ? <ZapOff className="size-3.5" /> : <Zap className="size-3.5" />}
            </Button>
          </SlayModeTip>
        )}
        {task && (
          <SlayModeTip tip="Open this task in its tab (leaves Slay Mode)">
            <Button
              size="icon"
              variant="ghost"
              className="size-7"
              aria-label="Open task"
              data-testid="slay-mode-agent-open"
              onClick={() => onOpen(task.id)}
            >
              <ExternalLink className="size-3.5" />
            </Button>
          </SlayModeTip>
        )}
      </div>
      <div className="relative flex min-h-0 flex-1 flex-col">
        {task ? (
          // Its agent keeps off focus: the keys are Slay Mode's (M gives it the line).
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
