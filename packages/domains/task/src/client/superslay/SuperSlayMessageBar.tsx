import { useState } from 'react'
import {
  Bot,
  Check,
  Clock,
  ExternalLink,
  Loader2,
  PanelRight,
  SendHorizontal,
  TriangleAlert,
  X
} from 'lucide-react'
import { useSessionSince, useSessionState } from '@slayzone/terminal'
import { Button, cn, getTerminalStateStyle, useNow } from '@slayzone/ui'
import { OrchestratorTaskList, orchestratorCandidates } from '../views/OrchestratorPanel'
import { useAcrossHubs } from '../views/acrossHubs'
import { useSuperSlay } from './superSlayStore'
import {
  sendSuperSlayMessage,
  useSettleQueuedMessages,
  useSuperSlayMessages,
  type SentMessage
} from './superSlayMessages'
import type { SuperSlayBoard } from './useSuperSlayData'
import { SuperSlayTip } from './SuperSlayTip'

/** What each sent message's status means, on hover. */
const STATUS_TIPS = {
  sending: 'Sending to the agent',
  pending: 'Queued: the agent gets it when its turn ends',
  sent: 'The agent has it',
  failed: 'Not sent'
} as const

/**
 * SuperSlay's message window (M, ⌘⇧O): a line to the Agent panel's task — your
 * orchestrator — without its panel. Above the composer, what you sent from here this
 * session, each with how far it got: Pending while the agent's queue holds it, Sent once
 * the agent has it, Failed with why. ⏎ sends, ⇧⏎ a new line, Esc or ✕ closes. No task
 * picked yet: the window picks one first. Nothing in it touches the task SuperSlay shows.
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
  /** Turn the Agent panel on and close the window. */
  onShowInPanel: () => void
  onOpen: (taskId: string) => void
  onClose: () => void
}): React.JSX.Element {
  const task = taskId ? (board.tasks.find((t) => t.id === taskId) ?? null) : null
  const sessionId = useSuperSlay((s) => s.session?.id ?? null)
  const log = useSuperSlayMessages(sessionId)
  useSettleQueuedMessages(sessionId, log)
  return (
    <div
      data-testid="superslay-message"
      className="pointer-events-none absolute inset-x-0 bottom-10 z-30 flex justify-center px-6"
    >
      <div className="pointer-events-auto flex max-h-[calc(100%-2.5rem)] w-[min(700px,84%)] flex-col overflow-hidden rounded-[10px] border border-ring/55 bg-surface-1 shadow-[0_32px_90px_-8px_rgba(0,0,0,0.85),0_12px_32px_rgba(0,0,0,0.6)]">
        {task ? (
          <>
            <MessageHeader
              taskId={task.id}
              title={task.title}
              onShowInPanel={onShowInPanel}
              onOpen={() => onOpen(task.id)}
              onClose={onClose}
            />
            <SentLog log={log} />
            <MessageComposer
              title={task.title}
              onSend={(text) => sessionId && sendSuperSlayMessage(sessionId, task.id, text)}
            />
          </>
        ) : (
          <MessageTargetPicker board={board} taskId={taskId} onPick={onPick} />
        )}
      </div>
    </div>
  )
}

/** What you sent this session, oldest first, the newest by the composer. */
function SentLog({ log }: { log: SentMessage[] }): React.JSX.Element | null {
  const now = useNow(30_000)
  if (log.length === 0) return null
  return (
    <div
      data-testid="superslay-message-log"
      // Scrolled to its end: the newest shows, older ones above.
      className="flex max-h-[340px] min-h-0 flex-col-reverse overflow-y-auto"
    >
      <div className="flex flex-col divide-y divide-border">
        {log.map((m) => (
          <div
            key={m.id}
            data-testid="superslay-message-row"
            data-status={m.status}
            className={cn(
              'flex items-center gap-3 px-4 py-2.5 text-[13.5px] leading-[1.45]',
              m.status === 'pending' && 'bg-warning/6',
              m.status === 'failed' && 'bg-destructive/6'
            )}
          >
            <span className="min-w-0 flex-1 break-words whitespace-pre-wrap">{m.text}</span>
            <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
              {timeAgo(m.at, now)}
            </span>
            <SentStatusLabel message={m} />
          </div>
        ))}
      </div>
    </div>
  )
}

function SentStatusLabel({ message: m }: { message: SentMessage }): React.JSX.Element {
  const [Icon, label, tone] =
    m.status === 'sent'
      ? [Check, 'Sent', 'text-muted-foreground [&>svg]:text-success']
      : m.status === 'pending'
        ? [Clock, 'Pending', 'text-warning']
        : m.status === 'failed'
          ? [TriangleAlert, 'Failed', 'text-destructive']
          : [Loader2, 'Sending', 'text-muted-foreground [&>svg]:animate-spin']
  return (
    <SuperSlayTip
      tip={m.status === 'failed' && m.error ? `Not sent: ${m.error}` : STATUS_TIPS[m.status]}
      side="left"
    >
      <span
        data-testid="superslay-message-status"
        className={cn('flex w-[76px] shrink-0 items-center gap-1.5 text-xs', tone)}
      >
        <Icon className="size-3.5" />
        {label}
      </span>
    </SuperSlayTip>
  )
}

/** just now, 4m ago, 2h ago. */
function timeAgo(at: number, now: number): string {
  const min = Math.floor((now - at) / 60_000)
  if (min < 1) return 'just now'
  if (min < 60) return `${min}m ago`
  return `${Math.floor(min / 60)}h ago`
}

/** The line to send: ⏎ sends it as typed, ⇧⏎ a new line. */
function MessageComposer({
  title,
  onSend
}: {
  title: string
  onSend: (text: string) => void
}): React.JSX.Element {
  const [text, setText] = useState('')
  const send = (): void => {
    if (text.trim() === '') return
    onSend(text)
    setText('')
  }
  return (
    <div className="mx-4 my-3 flex items-end gap-2 rounded-2xl bg-muted/40 py-2.5 pr-2.5 pl-3.5 ring-1 ring-border/60">
      <textarea
        autoFocus
        rows={1}
        value={text}
        placeholder={`Message ${title}…`}
        data-testid="superslay-message-input"
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key !== 'Enter' || e.shiftKey || e.nativeEvent.isComposing) return
          e.preventDefault()
          send()
        }}
        className="max-h-40 min-h-7 flex-1 resize-none bg-transparent py-0.5 text-sm outline-none [field-sizing:content] placeholder:text-muted-foreground"
      />
      <SuperSlayTip tip="Send (⇧⏎: a new line)" keys="⏎" wrap>
        <button
          type="button"
          aria-label="Send"
          data-testid="superslay-message-send"
          disabled={text.trim() === ''}
          onClick={send}
          className="grid size-7 shrink-0 place-items-center rounded-lg bg-primary text-primary-foreground disabled:opacity-40"
        >
          <SendHorizontal className="size-3.5" />
        </button>
      </SuperSlayTip>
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
          <SuperSlayTip tip={`Agent: ${style.label}`}>
            <span
              data-testid="superslay-message-state"
              data-state={state}
              className={cn(
                'absolute -right-[3px] -bottom-[3px] block size-2.5 rounded-full border-2 border-surface-1',
                style.color
              )}
            />
          </SuperSlayTip>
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
      <SuperSlayTip tip="Show this agent in the Agent panel, whole">
        <Button
          size="icon"
          variant="ghost"
          className="size-7"
          aria-label="Show in Agent panel"
          data-testid="superslay-message-show-in-panel"
          onClick={onShowInPanel}
        >
          <PanelRight className="size-3.5" />
        </Button>
      </SuperSlayTip>
      <SuperSlayTip tip="Open this task in its tab (leaves SuperSlay)">
        <Button
          size="icon"
          variant="ghost"
          className="size-7"
          aria-label="Open task"
          data-testid="superslay-message-open"
          onClick={onOpen}
        >
          <ExternalLink className="size-3.5" />
        </Button>
      </SuperSlayTip>
      <SuperSlayTip tip="Close" keys="Esc">
        <Button
          size="icon"
          variant="ghost"
          className="size-7"
          aria-label="Close"
          data-testid="superslay-message-close"
          onClick={onClose}
        >
          <X className="size-3.5" />
        </Button>
      </SuperSlayTip>
    </div>
  )
}

/** 1m 12s, 8s — ticking. */
function Elapsed({ since }: { since: number }): React.JSX.Element {
  const now = useNow(1000)
  const total = Math.max(0, Math.floor((now - since) / 1000))
  const m = Math.floor(total / 60)
  return (
    <SuperSlayTip tip="How long the agent has been at work">
      <span
        data-testid="superslay-message-elapsed"
        className="shrink-0 text-[11.5px] text-muted-foreground tabular-nums"
      >
        {m ? `${m}m ${total % 60}s` : `${total}s`}
      </span>
    </SuperSlayTip>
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
