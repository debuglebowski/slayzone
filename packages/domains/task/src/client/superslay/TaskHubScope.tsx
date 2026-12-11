import { HubScope, useHubIdForTask } from '@slayzone/transport/client'

/** In `taskId`'s hub (the default hub's scope when it has no other). */
export function TaskHubScope({
  taskId,
  fallback,
  children
}: {
  taskId: string
  fallback?: React.ReactNode
  children: React.ReactNode
}): React.ReactNode {
  const hubId = useHubIdForTask(taskId)
  return hubId ? (
    <HubScope hubId={hubId} fallback={fallback}>
      {children}
    </HubScope>
  ) : (
    children
  )
}
