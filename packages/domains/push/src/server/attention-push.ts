import type { SlayzoneDb } from '@slayzone/platform'
import { isTaskSnoozed, isUnread } from '@slayzone/task-contracts'
import type { AttentionClearedPushData, AttentionPushData, PushKind } from '../index'
import { forgetToken, markDelivered, pushRecipients, type PushRecipient } from './device-store'
import type { ExpoPushClient, ExpoPushMessage } from './expo-client'

/**
 * Phone notifications for the hub's one "needs attention" edge: `@slayzone/task`
 * attention.ts sets `needs_attention` when a turn the user started ends (`→ idle`)
 * or fails (`→ error`), and the hub calls {@link AttentionPush.onAttentionSet} right
 * then. The 🔔 sheet, desktop's dots and the phone are therefore told by one fact.
 *
 * WHO: the person whose agent it is — the tab's owner (`terminal_tabs.owner_user_id`;
 * a computer-resident session is one user's, T-100), else the project owner (the main
 * tab's row is created lazily). Plus phones registered without login (user ''), which
 * exist only on a hub with one person.
 *
 * CLEARED: the flag drops when the task is opened anywhere or its agent resumes. Every
 * task write passes {@link AttentionPush.onTasksChanged}; a task this hub told phones
 * about whose flag is now off (or that is gone) gets a background push to those
 * phones, which drop its notification and update their badge. Kept in memory: after a
 * hub restart the app's own check when it opens does it instead.
 *
 * REDACTED (`SLAYZONE_HUB_REQUIRE_PUSH_REDACTED=1`): no task or project name leaves
 * the hub; the phone shows the names once it opens.
 *
 * SNOOZED (`snooze.ts` in @slayzone/task-contracts): a snoozed task is neither unread
 * nor waiting on anyone, so it never notifies, and snoozing one its phones were told
 * about clears it like reading it does.
 *
 * At most one notification per task per `debounceMs` (reset when it clears), so a
 * chatty agent does not buzz the phone. Never throws: a push failure must not disturb
 * the state-change chain it runs in; it is recorded instead.
 */

export interface AttentionPush {
  onAttentionSet(sessionId: string, state: 'idle' | 'error'): Promise<void>
  /** Task rows were written (`tasks-changed`); undefined = unknown which. */
  onTasksChanged(taskIds: readonly string[] | undefined): Promise<void>
}

export interface PushDiagnosticEvent {
  level: 'info' | 'warn' | 'error'
  event: 'push.sent' | 'push.cleared' | 'push.failed' | 'push.device_forgotten'
  taskId?: string
  message: string
  payload?: Record<string, unknown>
}

/** Expo has receipts ready within ~15 minutes. */
const RECEIPT_DELAY_MS = 15 * 60_000

const LABEL: Record<PushKind, string> = { ready: 'Ready for review', error: 'Error' }
const REDACTED_BODY: Record<PushKind, string> = {
  ready: 'An agent is ready for review',
  error: 'An agent hit an error'
}

export function createAttentionPush(deps: {
  db: SlayzoneDb
  client: ExpoPushClient
  /** `SLAYZONE_HUB_ENABLE_PUSH`, read per call. */
  enabled: () => boolean
  /** `SLAYZONE_HUB_REQUIRE_PUSH_REDACTED`, read per call. */
  redacted: () => boolean
  now?: () => number
  debounceMs?: number
  schedule?: (fn: () => void, ms: number) => void
  record?: (event: PushDiagnosticEvent) => void
}): AttentionPush {
  const now = deps.now ?? Date.now
  const debounceMs = deps.debounceMs ?? 30_000
  const schedule =
    deps.schedule ??
    ((fn: () => void, ms: number) => {
      setTimeout(fn, ms).unref?.()
    })
  const record = deps.record ?? ((): void => undefined)
  const lastSent = new Map<string, number>()
  /** Tasks whose notification is out there: the phones that got it. */
  const told = new Map<string, PushRecipient[]>()

  async function recipientsOf(taskId: string, tabId: string): Promise<string[]> {
    const tab = await deps.db.get<{ owner_user_id: string | null }>(
      'SELECT owner_user_id FROM terminal_tabs WHERE id = ? AND task_id = ?',
      [tabId, taskId]
    )
    const project = await deps.db.get<{ owner_user_id: string | null }>(
      'SELECT p.owner_user_id FROM tasks t JOIN projects p ON p.id = t.project_id WHERE t.id = ?',
      [taskId]
    )
    const owner = tab?.owner_user_id ?? project?.owner_user_id ?? null
    return owner ? [owner, ''] : ['']
  }

  async function checkReceipts(byTicket: Map<string, string>, taskId: string): Promise<void> {
    try {
      const receipts = await deps.client.receipts([...byTicket.keys()])
      for (const [id, receipt] of Object.entries(receipts)) {
        if (receipt.status === 'error' && receipt.details?.error === 'DeviceNotRegistered') {
          await forgetToken(deps.db, byTicket.get(id)!)
          record({
            level: 'info',
            event: 'push.device_forgotten',
            taskId,
            message: 'receipt: device not registered'
          })
        }
      }
    } catch (err) {
      record({
        level: 'warn',
        event: 'push.failed',
        taskId,
        message: `receipts: ${(err as Error).message}`
      })
    }
  }

  /** Sends, drops tokens Expo calls unregistered, checks receipts later. The accepted ones. */
  async function send(messages: ExpoPushMessage[], taskId: string): Promise<string[]> {
    const tickets = await deps.client.send(messages)
    const delivered: string[] = []
    const byTicket = new Map<string, string>()
    for (const [i, ticket] of tickets.entries()) {
      const to = messages[i].to
      if (ticket.status === 'ok') {
        delivered.push(to)
        byTicket.set(ticket.id, to)
      } else if (ticket.details?.error === 'DeviceNotRegistered') {
        await forgetToken(deps.db, to)
        record({ level: 'info', event: 'push.device_forgotten', taskId, message: ticket.message })
      } else {
        record({ level: 'warn', event: 'push.failed', taskId, message: ticket.message })
      }
    }
    await markDelivered(deps.db, delivered)
    if (byTicket.size > 0) schedule(() => void checkReceipts(byTicket, taskId), RECEIPT_DELAY_MS)
    return delivered
  }

  async function clear(taskId: string, phones: PushRecipient[]): Promise<void> {
    told.delete(taskId)
    lastSent.delete(taskId)
    try {
      const messages: ExpoPushMessage[] = phones.map((r) => ({
        to: r.token,
        data: {
          kind: 'attention-cleared',
          taskId,
          hubRef: r.hubRef
        } satisfies AttentionClearedPushData,
        _contentAvailable: true,
        priority: 'normal'
      }))
      const delivered = await send(messages, taskId)
      record({
        level: 'info',
        event: 'push.cleared',
        taskId,
        message: `cleared: ${delivered.length}/${messages.length} accepted`
      })
    } catch (err) {
      record({
        level: 'error',
        event: 'push.failed',
        taskId,
        message: `clear: ${(err as Error).message}`
      })
    }
  }

  return {
    async onAttentionSet(sessionId, state) {
      const at = sessionId.indexOf(':')
      const taskId = at === -1 ? sessionId : sessionId.slice(0, at)
      const tabId = at === -1 ? sessionId : sessionId.slice(at + 1)
      if (!taskId || !deps.enabled()) return
      const t = now()
      const last = lastSent.get(taskId)
      if (last !== undefined && t - last < debounceMs) return

      try {
        const task = await deps.db.get<{
          title: string
          project_id: string
          project_name: string | null
          snoozed_until: string | null
        }>(
          `SELECT t.title, t.project_id, p.name AS project_name, t.snoozed_until
             FROM tasks t LEFT JOIN projects p ON p.id = t.project_id WHERE t.id = ?`,
          [taskId]
        )
        if (!task || isTaskSnoozed(task)) return
        const kind: PushKind = state === 'error' ? 'error' : 'ready'
        const recipients = await pushRecipients(deps.db, await recipientsOf(taskId, tabId), kind)
        if (recipients.length === 0) return
        lastSent.set(taskId, t)
        const redacted = deps.redacted()

        const messages: ExpoPushMessage[] = recipients.map((r) => ({
          to: r.token,
          title: redacted ? 'SlayZone' : task.title,
          body: redacted
            ? REDACTED_BODY[kind]
            : `${task.project_name ?? 'Unknown project'} · ${LABEL[kind]}`,
          sound: 'default',
          // Every push passes the phone's notification service extension (summary, badge).
          mutableContent: true,
          data: {
            kind: 'attention',
            state: kind,
            taskId,
            projectId: task.project_id,
            hubRef: r.hubRef,
            style: r.style,
            ...(redacted ? {} : { title: task.title }),
            redacted
          } satisfies AttentionPushData
        }))
        const delivered = await send(messages, taskId)
        const phones = recipients.filter((r) => delivered.includes(r.token))
        if (phones.length > 0) {
          const before = told.get(taskId) ?? []
          told.set(taskId, [...before.filter((p) => !delivered.includes(p.token)), ...phones])
        }
        record({
          level: 'info',
          event: 'push.sent',
          taskId,
          message: `${kind}: ${delivered.length}/${messages.length} accepted`,
          payload: { kind, phones: messages.length, accepted: delivered.length, redacted }
        })
      } catch (err) {
        record({ level: 'error', event: 'push.failed', taskId, message: (err as Error).message })
      }
    },

    async onTasksChanged(taskIds) {
      const ids = (taskIds ?? [...told.keys()]).filter((id) => told.has(id))
      for (const taskId of ids) {
        const row = await deps.db
          .get<{
            needs_attention: number
            snoozed_until: string | null
          }>('SELECT needs_attention, snoozed_until FROM tasks WHERE id = ?', [taskId])
          .catch(() => undefined)
        // A read that failed proves nothing: keep it for the next change.
        if (row === undefined) {
          const gone = await deps.db
            .get<{ n: number }>('SELECT count(*) AS n FROM tasks WHERE id = ?', [taskId])
            .catch(() => null)
          if (gone?.n !== 0) continue
        } else if (isUnread({ ...row, needs_attention: !!row.needs_attention })) continue
        const phones = told.get(taskId)
        if (phones) await clear(taskId, phones)
      }
    }
  }
}
