import type { SlayzoneDb } from '@slayzone/platform'
import type { NeedsYouNoticeKind } from '@slayzone/task-contracts'
import type { AttentionClearedPushData, AttentionPushData, PushKind } from '../index'
import { forgetToken, markDelivered, pushRecipients, type PushRecipient } from './device-store'
import type { ExpoPushClient, ExpoPushMessage } from './expo-client'

/**
 * Phone notifications follow Needs you: the hub tells a task's phones as it ENTERS
 * Needs you and withdraws it as it LEAVES (the hub's `needs-you-watch.ts` evaluates
 * the shared rule, `needsYouVerdict` in @slayzone/task-contracts, and calls
 * {@link AttentionPush.onEntered} / {@link AttentionPush.onLeft} once per edge). So the
 * phone, the sidebar's Needs you and the app badge are told by one fact.
 *
 * ENTERED, as news: a turn ended where the user's Needs you rules hold (`ready`, or
 * `error` when it stopped on one), the task woke (its snooze or block over), or something
 * waits for the user's answer — a question, a
 * permission prompt, an MCP elicitation, a subagent's prompt, an open ask (`asks`:
 * "Needs your input", sent on the phone's "Ready for review" toggle). One push per
 * entry, after a short settle (`settleMs`): a task that leaves again within it (a
 * permission answered at once, a stop the agent resumes from) never buzzes the phone.
 *
 * The user moving a task into the rules themselves (another column, a tag, new rules) is
 * no news: no push.
 *
 * LEFT: moved out of the rules, the main agent working again, the blocker answered,
 * snoozed, blocked, archived or deleted. Opening the task (unread cleared) is no leave. The phones that
 * got the push get a background push (`attention-cleared`) and drop it.
 *
 * WHO: the person whose agent it is — the tab's owner (`terminal_tabs.owner_user_id`;
 * a computer-resident session is one user's, T-100), else the project owner (the main
 * tab's row is created lazily). Plus phones registered without login (user ''), which
 * exist only on a hub with one person.
 *
 * RESTART: who was told is kept in memory. The watch seeds what stood in Needs you at
 * boot (telling no one) and names those tasks ({@link AttentionPush.assumeTold}): as
 * one leaves, every phone of its owner is told to drop it (a phone without it ignores
 * that). The phone's own tidy when it opens checks the same rule (`tray.ts`).
 *
 * REDACTED (`SLAYZONE_HUB_REQUIRE_PUSH_REDACTED=1`): no task or project name leaves
 * the hub; the phone shows the names once it opens.
 *
 * Never throws: a push failure must not disturb the state-change chain it runs in; it
 * is recorded instead.
 */

export interface NeedsYouPushEntry {
  taskId: string
  /** The tab whose agent it is about (its owner is told). */
  tabId: string
  kind: NeedsYouNoticeKind
}

export interface AttentionPush {
  /** The task entered Needs you. Resolves once its push went out (or was called off). */
  onEntered(entry: NeedsYouPushEntry): Promise<void>
  /** The task left Needs you. */
  onLeft(taskId: string): Promise<void>
  /** Boot: tasks phones may have been told about before the hub restarted. */
  assumeTold(taskIds: readonly string[]): void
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

const LABEL: Record<NeedsYouNoticeKind, string> = {
  ready: 'Ready for review',
  error: 'Error',
  asks: 'Needs your input'
}
const REDACTED_BODY: Record<NeedsYouNoticeKind, string> = {
  ready: 'An agent is ready for review',
  error: 'An agent hit an error',
  asks: 'An agent needs your input'
}
/** The phone's toggle a notice is sent on (`PushPrefs`); a blocker rides "ready". */
const PREF_KIND: Record<NeedsYouNoticeKind, PushKind> = {
  ready: 'ready',
  error: 'error',
  asks: 'ready'
}

type Timer = (fn: () => void, ms: number) => () => void

export function createAttentionPush(deps: {
  db: SlayzoneDb
  client: ExpoPushClient
  /** `SLAYZONE_HUB_ENABLE_PUSH`, read per call. */
  enabled: () => boolean
  /** `SLAYZONE_HUB_REQUIRE_PUSH_REDACTED`, read per call. */
  redacted: () => boolean
  /** How long a task stays in Needs you before its push goes out (default 3 s). */
  settleMs?: number
  /** Runs `fn` after `ms`; returns its cancel (default: an unref'd setTimeout). */
  setTimer?: Timer
  schedule?: (fn: () => void, ms: number) => void
  record?: (event: PushDiagnosticEvent) => void
}): AttentionPush {
  const settleMs = deps.settleMs ?? 3_000
  const setTimer: Timer =
    deps.setTimer ??
    ((fn, ms) => {
      const t = setTimeout(fn, ms)
      t.unref?.()
      return () => clearTimeout(t)
    })
  const schedule =
    deps.schedule ??
    ((fn: () => void, ms: number) => {
      setTimeout(fn, ms).unref?.()
    })
  const record = deps.record ?? ((): void => undefined)
  /** Tasks whose notification is out there: the phones that got it ('assumed': told
   *  before a restart, by whom unknown — every phone of its owner). */
  const told = new Map<string, PushRecipient[] | 'assumed'>()
  /** Entries settling: the cancel of each one's push. */
  const settling = new Map<string, () => void>()
  /** Pushes going out: a leave meanwhile waits for them. */
  const sending = new Map<string, Promise<void>>()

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
    if (phones.length === 0) return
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

  /** Every phone of the task's owner, whichever kinds it takes (one per token). */
  async function everyPhoneOf(taskId: string): Promise<PushRecipient[]> {
    const users = await recipientsOf(taskId, taskId)
    const all = [
      ...(await pushRecipients(deps.db, users, 'ready')),
      ...(await pushRecipients(deps.db, users, 'error'))
    ]
    return all.filter((r, i) => all.findIndex((o) => o.token === r.token) === i)
  }

  async function tell({ taskId, tabId, kind }: NeedsYouPushEntry): Promise<void> {
    if (!taskId || !deps.enabled()) return
    try {
      const task = await deps.db.get<{
        title: string
        project_id: string
        project_name: string | null
      }>(
        `SELECT t.title, t.project_id, p.name AS project_name
           FROM tasks t LEFT JOIN projects p ON p.id = t.project_id WHERE t.id = ?`,
        [taskId]
      )
      if (!task) return
      const state = PREF_KIND[kind]
      const recipients = await pushRecipients(deps.db, await recipientsOf(taskId, tabId), state)
      if (recipients.length === 0) return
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
          state,
          taskId,
          projectId: task.project_id,
          hubRef: r.hubRef,
          style: r.style,
          ...(redacted ? {} : { title: task.title }),
          ...(kind === 'asks' ? { asks: true as const } : {}),
          redacted
        } satisfies AttentionPushData
      }))
      const delivered = await send(messages, taskId)
      const phones = recipients.filter((r) => delivered.includes(r.token))
      if (phones.length > 0) {
        const before = told.get(taskId)
        const kept = Array.isArray(before) ? before : []
        told.set(taskId, [...kept.filter((p) => !delivered.includes(p.token)), ...phones])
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
  }

  return {
    onEntered(entry) {
      settling.get(entry.taskId)?.()
      return new Promise<void>((resolve) => {
        const cancel = setTimer(() => {
          settling.delete(entry.taskId)
          const out = tell(entry).finally(() => {
            if (sending.get(entry.taskId) === out) sending.delete(entry.taskId)
          })
          sending.set(entry.taskId, out)
          void out.then(resolve)
        }, settleMs)
        settling.set(entry.taskId, () => {
          cancel()
          settling.delete(entry.taskId)
          resolve()
        })
      })
    },

    async onLeft(taskId) {
      // Still settling: never sent, nothing to withdraw.
      const settle = settling.get(taskId)
      if (settle) return settle()
      await sending.get(taskId)
      const phones = told.get(taskId)
      if (!phones) return
      told.delete(taskId)
      try {
        await clear(taskId, phones === 'assumed' ? await everyPhoneOf(taskId) : phones)
      } catch (err) {
        record({
          level: 'error',
          event: 'push.failed',
          taskId,
          message: `clear: ${(err as Error).message}`
        })
      }
    },

    assumeTold(taskIds) {
      for (const id of taskIds) if (!told.has(id)) told.set(id, 'assumed')
    }
  }
}
