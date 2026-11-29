import { useDirectory, useSharingStatus } from '@slayzone/projects/client'
import { Tooltip, TooltipContent, TooltipTrigger, cn } from '@slayzone/ui'

/** Up to two initials of a name or an email ("Ada Lovelace" → "AL", "ada@x.io" → "A"). */
export function initialsOf(name: string): string {
  const words = name
    .replace(/@.*$/, '')
    .split(/[\s._-]+/)
    .filter(Boolean)
  if (words.length > 1) return (words[0][0] + words[words.length - 1][0]).toUpperCase()
  return (words[0]?.[0] ?? '?').toUpperCase()
}

/**
 * The hub user a task is assigned to (`assignee_user_id`), as a small round badge with
 * their initials. Hover shows the full name. The viewer's own badge uses the primary
 * colour, so their tasks stand out on a shared board. Render it only for an assigned
 * task: it loads the directory (one cached query for the whole board).
 */
export function AssigneeBadge({
  userId,
  className
}: {
  userId: string
  className?: string
}): React.JSX.Element {
  const { userId: me } = useSharingStatus()
  const { nameOf } = useDirectory(true)
  const name = nameOf(userId)
  const mine = userId === me
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span
          className={cn(
            'size-5 shrink-0 rounded-full flex items-center justify-center text-[9px] font-semibold leading-none',
            mine ? 'bg-primary text-primary-foreground' : 'bg-muted text-muted-foreground',
            className
          )}
          data-testid="task-assignee-badge"
          aria-label={`Assigned to ${name}`}
        >
          {initialsOf(name)}
        </span>
      </TooltipTrigger>
      <TooltipContent>Assigned to {mine ? `${name} (you)` : name}</TooltipContent>
    </Tooltip>
  )
}
