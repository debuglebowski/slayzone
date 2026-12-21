import type { ReactNode } from 'react'
import { AlarmClock, Ban, CircleCheck, CornerUpLeft, ListEnd } from 'lucide-react'
import {
  DEFAULT_SLAY_MODE_SETTINGS,
  type SlayModeHeaderAction,
  type SlayModeHeaderButton
} from '@slayzone/tabs-state'
import { cn } from '@slayzone/ui'
import type { SlayModePageAction } from './slayModePage'
import { SlayModeTip } from './SlayModeTip'

/** The header's task actions, in order: what each says, its key, its look. */
const ACTIONS: ReadonlyArray<{
  action: SlayModeHeaderAction
  /** `slay-mode-action-<testId>` */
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
    action: 'back-to-todo',
    testId: 'back-to-todo',
    // Named for the shown task's Todo column (`todoLabel`).
    label: 'Back to Todo',
    keyHint: 'A',
    title: 'Back to Todo: not now — off your list until it is started again',
    icon: <CornerUpLeft className="size-3.5" />,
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
    title: 'Blocked: say what it waits on — tasks, a note — off your list until it clears',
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
  },
  {
    action: 'not-now',
    testId: 'not-now',
    label: 'Not now',
    keyHint: 'N',
    title: 'Not now: behind its group, this session',
    icon: <ListEnd className="size-3.5" />,
    tone: 'bg-muted-foreground/10 text-muted-foreground hover:bg-muted-foreground/15 hover:text-foreground'
  }
]

/** No buttons given (the unfocused keys bar): the defaults, Not now left out. */
const DEFAULT_BUTTONS = DEFAULT_SLAY_MODE_SETTINGS.headerButtons

/**
 * The shown task's actions, in Slay Mode's header: each runs the task page's own
 * (`slayModePage.ts`) and is greyed out while the page doesn't offer it, so the row
 * never shifts. By the window's width (Slay Mode spans it), as far as the header's right
 * side fits beside the centered counts: labels and keys from 1920 px, keys from 1536 px,
 * below that the icons alone (key and name in the tip, which a greyed-out one shows too).
 */
export function SlayModeTaskActions({
  available,
  blocked,
  onRun,
  onNotNow,
  notNowOffered = false,
  buttons = DEFAULT_BUTTONS,
  todoLabel = 'Todo',
  omit,
  full = false,
  testIdPrefix = 'slay-mode-action'
}: {
  /** What the shown page offers now. */
  available: ReadonlySet<SlayModePageAction>
  /** The shown task's Todo column, as Back to Todo names it. */
  todoLabel?: string
  /** Actions not shown here at all (their keys do nothing here either). */
  omit?: readonly SlayModePageAction[]
  /** The shown task is blocked: Blocked shows pressed (its dialog offers Unblock). */
  blocked: boolean
  onRun: (action: SlayModePageAction) => void
  /** Not now (N): set the shown task aside (Slay Mode's, not the page's). */
  onNotNow?: () => void
  /** The shown task can be set aside (it is in the queue). */
  notNowOffered?: boolean
  /** Which buttons, in what order (Settings › Slay Mode's header buttons). */
  buttons?: readonly SlayModeHeaderButton[]
  /** Labels and keys at any width (the unfocused keys' bar). */
  full?: boolean
  /** `<prefix>-<testId>` per button. */
  testIdPrefix?: string
}): React.JSX.Element {
  return (
    <div data-testid="slay-mode-task-actions" className="flex shrink-0 items-center gap-1">
      {buttons.flatMap(({ action: shownAction, shown }) => {
        const def = ACTIONS.find((a) => a.action === shownAction)
        if (!shown || !def) return []
        const { action, testId, keyHint, shortcut, icon, tone } = def
        if (action === 'not-now' ? !onNotNow : omit?.includes(action)) return []
        const label = action === 'back-to-todo' ? `Back to ${todoLabel}` : def.label
        const title =
          action === 'back-to-todo'
            ? `${label}: not now — off your list until it is started again`
            : def.title
        const pressed = action === 'block' ? blocked : undefined
        const offered = action === 'not-now' ? notNowOffered : available.has(action)
        const tip = pressed ? 'Blocked: change what it waits on, or unblock' : title
        return (
          <SlayModeTip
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
              onClick={() => (action === 'not-now' ? onNotNow?.() : onRun(action))}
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
          </SlayModeTip>
        )
      })}
    </div>
  )
}
