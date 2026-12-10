/**
 * The phone's notification tray, as plain logic: which of SlayZone's notifications to
 * drop once their task left Needs you, the summary to show in place of a
 * changed one, and the app icon's badge (the distinct tasks still in the tray).
 *
 * Shared by the open app (`PushProvider`, against every hub's board) and the
 * background task (`background.ts`, on an `attention-cleared` push). The notification
 * service extension (`targets/notification-service/NotificationService.swift`) builds
 * the same summary when a push arrives: keep `summaryContent` and its Swift twin equal.
 */
import type { PushKind } from '@slayzone/push'

/** One task a notification is about. */
export interface TrayTask {
  hubRef: string
  taskId: string
  state: PushKind
  /** Absent when the hub redacts names. */
  title?: string
  /** A blocker, not a stop: reads "Needs your input" (`AttentionPushData.asks`). */
  asks?: true
}

export interface TrayNotification {
  id: string
  data: unknown
}

export interface TrayPlan {
  /** Notification ids to remove. */
  dismiss: string[]
  /** A summary to show (quietly) in place of the dismissed one. */
  present: { title: string; body: string; data: Record<string, unknown> } | null
  badge: number
}

/** Still waiting for the user? `unknown`: its hub's board is not in yet (kept). */
export type TrayKeep = (task: TrayTask) => boolean | 'unknown'

const STATE_LABEL: Record<PushKind, string> = { ready: 'Ready for review', error: 'Error' }
const REDACTED_LABEL: Record<PushKind, string> = {
  ready: 'An agent is ready for review',
  error: 'An agent hit an error'
}

const key = (t: TrayTask): string => `${t.hubRef}\n${t.taskId}`

function asTask(value: unknown): TrayTask | null {
  const t = value as Partial<TrayTask> | null
  if (!t || typeof t.taskId !== 'string' || typeof t.hubRef !== 'string') return null
  return {
    hubRef: t.hubRef,
    taskId: t.taskId,
    state: t.state === 'error' ? 'error' : 'ready',
    ...(typeof t.title === 'string' ? { title: t.title } : {}),
    ...(t.asks === true ? { asks: true as const } : {})
  }
}

interface Ours {
  summary: boolean
  tasks: TrayTask[]
}

/** The tasks a notification of ours is about; null for anything else. */
function oursOf(data: unknown): Ours | null {
  const d = data as { kind?: unknown; style?: unknown; tasks?: unknown } | null
  if (d?.kind !== 'attention') return null
  if (d.style === 'summary' && Array.isArray(d.tasks)) {
    return { summary: true, tasks: d.tasks.flatMap((t) => asTask(t) ?? []) }
  }
  const one = asTask(d)
  return one ? { summary: false, tasks: [one] } : null
}

export function summaryContent(tasks: readonly TrayTask[]): { title: string; body: string } {
  if (tasks.length === 1) {
    const [t] = tasks
    if (t.asks)
      return t.title !== undefined
        ? { title: t.title, body: 'Needs your input' }
        : { title: 'SlayZone', body: 'An agent needs your input' }
    return t.title !== undefined
      ? { title: t.title, body: STATE_LABEL[t.state] }
      : { title: 'SlayZone', body: REDACTED_LABEL[t.state] }
  }
  const titles = tasks.map((t) => t.title)
  return {
    title: `${tasks.length} agents waiting`,
    body: titles.every((t) => t !== undefined) ? titles.join(' · ') : 'Tap to see them'
  }
}

export function planTray(presented: readonly TrayNotification[], keep: TrayKeep): TrayPlan {
  const dismiss: string[] = []
  const counted = new Set<string>()
  /** Every summary in the tray (normally one): rewritten as one when any task left it. */
  const summaryIds: string[] = []
  const summaryTasks: TrayTask[] = []
  let summaryChanged = false
  let summaryRedacted = false

  for (const n of presented) {
    const ours = oursOf(n.data)
    if (!ours) continue
    const kept = ours.tasks.filter((t) => keep(t) !== false)
    for (const t of kept) counted.add(key(t))
    if (!ours.summary) {
      if (kept.length === 0) dismiss.push(n.id)
      continue
    }
    summaryIds.push(n.id)
    summaryChanged ||= kept.length !== ours.tasks.length
    summaryRedacted ||= (n.data as { redacted?: unknown }).redacted === true
    for (const t of kept) if (!summaryTasks.some((s) => key(s) === key(t))) summaryTasks.push(t)
  }

  if (!summaryChanged && summaryIds.length <= 1)
    return { dismiss, present: null, badge: counted.size }
  const present =
    summaryTasks.length === 0
      ? null
      : {
          ...summaryContent(summaryTasks),
          data: {
            kind: 'attention',
            style: 'summary',
            quiet: true,
            redacted: summaryRedacted,
            ...summaryTasks[0],
            tasks: summaryTasks
          }
        }
  return { dismiss: [...dismiss, ...summaryIds], present, badge: counted.size }
}

/**
 * The data of a push handed to the background task (`expo-notifications`
 * `NotificationTaskPayload`): Expo's `body`, as an object or JSON, `dataString`, or
 * the fields themselves.
 */
export function parseTaskPayload(payload: unknown): Record<string, unknown> | null {
  const data = (payload as { data?: unknown } | null)?.data as Record<string, unknown> | undefined
  if (!data || typeof data !== 'object') return null
  const parse = (raw: unknown): Record<string, unknown> | null => {
    if (raw && typeof raw === 'object') return raw as Record<string, unknown>
    if (typeof raw !== 'string') return null
    try {
      const value: unknown = JSON.parse(raw)
      return value && typeof value === 'object' ? (value as Record<string, unknown>) : null
    } catch {
      return null
    }
  }
  if ('body' in data) return parse(data.body)
  if ('dataString' in data) return parse(data.dataString)
  return data
}
