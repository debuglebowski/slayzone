import { useMutation } from '@tanstack/react-query'
import { toast } from '@slayzone/ui'
import { useTRPC } from './trpc'
import { useHubHasFeature } from './useHubHasFeature'

/**
 * Pause a task's main agent (`pty.pauseTask`: hibernate it now; it resumes on open), on
 * the scoped hub. Undefined on a hub without the 'agent-pause' feature (and until it
 * answers): an older hub has no `pty.pauseTask`, so no "Pause agent" is offered there.
 */
export function useAgentPause(): ((taskId: string) => void) | undefined {
  const trpc = useTRPC()
  const available = useHubHasFeature('agent-pause') === true
  const { mutateAsync } = useMutation(trpc.pty.pauseTask.mutationOptions())
  if (!available) return undefined
  return (taskId: string) => {
    mutateAsync({ taskId }).catch((err: unknown) =>
      toast.error(`Couldn't pause the agent: ${err instanceof Error ? err.message : String(err)}`)
    )
  }
}
