import type { ReactNode } from 'react'
import { AlarmClock, Ban, CheckCheck, CircleCheck } from 'lucide-react'
import { cn } from '@slayzone/ui'
import type { SuperSlayPageAction } from './superSlayPage'
import { SuperSlayTip } from './SuperSlayTip'

/** The header's task actions, in order: what each says, its key, its look. */
const ACTIONS: ReadonlyArray<{
  action: SuperSlayPageAction
  /** `superslay-action-<testId>` */
  testId: string
  label: string
  keyHint: string
  /** Its registry shortcut too, as bound (Done: Complete, ⌘⇧D). */
  shortcut?: string
  title: string
  icon: ReactNode
  tone: string
}> = [
  {
    action: 'acknowledge',
    testId: 'acknowledge',
    label: 'Acknowledge',
    keyHint: 'A',
    title: 'Acknowledge: off your list until its agent’s next turn',
    icon: <CheckCheck className="size-3.5" />,
    tone: 'bg-warning/10 text-warning hover:bg-warning/15'
  },
  {
    action: 'snooze',
    testId: 'snooze',
    label: 'Snooze',
    keyHint: 'H',
    title: 'Snooze: hide the task until later',
    icon: <AlarmClock className="size-3.5" />,
    tone: 'bg-muted-foreground/10 text-muted-foreground hover:bg-muted-foreground/15 hover:text-foreground'
  },
  {
    action: 'block',
    testId: 'blocked',
    label: 'Blocked',
    keyHint: 'B',
    title: 'Blocked: say what it waits on — tasks, a note — and acknowledge it',
    icon: <Ban className="size-3.5" />,
    tone: 'bg-destructive/10 text-destructive hover:bg-destructive/15 aria-pressed:bg-destructive/20 aria-pressed:ring-1 aria-pressed:ring-destructive/40'
  },
  {
    action: 'done',
    testId: 'done',
    label: 'Done',
    keyHint: 'D',
    shortcut: 'complete-close-tab',
    title: 'Done: move the task to done',
    icon: <CircleCheck className="size-3.5" />,
    tone: 'bg-success/10 text-success hover:bg-success/15'
  }
]

/**
 * The shown task's actions, in SuperSlay's header: each runs the task page's own
 * (`superSlayPage.ts`) and is greyed out while the page doesn't offer it, so the row
 * never shifts. By the window's width (SuperSlay spans it), as far as the header's right
 * side fits beside the centered counts: labels and keys from 1920 px, keys from 1536 px,
 * below that the icons alone (key and name in the tip, which a greyed-out one shows too).
 */
export function SuperSlayTaskActions({
  available,
  blocked,
  onRun,
  full = false,
  testIdPrefix = 'superslay-action'
}: {
  /** What the shown page offers now. */
  available: ReadonlySet<SuperSlayPageAction>
  /** The shown task is blocked: Blocked shows pressed (its dialog offers Unblock). */
  blocked: boolean
  onRun: (action: SuperSlayPageAction) => void
  /** Labels and keys at any width (the unfocused keys' bar). */
  full?: boolean
  /** `<prefix>-<testId>` per button. */
  testIdPrefix?: string
}): React.JSX.Element {
  return (
    <div data-testid="superslay-task-actions" className="flex shrink-0 items-center gap-1">
      {ACTIONS.map(({ action, testId, label, keyHint, shortcut, title, icon, tone }) => {
        const pressed = action === 'block' ? blocked : undefined
        const offered = available.has(action)
        const tip = pressed ? 'Blocked: change what it waits on, or unblock' : title
        return (
          <SuperSlayTip
            key={action}
            tip={offered ? tip : `${tip} — not offered by this task now`}
            keys={keyHint}
            shortcut={shortcut}
            wrap
          >
            <button
              type="button"
              aria-label={label}
              aria-pressed={pressed}
              disabled={!offered}
              data-testid={`${testIdPrefix}-${testId}`}
              onClick={() => onRun(action)}
              className={cn(
                'flex h-7 shrink-0 items-center gap-1 rounded-md px-2 text-xs transition-colors active:translate-y-px disabled:pointer-events-none disabled:opacity-40',
                tone
              )}
            >
              {icon}
              <span className={full ? 'inline' : 'hidden min-[1920px]:inline'}>{label}</span>
              <kbd
                className={cn(
                  'ml-0.5 h-4 items-center rounded border border-current/25 px-1 font-sans text-[10px] leading-none opacity-70',
                  full ? 'inline-flex' : 'hidden 2xl:inline-flex'
                )}
              >
                {keyHint}
              </kbd>
            </button>
          </SuperSlayTip>
        )
      })}
    </div>
  )
}
