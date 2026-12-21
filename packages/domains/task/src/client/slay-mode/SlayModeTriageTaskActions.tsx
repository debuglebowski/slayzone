import type { ReactNode } from 'react'
import { AlarmClock, ArrowRight, Copy, X } from 'lucide-react'
import type { TriageAcceptTarget } from '@slayzone/task-contracts'
import { cn } from '@slayzone/ui'
import { SlayModeTip } from './SlayModeTip'

/** What a task in triage can have done to it besides Accept (each asks in a dialog). */
export type SlayModeTriageAct = 'decline' | 'duplicate' | 'snooze'

const ACCEPT_TITLE: Record<TriageAcceptTarget['kind'], string> = {
  started: 'start on it now',
  unstarted: 'next up',
  backlog: 'some day'
}

const ACTS: ReadonlyArray<{
  act: SlayModeTriageAct
  label: string
  keyHint?: string
  title: string
  icon: ReactNode
  tone: string
}> = [
  {
    act: 'decline',
    label: 'Decline',
    keyHint: 'D',
    title: 'Decline: not something to do — to Canceled, with a reason if you like',
    icon: <X className="size-3.5" />,
    tone: 'bg-destructive/10 text-destructive hover:bg-destructive/15'
  },
  {
    act: 'duplicate',
    label: 'Duplicate',
    title: 'Duplicate: the same as another task — pick it',
    icon: <Copy className="size-3.5" />,
    tone: 'bg-muted-foreground/10 text-muted-foreground hover:bg-muted-foreground/15 hover:text-foreground'
  },
  {
    act: 'snooze',
    label: 'Snooze',
    keyHint: 'H',
    title: 'Snooze: back in triage later',
    icon: <AlarmClock className="size-3.5" />,
    tone: 'bg-muted-foreground/10 text-muted-foreground hover:bg-muted-foreground/15 hover:text-foreground'
  }
]

/**
 * What a key does to a task in triage shown in the queue: 1 2 3 accept it to the
 * columns in order (`triageAcceptTargets`), D declines, H snoozes. Null: the key is
 * Slay Mode's (Duplicate has no key: M is the message window).
 */
export function triageTaskKey(
  k: string,
  targets: readonly TriageAcceptTarget[]
): { accept: TriageAcceptTarget } | { act: SlayModeTriageAct } | null {
  if (/^[1-9]$/.test(k)) {
    const target = targets[Number(k) - 1]
    return target ? { accept: target } : null
  }
  if (k === 'd') return { act: 'decline' }
  if (k === 'h') return { act: 'snooze' }
  return null
}

const buttonClass =
  'flex h-7 shrink-0 items-center gap-1 rounded-md px-2 text-xs transition-colors active:translate-y-px disabled:pointer-events-none disabled:opacity-40'

function Hint({ k }: { k: string }): React.JSX.Element {
  return (
    <kbd className="ml-0.5 hidden h-4 items-center rounded border border-current/25 px-1 font-sans text-[10px] leading-none opacity-70 2xl:inline-flex">
      {k}
    </kbd>
  )
}

/**
 * The header of a task in triage shown in Slay Mode's queue, in place of the actions of
 * a task already placed (Back to Todo, Snooze, Blocked, Done): where it goes. Accept to
 * each column it can go to, named as its project calls it (In progress, Todo, Backlog),
 * then Decline, Duplicate, Snooze. Widths as `SlayModeTaskActions`: labels from 1920 px,
 * keys from 1536 px — the accept buttons keep their names at any width (no icon says
 * which column).
 */
export function SlayModeTriageTaskActions({
  targets,
  busy,
  onAccept,
  onAct
}: {
  targets: readonly TriageAcceptTarget[]
  /** An action on the task is under way: nothing else until it lands. */
  busy: boolean
  onAccept: (target: TriageAcceptTarget) => void
  onAct: (act: SlayModeTriageAct) => void
}): React.JSX.Element {
  return (
    <div data-testid="slay-mode-triage-task-actions" className="flex shrink-0 items-center gap-1">
      {targets.map((target, i) => (
        <SlayModeTip
          key={target.status}
          tip={`Accept to ${target.label}: ${ACCEPT_TITLE[target.kind]}`}
          keys={String(i + 1)}
          wrap
        >
          <button
            type="button"
            aria-label={target.label}
            disabled={busy}
            data-testid={`slay-mode-triage-task-accept-${target.status}`}
            onClick={() => onAccept(target)}
            className={cn(buttonClass, 'bg-primary/10 text-primary hover:bg-primary/15')}
          >
            <ArrowRight className="size-3.5" />
            <span>{target.label}</span>
            <Hint k={String(i + 1)} />
          </button>
        </SlayModeTip>
      ))}
      {ACTS.map(({ act, label, keyHint, title, icon, tone }) => (
        <SlayModeTip key={act} tip={title} keys={keyHint} wrap>
          <button
            type="button"
            aria-label={label}
            disabled={busy}
            data-testid={`slay-mode-triage-task-${act}`}
            onClick={() => onAct(act)}
            className={cn(buttonClass, tone)}
          >
            {icon}
            <span className="hidden min-[1920px]:inline">{label}</span>
            {keyHint && <Hint k={keyHint} />}
          </button>
        </SlayModeTip>
      ))}
    </div>
  )
}
