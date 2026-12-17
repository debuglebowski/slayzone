import { useQuery } from '@slayzone/transport/client/pane-queries'
import { useMutation } from '@tanstack/react-query'
import { Eye, EyeOff } from 'lucide-react'
import { Button, IconTip, cn } from '@slayzone/ui'
import { useTRPC } from '../trpc'
import { useHubFeature } from '../useHubFeature'

/**
 * Watch PR: when on, the hub's PR sweep wakes the task's agent with what changed on
 * its PR — failed or passed checks, a new review or comment from someone else, a
 * merge conflict, merged / closed (server pr-watch.ts). Off by default, per task.
 */
export function WatchPrToggle({ taskId }: { taskId: string }) {
  // An older hub has no Watch PR ('pr-watch'): not offered there, nothing asked.
  return useHubFeature('pr-watch') === true ? <WatchPrSwitch taskId={taskId} /> : null
}

function WatchPrSwitch({ taskId }: { taskId: string }) {
  const trpc = useTRPC()
  const watch = useQuery(trpc.worktrees.getPrWatch.queryOptions({ taskId }))
  const set = useMutation(
    trpc.worktrees.setPrWatch.mutationOptions({
      onSettled: () => void watch.refetch()
    })
  )
  const on = watch.data?.enabled === true
  const Icon = on ? Eye : EyeOff
  return (
    <IconTip
      label={
        on
          ? "Watching: the task's agent is told when checks fail or pass, someone reviews or comments, the PR conflicts, merges or closes. Click to stop."
          : "Watch PR: tell the task's agent when checks fail or pass, someone reviews or comments, the PR conflicts, merges or closes"
      }
    >
      <Button
        type="button"
        variant="outline"
        size="sm"
        data-testid="pr-watch-toggle"
        aria-pressed={on}
        disabled={set.isPending}
        onClick={() => set.mutate({ taskId, enabled: !on })}
        className={cn('gap-1.5 px-2.5 text-xs', on ? 'text-foreground' : 'text-muted-foreground')}
      >
        <Icon className="h-3.5 w-3.5" />
        <span className="@max-[520px]/pr:hidden">{on ? 'Watching' : 'Watch'}</span>
      </Button>
    </IconTip>
  )
}
