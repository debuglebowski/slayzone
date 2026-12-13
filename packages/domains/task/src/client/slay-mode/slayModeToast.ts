import { toast } from '@slayzone/ui'
import { formatSnoozeAt } from '@slayzone/task-contracts/snooze-time'
import type { TaskChange } from './taskChange'

/**
 * Slay Mode's toast: a line saying what you just did (Acknowledged "Fix login"), with
 * Undo when the history can take it back. One toast, always: each replaces the one on
 * screen (one id; sonner restarts its timer), so slaying fast never piles them up.
 */
export const SLAY_MODE_TOAST_ID = 'slay-mode-action'

/** How long it stays: a little longer when it offers Undo / Redo. */
const PLAIN_MS = 2500
const ACTION_MS = 4000

const TITLE_MAX = 48

/** The task, in quotes; a long title cut short. */
export function slayModeToastTitle(title: string): string {
  const t = title.trim() || 'Untitled'
  return `"${t.length > TITLE_MAX ? `${t.slice(0, TITLE_MAX - 1)}…` : t}"`
}

export type SlayModeToastKind =
  | TaskChange['kind']
  /** J: on to the next, the task shown left as it is. */
  | 'skip'
  /** K: back to the one before. */
  | 'back'
  /** Hide from Slay Mode / Show in Slay Mode (`leftOutTaskIds`). */
  | 'hide'
  | 'unhide'

export interface SlayModeToastInput {
  kind: SlayModeToastKind
  title: string
  now: Date
  /** Snooze, Blocked: when it ends (ISO). */
  until?: string | null
  /** Blocked: how many tasks it waits on. */
  blockers?: number
  /** Done: the subtasks completed with it. */
  completed?: number
}

const plural = (n: number, word: string): string => `${n} ${word}${n === 1 ? '' : 's'}`

/** What the action did, in a line. */
export function slayModeActionText(input: SlayModeToastInput): string {
  const t = slayModeToastTitle(input.title)
  const when = input.until ? formatSnoozeAt(new Date(input.until), input.now) : null
  switch (input.kind) {
    case 'acknowledge':
      return `Acknowledged ${t}`
    case 'snooze':
      return when ? `Snoozed ${t} until ${when}` : `Snoozed ${t}`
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
      return `Hid ${t} from Slay Mode`
    case 'unhide':
      return `${t} is back in Slay Mode`
  }
}

/** What `change` did to the task titled `title`, in a line. */
export function slayModeChangeText(change: TaskChange, title: string, now: Date): string {
  const p = change.payload ?? {}
  const base = { kind: change.kind, title, now }
  switch (change.kind) {
    case 'snooze':
      return slayModeActionText({ ...base, until: change.after.snoozedUntil ?? null })
    case 'block':
      return slayModeActionText({
        ...base,
        blockers: typeof p.blockers === 'number' ? p.blockers : 0,
        until: typeof p.until === 'string' ? p.until : null
      })
    case 'done':
      return slayModeActionText({ ...base, completed: change.extra?.completedIds?.length ?? 0 })
    default:
      return slayModeActionText(base)
  }
}

/**
 * Shows `text` in Slay Mode's toast, replacing the one on screen. `undo` / `redo`: its
 * button. `error`: shown as an error.
 */
export function showSlayModeToast(
  text: string,
  opts: { undo?: () => void; redo?: () => void; error?: boolean } = {}
): void {
  const press = opts.undo ?? opts.redo
  const label = opts.undo ? 'Undo' : 'Redo'
  const options = {
    id: SLAY_MODE_TOAST_ID,
    testId: 'slay-mode-toast',
    duration: press ? ACTION_MS : PLAIN_MS,
    // Always given: an update keeps the last toast's fields it isn't given (its Undo).
    action: press
      ? {
          label,
          onClick: (event: React.MouseEvent<HTMLButtonElement>) => {
            // Sonner would remove this id after the click, including its replacement.
            event.preventDefault()
            press()
          }
        }
      : undefined
  }
  if (opts.error) toast.error(text, options)
  else toast(text, options)
}
