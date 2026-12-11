import { describeSnoozeWait } from '@slayzone/task-contracts'
import { toast } from '@slayzone/ui'
import { formatSnoozeAt } from '../snooze-time'
import type { TaskChange } from './taskChange'

/**
 * SuperSlay's toast: a line saying what you just did (Acknowledged "Fix login"), with
 * Undo when the history can take it back. One toast, always: each replaces the one on
 * screen (one id; sonner restarts its timer), so slaying fast never piles them up.
 */
export const SUPERSLAY_TOAST_ID = 'superslay-action'

/** How long it stays: a little longer when it offers Undo / Redo. */
const PLAIN_MS = 2500
const ACTION_MS = 4000

const TITLE_MAX = 48

/** The task, in quotes; a long title cut short. */
export function superSlayToastTitle(title: string): string {
  const t = title.trim() || 'Untitled'
  return `"${t.length > TITLE_MAX ? `${t.slice(0, TITLE_MAX - 1)}…` : t}"`
}

export type SuperSlayToastKind =
  | TaskChange['kind']
  /** J: on to the next, the task shown left as it is. */
  | 'skip'
  /** K: back to the one before. */
  | 'back'
  /** Hide from SuperSlay / Show in SuperSlay (`leftOutTaskIds`). */
  | 'hide'
  | 'unhide'

export interface SuperSlayToastInput {
  kind: SuperSlayToastKind
  title: string
  now: Date
  /** Snooze, Blocked: when it ends (ISO). */
  until?: string | null
  /** Snooze: what it waits for, in words (`describeSnoozeWait`). */
  wait?: string
  /** Blocked: how many tasks it waits on. */
  blockers?: number
  /** Done: the subtasks completed with it. */
  completed?: number
}

const plural = (n: number, word: string): string => `${n} ${word}${n === 1 ? '' : 's'}`

/** What the action did, in a line. */
export function superSlayActionText(input: SuperSlayToastInput): string {
  const t = superSlayToastTitle(input.title)
  const when = input.until ? formatSnoozeAt(new Date(input.until), input.now) : null
  switch (input.kind) {
    case 'acknowledge':
      return `Acknowledged ${t}`
    case 'snooze': {
      const until = [input.wait, when].filter(Boolean).join(', or ')
      return until ? `Snoozed ${t} until ${until}` : `Snoozed ${t}`
    }
    case 'unsnooze':
      return `Unsnoozed ${t}`
    case 'block':
      if (input.blockers) return `Blocked ${t} on ${plural(input.blockers, 'task')}`
      return when ? `Blocked ${t} until ${when}` : `Blocked ${t}`
    case 'unblock':
      return `Unblocked ${t}`
    case 'done':
      return input.completed
        ? `Marked ${t} done, and ${plural(input.completed, 'subtask')}`
        : `Marked ${t} done`
    case 'skip':
      return `Skipped ${t}`
    case 'back':
      return `Back to ${t}`
    case 'hide':
      return `Hid ${t} from SuperSlay`
    case 'unhide':
      return `${t} is back in SuperSlay`
  }
}

/** A watched task's title and its project's columns, for a snooze's wait in words. */
export type SuperSlayToastLookup = Parameters<typeof describeSnoozeWait>[1]

/** What `change` did to the task titled `title`, in a line. */
export function superSlayChangeText(
  change: TaskChange,
  title: string,
  now: Date,
  lookup: SuperSlayToastLookup
): string {
  const p = change.payload ?? {}
  const base = { kind: change.kind, title, now }
  switch (change.kind) {
    case 'snooze': {
      const wakeOn = change.after.snoozeWakeOn
      return superSlayActionText({
        ...base,
        until: change.after.snoozedUntil ?? null,
        wait: wakeOn?.watches.length ? describeSnoozeWait(wakeOn, lookup) : undefined
      })
    }
    case 'block':
      return superSlayActionText({
        ...base,
        blockers: typeof p.blockers === 'number' ? p.blockers : 0,
        until: typeof p.until === 'string' ? p.until : null
      })
    case 'done':
      return superSlayActionText({ ...base, completed: change.extra?.completedIds?.length ?? 0 })
    default:
      return superSlayActionText(base)
  }
}

/**
 * Shows `text` in SuperSlay's toast, replacing the one on screen. `undo` / `redo`: its
 * button. `error`: shown as an error.
 */
export function showSuperSlayToast(
  text: string,
  opts: { undo?: () => void; redo?: () => void; error?: boolean } = {}
): void {
  const press = opts.undo ?? opts.redo
  const label = opts.undo ? 'Undo' : 'Redo'
  const options = {
    id: SUPERSLAY_TOAST_ID,
    testId: 'superslay-toast',
    duration: press ? ACTION_MS : PLAIN_MS,
    // Always given: an update keeps the last toast's fields it isn't given (its Undo).
    action: press ? { label, onClick: () => press() } : undefined
  }
  if (opts.error) toast.error(text, options)
  else toast(text, options)
}
