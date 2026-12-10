import { useEffect, useState } from 'react'
import { Bot, ExternalLink, PanelRight, X } from 'lucide-react'
import { useSessionSince, useSessionState } from '@slayzone/terminal'
import { Button, cn, getTerminalStateStyle } from '@slayzone/ui'
import { OrchestratorTaskList, orchestratorCandidates } from '../views/OrchestratorPanel'
import { useAcrossHubs } from '../views/acrossHubs'
import { ViewTaskAgent } from '../views/viewInjected'
import type { SuperSlayBoard } from './useSuperSlayData'

/** Where the message window's agent shows in this window (agentPlace.ts). */
const PLACE = { id: 'superslay:message', label: 'SuperSlay’s message window' }

/**
 * SuperSlay's message window (M, ⌘⇧O): the Agent panel's task — your orchestrator —
 * over the bottom of SuperSlay, while that panel is off. Its real agent: the chat's
 * last messages, what it works on, what waits in its queue, and its composer (or its
 * terminal). Esc or ✕ closes it. No task picked yet: the window picks one first.
 * Nothing in it touches the task SuperSlay shows.
 */
export function SuperSlayMessageBar({
  board,
  taskId,
  onPick,
  onShowInPanel,
  onOpen,
  onClose
}: {
  board: SuperSlayBoard
  taskId: string | null
  onPick: (taskId: string) => void
  /** Turn the Agent panel on (it takes the agent) and close the window. */
  onShowInPanel: () => void
  onOpen: (taskId: string) => void
  onClose: () => void
}): React.JSX.Element {
  const task = taskId ? (board.tasks.find((t) => t.id === taskId) ?? null) : null
  return (
    <div
      data-testid="superslay-message"
      className={cn(
        'pointer-events-none absolute inset-x-0 bottom-40 z-30 flex justify-center px-6',
        task && 'top-5 items-end'
      )}
    >
      <div
        className={cn(
          'pointer-events-auto flex w-[min(700px,84%)] flex-col overflow-hidden rounded-[10px] border border-ring/55 bg-surface-1 shadow-[0_32px_90px_-8px_rgba(0,0,0,0.85),0_12px_32px_rgba(0,0,0,0.6)]',
          task && 'h-full max-h-[560px]'
        )}
      >
        {task ? (
          <>
            <MessageHeader
              taskId={task.id}
              title={task.title}
              onShowInPanel={onShowInPanel}
              onOpen={() => onOpen(task.id)}
              onClose={onClose}
            />
            <div className="relative flex min-h-0 flex-1 flex-col">
              <ViewTaskAgent
                key={task.id}
                taskId={task.id}
                place={PLACE}
                isActive
                isResizing={false}
              />
            </div>
          </>
        ) : (
          <MessageTargetPicker board={board} taskId={taskId} onPick={onPick} />
        )}
      </div>
    </div>
  )
}

/** The agent at a glance: who, its state (the ring) and how long it has worked. */
function MessageHeader({
  taskId,
  title,
  onShowInPanel,
  onOpen,
  onClose
}: {
  taskId: string
  title: string
  onShowInPanel: () => void
  onOpen: () => void
  onClose: () => void
}): React.JSX.Element {
  const sessionId = `${taskId}:${taskId}`
  const state = useSessionState(sessionId)
  const since = useSessionSince(sessionId)
  const style = getTerminalStateStyle(state)
  return (
    <div
      data-panel-header
      className="flex h-[52px] shrink-0 items-center gap-2.5 border-b border-agent/25 bg-gradient-to-b from-agent/12 to-transparent pr-2.5 pl-3.5"
    >
      <span className="relative grid size-[26px] shrink-0 place-items-center rounded-[7px] bg-agent/15">
        <Bot className="size-4 text-agent" />
        {style && (
          <span
            data-testid="superslay-message-state"
            data-state={state}
            title={style.label}
            className={cn(
              'absolute -right-[3px] -bottom-[3px] block size-2.5 rounded-full border-2 border-surface-1',
              style.color
            )}
          />
        )}
      </span>
      <span
        data-testid="superslay-message-target"
        className="min-w-0 truncate text-sm font-semibold"
      >
        {title}
      </span>
      {state === 'running' && since !== undefined && <Elapsed since={since} />}
      <span className="flex-1" />
      <Button
        size="icon"
        variant="ghost"
        className="size-7"
        aria-label="Show in Agent panel"
        title="Show in Agent panel"
        data-testid="superslay-message-show-in-panel"
        onClick={onShowInPanel}
      >
        <PanelRight className="size-3.5" />
      </Button>
      <Button
        size="icon"
        variant="ghost"
        className="size-7"
        aria-label="Open task"
        title="Open task"
        data-testid="superslay-message-open"
        onClick={onOpen}
      >
        <ExternalLink className="size-3.5" />
      </Button>
      <Button
        size="icon"
        variant="ghost"
        className="size-7"
        aria-label="Close"
        title="Close (Esc)"
        data-testid="superslay-message-close"
        onClick={onClose}
      >
        <X className="size-3.5" />
      </Button>
    </div>
  )
}

/** 1m 12s, 8s — ticking. */
function Elapsed({ since }: { since: number }): React.JSX.Element {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(id)
  }, [])
  const total = Math.max(0, Math.floor((now - since) / 1000))
  const m = Math.floor(total / 60)
  return (
    <span
      data-testid="superslay-message-elapsed"
      className="shrink-0 text-[11.5px] text-muted-foreground tabular-nums"
    >
      {m ? `${m}m ${total % 60}s` : `${total}s`}
    </span>
  )
}

/** No task to message yet (or it is gone): pick one, the Agent panel's pick too. */
function MessageTargetPicker({
  board,
  taskId,
  onPick
}: {
  board: SuperSlayBoard
  taskId: string | null
  onPick: (taskId: string) => void
}): React.JSX.Element {
  const controls = useAcrossHubs({
    name: 'controls.list',
    feature: 'task-reports',
    read: (client) => client.controls.list.query()
  })
  const candidates = orchestratorCandidates(board.tasks, board.projects, controls.data ?? [])
  return (
    <div data-testid="superslay-message-picker">
      <div className="border-b border-border px-3 py-2 text-xs text-muted-foreground">
        {taskId ? 'That task is gone. ' : ''}Pick the task to message — your orchestrator, say.
      </div>
      <div className="max-h-72 overflow-y-auto">
        <OrchestratorTaskList candidates={candidates} current={taskId} onPick={onPick} />
      </div>
    </div>
  )
}
