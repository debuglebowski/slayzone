import { CircleDot, CircleX, GitMerge, GitPullRequest } from 'lucide-react'
import { cn } from '@slayzone/ui'
import type { GhPullRequest } from '../shared/types'

/** Open / draft / merged / closed, in theme colors. */
export function PrStateIcon({
  state,
  isDraft,
  className
}: {
  state: GhPullRequest['state']
  isDraft: boolean
  className?: string
}) {
  const cls = cn('h-3.5 w-3.5 shrink-0', className)
  if (isDraft && state === 'OPEN')
    return <GitPullRequest className={cn(cls, 'text-muted-foreground')} aria-label="Draft" />
  if (state === 'MERGED')
    return <GitMerge className={cn(cls, 'text-primary')} aria-label="Merged" />
  if (state === 'CLOSED')
    return <CircleX className={cn(cls, 'text-destructive')} aria-label="Closed" />
  return <CircleDot className={cn(cls, 'text-success')} aria-label="Open" />
}
