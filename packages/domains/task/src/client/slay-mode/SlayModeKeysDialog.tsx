import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  useShortcutDisplay
} from '@slayzone/ui'

/** One key per entry of a row: ⇧Esc is one key, J K are two. */
export type Row = { keys: string[]; label: string }

/** The task's fields, each its own dialog (number keys pick, 0 clears). */
const EDIT_TASK: Row[] = [
  { keys: ['P'], label: 'Priority' },
  { keys: ['X'], label: 'Size' },
  { keys: ['C'], label: 'Status' },
  { keys: ['#'], label: 'Tags' },
  { keys: ['U'], label: 'Due date' }
]

const ON_SLAY_MODE: Row[] = [
  { keys: ['J', 'K'], label: 'Next / previous task' },
  { keys: ['V'], label: 'Select tasks (/ search, ↑ ↓ move, Space toggle, ⏎ select)' },
  { keys: ['A'], label: 'Back to Todo: not now' },
  { keys: ['H'], label: 'Snooze' },
  { keys: ['B'], label: 'Blocked on… (back once it clears); all slain: a break' },
  { keys: ['D'], label: 'Done' },
  { keys: ['1', '2', '3'], label: 'A task in triage: accept to In progress, Todo, Backlog' },
  { keys: ['D', 'H'], label: 'A task in triage: decline, snooze' },
  { keys: ['N'], label: 'Not now: behind its group' },
  { keys: ['R'], label: 'Clear not now' },
  { keys: ['Z', '⌘Z'], label: 'Undo the last action' },
  { keys: ['⇧Z', '⇧⌘Z'], label: 'Redo' },
  { keys: ['⏎'], label: 'Into the task' },
  { keys: ['O'], label: 'Open the task in its tab' },
  { keys: ['M'], label: 'Message your orchestrator' },
  { keys: ['Q'], label: 'Queue panel' },
  { keys: ['T'], label: 'Task panel' },
  { keys: ['G'], label: 'Agent panel' },
  { keys: ['L'], label: 'Timeline panel' },
  { keys: ['E'], label: 'History panel' },
  { keys: ['S'], label: 'Spotlight: the task alone (its agent alone: at a reading width)' },
  { keys: ['I'], label: 'Triage mode: tasks in triage, one by one (A H D M there; I back)' },
  {
    keys: ['F'],
    label: 'Refine mode: Todo, then Backlog, by priority (U up, H N D there; F back)'
  },
  { keys: ['?'], label: 'These shortcuts' },
  { keys: ['Esc'], label: 'Clear selection or exit Slay Mode' }
]

/** Slay Mode's own registry shortcuts, in both modes: as the user bound them (none: hidden). */
function useEitherModeRows(): Row[] {
  const prev = useShortcutDisplay('slay-mode-prev')
  const next = useShortcutDisplay('slay-mode-next')
  const open = useShortcutDisplay('slay-mode-open-task')
  const done = useShortcutDisplay('complete-close-tab')
  const toggle = useShortcutDisplay('slay-mode')
  const rows: Array<{ keys: Array<string | null>; label: string }> = [
    { keys: [prev, next], label: 'Previous / next task' },
    { keys: [open], label: 'Open the task in its tab' },
    { keys: [done], label: 'Mark the task done' },
    { keys: [toggle], label: 'Exit Slay Mode' }
  ]
  return rows
    .map((r) => ({ label: r.label, keys: r.keys.filter((k): k is string => !!k) }))
    .filter((r) => r.keys.length > 0)
}

export function Key({ k }: { k: string }): React.JSX.Element {
  return (
    <kbd className="inline-flex h-5 min-w-5 items-center justify-center rounded border border-border bg-surface-2 px-1.5 font-sans text-[11px] leading-none text-foreground">
      {k}
    </kbd>
  )
}

/** A titled list of keys and what they do. */
export function Rows({ title, rows }: { title: string; rows: Row[] }): React.JSX.Element {
  return (
    <div>
      <div className="mb-1 text-xs font-medium tracking-wide text-muted-foreground uppercase">
        {title}
      </div>
      {rows.map((r) => (
        <div key={r.label} className="flex items-center justify-between gap-6 py-1.5 text-sm">
          <span>{r.label}</span>
          <span className="flex shrink-0 items-center gap-1">
            {r.keys.map((k) => (
              <Key key={k} k={k} />
            ))}
          </span>
        </div>
      ))}
    </div>
  )
}

/**
 * Slay Mode's keys (?): single keys while they are Slay Mode's; in the task, every key
 * is the task's but Unfocus (⇧Esc); and the shortcuts that work either way (⌘[ ⌘] ⌘⇧O ⌘⇧D ⇧⌘S).
 */
export function SlayModeKeysDialog({
  open,
  onOpenChange
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
}): React.JSX.Element {
  // Customizable (Settings › Shortcuts), so read, not written in.
  const messageKeys = useShortcutDisplay('slay-mode-message')
  const unfocusKeys = useShortcutDisplay('unfocus')
  const inTask: Row[] = [
    ...(unfocusKeys
      ? [{ keys: [unfocusKeys], label: 'Back to Slay Mode (or click outside the task)' }]
      : []),
    ...(messageKeys ? [{ keys: [messageKeys], label: 'Message your orchestrator' }] : [])
  ]
  const eitherMode = useEitherModeRows()
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent instant data-testid="slay-mode-keys" className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>Slay Mode shortcuts</DialogTitle>
          <DialogDescription>
            On Slay Mode, single keys steer. ⏎ or a click in the task hands the keys to the task.
          </DialogDescription>
        </DialogHeader>
        <div className="grid grid-cols-2 gap-x-8">
          <Rows title="On Slay Mode" rows={ON_SLAY_MODE} />
          <div>
            <Rows title="In the task" rows={inTask} />
            <div className="pt-2 text-xs leading-relaxed text-muted-foreground">
              Every other key goes to the task, and the task’s own shortcuts work as in its tab.
            </div>
            <div className="pt-4">
              <Rows title="Edit the task" rows={EDIT_TASK} />
            </div>
            {eitherMode.length > 0 && (
              <div className="pt-4">
                <Rows title="Either way" rows={eitherMode} />
              </div>
            )}
          </div>
        </div>
      </DialogContent>
    </Dialog>
  )
}
