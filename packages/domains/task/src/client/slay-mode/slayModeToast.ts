import { toast } from '@slayzone/ui'
import { formatSnoozeAt } from '@slayzone/task-contracts/snooze-time'
import { editFieldOf, TASK_EDIT_LABEL, type TaskChange } from './taskChange'

/**
 * Slay Mode's toast: a line saying what you just did (Marked "Fix login" done), with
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
  /** N: behind its group, this session. */
  | 'notnow'
  /** R: every not-now task back in line (`count`). */
  | 'clearnotnow'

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
  /** Clear not now: how many tasks. */
  count?: number
  /** Back to Todo: the column it went to, by name; absent: "Todo". */
  target?: string
}

const plural = (n: number, word: string): string => `${n} ${word}${n === 1 ? '' : 's'}`

/** What the action did, in a line. */
export function slayModeActionText(input: SlayModeToastInput): string {
  const t = slayModeToastTitle(input.title)
  const when = input.until ? formatSnoozeAt(new Date(input.until), input.now) : null
  switch (input.kind) {
    case 'back-to-todo':
      return `Moved ${t} back to ${input.target ?? 'Todo'}`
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
    case 'notnow':
      return `Not now: ${t} waits behind its group`
    case 'clearnotnow':
      return `${plural(input.count ?? 0, 'task')} back in line`
    case 'edit':
      return `Edited ${t}`
    case 'triage':
      return `Triaged ${t}`
  }
}

/** A triage action from the queue (`triageFromQueue`): where it went, or what was done. */
function triageText(change: TaskChange, title: string, now: Date): string {
  const t = slayModeToastTitle(title)
  const p = change.payload ?? {}
  switch (p.action) {
    case 'accept':
      return typeof p.to === 'string' ? `Accepted ${t} to ${p.to}` : `Accepted ${t}`
    case 'decline':
      return `Declined ${t}`
    case 'duplicate':
      return `Marked ${t} a duplicate`
    case 'snooze':
      return slayModeActionText({
        kind: 'snooze',
        title,
        now,
        until: typeof p.until === 'string' ? p.until : null
      })
    default:
      return slayModeActionText({ kind: 'triage', title, now })
  }
}

/** An edit (P X C # U): the field and what it is now. */
function editText(change: TaskChange, title: string): string {
  const t = slayModeToastTitle(title)
  const p = change.payload ?? {}
  const field = editFieldOf(p)
  if (!field) return `Edited ${t}`
  const name = TASK_EDIT_LABEL[field].toLowerCase()
  if (field === 'tags') {
    const added = typeof p.added === 'number' ? p.added : 0
    const removed = typeof p.removed === 'number' ? p.removed : 0
    const parts = [added && `${added} added`, removed && `${removed} removed`].filter(Boolean)
    return parts.length ? `Tags of ${t}: ${parts.join(', ')}` : `Tags of ${t} unchanged`
  }
  return typeof p.to === 'string' ? `Set ${name} of ${t} to ${p.to}` : `Cleared ${name} of ${t}`
}

/** What `change` did to the task titled `title`, in a line. */
export function slayModeChangeText(change: TaskChange, title: string, now: Date): string {
  const p = change.payload ?? {}
  const base = { kind: change.kind, title, now }
  switch (change.kind) {
    case 'back-to-todo':
      return slayModeActionText({
        ...base,
        target: typeof p.label === 'string' ? p.label : undefined
      })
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
    case 'edit':
      return editText(change, title)
    case 'triage':
      return triageText(change, title, now)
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
