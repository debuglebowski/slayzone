import { useEffect, useSyncExternalStore } from 'react'
import { getClientForHub, getHubIdForTask, hubHasFeature } from '@slayzone/transport/client'
import { toast } from '@slayzone/ui'
import { chatCapabilitiesForMode, type ChatAttachment } from '@slayzone/terminal-contracts'
import {
  missingFilesMessage,
  withAttachmentPaths
} from '@slayzone/task-terminals/attachment-message'
import type { AgentMessageDelivery, AgentMessageTarget } from '../../server/agent-message-router'
import { getClientForTask } from '../trpc'

/**
 * What you sent from Slay Mode's message window this session (M, ⌘O), and how far
 * each got: sending, pending (a chat agent's queue holds it until the agent takes it),
 * sent (the agent has it), failed (why). A new Slay Mode session starts an empty log.
 * Kept in this window only.
 */
export type SentStatus = 'sending' | 'pending' | 'sent' | 'failed'

export interface SentMessage {
  /** Also its id in the chat agent's queue. */
  id: string
  taskId: string
  /** As typed (no file paths). */
  text: string
  /** The files sent with it. */
  attachments?: ChatAttachment[]
  /** When you sent it (epoch ms). */
  at: number
  status: SentStatus
  /** A chat agent's queue that holds it (`pending`). */
  tabId?: string
  /** Stamp (`nextStamp`) of the hub's answer to the send: a queue read stamped before it says nothing. */
  deliveredStamp?: number
  /** Why it failed. */
  error?: string
}

/** A message on its way: listed at once, last. */
export function messageSending(log: readonly SentMessage[], m: SentMessage): SentMessage[] {
  return [...log, m]
}

const patch = (
  log: readonly SentMessage[],
  id: string,
  next: Partial<SentMessage>
): SentMessage[] => log.map((m) => (m.id === id ? { ...m, ...next } : m))

/**
 * Orders the hub's answers against queue reads. Strictly increasing, unlike the clock:
 * an idle agent takes a message during the send, and the first read can start in the
 * same millisecond as the answer — a clock-time compare dropped it and the message
 * stayed Pending.
 */
let stamps = 0
const nextStamp = (): number => ++stamps

/** The hub answered: a terminal took it (sent), a chat agent queued it (pending). */
export function messageDelivered(
  log: readonly SentMessage[],
  id: string,
  delivery: AgentMessageDelivery,
  stamp: number
): SentMessage[] {
  return delivery.kind === 'chat'
    ? patch(log, id, { status: 'pending', tabId: delivery.tabId, deliveredStamp: stamp })
    : patch(log, id, { status: 'sent', deliveredStamp: stamp })
}

export function messageFailed(
  log: readonly SentMessage[],
  id: string,
  error: string
): SentMessage[] {
  return patch(log, id, { status: 'failed', error })
}

/**
 * A read of tab `tabId`'s queue (`queued`: the ids it holds), started at stamp
 * `readStamp`: a pending message queued before the read and no longer in it was taken
 * — sent. The same log when nothing changed.
 */
export function settleQueue(
  log: SentMessage[],
  tabId: string,
  queued: ReadonlySet<string>,
  readStamp: number
): SentMessage[] {
  const taken = (m: SentMessage): boolean =>
    m.status === 'pending' &&
    m.tabId === tabId &&
    (m.deliveredStamp ?? Infinity) < readStamp &&
    !queued.has(m.id)
  return log.some(taken) ? log.map((m) => (taken(m) ? { ...m, status: 'sent' as const } : m)) : log
}

// ---------------------------------------------------------------------------
// The log of this window's Slay Mode session.

let store: { sessionId: string | null; log: SentMessage[] } = { sessionId: null, log: [] }
const listeners = new Set<() => void>()
const subscribe = (l: () => void): (() => void) => {
  listeners.add(l)
  return () => listeners.delete(l)
}
const EMPTY: SentMessage[] = []

function update(sessionId: string, next: (log: SentMessage[]) => SentMessage[]): void {
  const log = store.sessionId === sessionId ? store.log : EMPTY
  const changed = next(log)
  if (changed === log && store.sessionId === sessionId) return
  store = { sessionId, log: changed }
  for (const l of listeners) l()
}

/** The session's log, oldest first; empty for any other session. */
export function useSlayModeMessages(sessionId: string | null): SentMessage[] {
  return useSyncExternalStore(subscribe, () =>
    sessionId && store.sessionId === sessionId ? store.log : EMPTY
  )
}

/**
 * The files attached in the window: uploaded to the agent's task (`target` = where the
 * message goes, `agentMessage.target`), sent the way the task's chat composer sends them.
 */
export interface MessageFiles {
  attachments: ChatAttachment[]
  target: AgentMessageTarget
  /** An uploaded file's path, for an agent that takes files as paths. */
  getFilePath: (artifactId: string) => Promise<string | null>
}

/**
 * A message with files, as it goes to `target`: a chat that takes files gets them as
 * files (before the text); any other agent — a chat that takes paths, a terminal — the
 * files as paths in the text, as the chat composer writes them (`withAttachmentPaths`).
 * `missing`: attachments whose file is gone, left out.
 */
export async function agentMessageInput(
  text: string,
  attachments: ChatAttachment[],
  target: AgentMessageTarget,
  getFilePath: (artifactId: string) => Promise<string | null>
): Promise<{ text: string; attachments?: ChatAttachment[]; missing: number }> {
  if (attachments.length === 0) return { text, missing: 0 }
  if (target.kind === 'chat' && chatCapabilitiesForMode(target.mode).attachments === 'blocks')
    return { text, attachments, missing: 0 }
  return withAttachmentPaths(text, attachments, getFilePath)
}

/** Send `text` (and `files`) to `taskId`'s agent, logged in session `sessionId`. */
export function sendSlayModeMessage(
  sessionId: string,
  taskId: string,
  text: string,
  files?: MessageFiles
): void {
  const id = crypto.randomUUID()
  const attachments = files?.attachments.length ? files.attachments : undefined
  update(sessionId, (log) =>
    messageSending(log, {
      id,
      taskId,
      text,
      ...(attachments ? { attachments } : {}),
      at: Date.now(),
      status: 'sending'
    })
  )
  const fail = (error: string): void => update(sessionId, (log) => messageFailed(log, id, error))
  const hub = getClientForHub(getHubIdForTask(taskId))
  void Promise.all([
    hubHasFeature(hub, 'agent-message'),
    attachments ? hubHasFeature(hub, 'agent-message-files') : true
  ])
    .then(async ([has, hasFiles]) => {
      if (!has) return fail('Update this task’s hub to message its agent from Slay Mode')
      if (!hasFiles) return fail('Update this task’s hub to send files from Slay Mode')
      const input =
        files && attachments
          ? await agentMessageInput(text, attachments, files.target, files.getFilePath)
          : { text, missing: 0 }
      if (input.missing > 0) toast(missingFilesMessage(input.missing))
      if (input.text.trim() === '' && !input.attachments?.length)
        return fail('Its files are no longer available')
      const delivery = await getClientForTask(taskId).agentMessage.send.mutate({
        taskId,
        text: input.text,
        messageId: id,
        ...(input.attachments ? { attachments: input.attachments } : {})
      })
      update(sessionId, (log) => messageDelivered(log, id, delivery, nextStamp()))
    })
    .catch((err: unknown) => fail(err instanceof Error ? err.message : 'Couldn’t send it'))
}

/**
 * Follow the chat queues that hold the session's pending messages: each change of a
 * queue (a drain, an edit) reads it again, and what left it was taken — sent.
 */
export function useSettleQueuedMessages(sessionId: string | null, log: SentMessage[]): void {
  // One key per queue to follow: `taskId tabId`, sorted (stable while the set holds).
  const keys = [
    ...new Set(
      log.filter((m) => m.status === 'pending' && m.tabId).map((m) => `${m.taskId} ${m.tabId}`)
    )
  ]
    .sort()
    .join('\n')
  useEffect(() => {
    if (!sessionId || !keys) return
    const stops = keys.split('\n').map((key) => {
      const [taskId, tabId] = key.split(' ')
      const client = getClientForTask(taskId)
      const read = (): void => {
        const readStamp = nextStamp()
        void client.chat.queue.list
          .query({ tabId })
          .then((items) =>
            update(sessionId, (current) =>
              settleQueue(current, tabId, new Set(items.map((i) => i.id)), readStamp)
            )
          )
          .catch(() => undefined)
      }
      const sub = client.chat.onQueueChanged.subscribe(undefined, {
        onData: ({ tabId: changed }) => {
          if (changed === tabId) read()
        }
      })
      read()
      return () => sub.unsubscribe()
    })
    return () => {
      for (const stop of stops) stop()
    }
  }, [sessionId, keys])
}
