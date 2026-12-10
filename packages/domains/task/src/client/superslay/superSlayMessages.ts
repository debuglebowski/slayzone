import { useEffect, useSyncExternalStore } from 'react'
import { getClientForHub, getHubIdForTask, hubHasFeature } from '@slayzone/transport/client'
import type { AgentMessageDelivery } from '../../server/agent-message-router'
import { getClientForTask } from '../trpc'

/**
 * What you sent from SuperSlay's message window this session (M, ⌘⇧O), and how far
 * each got: sending, pending (a chat agent's queue holds it until the agent takes it),
 * sent (the agent has it), failed (why). A new SuperSlay session starts an empty log.
 * Kept in this window only.
 */
export type SentStatus = 'sending' | 'pending' | 'sent' | 'failed'

export interface SentMessage {
  /** Also its id in the chat agent's queue. */
  id: string
  taskId: string
  text: string
  /** When you sent it (epoch ms). */
  at: number
  status: SentStatus
  /** A chat agent's queue that holds it (`pending`). */
  tabId?: string
  /** When the hub answered the send (epoch ms): a queue read before it says nothing. */
  deliveredAt?: number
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

/** The hub answered: a terminal took it (sent), a chat agent queued it (pending). */
export function messageDelivered(
  log: readonly SentMessage[],
  id: string,
  delivery: AgentMessageDelivery,
  now: number
): SentMessage[] {
  return delivery.kind === 'chat'
    ? patch(log, id, { status: 'pending', tabId: delivery.tabId, deliveredAt: now })
    : patch(log, id, { status: 'sent', deliveredAt: now })
}

export function messageFailed(
  log: readonly SentMessage[],
  id: string,
  error: string
): SentMessage[] {
  return patch(log, id, { status: 'failed', error })
}

/**
 * A read of tab `tabId`'s queue (`queued`: the ids it holds), started at `readAt`: a
 * pending message queued before the read and no longer in it was taken — sent. The
 * same log when nothing changed.
 */
export function settleQueue(
  log: SentMessage[],
  tabId: string,
  queued: ReadonlySet<string>,
  readAt: number
): SentMessage[] {
  const taken = (m: SentMessage): boolean =>
    m.status === 'pending' &&
    m.tabId === tabId &&
    (m.deliveredAt ?? Infinity) < readAt &&
    !queued.has(m.id)
  return log.some(taken) ? log.map((m) => (taken(m) ? { ...m, status: 'sent' as const } : m)) : log
}

// ---------------------------------------------------------------------------
// The log of this window's SuperSlay session.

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
export function useSuperSlayMessages(sessionId: string | null): SentMessage[] {
  return useSyncExternalStore(subscribe, () =>
    sessionId && store.sessionId === sessionId ? store.log : EMPTY
  )
}

/** Send `text` to `taskId`'s agent, logged in session `sessionId`. */
export function sendSuperSlayMessage(sessionId: string, taskId: string, text: string): void {
  const id = crypto.randomUUID()
  update(sessionId, (log) =>
    messageSending(log, { id, taskId, text, at: Date.now(), status: 'sending' })
  )
  const fail = (error: string): void => update(sessionId, (log) => messageFailed(log, id, error))
  void hubHasFeature(getClientForHub(getHubIdForTask(taskId)), 'agent-message')
    .then(async (has) => {
      if (!has) return fail('Update this task’s hub to message its agent from SuperSlay')
      const delivery = await getClientForTask(taskId).agentMessage.send.mutate({
        taskId,
        text,
        messageId: id
      })
      update(sessionId, (log) => messageDelivered(log, id, delivery, Date.now()))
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
        const readAt = Date.now()
        void client.chat.queue.list
          .query({ tabId })
          .then((items) =>
            update(sessionId, (current) =>
              settleQueue(current, tabId, new Set(items.map((i) => i.id)), readAt)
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
