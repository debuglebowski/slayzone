import type { CSSProperties, ReactNode } from 'react'
import { cn, HoverCard, HoverCardContent, HoverCardTrigger } from '@slayzone/ui'
import { refHref, type RefTarget } from '../grammar'
import { useRefOpener, useRefScope } from './context'

export interface RefChipProps {
  target: RefTarget
  label: ReactNode
  /** Native tooltip (shown when there is no hover card). */
  title?: string
  /** A leading icon (an artifact's type, a PR's state) or a state dot. */
  icon?: ReactNode
  /** A preview shown on hover. */
  hover?: ReactNode
  /** More `data-*` attributes (e.g. a kind's own test hooks). */
  data?: Record<`data-${string}`, string>
  /** The task the target belongs to (an artifact's, a process's), for the opener. */
  taskId?: string
  /** A colour (a task's project) the chip is tinted with; none: the neutral fill. */
  tint?: string
  className?: string
}

const SHAPE =
  'not-prose mx-px inline-flex max-w-72 items-center gap-1.5 rounded-md border px-2 py-px align-middle text-xs font-normal leading-[18px] text-foreground no-underline hover:no-underline'

const NEUTRAL = 'border-border bg-surface-2 hover:border-muted-foreground'

/**
 * A chip tinted by `--k`: the colour mixed into the surface, and on hover a deeper tint, a
 * `--k` border with a soft ring, a half-pixel lift. A `group/chip`: its parts can react
 * (`group-hover/chip:`). The chat's link chips use it too, so both read as one family.
 */
export const TINTED_CHIP =
  'group/chip transition-[background-color,border-color,box-shadow,transform] duration-150 ' +
  'border-[color-mix(in_oklch,var(--k)_38%,transparent)] bg-[color-mix(in_oklch,var(--k)_13%,var(--color-surface-2))] ' +
  'hover:border-(--k) hover:bg-[color-mix(in_oklch,var(--k)_22%,var(--color-surface-2))] ' +
  'hover:shadow-[0_0_0_2px_color-mix(in_oklch,var(--k)_12%,transparent),0_2px_6px_-3px_color-mix(in_oklch,var(--k)_45%,transparent)] ' +
  'hover:-translate-y-[0.5px] motion-reduce:hover:translate-y-0'

/** A tinted chip's icon grows a little on hover. */
export const TINTED_CHIP_ICON =
  'transition-transform duration-150 group-hover/chip:scale-[1.08] motion-reduce:group-hover/chip:scale-100'

/**
 * A reference as a chip: an icon and a label, opened by the host's opener on click (⌘-click:
 * in the background). Every kind's chip is one of these, so they read as one family.
 * `data-ref-opens="self"` tells a host that handles link clicks itself (the chat) to leave
 * this one alone; without an opener the click is the host's.
 */
export function RefChip({
  target,
  label,
  title,
  icon,
  hover,
  data,
  taskId,
  tint,
  className
}: RefChipProps): React.JSX.Element {
  const open = useRefOpener()
  const { hubId } = useRefScope()
  const chip = (
    <a
      {...data}
      href={refHref(target)}
      data-ref-chip={target.kind}
      data-ref-opens={open ? 'self' : undefined}
      title={hover ? undefined : title}
      data-ref-tint={tint ? '' : undefined}
      className={cn(SHAPE, tint ? TINTED_CHIP : NEUTRAL, className)}
      style={tint ? ({ '--k': tint } as CSSProperties) : undefined}
      onClick={
        open
          ? (e) => {
              e.preventDefault()
              e.stopPropagation()
              open(target, { background: e.metaKey || e.ctrlKey, taskId, hubId })
            }
          : undefined
      }
    >
      {tint ? <span className={cn('inline-flex', TINTED_CHIP_ICON)}>{icon}</span> : icon}
      <span className="truncate">{label}</span>
    </a>
  )
  if (!hover) return chip
  return (
    <HoverCard>
      <HoverCardTrigger asChild>{chip}</HoverCardTrigger>
      <HoverCardContent>{hover}</HoverCardContent>
    </HoverCard>
  )
}

const DOT_TONE = {
  warning: 'bg-warning ring-2 ring-warning/25',
  info: 'bg-info',
  success: 'bg-success',
  destructive: 'bg-destructive',
  muted: 'bg-muted-foreground/50',
  primary: 'bg-primary'
} as const

export type RefDotTone = keyof typeof DOT_TONE

/** A state dot for a chip's icon slot. */
export function RefDot({ tone }: { tone: RefDotTone }): React.JSX.Element {
  return <span aria-hidden className={cn('size-[7px] shrink-0 rounded-full', DOT_TONE[tone])} />
}
