import { useState } from 'react'
import { Bot, SendHorizontal } from 'lucide-react'
import { useTerminalStateStore } from '@slayzone/terminal'
import { getClientForHub, getHubIdForTask, hubHasFeature } from '@slayzone/transport/client'
import { cn, getTerminalStateStyle, toast } from '@slayzone/ui'
import { getClientForTask } from '../trpc'
import { OrchestratorTaskList, orchestratorCandidates } from '../views/OrchestratorPanel'
import { useAcrossHubs } from '../views/acrossHubs'
import type { SuperSlayBoard } from './useSuperSlayData'

/**
 * SuperSlay's message bar (M, ⌘⇧O): a line to the Agent panel's task — your
 * orchestrator — without its panel. ⏎ sends it as typed (`reports.message`: queued
 * like the chat composer, or submitted to the terminal) and closes the bar; ⇧⏎ a new
 * line; Esc closes. No task picked yet: the bar picks one first. Sending does nothing
 * to the task SuperSlay shows.
 */
export function SuperSlayMessageBar({
  board,
  taskId,
  onPick,
  onClose
}: {
  board: SuperSlayBoard
  taskId: string | null
  onPick: (taskId: string) => void
  onClose: () => void
}): React.JSX.Element {
  const [text, setText] = useState('')
  const [sending, setSending] = useState(false)
  const task = taskId ? (board.tasks.find((t) => t.id === taskId) ?? null) : null
  const state = useTerminalStateStore((s) => (task ? s.byId[`${task.id}:${task.id}`] : undefined))
  const style = getTerminalStateStyle(state)

  const send = (): void => {
    if (!task || sending || text.trim() === '') return
    const target = task
    setSending(true)
    void hubHasFeature(getClientForHub(getHubIdForTask(target.id)), 'agent-message')
      .then(async (has) => {
        if (!has) {
          toast.error('Update this task’s hub to message its agent from SuperSlay')
          return
        }
        await getClientForTask(target.id).reports.message.mutate({ taskId: target.id, text })
        toast.success(`Sent to ${target.title}`)
        setText('')
        onClose()
      })
      .catch((err: unknown) =>
        toast.error(err instanceof Error ? err.message : 'Couldn’t send the message')
      )
      .then(() => setSending(false))
  }

  return (
    <div
      data-testid="superslay-message"
      className="pointer-events-none absolute inset-x-0 bottom-6 z-30 flex justify-center px-6"
    >
      <div
        className="pointer-events-auto w-full max-w-2xl overflow-hidden rounded-lg border border-ring/55 bg-popover shadow-2xl"
        onKeyDown={(e) => {
          if (e.key !== 'Escape') return
          e.preventDefault()
          e.stopPropagation()
          onClose()
        }}
      >
        {task ? (
          <>
            <div className="flex h-8 items-center gap-1.5 border-b border-border px-3 text-xs">
              <Bot className="size-3.5 shrink-0 text-agent" />
              <span className="text-muted-foreground">To</span>
              <span data-testid="superslay-message-target" className="truncate font-medium">
                {task.title}
              </span>
              {style && (
                <span className={cn('flex shrink-0 items-center gap-1', style.textColor)}>
                  <span className={cn('block size-1.5 rounded-full', style.color)} />
                  {style.label}
                </span>
              )}
              <span className="flex-1" />
              <span className="shrink-0 text-muted-foreground">
                ⏎ send · ⇧⏎ new line · Esc close
              </span>
            </div>
            <div className="flex items-end gap-2 p-2">
              <textarea
                autoFocus
                rows={1}
                value={text}
                placeholder={`Message ${task.title}…`}
                data-testid="superslay-message-input"
                onChange={(e) => setText(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key !== 'Enter' || e.shiftKey || e.nativeEvent.isComposing) return
                  e.preventDefault()
                  send()
                }}
                className="max-h-40 min-h-8 flex-1 resize-none bg-transparent px-1 py-1.5 text-sm outline-none [field-sizing:content] placeholder:text-muted-foreground"
              />
              <button
                type="button"
                aria-label="Send"
                disabled={sending || text.trim() === ''}
                onClick={() => send()}
                className="grid size-8 shrink-0 place-items-center rounded-md bg-primary text-primary-foreground disabled:opacity-40"
              >
                <SendHorizontal className="size-4" />
              </button>
            </div>
          </>
        ) : (
          <MessageTargetPicker board={board} taskId={taskId} onPick={onPick} />
        )}
      </div>
    </div>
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
