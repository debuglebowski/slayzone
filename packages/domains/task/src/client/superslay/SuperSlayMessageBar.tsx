import { useRef, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import {
  Bot,
  Check,
  Clock,
  ExternalLink,
  Loader2,
  PanelRight,
  Paperclip,
  SendHorizontal,
  TriangleAlert,
  X
} from 'lucide-react'
import { useArtifactUpload } from '@slayzone/editor/hooks'
import {
  AttachmentChip,
  UserMessageAttachments,
  useChatAttachments,
  type UseChatAttachmentsResult
} from '@slayzone/task-terminals/client'
import { useSessionSince, useSessionState } from '@slayzone/terminal'
import { chatCapabilitiesForMode, type ChatAttachment } from '@slayzone/terminal-contracts'
import { HubScope, useHubHasFeature, useHubIdForTask } from '@slayzone/transport/client'
import { Button, cn, getTerminalStateStyle, toast, useNow, useStableCallback } from '@slayzone/ui'
import type { AgentMessageTarget } from '../../server/agent-message-router'
import { getClientForTask } from '../trpc'
import { OrchestratorTaskList, orchestratorCandidates } from '../views/OrchestratorPanel'
import { useAcrossHubs } from '../views/acrossHubs'
import { useSuperSlay } from './superSlayStore'
import {
  sendSuperSlayMessage,
  useSettleQueuedMessages,
  useSuperSlayMessages,
  type MessageFiles,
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
 * the agent has it, Failed with why. ⏎ sends, ⇧⏎ a new line, Esc or ✕ closes. Images
 * (pasted, dropped on the window, or picked with 📎) go along the way the task's chat
 * composer sends them (`useChatAttachments`). No task picked yet: the window picks one
 * first. Nothing in it touches the task SuperSlay shows.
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
  const frame = (files: boolean): React.JSX.Element =>
    task ? (
      <TaskMessageWindow
        taskId={task.id}
        title={task.title}
        log={log}
        files={files}
        onSend={(text, sent) => sessionId && sendSuperSlayMessage(sessionId, task.id, text, sent)}
        onShowInPanel={onShowInPanel}
        onOpen={() => onOpen(task.id)}
        onClose={onClose}
      />
    ) : (
      <MessageFrame>
        <MessageTargetPicker board={board} taskId={taskId} onPick={onPick} />
      </MessageFrame>
    )
  return (
    <div
      data-testid="superslay-message"
      className="pointer-events-none absolute inset-x-0 bottom-10 z-30 flex justify-center px-6"
    >
      {task ? (
        // The task's hub: files upload there, and its previews read from there.
        <TaskHubScope taskId={task.id} fallback={frame(false)}>
          {frame(true)}
        </TaskHubScope>
      ) : (
        frame(false)
      )}
    </div>
  )
}

/** In `taskId`'s hub (the default hub's scope when it has no other). */
function TaskHubScope({
  taskId,
  fallback,
  children
}: {
  taskId: string
  fallback?: React.ReactNode
  children: React.ReactNode
}): React.ReactNode {
  const hubId = useHubIdForTask(taskId)
  return hubId ? (
    <HubScope hubId={hubId} fallback={fallback}>
      {children}
    </HubScope>
  ) : (
    children
  )
}

/** The window itself; files dropped anywhere on it attach (`drop`). */
function MessageFrame({
  drop,
  children
}: {
  drop?: UseChatAttachmentsResult
  children: React.ReactNode
}): React.JSX.Element {
  return (
    <div
      onDragEnter={drop?.onDragEnter}
      onDragOver={drop?.onDragOver}
      onDragLeave={drop?.onDragLeave}
      onDrop={drop?.onDrop}
      className="pointer-events-auto relative flex max-h-[calc(100%-2.5rem)] w-[min(700px,84%)] flex-col overflow-hidden rounded-[10px] border border-ring/55 bg-surface-1 shadow-[0_32px_90px_-8px_rgba(0,0,0,0.85),0_12px_32px_rgba(0,0,0,0.6)]"
    >
      {children}
      {drop?.isDragging && (
        <div
          data-testid="superslay-message-drop"
          className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center rounded-[10px] bg-primary/5 text-sm text-primary/80 ring-2 ring-primary/60 ring-inset"
        >
          Drop to attach
        </div>
      )}
    </div>
  )
}

/**
 * Where the task's agent takes a message (`agentMessage.target`), on a hub that takes
 * files with it (`agent-message-files`); null while unknown or on an older hub (no files
 * then). Read each time the window opens: the task's mode may have changed.
 */
function useFilesTarget(taskId: string, files: boolean): AgentMessageTarget | null {
  const hasFiles = useHubHasFeature('agent-message-files')
  const enabled = files && hasFiles === true
  const target = useQuery({
    queryKey: ['superslay-message-target', taskId],
    queryFn: () => getClientForTask(taskId).agentMessage.target.query({ taskId }),
    enabled,
    staleTime: 0,
    refetchOnMount: 'always'
  })
  return enabled ? (target.data ?? null) : null
}

/** The picked task's window: header, what you sent, the composer with its files. */
function TaskMessageWindow({
  taskId,
  title,
  log,
  files,
  onSend,
  onShowInPanel,
  onOpen,
  onClose
}: {
  taskId: string
  title: string
  log: SentMessage[]
  /** In the task's hub scope (files can upload); false outside it. */
  files: boolean
  onSend: (text: string, files?: MessageFiles) => void
  onShowInPanel: () => void
  onOpen: () => void
  onClose: () => void
}): React.JSX.Element {
  const target = useFilesTarget(taskId, files)
  const { getFilePath } = useArtifactUpload(taskId)
  const [attachments, setAttachmentsState] = useState<ChatAttachment[]>([])
  // What `send` reads: an upload's `onSettled` runs before the render with its files.
  const attachmentsRef = useRef<ChatAttachment[]>([])
  const setAttachments = (next: ChatAttachment[]): void => {
    attachmentsRef.current = next
    setAttachmentsState(next)
  }
  const [text, setText] = useState('')
  // ⏎ pressed while a file was attaching: the message goes once they are in.
  const [waiting, setWaiting] = useState(false)
  const inputRef = useRef<HTMLTextAreaElement>(null)
  // `attaching`: files are still uploading; `settled`: they just finished.
  const send = useStableCallback(({ attaching = false, settled = false } = {}): void => {
    if (attaching && !settled) {
      setWaiting(true)
      return
    }
    setWaiting(false)
    const files = attachmentsRef.current
    if (text.trim() === '' && files.length === 0) return
    onSend(
      text,
      files.length > 0 && target ? { attachments: files, target, getFilePath } : undefined
    )
    setText('')
    setAttachments([])
  })
  const attachmentsApi = useChatAttachments({
    taskId,
    ...(target?.kind === 'chat' ? { tabId: target.tabId } : {}),
    mode: target?.mode ?? '',
    onAdded: (added) => {
      setAttachments([...attachmentsRef.current, ...added])
      inputRef.current?.focus()
    },
    // Stable: an upload calls them when it ends, with this window's state by then.
    onFailed: useStableCallback(() => {
      if (!waiting) return
      setWaiting(false)
      toast('Not sent: a file could not be attached. Send again to go without it.')
    }),
    onSettled: useStableCallback(() => {
      if (waiting) send({ settled: true })
    })
  })
  const takes = target ? takesFiles(target) : null
  return (
    <MessageFrame drop={takes ? attachmentsApi : undefined}>
      <MessageHeader
        taskId={taskId}
        title={title}
        onShowInPanel={onShowInPanel}
        onOpen={onOpen}
        onClose={onClose}
      />
      <SentLog log={log} />
      <MessageComposer
        title={title}
        text={text}
        onText={setText}
        inputRef={inputRef}
        onSend={() => send({ attaching: attachmentsApi.pending.length > 0 })}
        files={
          takes
            ? {
                takes,
                attachments,
                onRemove: (i) => setAttachments(attachments.filter((_, idx) => idx !== i)),
                api: attachmentsApi,
                waiting,
                onCancelWaiting: () => setWaiting(false)
              }
            : null
        }
      />
    </MessageFrame>
  )
}

/** What `target` takes: any file (a chat that takes files as blocks), or images only. */
function takesFiles(target: AgentMessageTarget): 'files' | 'images' {
  const caps = chatCapabilitiesForMode(target.mode)
  return target.kind === 'chat' && caps.attachments === 'blocks' && caps.attachmentKinds.length > 1
    ? 'files'
    : 'images'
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
            <span className="flex min-w-0 flex-1 flex-col items-start gap-1.5">
              {m.text && <span className="break-words whitespace-pre-wrap">{m.text}</span>}
              {m.attachments && (
                <TaskHubScope taskId={m.taskId}>
                  <UserMessageAttachments attachments={m.attachments} />
                </TaskHubScope>
              )}
            </span>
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

/** The composer's files: chips, what is attaching, the 📎 picker, paste. */
interface ComposerFiles {
  takes: 'files' | 'images'
  attachments: ChatAttachment[]
  onRemove: (index: number) => void
  api: UseChatAttachmentsResult
  /** ⏎ was pressed while attaching: it sends once they are in. */
  waiting: boolean
  onCancelWaiting: () => void
}

/** The line to send: ⏎ sends it as typed, ⇧⏎ a new line; files above it. */
function MessageComposer({
  title,
  text,
  onText,
  inputRef,
  onSend,
  files
}: {
  title: string
  text: string
  onText: (text: string) => void
  inputRef: React.RefObject<HTMLTextAreaElement | null>
  onSend: () => void
  /** Null: this agent's hub takes no files. */
  files: ComposerFiles | null
}): React.JSX.Element {
  const fileInputRef = useRef<HTMLInputElement>(null)
  const attaching = (files?.api.pending.length ?? 0) > 0
  const hasFiles = (files?.attachments.length ?? 0) > 0
  const canSend = text.trim() !== '' || hasFiles || attaching
  return (
    <div className="mx-4 my-3 flex flex-col gap-2 rounded-2xl bg-muted/40 py-2.5 pr-2.5 pl-3.5 ring-1 ring-border/60">
      {files && (hasFiles || attaching) && (
        <div data-testid="superslay-message-files" className="flex flex-wrap gap-1.5">
          {files.attachments.map((a, i) => (
            <AttachmentChip
              key={`${a.artifactId}-${i}`}
              attachment={a}
              onRemove={() => files.onRemove(i)}
            />
          ))}
          {files.api.pending.map((p) => (
            <span
              key={p.key}
              className="inline-flex items-center gap-1 rounded-md border border-dashed border-border/60 px-1.5 py-0.5 text-2xs text-muted-foreground/70"
            >
              <Loader2 className="size-3 animate-spin" />
              Attaching {p.name}…
            </span>
          ))}
          {files.waiting && (
            <span className="inline-flex items-center gap-1 px-1 py-0.5 text-2xs text-muted-foreground">
              Sends once attached ·
              <button
                type="button"
                onClick={files.onCancelWaiting}
                className="underline hover:text-foreground"
              >
                Cancel
              </button>
            </span>
          )}
        </div>
      )}
      <div className="flex items-end gap-2">
        {files && (
          <>
            <SuperSlayTip
              tip={
                files.takes === 'files'
                  ? 'Attach files (images, PDFs, text) — or paste or drop them'
                  : 'Attach images — or paste or drop them'
              }
              wrap
            >
              <button
                type="button"
                aria-label="Attach files"
                data-testid="superslay-message-attach"
                onClick={() => fileInputRef.current?.click()}
                className="-ml-1 grid size-7 shrink-0 place-items-center rounded-lg text-muted-foreground transition-colors hover:bg-muted/60 hover:text-foreground"
              >
                <Paperclip className="size-4" />
              </button>
            </SuperSlayTip>
            <input
              ref={fileInputRef}
              type="file"
              accept={files.takes === 'images' ? 'image/*' : undefined}
              multiple
              hidden
              data-testid="superslay-message-attach-input"
              onChange={(e) => {
                const picked = Array.from(e.target.files ?? [])
                // Same file again later must fire `change` again.
                e.target.value = ''
                if (picked.length > 0) void files.api.addFiles(picked)
              }}
            />
          </>
        )}
        <textarea
          ref={inputRef}
          autoFocus
          rows={1}
          value={text}
          placeholder={`Message ${title}…`}
          data-testid="superslay-message-input"
          onChange={(e) => onText(e.target.value)}
          onPaste={files?.api.onPaste}
          onKeyDown={(e) => {
            if (e.key !== 'Enter' || e.shiftKey || e.nativeEvent.isComposing) return
            e.preventDefault()
            onSend()
          }}
          className="max-h-40 min-h-7 flex-1 resize-none bg-transparent py-0.5 text-sm outline-none [field-sizing:content] placeholder:text-muted-foreground"
        />
        <SuperSlayTip
          tip={attaching ? 'Send once the files are attached' : 'Send (⇧⏎: a new line)'}
          keys="⏎"
          wrap
        >
          <button
            type="button"
            aria-label="Send"
            data-testid="superslay-message-send"
            disabled={!canSend}
            onClick={onSend}
            className="grid size-7 shrink-0 place-items-center rounded-lg bg-primary text-primary-foreground disabled:opacity-40"
          >
            <SendHorizontal className="size-3.5" />
          </button>
        </SuperSlayTip>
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
