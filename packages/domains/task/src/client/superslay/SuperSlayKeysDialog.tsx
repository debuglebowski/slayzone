import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  useShortcutDisplay
} from '@slayzone/ui'

/** One key per entry of a row: ⌃Esc is one key, J K are two. */
type Row = { keys: string[]; label: string }

const ON_SUPERSLAY: Row[] = [
  { keys: ['J', 'K'], label: 'Next / previous task' },
  { keys: ['1–9'], label: 'Pick an answer' },
  { keys: ['A'], label: 'Acknowledge' },
  { keys: ['H'], label: 'Snooze' },
  { keys: ['⏎'], label: 'Into the task' },
  { keys: ['O'], label: 'Open the task in its tab' },
  { keys: ['M'], label: 'Message your orchestrator' },
  { keys: ['Q'], label: 'Queue panel' },
  { keys: ['T'], label: 'Task panel' },
  { keys: ['G'], label: 'Agent panel' },
  { keys: ['L'], label: 'Timeline panel' },
  { keys: ['?'], label: 'These shortcuts' },
  { keys: ['Esc'], label: 'Exit SuperSlay' }
]

const IN_TASK: Row[] = [{ keys: ['⌃Esc'], label: 'Back to SuperSlay' }]

function Key({ k }: { k: string }): React.JSX.Element {
  return (
    <kbd className="inline-flex h-5 min-w-5 items-center justify-center rounded border border-border bg-surface-2 px-1.5 font-sans text-[11px] leading-none text-foreground">
      {k}
    </kbd>
  )
}

function Rows({ title, rows }: { title: string; rows: Row[] }): React.JSX.Element {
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
 * SuperSlay's keys (?): single keys while they are SuperSlay's; in the task, every key
 * is the task's but ⌃Esc.
 */
export function SuperSlayKeysDialog({
  open,
  onOpenChange
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
}): React.JSX.Element {
  // Customizable (Settings › Shortcuts), so read, not written in.
  const messageKeys = useShortcutDisplay('superslay-message')
  const inTask = messageKeys
    ? [...IN_TASK, { keys: [messageKeys], label: 'Message your orchestrator' }]
    : IN_TASK
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent data-testid="superslay-keys" className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>SuperSlay shortcuts</DialogTitle>
          <DialogDescription>
            On SuperSlay, single keys steer. ⏎ or a click in the task hands the keys to the task.
          </DialogDescription>
        </DialogHeader>
        <div className="grid grid-cols-2 gap-x-8">
          <Rows title="On SuperSlay" rows={ON_SUPERSLAY} />
          <div>
            <Rows title="In the task" rows={inTask} />
            <div className="pt-2 text-xs leading-relaxed text-muted-foreground">
              Every other key goes to the task, and the task’s own shortcuts work as in its tab.
            </div>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  )
}
